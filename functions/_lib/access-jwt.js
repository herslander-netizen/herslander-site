// Verificação do JWT emitido pelo Cloudflare Access (cabeçalho Cf-Access-Jwt-Assertion).
// Não confia só na presença do cabeçalho: confere assinatura RS256 com as chaves públicas do time,
// emissor, público (AUD da aplicação), validade e e-mail.
import { HttpError } from "./http.js";

const JWKS_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 60;
const jwksCache = new Map(); // teamDomain -> { keys, expires }

function b64urlToBytes(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

export function normalizeTeamDomain(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) throw new Error("ACCESS_TEAM_DOMAIN ausente");
  const url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".cloudflareaccess.com")) {
    throw new Error("ACCESS_TEAM_DOMAIN deve ser https://<time>.cloudflareaccess.com");
  }
  return `https://${url.hostname}`;
}

async function loadKeys(teamDomain, fetchImpl, now, force = false) {
  const cached = jwksCache.get(teamDomain);
  if (!force && cached && cached.expires > now) return cached.keys;
  const response = await fetchImpl(`${teamDomain}/cdn-cgi/access/certs`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`jwks_http_${response.status}`);
  const body = await response.json();
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(teamDomain, { keys, expires: now + JWKS_TTL_MS });
  return keys;
}

export function clearJwksCache() { jwksCache.clear(); }

const unauthorized = (message = "Sessão administrativa inválida ou expirada.") => new HttpError(401, "UNAUTHORIZED", message);

/** @returns {Promise<{ email: string, sub: string }>} identidade verificada */
export async function verifyAccessJwt(token, { teamDomain, audience, fetchImpl = fetch, nowMs = Date.now() }) {
  if (!teamDomain || !audience) throw new HttpError(503, "AUTH_NOT_CONFIGURED", "A autenticação administrativa não está configurada.");
  if (!token || typeof token !== "string" || token.length > 8192) throw unauthorized("Acesso administrativo não autenticado.");
  const parts = token.split(".");
  if (parts.length !== 3) throw unauthorized();

  let header;
  let payload;
  try {
    header = decodeJson(parts[0]);
    payload = decodeJson(parts[1]);
  } catch {
    throw unauthorized();
  }
  if (header.alg !== "RS256" || !header.kid) throw unauthorized();

  let keys;
  try {
    keys = await loadKeys(teamDomain, fetchImpl, nowMs);
    if (!keys.some((key) => key.kid === header.kid)) keys = await loadKeys(teamDomain, fetchImpl, nowMs, true); // rotação de chave
  } catch (error) {
    console.error("access_jwks_unavailable", error instanceof Error ? error.message : "unknown");
    throw new HttpError(503, "AUTH_UNAVAILABLE", "Não foi possível validar a sessão agora. Tente novamente.");
  }
  const jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) throw unauthorized();

  let valid = false;
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    valid = false;
  }
  if (!valid) throw unauthorized();

  const now = Math.floor(nowMs / 1000);
  if (payload.iss !== teamDomain) throw unauthorized();
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(audience)) throw unauthorized();
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_S < now) throw unauthorized();
  if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_S > now) throw unauthorized();
  const email = String(payload.email || "").trim().toLowerCase();
  if (!email) throw unauthorized();
  return { email, sub: String(payload.sub || "") };
}
