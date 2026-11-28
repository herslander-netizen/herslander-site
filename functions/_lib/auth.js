import { HttpError, csv } from "./http.js";
import { normalizeTeamDomain, verifyAccessJwt } from "./access-jwt.js";

const SAFE_METHODS = new Set(["GET", "HEAD"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const DEV_ADMIN_EMAIL = "dev@example.com";

export function isLocalRequest(request) {
  return LOCAL_HOSTS.has(new URL(request.url).hostname);
}

const notConfigured = () => new HttpError(503, "AUTH_NOT_CONFIGURED", "A autenticação administrativa não está configurada.");

/**
 * Autentica e autoriza o administrador em TODA rota /api/admin/*. Falha fechada.
 * - Produção: valida o JWT do Cloudflare Access (Cf-Access-Jwt-Assertion) no servidor.
 * - Desenvolvimento: ADMIN_DEV_AUTH=1 só vale quando o host da requisição é localhost/127.0.0.1;
 *   em qualquer outro host é ignorado e o JWT continua obrigatório.
 */
export async function requireAdmin(request, env, { fetchImpl, nowMs } = {}) {
  let identity;
  if (String(env.ADMIN_DEV_AUTH || "") === "1" && isLocalRequest(request)) {
    identity = { email: DEV_ADMIN_EMAIL, sub: "dev-local" };
  } else {
    const token = request.headers.get("cf-access-jwt-assertion");
    if (!token) throw new HttpError(401, "UNAUTHORIZED", "Acesso administrativo não autenticado.");
    let teamDomain;
    try {
      teamDomain = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN);
    } catch {
      throw notConfigured();
    }
    const audience = String(env.ACCESS_AUD || "").trim();
    if (!audience) throw notConfigured();
    identity = await verifyAccessJwt(token, { teamDomain, audience, fetchImpl, nowMs });
  }

  const allowed = csv(env.ADMIN_EMAILS);
  if (allowed.length === 0) throw notConfigured();
  if (!allowed.includes(identity.email)) {
    throw new HttpError(403, "FORBIDDEN", "Esta conta não tem permissão administrativa.");
  }
  if (!SAFE_METHODS.has(request.method.toUpperCase())) requireSameOrigin(request, env);
  return identity;
}

/** Proteção CSRF: escritas precisam vir da própria origem (ou de ALLOWED_ORIGINS). */
export function requireSameOrigin(request, env) {
  const origin = request.headers.get("origin");
  const own = new URL(request.url).origin.toLowerCase();
  const allowed = new Set([own, ...csv(env.ALLOWED_ORIGINS)]);
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!origin || !allowed.has(origin.toLowerCase()) || (fetchSite && !["same-origin", "none"].includes(fetchSite))) {
    throw new HttpError(403, "ORIGIN_NOT_ALLOWED", "Origem da requisição não autorizada.");
  }
}
