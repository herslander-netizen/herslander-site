import test from "node:test";
import assert from "node:assert/strict";
import { clearJwksCache, verifyAccessJwt } from "../functions/_lib/access-jwt.js";
import { requireAdmin } from "../functions/_lib/auth.js";

const TEAM = "https://exemplo.cloudflareaccess.com";
const AUD = "aud-de-teste-123";
const NOW = Date.parse("2026-11-28T05:00:00Z");
const b64url = (data) => Buffer.from(data).toString("base64url");

const { privateKey, publicKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "kid-1" };
const other = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);

async function sign(payload, { kid = "kid-1", alg = "RS256", key = privateKey } = {}) {
  const head = b64url(JSON.stringify({ alg, kid, typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

const claims = (extra = {}) => ({ iss: TEAM, aud: [AUD], email: "Admin@Example.com", sub: "u1", iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 600, ...extra });
let jwksCalls = 0;
const fetchImpl = async (url) => {
  jwksCalls += 1;
  assert.equal(url, `${TEAM}/cdn-cgi/access/certs`);
  return new Response(JSON.stringify({ keys: [jwk] }), { headers: { "content-type": "application/json" } });
};
const opts = { teamDomain: TEAM, audience: AUD, fetchImpl, nowMs: NOW };

test("JWT válido do Access: assinatura RS256, iss, aud, exp e e-mail normalizado", async () => {
  clearJwksCache();
  const identity = await verifyAccessJwt(await sign(claims()), opts);
  assert.equal(identity.email, "admin@example.com");
});

test("JWT inválido é recusado com 401 UNAUTHORIZED", async (t) => {
  clearJwksCache();
  const cases = {
    "público errado": await sign(claims({ aud: ["outro"] })),
    "emissor errado": await sign(claims({ iss: "https://outro.cloudflareaccess.com" })),
    expirado: await sign(claims({ exp: NOW / 1000 - 3600 })),
    "ainda não válido": await sign(claims({ nbf: NOW / 1000 + 3600 })),
    "sem e-mail": await sign(claims({ email: "" })),
    "assinado por outra chave": await sign(claims(), { key: other.privateKey }),
    "alg none": `${b64url(JSON.stringify({ alg: "none", kid: "kid-1" }))}.${b64url(JSON.stringify(claims()))}.`,
    "kid desconhecido": await sign(claims(), { kid: "kid-x" }),
    lixo: "a.b.c",
  };
  for (const [name, token] of Object.entries(cases)) {
    await t.test(name, async () => {
      await assert.rejects(verifyAccessJwt(token, opts), (error) => error.status === 401 && error.code === "UNAUTHORIZED");
    });
  }
});

test("JWKS fica em cache entre requisições", async () => {
  clearJwksCache();
  jwksCalls = 0;
  await verifyAccessJwt(await sign(claims()), opts);
  await verifyAccessJwt(await sign(claims()), opts);
  assert.equal(jwksCalls, 1);
});

const env = { ACCESS_TEAM_DOMAIN: "exemplo.cloudflareaccess.com", ACCESS_AUD: AUD, ADMIN_EMAILS: "admin@example.com, outra@example.com" };
const req = (url, headers = {}, method = "GET") => new Request(url, { method, headers });

test("requireAdmin: sem cabeçalho → 401; e-mail fora da lista → 403; na lista → ok", async () => {
  clearJwksCache();
  await assert.rejects(requireAdmin(req("https://site.example.com/api/admin/projects"), env), { status: 401, code: "UNAUTHORIZED" });
  const intruder = await sign(claims({ email: "intruso@example.com" }));
  await assert.rejects(requireAdmin(req("https://site.example.com/api/admin/projects", { "cf-access-jwt-assertion": intruder }), env, { fetchImpl, nowMs: NOW }), { status: 403, code: "FORBIDDEN" });
  const ok = await requireAdmin(req("https://site.example.com/api/admin/projects", { "cf-access-jwt-assertion": await sign(claims()) }), env, { fetchImpl, nowMs: NOW });
  assert.equal(ok.email, "admin@example.com");
});

test("requireAdmin falha fechada sem configuração", async () => {
  const token = await sign(claims());
  await assert.rejects(requireAdmin(req("https://site.example.com/api/admin/projects", { "cf-access-jwt-assertion": token }), { ADMIN_EMAILS: "admin@example.com" }, { fetchImpl, nowMs: NOW }), { status: 503 });
  await assert.rejects(requireAdmin(req("https://site.example.com/api/admin/projects", { "cf-access-jwt-assertion": token }), { ...env, ADMIN_EMAILS: "" }, { fetchImpl, nowMs: NOW }), { status: 503 });
});

test("ADMIN_DEV_AUTH=1 só vale em localhost/127.0.0.1", async () => {
  const devEnv = { ADMIN_DEV_AUTH: "1", ADMIN_EMAILS: "dev@example.com" };
  assert.equal((await requireAdmin(req("http://localhost:8788/api/admin/projects"), devEnv)).email, "dev@example.com");
  assert.equal((await requireAdmin(req("http://127.0.0.1:8788/api/admin/projects"), devEnv)).email, "dev@example.com");
  await assert.rejects(requireAdmin(req("https://site.example.com/api/admin/projects"), devEnv), { status: 401 });
  await assert.rejects(requireAdmin(req("https://localhost.example.com/api/admin/projects"), devEnv), { status: 401 });
});

test("CSRF: escrita exige Origin da própria origem", async () => {
  const devEnv = { ADMIN_DEV_AUTH: "1", ADMIN_EMAILS: "dev@example.com" };
  const url = "http://localhost:8788/api/admin/projects/x";
  await assert.rejects(requireAdmin(req(url, {}, "PUT"), devEnv), { status: 403, code: "ORIGIN_NOT_ALLOWED" });
  await assert.rejects(requireAdmin(req(url, { origin: "https://evil.example.com" }, "PUT"), devEnv), { status: 403 });
  await assert.rejects(requireAdmin(req(url, { origin: "http://localhost:8788", "sec-fetch-site": "cross-site" }, "PUT"), devEnv), { status: 403 });
  assert.ok(await requireAdmin(req(url, { origin: "http://localhost:8788", "sec-fetch-site": "same-origin" }, "PUT"), devEnv));
});
