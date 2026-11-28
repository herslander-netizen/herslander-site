// QA (Rigel, adaptado por Lin à estrutura do PR #21): cenários de segurança e de fluxo da API do painel.
// Mesmos casos do arquivo original (feat/admin-backend, 61aa883); mudam só imports, rotas e o contrato:
// - rotas por arquivo do Pages (helpers/app.js) em vez de router.js;
// - PUT recebe { project, version }; criar e salvar respondem 200;
// - pedido de publicação: POST /request-publication (202; repetir responde 200 sem novo pedido);
// - slug repetido responde 409 com erro no campo slug; erros de upload vêm no campo coverFile;
// - login simulado de desenvolvimento é DEV_ADMIN_EMAIL (só localhost).
// Usa só dublês em memória e chaves RSA geradas no teste. Nenhum token, e-mail ou segredo real.
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./helpers/app.js";
import { clearJwksCache } from "../../functions/_lib/access-jwt.js";
import { createD1, createR2 } from "./helpers/fakes.js";

const ORIGIN = "https://admin.example.test";
const AUD = "aud-teste-000";
const TEAM = "https://equipe-teste.cloudflareaccess.com";
const ALLOWED = "admin@example.test";
const BASE_ENV = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ADMIN_EMAILS: ALLOWED };
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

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

// O middleware busca o JWKS com o fetch global.
globalThis.fetch = async (url) => (String(url) === `${TEAM}/cdn-cgi/access/certs`
  ? new Response(JSON.stringify(jwks), { status: 200, headers: { "content-type": "application/json" } })
  : new Response("not found", { status: 404 }));

function setup(extraEnv = {}) {
  const env = { ...BASE_ENV, PORTFOLIO_DB: createD1(), PORTFOLIO_MEDIA: createR2(), ...extraEnv };
  return { env, db: env.PORTFOLIO_DB.raw, media: env.PORTFOLIO_MEDIA, app: createApp(env) };
}

const count = (db, table, where = "1=1") => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;

function sampleProject(overrides = {}) {
  return {
    schemaVersion: 1, id: "projeto-teste", slug: "projeto-teste", status: "draft", title: "Projeto de teste",
    summary: "Resumo de teste.", year: 2026, tags: ["Teste"],
    cover: { src: "/assets/work/img/capa.webp", alt: "Capa de teste", decorative: false },
    blocks: [{ id: "p-1", type: "paragraph", text: "Texto de teste." }],
    ...overrides,
  };
}

const api = (path, { method = "GET", token, body, headers = {}, host = "admin.example.test", origin = ORIGIN } = {}) => {
  const h = { ...headers };
  if (token) h["cf-access-jwt-assertion"] = token;
  if (origin && method !== "GET") h.origin = origin;
  return new Request(`https://${host}${path}`, { method, headers: h, body });
};

const jsonReq = (path, opts = {}) => api(path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
const put = (id, project, version, opts = {}) => jsonReq(`/api/admin/projects/${id}`, { method: "PUT", ...opts, body: version === undefined ? { project } : { project, version } });

async function call(app, request) {
  const res = await app(request);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* não-JSON */ }
  return { status: res.status, headers: res.headers, data, text };
}

const upload = (bytes, filename, type = "image/png") => {
  const form = new FormData();
  form.append("file", new File([bytes], filename, { type }));
  return form;
};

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
    ["POST", "/api/admin/projects/projeto-teste/request-publication"],
    ["POST", "/api/admin/media"],
  ];

  for (const [method, path] of routes) {
    test(`${method} ${path} sem cabeçalho de sessão responde 401 e não toca no armazenamento`, async () => {
      const { app, db, media } = setup();
      const res = await call(app, api(path, { method, body: method === "GET" ? undefined : "{}", headers: { "content-type": "application/json" } }));
      assert.equal(res.status, 401);
      assert.equal(res.data.code, "UNAUTHORIZED");
      assert.equal(count(db, "projects"), 0);
      assert.equal(media.objects.size, 0);
    });
  }

  test("JWT com assinatura de outra chave (mesmo kid) é recusado", async () => {
    const forged = await signJwt({}, { key: otherKeyPair.privateKey });
    assert.equal((await call(setup().app, api("/api/admin/projects", { token: forged }))).status, 401);
  });

  test("JWT expirado é recusado", async () => {
    const expired = await signJwt({ exp: Math.floor(Date.now() / 1000) - 3600 });
    assert.equal((await call(setup().app, api("/api/admin/projects", { token: expired }))).status, 401);
  });

  test("JWT com nbf no futuro é recusado", async () => {
    const future = await signJwt({ nbf: Math.floor(Date.now() / 1000) + 3600 });
    assert.equal((await call(setup().app, api("/api/admin/projects", { token: future }))).status, 401);
  });

  test("JWT de outro público (aud) é recusado", async () => {
    const wrongAud = await signJwt({ aud: ["outro-app-aud"] });
    assert.equal((await call(setup().app, api("/api/admin/projects", { token: wrongAud }))).status, 401);
  });

  test("JWT de outro emissor (iss) é recusado", async () => {
    const wrongIss = await signJwt({ iss: "https://outra-equipe.cloudflareaccess.com" });
    assert.equal((await call(setup().app, api("/api/admin/projects", { token: wrongIss }))).status, 401);
  });

  test("JWT com alg 'none' ou HS256 é recusado", async () => {
    const payload = enc({ iss: TEAM, aud: [AUD], email: ALLOWED, exp: Math.floor(Date.now() / 1000) + 300 });
    const noneTok = `${enc({ alg: "none", kid: "kid-1" })}.${payload}.`;
    assert.equal((await call(setup().app, api("/api/admin/projects", { token: noneTok }))).status, 401);
    const hsTok = `${enc({ alg: "HS256", kid: "kid-1" })}.${payload}.AAAA`;
    assert.equal((await call(setup().app, api("/api/admin/projects", { token: hsTok }))).status, 401);
  });

  test("token malformado (não é JWT) é recusado sem vazar detalhes", async () => {
    const res = await call(setup().app, api("/api/admin/projects", { token: "isto-nao-e-jwt" }));
    assert.equal(res.status, 401);
    assert.doesNotMatch(res.text, /stack|at |Error/);
  });

  test("e-mail válido mas fora da lista ADMIN_EMAILS responde 403", async () => {
    const token = await signJwt({ email: "intruso@example.test" });
    const res = await call(setup().app, api("/api/admin/projects", { token }));
    assert.equal(res.status, 403);
    assert.equal(res.data.code, "FORBIDDEN");
  });

  test("ADMIN_EMAILS vazio falha fechado (503)", async () => {
    const token = await signJwt({});
    assert.equal((await call(setup({ ADMIN_EMAILS: "" }).app, api("/api/admin/projects", { token }))).status, 503);
  });

  test("JWT válido de admin autorizado lista projetos", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, api("/api/admin/projects", { token }));
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.projects, []);
  });

  test("DEV_ADMIN_EMAIL em host que não é localhost é ignorado (JWT continua obrigatório)", async () => {
    const res = await call(setup({ DEV_ADMIN_EMAIL: ALLOWED }).app, api("/api/admin/projects", { host: "admin.example.test" }));
    assert.equal(res.status, 401);
  });

  test("caminho fora de /api/admin não é atendido pela API", async () => {
    assert.equal((await call(setup().app, api("/api/outra-coisa"))).status, 404);
  });
});

describe("upload de mídia", () => {
  test("tipo de conteúdo não multipart é recusado (415)", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, api("/api/admin/media", { method: "POST", token, headers: { "content-type": "application/json" }, body: "{}" }));
    assert.equal(res.status, 415);
  });

  test("SVG com extensão .png é recusado pelo conteúdo (415)", async () => {
    const token = await signJwt({});
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const { app, media } = setup();
    const res = await call(app, api("/api/admin/media", { method: "POST", token, body: upload(svg, "logo.png") }));
    assert.equal(res.status, 415);
    assert.equal(media.objects.size, 0);
  });

  test("texto HTML disfarçado de imagem (Content-Type image/png) é recusado", async () => {
    const token = await signJwt({});
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    assert.equal((await call(setup().app, api("/api/admin/media", { method: "POST", token, body: upload(html, "x.png") }))).status, 415);
  });

  test("arquivo vazio é recusado (422)", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, api("/api/admin/media", { method: "POST", token, body: upload(new Uint8Array(0), "vazio.png") }));
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.coverFile);
  });

  test("arquivo acima de 12 MB é recusado (413)", async () => {
    const token = await signJwt({});
    const big = new Uint8Array(12 * 1024 * 1024 + 1);
    big.set(PNG_BYTES, 0);
    const { app, media } = setup();
    const res = await call(app, api("/api/admin/media", { method: "POST", token, body: upload(big, "grande.png") }));
    assert.equal(res.status, 413);
    assert.equal(media.objects.size, 0);
  });

  test("nome malicioso não aparece na chave gravada (path traversal, HTML, null byte)", async () => {
    const token = await signJwt({});
    const { app, media, db } = setup();
    const names = ["../../etc/passwd.png", "<script>alert(1)</script>.png", "a\u0000b.png", "..%2F..%2Fx.png"];
    for (const name of names) {
      const res = await call(app, api("/api/admin/media", { method: "POST", token, body: upload(PNG_BYTES, name) }));
      assert.equal(res.status, 201, `nome ${JSON.stringify(name)} deveria ser aceito com chave aleatória`);
      assert.match(res.data.asset.url, /^\/api\/admin\/media\/[0-9a-f-]{36}$/);
    }
    for (const key of media.objects.keys()) assert.match(key, /^portfolio\/\d{4}-\d{2}\/[0-9a-f-]{36}$/);
    for (const { original_name: stored } of db.prepare("SELECT original_name FROM assets").all()) {
      assert.match(stored, /^[A-Za-z0-9._-]+$/, stored);
      assert.ok(!stored.includes(".."), stored);
    }
    assert.equal(count(db, "assets"), names.length);
  });

  test("download de mídia com chave inválida ou traversal responde 404", async () => {
    const token = await signJwt({});
    const { app } = setup();
    for (const key of ["..%2F..%2Fsecret", "../config.png", "abc.png", "0123456789abcdef0123456789abcdef.svg", "123e4567-e89b-42d3-a456-426614174000"]) {
      assert.equal((await call(app, api(`/api/admin/media/${key}`, { token }))).status, 404, key);
    }
  });

  test("mídia servida tem CSP sandbox, nosniff e tipo detectado pelo conteúdo", async () => {
    const token = await signJwt({});
    const { app, media } = setup();
    const up = await call(app, api("/api/admin/media", { method: "POST", token, body: upload(PNG_BYTES, "a.png") }));
    assert.equal(up.status, 201);
    const get = await app(api(up.data.asset.url, { token }));
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("content-type"), "image/png");
    assert.match(get.headers.get("content-security-policy"), /sandbox/);
    assert.equal(get.headers.get("x-content-type-options"), "nosniff");
    assert.equal(media.objects.size, 1);
  });
});

describe("slug e identificador de projeto", () => {
  test("segundo projeto com o mesmo slug é recusado (409) com erro no campo slug", async () => {
    const token = await signJwt({});
    const { app } = setup();
    const first = await call(app, put("projeto-a", sampleProject({ id: "projeto-a", slug: "mesmo-slug" }), undefined, { token }));
    assert.equal(first.status, 200);
    const second = await call(app, put("projeto-b", sampleProject({ id: "projeto-b", slug: "mesmo-slug" }), undefined, { token }));
    assert.equal(second.status, 409);
    assert.ok(second.data.fields.slug);
  });

  test("slug com ../ é recusado (422)", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, put("projeto-x", sampleProject({ id: "projeto-x", slug: "../admin" }), undefined, { token }));
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.slug);
  });

  test("slug com barra ou maiúsculas é recusado (422)", async () => {
    const token = await signJwt({});
    for (const slug of ["a/b", "Projeto", "a..b", "a%2Fb"]) {
      assert.equal((await call(setup().app, put("projeto-x", sampleProject({ id: "projeto-x", slug }), undefined, { token }))).status, 422, slug);
    }
  });

  test("identificador de URL com ../ codificado não chega ao armazenamento (404)", async () => {
    const token = await signJwt({});
    const { app, db } = setup();
    for (const id of ["..%2Fetc", "%2e%2e%2fetc", "..", "Projeto_Maiusculo", "%E0%A4%A"]) {
      assert.equal((await call(app, api(`/api/admin/projects/${id}`, { token }))).status, 404, id);
    }
    assert.equal(count(db, "projects"), 0);
  });

  test("corpo com id diferente do endereço é recusado (422)", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, put("projeto-x", sampleProject({ id: "outro-id", slug: "projeto-x" }), undefined, { token }));
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.id);
  });
});

describe("conteúdo com HTML/script e URLs perigosas", () => {
  test("cover com javascript:, data: ou http: é recusada", async () => {
    const token = await signJwt({});
    for (const src of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "http://exemplo.test/x.png"]) {
      const res = await call(setup().app, put("p1", sampleProject({ id: "p1", slug: "p1", cover: { src, alt: "x", decorative: false } }), undefined, { token }));
      assert.equal(res.status, 422, src);
      assert.ok(res.data.fields["cover.src"], src);
    }
  });

  test("cover com /api/admin/media/../../ (traversal na URL de mídia) é recusada", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, put("p1", sampleProject({ id: "p1", slug: "p1", cover: { src: "/api/admin/media/../../admin/x", alt: "x", decorative: false } }), undefined, { token }));
    assert.equal(res.status, 422);
    assert.ok(res.data.fields["cover.src"]);
  });

  test("embed com javascript: ou http: é recusado", async () => {
    const token = await signJwt({});
    for (const url of ["javascript:alert(1)", "http://exemplo.test/video"]) {
      const res = await call(setup().app, put("p1", sampleProject({ id: "p1", slug: "p1", blocks: [{ id: "e1", type: "embed", url, title: "v" }] }), undefined, { token }));
      assert.equal(res.status, 422, url);
    }
  });

  test("título com <script> é tratado como texto (o servidor não executa nada; a interface escapa)", async () => {
    const token = await signJwt({});
    const body = sampleProject({ id: "p1", slug: "p1", title: "<script>alert(1)</script>", blocks: [{ id: "p-1", type: "paragraph", text: "<img src=x onerror=alert(1)>" }] });
    const res = await call(setup().app, put("p1", body, undefined, { token }));
    assert.equal(res.status, 200);
    assert.equal(res.data.project.title, "<script>alert(1)</script>");
  });

  test("bloco com tipo desconhecido (ex.: 'script') é recusado", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, put("p1", sampleProject({ id: "p1", slug: "p1", blocks: [{ id: "s-1", type: "script", text: "alert(1)" }] }), undefined, { token }));
    assert.equal(res.status, 422);
  });

  test("texto de parágrafo acima do limite (10.000) é recusado", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, put("p1", sampleProject({ id: "p1", slug: "p1", blocks: [{ id: "p-1", type: "paragraph", text: "x".repeat(10001) }] }), undefined, { token }));
    assert.equal(res.status, 422);
  });
});

describe("fluxo criar → salvar → solicitar publicação", () => {
  test("fluxo completo mantém versões, bloqueia edição com versão antiga e não publica", async () => {
    const token = await signJwt({});
    const { app, db } = setup();
    const id = "projeto-fluxo";

    // 1. criar (sem versão: primeira gravação)
    const created = await call(app, put(id, sampleProject({ id, slug: "projeto-fluxo" }), undefined, { token }));
    assert.equal(created.status, 200);
    assert.equal(created.data.project.version, 1);
    assert.equal(created.data.project.status, "draft");

    // 2. salvar com a versão atual
    const saved = await call(app, put(id, sampleProject({ id, slug: "projeto-fluxo", title: "Novo título" }), 1, { token }));
    assert.equal(saved.status, 200);
    assert.equal(saved.data.project.version, 2);

    // 3. salvar com versão antiga → conflito
    assert.equal((await call(app, put(id, sampleProject({ id, slug: "projeto-fluxo" }), 1, { token }))).status, 409);

    // 4. salvar projeto existente sem versão → 428
    assert.equal((await call(app, put(id, sampleProject({ id, slug: "projeto-fluxo" }), undefined, { token }))).status, 428);

    // 5. solicitar publicação
    const req1 = await call(app, api(`/api/admin/projects/${id}/request-publication`, { method: "POST", token }));
    assert.equal(req1.status, 202);
    assert.equal(req1.data.project.status, "review_requested");
    assert.match(req1.data.message, /Nada foi publicado/);

    // 6. pedir de novo não cria segundo pedido
    const req2 = await call(app, api(`/api/admin/projects/${id}/request-publication`, { method: "POST", token }));
    assert.equal(req2.status, 200);
    assert.equal(count(db, "publication_requests"), 1);

    // 7. nada ficou publicado
    const final = await call(app, api(`/api/admin/projects/${id}`, { token }));
    assert.notEqual(final.data.project.status, "published");
    assert.equal(count(db, "projects", "status = 'published'"), 0);
  });

  test("solicitar publicação de projeto inexistente responde 404", async () => {
    const token = await signJwt({});
    assert.equal((await call(setup().app, api("/api/admin/projects/nao-existe/request-publication", { method: "POST", token }))).status, 404);
  });

  test("formulário de outro site (text/plain, CSRF) não consegue solicitar publicação (403)", async () => {
    const token = await signJwt({});
    const { app, db } = setup();
    await call(app, put("p1", sampleProject({ id: "p1", slug: "p1" }), undefined, { token }));
    const res = await call(app, api("/api/admin/projects/p1/request-publication", { method: "POST", token, origin: "https://evil.example.test", headers: { "content-type": "text/plain" }, body: "x" }));
    assert.equal(res.status, 403);
    assert.equal(count(db, "publication_requests"), 0);
  });

  test("escrita com Origin de outro site é recusada (403)", async () => {
    const token = await signJwt({});
    const res = await call(setup().app, put("p1", sampleProject({ id: "p1", slug: "p1" }), undefined, { token, origin: "https://evil.example.test" }));
    assert.equal(res.status, 403);
    assert.equal(res.data.code, "ORIGIN_NOT_ALLOWED");
  });

  test("escrita sem Origin é recusada (403)", async () => {
    const token = await signJwt({});
    const req = new Request("https://admin.example.test/api/admin/projects/p1", { method: "PUT", headers: { "content-type": "application/json", "cf-access-jwt-assertion": token }, body: JSON.stringify({ project: sampleProject({ id: "p1", slug: "p1" }) }) });
    assert.equal((await call(setup().app, req)).status, 403);
  });

  test("respostas de erro não expõem pilha nem mensagem interna", async () => {
    const token = await signJwt({});
    const { env, app } = setup();
    env.PORTFOLIO_DB.prepare = () => { throw new Error("SQLITE_BUSY secret-internal-detail"); };
    const original = console.error;
    console.error = () => {}; // o log interno é esperado; só a resposta importa aqui
    try {
      const res = await call(app, api("/api/admin/projects/p1", { token }));
      assert.equal(res.status, 500);
      assert.equal(res.data.code, "INTERNAL_ERROR");
      assert.doesNotMatch(res.text, /SQLITE|secret-internal|stack/);
    } finally {
      console.error = original;
    }
  });
});
