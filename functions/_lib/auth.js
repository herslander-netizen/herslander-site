import { HttpError, csv } from "./http.js";
import { normalizeTeamDomain, verifyAccessJwt } from "./access-jwt.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isLocalRequest(request) {
  return LOCAL_HOSTS.has(new URL(request.url).hostname);
}

/**
 * Autentica e autoriza o administrador. Falha fechada: sem configuração, ninguém entra.
 * DEV_ADMIN_EMAIL (só para `wrangler pages dev`) é ignorado fora de localhost.
 */
export async function requireAdmin(request, env, { fetchImpl } = {}) {
  const allowed = csv(env.ADMIN_EMAILS);
  if (allowed.length === 0) throw new HttpError(503, "AUTH_NOT_CONFIGURED", "A autenticação administrativa não está configurada.");

  let identity;
  if (env.DEV_ADMIN_EMAIL && isLocalRequest(request)) {
    identity = { email: String(env.DEV_ADMIN_EMAIL).trim().toLowerCase(), sub: "dev-local" };
  } else {
    let teamDomain;
    try {
      teamDomain = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN);
    } catch {
      throw new HttpError(503, "AUTH_NOT_CONFIGURED", "A autenticação administrativa não está configurada.");
    }
    const token = request.headers.get("cf-access-jwt-assertion");
    identity = await verifyAccessJwt(token, { teamDomain, audience: String(env.ACCESS_AUD || "").trim(), fetchImpl });
  }

  if (!allowed.includes(identity.email)) {
    throw new HttpError(403, "FORBIDDEN", "Esta conta não tem permissão administrativa.");
  }
  if (MUTATING_METHODS.has(request.method.toUpperCase())) requireSameOrigin(request, env);
  return identity;
}

/** Proteção CSRF: mutações precisam vir da própria origem (ou de uma origem listada em ALLOWED_ORIGINS). */
export function requireSameOrigin(request, env) {
  const origin = request.headers.get("origin");
  const own = new URL(request.url).origin.toLowerCase();
  const allowed = new Set([own, ...csv(env.ALLOWED_ORIGINS)]);
  if (!origin || !allowed.has(origin.toLowerCase())) {
    throw new HttpError(403, "ORIGIN_NOT_ALLOWED", "Origem da requisição não autorizada.");
  }
}
