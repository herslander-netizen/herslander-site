import { HttpError, SECURITY_HEADERS, toErrorResponse } from "./http.js";

const STATE = "__Host-hers_oauth";
const SESSION = "__Host-hers_session";
const CALLBACK = "/api/admin/auth/callback";
const TOKEN = /^[a-f0-9]{64}$/;
const ID = /^[1-9][0-9]{0,19}$/;
const csrf = () => new HttpError(403, "ORIGIN_NOT_ALLOWED", "Origem não autorizada.");
const denied = () => new HttpError(401, "UNAUTHORIZED", "Entre com sua conta GitHub.");
const configError = () => new HttpError(503, "AUTH_NOT_CONFIGURED", "O login do painel ainda não foi configurado.");
const enc = new TextEncoder();
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async text => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const cookie = (name, value, maxAge) => `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
const read = (request, name) => {
  const cookies = (request.headers.get("cookie") || "").split(";").map(s => s.trim()).filter(s => s.startsWith(name + "="));
  return cookies.length === 1 ? cookies[0].slice(name.length + 1) : "";
};
function redirect(path, cookies = []) {
  const headers = new Headers({ ...SECURITY_HEADERS, location: path });
  for (const value of cookies) headers.append("set-cookie", value);
  return new Response(null, { status: 303, headers });
}
function config(request, env) {
  const origin = String(env.ADMIN_ORIGIN || "");
  if (!origin || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !ID.test(String(env.GITHUB_ADMIN_ID || "")) || !env.DB) throw configError();
  if (!origin.startsWith("https://") || new URL(request.url).origin !== origin) throw new HttpError(404, "NOT_FOUND", "Página não encontrada.");
  return { origin, clientId: env.GITHUB_CLIENT_ID, secret: env.GITHUB_CLIENT_SECRET, id: String(env.GITHUB_ADMIN_ID), db: env.DB };
}
export async function githubAdmin(request, env, now = Date.now()) {
  const cfg = config(request, env);
  if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== cfg.origin) throw csrf();
  const token = read(request, SESSION);
  if (!TOKEN.test(token)) throw denied();
  const row = await cfg.db.prepare("SELECT github_id FROM admin_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(hex(await digest(token)), now).first();
  if (!row || String(row.github_id) !== cfg.id) throw denied();
  return { sub: cfg.id, email: "github:" + cfg.id };
}
async function fetchJson(fetcher, url, options) {
  try {
    const res = await fetcher(url, { ...options, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (res.ok) return await res.json();
  } catch { /* no upstream body or token in logs */ }
  throw new HttpError(502, "GITHUB_UNAVAILABLE", "Não foi possível confirmar o login no GitHub. Tente novamente.");
}
export async function oauth(request, env, { fetcher = fetch, now = Date.now() } = {}) {
  const path = new URL(request.url).pathname;
  try {
    const cfg = config(request, env);
    if (path === "/api/admin/auth/login" && request.method === "GET") {
      const state = random(), verifier = random();
      const url = new URL("https://github.com/login/oauth/authorize");
      url.search = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.origin + CALLBACK, state,
        code_challenge: b64url(await digest(verifier)), code_challenge_method: "S256" }).toString();
      return redirect(url.href, [cookie(STATE, state + "." + verifier, 600)]);
    }
    if (path === CALLBACK && request.method === "GET") {
      const [state, verifier, extra] = read(request, STATE).split(".");
      const params = new URL(request.url).searchParams;
      const code = params.get("code");
      if (extra || !TOKEN.test(state ?? "") || !TOKEN.test(verifier ?? "") || params.getAll("state").length !== 1 ||
          params.get("state") !== state || params.getAll("code").length !== 1 || !code || code.length > 256) throw denied();
      const grant = await fetchJson(fetcher, "https://github.com/login/oauth/access_token", {
        method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.secret, code, code_verifier: verifier, redirect_uri: cfg.origin + CALLBACK })
      });
      if (!grant?.access_token || grant.scope !== "") throw new HttpError(403, "GITHUB_SCOPE", "O GitHub não confirmou um acesso restrito à identidade.");
      const user = await fetchJson(fetcher, "https://api.github.com/user", {
        headers: { accept: "application/vnd.github+json", authorization: "Bearer " + grant.access_token, "user-agent": "herslander-admin" }
      });
      if (!Number.isSafeInteger(user?.id) || String(user.id) !== cfg.id) throw new HttpError(403, "FORBIDDEN", "Esta conta não está autorizada.");
      const token = random(), old = read(request, SESSION);
      const statements = [cfg.db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now),
        cfg.db.prepare("INSERT INTO admin_sessions(token_hash, github_id, expires_at) VALUES (?, ?, ?)").bind(hex(await digest(token)), cfg.id, now + 28_800_000)];
      if (TOKEN.test(old)) statements.push(cfg.db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(hex(await digest(old))));
      await cfg.db.batch(statements);
      return redirect("/admin/", [cookie(STATE, "", 0), cookie(SESSION, token, 28_800)]);
    }
    if (path === "/api/admin/auth/logout" && request.method === "POST") {
      if (request.headers.get("origin") !== cfg.origin) throw csrf();
      const token = read(request, SESSION);
      if (TOKEN.test(token)) await cfg.db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(hex(await digest(token))).run();
      return redirect("/admin/", [cookie(SESSION, "", 0)]);
    }
    throw new HttpError(404, "NOT_FOUND", "Página não encontrada.");
  } catch (error) {
    const response = toErrorResponse(error);
    if (path === CALLBACK) response.headers.append("set-cookie", cookie(STATE, "", 0));
    return response;
  }
}
export async function protectAdminPage(context) {
  const { request, env } = context;
  if (env.ADMIN_AUTH_MODE !== "github") {
    if (env.ADMIN_DEV_AUTH === "1" && ["localhost","127.0.0.1","[::1]"].includes(new URL(request.url).hostname)) return context.next();
    return toErrorResponse(configError());
  }
  try {
    await githubAdmin(request, env);
    const response = await context.next();
    const secured = new Response(response.body, response);
    secured.headers.set("cache-control", "private, no-store");
    return secured;
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return redirect("/api/admin/auth/login");
    return toErrorResponse(error);
  }
}
