// QA (Rigel): cenários de segurança e de fluxo da API do painel admin.
// Usa só fakes em memória e chaves RSA geradas no teste. Nenhum token, e-mail ou segredo real.
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "../functions/_lib/router.js";
import { clearJwksCache } from "../functions/_lib/access-jwt.js";
import { createMemoryStore, createMemoryMedia, sampleProject, PNG_BYTES } from "./helpers/fakes.js";

const ORIGIN = "https://admin.example.test";
const AUD = "aud-teste-000";
const TEAM = "https://equipe-teste.cloudflareaccess.com";
const ALLOWED = "admin@example.test";
const ENV = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ADMIN_EMAILS: ALLOWED };

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const enc = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

let keyPair;
let otherKeyPair;
let jwks;

async function genKey() {
  return crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
}

async function signJwt(claims, { kid = "kid-1", alg = "RS256", key = keyPair.privateKey } = {}) {
  const header = enc({ alg, kid, typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const payload = enc({ iss: TEAM, aud: [AUD], email: ALLOWED, sub: "sub-teste", iat: now, nbf: now - 5, exp: now + 300, ...claims });
  const data = new TextEncoder().encode(`${header}.${payload}`);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, data));
  return `${header}.${payload}.${b64url(sig)}`;
}

const fakeFetch = async () => new Response(JSON.stringify(jwks), { status: 200, headers: { "content-type": "application/json" } });

function setup() {
  const store = createMemoryStore();
  const media = createMemoryMedia();
  // Relógio real: os JWTs de teste são emitidos com Date.now().
  const deps = { store, media, fetchImpl: fakeFetch, nowMs: Date.now(), now: () => new Date() };
  return { store, media, deps };
}

const api = (path, { method = "GET", token, body, headers = {}, host = "admin.example.test", origin = ORIGIN } = {}) => {
  const h = { ...headers };
  if (token) h["cf-access-jwt-assertion"] = token;
  if (origin && method !== "GET") h.origin = origin;
  return new Request(`https://${host}${path}`, { method, headers: h, body });
};

const jsonReq = (path, opts = {}) => api(path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });

async function call(request, env = ENV, deps) {
  const res = await handleAdminRequest(request, env, deps);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* não-JSON */ }
  return { status: res.status, headers: res.headers, data, text };
}

beforeEach(async () => {
  clearJwksCache();
  keyPair = await genKey();
  otherKeyPair = await genKey();
  const pub = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  jwks = { keys: [{ ...pub, kid: "kid-1", alg: "RS256", use: "sig" }] };
});

describe("autenticação (JWT do Cloudflare Access)", () => {
  const routes = [
    ["GET", "/api/admin/projects"],
    ["GET", "/api/admin/projects/projeto-teste"],
    ["PUT", "/api/admin/projects/projeto-teste"],
    ["POST", "/api/admin/projects/projeto-teste/publication-requests"],
    ["POST", "/api/admin/media"],
  ];

  for (const [method, path] of routes) {
    test(`${method} ${path} sem cabeçalho de sessão responde 401 e não toca no armazenamento`, async () => {
      const { store, media, deps } = setup();
      const res = await call(api(path, { method, body: method === "GET" ? undefined : "{}", headers: { "content-type": "application/json" } }), ENV, deps);
      assert.equal(res.status, 401);
      assert.equal(res.data.code, "UNAUTHORIZED");
      assert.equal(store.projects.size, 0);
      assert.equal(media.objects.size, 0);
    });
  }

  test("JWT com assinatura de outra chave (mesmo kid) é recusado", async () => {
    const forged = await signJwt({}, { key: otherKeyPair.privateKey });
    const res = await call(api("/api/admin/projects", { token: forged }), ENV, setup().deps);
    assert.equal(res.status, 401);
  });

  test("JWT expirado é recusado", async () => {
    const expired = await signJwt({ exp: Math.floor(Date.now() / 1000) - 3600 });
    const res = await call(api("/api/admin/projects", { token: expired }), ENV, setup().deps);
    assert.equal(res.status, 401);
  });

  test("JWT com nbf no futuro é recusado", async () => {
    const future = await signJwt({ nbf: Math.floor(Date.now() / 1000) + 3600 });
    const res = await call(api("/api/admin/projects", { token: future }), ENV, setup().deps);
    assert.equal(res.status, 401);
  });

  test("JWT de outro público (aud) é recusado", async () => {
    const wrongAud = await signJwt({ aud: ["outro-app-aud"] });
    const res = await call(api("/api/admin/projects", { token: wrongAud }), ENV, setup().deps);
    assert.equal(res.status, 401);
  });

  test("JWT de outro emissor (iss) é recusado", async () => {
    const wrongIss = await signJwt({ iss: "https://outra-equipe.cloudflareaccess.com" });
    const res = await call(api("/api/admin/projects", { token: wrongIss }), ENV, setup().deps);
    assert.equal(res.status, 401);
  });

  test("JWT com alg 'none' ou HS256 é recusado", async () => {
    const header = enc({ alg: "none", kid: "kid-1" });
    const payload = enc({ iss: TEAM, aud: [AUD], email: ALLOWED, exp: Math.floor(Date.now() / 1000) + 300 });
    const noneTok = `${header}.${payload}.`;
    const res1 = await call(api("/api/admin/projects", { token: noneTok }), ENV, setup().deps);
    assert.equal(res1.status, 401);
    const hsHeader = enc({ alg: "HS256", kid: "kid-1" });
    const hsTok = `${hsHeader}.${payload}.AAAA`;
    const res2 = await call(api("/api/admin/projects", { token: hsTok }), ENV, setup().deps);
    assert.equal(res2.status, 401);
  });

  test("token malformado (não é JWT) é recusado sem vazar detalhes", async () => {
    const res = await call(api("/api/admin/projects", { token: "isto-nao-e-jwt" }), ENV, setup().deps);
    assert.equal(res.status, 401);
    assert.doesNotMatch(res.text, /stack|at |Error/);
  });

  test("e-mail válido mas fora da lista ADMIN_EMAILS responde 403", async () => {
    const token = await signJwt({ email: "intruso@example.test" });
    const res = await call(api("/api/admin/projects", { token }), ENV, setup().deps);
    assert.equal(res.status, 403);
    assert.equal(res.data.code, "FORBIDDEN");
  });

  test("ADMIN_EMAILS vazio falha fechado (503)", async () => {
    const token = await signJwt({});
    const res = await call(api("/api/admin/projects", { token }), { ...ENV, ADMIN_EMAILS: "" }, setup().deps);
    assert.equal(res.status, 503);
  });

  test("JWT válido de admin autorizado lista projetos", async () => {
    const token = await signJwt({});
    const res = await call(api("/api/admin/projects", { token }), ENV, setup().deps);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.projects, []);
  });

  test("ADMIN_DEV_AUTH=1 em host que não é localhost é ignorado (JWT continua obrigatório)", async () => {
    const res = await call(api("/api/admin/projects", { host: "admin.example.test" }), { ...ENV, ADMIN_DEV_AUTH: "1" }, setup().deps);
    assert.equal(res.status, 401);
  });

  test("caminho fora de /api/admin não é atendido pela API", async () => {
    const res = await call(api("/api/outra-coisa"), ENV, setup().deps);
    assert.equal(res.status, 404);
  });
});

describe("upload de mídia", () => {
  const upload = (bytes, filename, type = "image/png") => {
    const form = new FormData();
    form.append("file", new File([bytes], filename, { type }));
    return form;
  };

  test("tipo de conteúdo não multipart é recusado (415)", async () => {
    const token = await signJwt({});
    const res = await call(api("/api/admin/media", { method: "POST", token, headers: { "content-type": "application/json" }, body: "{}" }), ENV, setup().deps);
    assert.equal(res.status, 415);
  });

  test("SVG com extensão .png é recusado pelo conteúdo (415)", async () => {
    const token = await signJwt({});
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const { media, deps } = setup();
    const res = await call(api("/api/admin/media", { method: "POST", token, body: upload(svg, "logo.png") }), ENV, deps);
    assert.equal(res.status, 415);
    assert.equal(media.objects.size, 0);
  });

  test("texto HTML disfarçado de imagem (Content-Type image/png) é recusado", async () => {
    const token = await signJwt({});
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const res = await call(api("/api/admin/media", { method: "POST", token, body: upload(html, "x.png", "image/png") }), ENV, setup().deps);
    assert.equal(res.status, 415);
  });

  test("arquivo vazio é recusado (422)", async () => {
    const token = await signJwt({});
    const res = await call(api("/api/admin/media", { method: "POST", token, body: upload(new Uint8Array(0), "vazio.png") }), ENV, setup().deps);
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.file);
  });

  test("arquivo acima de 12 MB é recusado (413)", async () => {
    const token = await signJwt({});
    const big = new Uint8Array(12 * 1024 * 1024 + 1);
    big.set(PNG_BYTES, 0);
    const res = await call(api("/api/admin/media", { method: "POST", token, body: upload(big, "grande.png") }), ENV, setup().deps);
    assert.equal(res.status, 413);
  });

  test("nome malicioso não aparece na chave gravada (path traversal, HTML, null byte)", async () => {
    const token = await signJwt({});
    const { media, store, deps } = setup();
    const names = ["../../etc/passwd.png", "<script>alert(1)</script>.png", "a\u0000b.png", "..%2F..%2Fx.png"];
    for (const name of names) {
      const res = await call(api("/api/admin/media", { method: "POST", token, body: upload(PNG_BYTES, name) }), ENV, deps);
      assert.equal(res.status, 201, `nome ${JSON.stringify(name)} deveria ser aceito com chave aleatória`);
      assert.match(res.data.media.key, /^[a-f0-9]{32}\.png$/);
      assert.ok(!res.data.media.url.includes(".."));
      assert.ok(!res.data.media.url.includes("<"));
    }
    for (const key of media.objects.keys()) assert.match(key, /^[a-f0-9]{32}\.png$/);
    assert.equal(store.audits.filter((a) => a.action === "media.upload").length, names.length);
  });

  test("download de mídia com chave inválida ou traversal responde 404", async () => {
    const token = await signJwt({});
    const { deps } = setup();
    for (const key of ["..%2F..%2Fsecret", "../config.png", "abc.png", "0123456789abcdef0123456789abcdef.svg"]) {
      const res = await call(api(`/api/admin/media/${key}`, { token }), ENV, deps);
      assert.equal(res.status, 404, key);
    }
  });

  test("mídia servida tem CSP sandbox, nosniff e tipo pela extensão gerada", async () => {
    const token = await signJwt({});
    const { media, deps } = setup();
    const up = await call(api("/api/admin/media", { method: "POST", token, body: (() => { const f = new FormData(); f.append("file", new File([PNG_BYTES], "a.png", { type: "image/png" })); return f; })() }), ENV, deps);
    assert.equal(up.status, 201);
    const get = await handleAdminRequest(api(`/api/admin/media/${up.data.media.key}`, { token }), ENV, deps);
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("content-type"), "image/png");
    assert.match(get.headers.get("content-security-policy"), /sandbox/);
    assert.equal(get.headers.get("x-content-type-options"), "nosniff");
    assert.equal(media.objects.size, 1);
  });
});

describe("slug e identificador de projeto", () => {
  test("segundo projeto com o mesmo slug responde 422 no campo slug", async () => {
    const token = await signJwt({});
    const { deps } = setup();
    const first = await call(jsonReq("/api/admin/projects/projeto-a", { method: "PUT", token, body: sampleProject({ id: "projeto-a", slug: "mesmo-slug" }) }), ENV, deps);
    assert.equal(first.status, 201);
    const second = await call(jsonReq("/api/admin/projects/projeto-b", { method: "PUT", token, body: sampleProject({ id: "projeto-b", slug: "mesmo-slug" }) }), ENV, deps);
    assert.equal(second.status, 422);
    assert.ok(second.data.fields.slug);
  });

  test("slug com ../ é recusado (422)", async () => {
    const token = await signJwt({});
    const res = await call(jsonReq("/api/admin/projects/projeto-x", { method: "PUT", token, body: sampleProject({ id: "projeto-x", slug: "../admin" }) }), ENV, setup().deps);
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.slug);
  });

  test("slug com barra ou maiúsculas é recusado (422)", async () => {
    const token = await signJwt({});
    for (const slug of ["a/b", "Projeto", "a..b", "a%2Fb"]) {
      const res = await call(jsonReq("/api/admin/projects/projeto-x", { method: "PUT", token, body: sampleProject({ id: "projeto-x", slug }) }), ENV, setup().deps);
      assert.equal(res.status, 422, slug);
    }
  });

  test("identificador de URL com ../ codificado não chega ao armazenamento (404)", async () => {
    const token = await signJwt({});
    const { store, deps } = setup();
    for (const id of ["..%2Fetc", "%2e%2e%2fetc", "..", "Projeto_Maiusculo", "%E0%A4%A"]) {
      const res = await call(api(`/api/admin/projects/${id}`, { token }), ENV, deps);
      assert.equal(res.status, 404, id);
    }
    assert.equal(store.projects.size, 0);
  });

  test("corpo com id diferente do endereço é recusado (422)", async () => {
    const token = await signJwt({});
    const res = await call(jsonReq("/api/admin/projects/projeto-x", { method: "PUT", token, body: sampleProject({ id: "outro-id", slug: "projeto-x" }) }), ENV, setup().deps);
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.id);
  });
});

describe("conteúdo com HTML/script e URLs perigosas", () => {
  test("cover com javascript:, data: ou http: é recusada", async () => {
    const token = await signJwt({});
    for (const src of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "http://exemplo.test/x.png"]) {
      const body = sampleProject({ id: "p1", slug: "p1", cover: { src, alt: "x", decorative: false } });
      const res = await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, body }), ENV, setup().deps);
      assert.equal(res.status, 422, src);
      assert.ok(res.data.fields["cover.src"], src);
    }
  });

  test("BUG-candidato: cover com /api/admin/media/../../ (traversal na URL de mídia) é recusada", async () => {
    const token = await signJwt({});
    const body = sampleProject({ id: "p1", slug: "p1", cover: { src: "/api/admin/media/../../admin/x", alt: "x", decorative: false } });
    const res = await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, body }), ENV, setup().deps);
    assert.equal(res.status, 422);
  });

  test("embed com javascript: ou http: é recusado", async () => {
    const token = await signJwt({});
    for (const url of ["javascript:alert(1)", "http://exemplo.test/video"]) {
      const body = sampleProject({ id: "p1", slug: "p1", blocks: [{ id: "e1", type: "embed", url, title: "v" }] });
      const res = await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, body }), ENV, setup().deps);
      assert.equal(res.status, 422, url);
    }
  });

  test("título com <script> é tratado como texto (o servidor não executa nada; a interface deve escapar)", async () => {
    const token = await signJwt({});
    const body = sampleProject({ id: "p1", slug: "p1", title: "<script>alert(1)</script>", blocks: [{ id: "p-1", type: "paragraph", text: "<img src=x onerror=alert(1)>" }] });
    const res = await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, body }), ENV, setup().deps);
    assert.equal(res.status, 201);
    assert.equal(res.data.project.title, "<script>alert(1)</script>");
  });

  test("bloco com tipo desconhecido (ex.: 'script') é recusado", async () => {
    const token = await signJwt({});
    const body = sampleProject({ id: "p1", slug: "p1", blocks: [{ id: "s-1", type: "script", text: "alert(1)" }] });
    const res = await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, body }), ENV, setup().deps);
    assert.equal(res.status, 422);
  });

  test("texto de parágrafo acima do limite (10.000) é recusado", async () => {
    const token = await signJwt({});
    const body = sampleProject({ id: "p1", slug: "p1", blocks: [{ id: "p-1", type: "paragraph", text: "x".repeat(10001) }] });
    const res = await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, body }), ENV, setup().deps);
    assert.equal(res.status, 422);
  });
});

describe("fluxo criar → salvar → solicitar publicação", () => {
  test("fluxo completo mantém versões, bloqueia edição com versão antiga e não publica", async () => {
    const token = await signJwt({});
    const { store, deps } = setup();
    const id = "projeto-fluxo";

    // 1. criar (sem versão: primeira gravação)
    const created = await call(jsonReq(`/api/admin/projects/${id}`, { method: "PUT", token, body: sampleProject({ id, slug: "projeto-fluxo" }) }), ENV, deps);
    assert.equal(created.status, 201);
    assert.equal(created.data.project.version, 1);
    assert.equal(created.data.project.status, "draft");

    // 2. salvar com a versão atual
    const saved = await call(jsonReq(`/api/admin/projects/${id}`, { method: "PUT", token, body: { ...sampleProject({ id, slug: "projeto-fluxo", title: "Novo título" }), version: 1 } }), ENV, deps);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.project.version, 2);

    // 3. salvar com versão antiga → conflito
    const stale = await call(jsonReq(`/api/admin/projects/${id}`, { method: "PUT", token, body: { ...sampleProject({ id, slug: "projeto-fluxo" }), version: 1 } }), ENV, deps);
    assert.equal(stale.status, 409);

    // 4. salvar sem versão nem updatedAt → 428
    const { updatedAt: _omit, ...semPre } = sampleProject({ id, slug: "projeto-fluxo" });
    const noPre = await call(jsonReq(`/api/admin/projects/${id}`, { method: "PUT", token, body: semPre }), ENV, deps);
    assert.equal(noPre.status, 428);

    // 5. solicitar publicação
    const req1 = await call(jsonReq(`/api/admin/projects/${id}/publication-requests`, { method: "POST", token, body: {} }), ENV, deps);
    assert.equal(req1.status, 201);
    assert.equal(req1.data.project.status, "review_requested");
    assert.match(req1.data.message, /Nada foi publicado/);

    // 6. pedir de novo na mesma versão não cria segundo pedido
    const req2 = await call(jsonReq(`/api/admin/projects/${id}/publication-requests`, { method: "POST", token, body: {} }), ENV, deps);
    assert.equal(req2.status, 200);
    assert.equal(req2.data.request.id, req1.data.request.id);
    assert.equal(store.requests.length, 1);

    // 7. nada ficou publicado
    const final = await call(api(`/api/admin/projects/${id}`, { token }), ENV, deps);
    assert.notEqual(final.data.project.status, "published");
  });

  test("solicitar publicação de projeto inexistente responde 404", async () => {
    const token = await signJwt({});
    const res = await call(jsonReq("/api/admin/projects/nao-existe/publication-requests", { method: "POST", token, body: {} }), ENV, setup().deps);
    assert.equal(res.status, 404);
  });

  test("corpo que não é JSON na solicitação de publicação é recusado (CSRF por formulário)", async () => {
    const token = await signJwt({});
    const { deps } = setup();
    await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, body: sampleProject({ id: "p1", slug: "p1" }) }), ENV, deps);
    const res = await call(api("/api/admin/projects/p1/publication-requests", { method: "POST", token, origin: ORIGIN, headers: { "content-type": "text/plain" }, body: "x" }), ENV, deps);
    assert.equal(res.status, 415);
  });

  test("escrita com Origin de outro site é recusada (403)", async () => {
    const token = await signJwt({});
    const res = await call(jsonReq("/api/admin/projects/p1", { method: "PUT", token, origin: "https://evil.example.test", body: sampleProject({ id: "p1", slug: "p1" }) }), ENV, setup().deps);
    assert.equal(res.status, 403);
    assert.equal(res.data.code, "ORIGIN_NOT_ALLOWED");
  });

  test("escrita sem Origin é recusada (403)", async () => {
    const token = await signJwt({});
    const req = new Request(`https://${"admin.example.test"}/api/admin/projects/p1`, { method: "PUT", headers: { "content-type": "application/json", "cf-access-jwt-assertion": token }, body: JSON.stringify(sampleProject({ id: "p1", slug: "p1" })) });
    const res = await call(req, ENV, setup().deps);
    assert.equal(res.status, 403);
  });

  test("respostas de erro não expõem pilha nem mensagem interna", async () => {
    const token = await signJwt({});
    const deps = setup().deps;
    deps.store.getProject = async () => { throw new Error("SQLITE_BUSY secret-internal-detail"); };
    const res = await call(api("/api/admin/projects/p1", { token }), ENV, deps);
    assert.equal(res.status, 500);
    assert.equal(res.data.code, "INTERNAL_ERROR");
    assert.doesNotMatch(res.text, /SQLITE|secret-internal|stack/);
  });
});
