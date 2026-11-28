import test from "node:test";
import assert from "node:assert/strict";
import { requireAdmin } from "../../functions/_lib/auth.js";
import { clearJwksCache } from "../../functions/_lib/access-jwt.js";
import { createAccessIssuer } from "./helpers/fakes.js";

const issuer = await createAccessIssuer();
const otherIssuer = await createAccessIssuer({ kid: "kid-1" }); // mesma kid, chave diferente
const env = { ADMIN_EMAILS: "admin@example.com", ACCESS_TEAM_DOMAIN: issuer.teamDomain, ACCESS_AUD: issuer.aud };
const URL_API = "https://herslander.com/api/admin/projects";

function req(token, init = {}, url = URL_API) {
  const headers = new Headers(init.headers);
  if (token) headers.set("cf-access-jwt-assertion", token);
  return new Request(url, { ...init, headers });
}

async function expectStatus(promise, status, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.status, status);
    if (code) assert.equal(error.code, code);
    return true;
  });
}

test.beforeEach(() => clearJwksCache());

test("aceita JWT válido do Access e normaliza o e-mail", async () => {
  const token = await issuer.sign({ email: "ADMIN@example.com" });
  assert.deepEqual(await requireAdmin(req(token), env, { fetchImpl: issuer.fetchImpl }), { email: "admin@example.com", sub: "user-1" });
});

test("recusa requisição sem token", async () => {
  await expectStatus(requireAdmin(req(null), env, { fetchImpl: issuer.fetchImpl }), 401, "UNAUTHORIZED");
});

test("recusa cabeçalho forjado (assinatura de outra chave)", async () => {
  const forged = await otherIssuer.sign();
  await expectStatus(requireAdmin(req(forged), env, { fetchImpl: issuer.fetchImpl }), 401);
});

test("recusa token com payload adulterado", async () => {
  const [h, , s] = (await issuer.sign()).split(".");
  const body = Buffer.from(JSON.stringify({ iss: issuer.teamDomain, aud: [issuer.aud], email: "admin@example.com", exp: 9999999999 })).toString("base64url");
  await expectStatus(requireAdmin(req(`${h}.${body}.${s}`), env, { fetchImpl: issuer.fetchImpl }), 401);
});

test("recusa alg none", async () => {
  const head = Buffer.from(JSON.stringify({ alg: "none", kid: "kid-1" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({ iss: issuer.teamDomain, aud: [issuer.aud], email: "admin@example.com", exp: 9999999999 })).toString("base64url");
  await expectStatus(requireAdmin(req(`${head}.${body}.`), env, { fetchImpl: issuer.fetchImpl }), 401);
});

test("recusa público (AUD) de outra aplicação", async () => {
  await expectStatus(requireAdmin(req(await issuer.sign({ aud: ["outra-app"] })), env, { fetchImpl: issuer.fetchImpl }), 401);
});

test("recusa emissor diferente", async () => {
  await expectStatus(requireAdmin(req(await issuer.sign({ iss: "https://outro.cloudflareaccess.com" })), env, { fetchImpl: issuer.fetchImpl }), 401);
});

test("recusa token expirado", async () => {
  const past = Math.floor(Date.now() / 1000) - 3600;
  await expectStatus(requireAdmin(req(await issuer.sign({ exp: past, nbf: past - 600 })), env, { fetchImpl: issuer.fetchImpl }), 401);
});

test("recusa conta autenticada fora da lista de administradores", async () => {
  await expectStatus(requireAdmin(req(await issuer.sign({ email: "outra@example.com" })), env, { fetchImpl: issuer.fetchImpl }), 403, "FORBIDDEN");
});

test("falha fechada sem configuração", async () => {
  const token = await issuer.sign();
  await expectStatus(requireAdmin(req(token), { ...env, ADMIN_EMAILS: "" }, { fetchImpl: issuer.fetchImpl }), 503, "AUTH_NOT_CONFIGURED");
  await expectStatus(requireAdmin(req(token), { ...env, ACCESS_AUD: "" }, { fetchImpl: issuer.fetchImpl }), 503, "AUTH_NOT_CONFIGURED");
  await expectStatus(requireAdmin(req(token), { ...env, ACCESS_TEAM_DOMAIN: "https://evil.example" }, { fetchImpl: issuer.fetchImpl }), 503, "AUTH_NOT_CONFIGURED");
});

test("JWKS indisponível responde 503, sem liberar acesso", async () => {
  const down = async () => new Response("erro", { status: 500 });
  await expectStatus(requireAdmin(req(await issuer.sign()), env, { fetchImpl: down }), 503, "AUTH_UNAVAILABLE");
});

test("chaves ficam em cache entre requisições", async () => {
  const before = issuer.fetchCount;
  await requireAdmin(req(await issuer.sign()), env, { fetchImpl: issuer.fetchImpl });
  await requireAdmin(req(await issuer.sign()), env, { fetchImpl: issuer.fetchImpl });
  assert.equal(issuer.fetchCount - before, 1);
});

test("modo de desenvolvimento só vale em localhost", async () => {
  const devEnv = { ...env, DEV_ADMIN_EMAIL: "admin@example.com" };
  assert.equal((await requireAdmin(req(null, {}, "http://localhost:8788/api/admin/projects"), devEnv)).email, "admin@example.com");
  await expectStatus(requireAdmin(req(null), devEnv, { fetchImpl: issuer.fetchImpl }), 401);
});

test("mutação exige mesma origem (CSRF)", async () => {
  const token = await issuer.sign();
  await expectStatus(requireAdmin(req(token, { method: "PUT", headers: { origin: "https://evil.example" } }), env, { fetchImpl: issuer.fetchImpl }), 403, "ORIGIN_NOT_ALLOWED");
  await expectStatus(requireAdmin(req(token, { method: "PUT" }), env, { fetchImpl: issuer.fetchImpl }), 403, "ORIGIN_NOT_ALLOWED");
  const ok = await requireAdmin(req(token, { method: "PUT", headers: { origin: "https://herslander.com" } }), env, { fetchImpl: issuer.fetchImpl });
  assert.equal(ok.email, "admin@example.com");
});
