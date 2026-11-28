import test from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "../functions/_lib/router.js";
import { createMemoryMedia, createMemoryStore, PNG_BYTES, sampleProject } from "./helpers/fakes.js";

const ORIGIN = "http://localhost:8788";
const env = { ADMIN_DEV_AUTH: "1", ADMIN_EMAILS: "dev@example.com" };

function setup() {
  const store = createMemoryStore();
  const media = createMemoryMedia();
  let tick = 0;
  const now = () => new Date(Date.parse("2026-11-28T05:00:00Z") + (tick += 1000));
  const call = async (method, path, { json, body, headers = {}, origin = ORIGIN, base = ORIGIN, environment = env } = {}) => {
    const init = { method, headers: { ...headers } };
    if (origin && method !== "GET") init.headers.origin = origin;
    if (json !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(json); }
    if (body !== undefined) init.body = body;
    const response = await handleAdminRequest(new Request(base + path, init), environment, { store, media, now });
    const type = response.headers.get("content-type") || "";
    return { response, status: response.status, data: type.includes("json") ? await response.json() : null };
  };
  return { store, media, call };
}

test("sem sessão → 401 em toda rota /api/admin/* (inclusive rotas inexistentes)", async () => {
  const { call } = setup();
  for (const [method, path] of [["GET", "/api/admin/projects"], ["GET", "/api/admin/projects/x"], ["PUT", "/api/admin/projects/x"], ["POST", "/api/admin/media"], ["GET", "/api/admin/nada"]]) {
    const { status, data, response } = await call(method, path, { base: "https://site.example.com", origin: "https://site.example.com", json: method === "GET" ? undefined : {} });
    assert.equal(status, 401, `${method} ${path}`);
    assert.deepEqual(data, { ok: false, code: "UNAUTHORIZED", message: "Acesso administrativo não autenticado." });
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("fluxo: lista vazia → cria → lê → salva → 409 em conflito → slug duplicado", async () => {
  const { call, store } = setup();
  assert.deepEqual((await call("GET", "/api/admin/projects")).data, { ok: true, projects: [] });

  const created = await call("PUT", "/api/admin/projects/project-teste", { json: sampleProject() });
  assert.equal(created.status, 201);
  assert.equal(created.data.ok, true);
  assert.equal(created.data.project.version, 1);
  assert.equal(created.data.project.status, "draft");

  const got = await call("GET", "/api/admin/projects/project-teste");
  assert.equal(got.data.project.title, "Projeto teste");
  assert.equal((await call("GET", "/api/admin/projects")).data.projects.length, 1);

  const saved = await call("PUT", "/api/admin/projects/project-teste", { json: { ...got.data.project, title: "Novo título" } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.project.version, 2);
  assert.notEqual(saved.data.project.updatedAt, got.data.project.updatedAt);

  // Outra aba ainda com a versão 1 → conflito, nada é sobrescrito.
  const stale = await call("PUT", "/api/admin/projects/project-teste", { json: { ...got.data.project, title: "Sobrescrita" } });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.code, "CONFLICT");
  assert.equal(store.projects.get("project-teste").title, "Novo título");

  // Também por updatedAt (sem version), como o objeto do ui.js.
  const { version, ...withoutVersion } = got.data.project;
  assert.equal((await call("PUT", "/api/admin/projects/project-teste", { json: withoutVersion })).status, 409);

  const dup = await call("PUT", "/api/admin/projects/outro", { json: sampleProject({ id: "outro" }) });
  assert.equal(dup.status, 422);
  assert.ok(dup.data.fields.slug);

  assert.deepEqual(store.audits.map((a) => a.action), ["project.create", "project.update"]);
  assert.equal(store.audits[0].actor, "dev@example.com");
});

test("validação no servidor devolve VALIDATION_ERROR com fields", async () => {
  const { call, store } = setup();
  const { status, data } = await call("PUT", "/api/admin/projects/project-teste", { json: sampleProject({ title: "", slug: "X Y" }) });
  assert.equal(status, 422);
  assert.equal(data.code, "VALIDATION_ERROR");
  assert.ok(data.fields.title && data.fields.slug);
  assert.equal(store.projects.size, 0);
});

test("CSRF, Content-Type e tamanho", async () => {
  const { call } = setup();
  assert.equal((await call("PUT", "/api/admin/projects/p1", { json: sampleProject({ id: "p1" }), origin: null })).status, 403);
  assert.equal((await call("PUT", "/api/admin/projects/p1", { json: sampleProject({ id: "p1" }), origin: "https://evil.example.com" })).status, 403);
  const form = await call("PUT", "/api/admin/projects/p1", { body: "title=x", headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(form.status, 415);
  const big = await call("PUT", "/api/admin/projects/p1", { json: sampleProject({ id: "p1", summary: "x".repeat(600 * 1024) }) });
  assert.equal(big.status, 413);
  const badId = await call("GET", "/api/admin/projects/..%2F..%2Fetc");
  assert.equal(badId.status, 404);
  const method = await call("DELETE", "/api/admin/projects/p1", { json: {} });
  assert.equal(method.status, 405);
  assert.equal(method.response.headers.get("allow"), "GET, PUT");
});

test("pedido de publicação: grava review_requested e não publica", async () => {
  const { call, store } = setup();
  assert.equal((await call("POST", "/api/admin/projects/project-teste/publication-requests", { json: {} })).status, 404);
  await call("PUT", "/api/admin/projects/project-teste", { json: sampleProject() });

  const first = await call("POST", "/api/admin/projects/project-teste/publication-requests", { json: {} });
  assert.equal(first.status, 201);
  assert.equal(first.data.ok, true);
  assert.match(first.data.message, /Nada foi publicado/);
  assert.equal(store.requests.length, 1);
  assert.equal(store.requests[0].status, "review_requested");
  assert.equal(store.projects.get("project-teste").status, "review_requested");
  assert.equal(store.projects.get("project-teste").version, 1, "pedido não altera a versão do rascunho");

  const again = await call("POST", "/api/admin/projects/project-teste/publication-requests", { json: {} });
  assert.equal(again.status, 200);
  assert.equal(store.requests.length, 1, "pedido repetido é idempotente");

  // Editar depois do pedido volta para rascunho (o ui.js ainda tem a versão 1).
  const edited = await call("PUT", "/api/admin/projects/project-teste", { json: { ...sampleProject(), version: 1, title: "Ajuste" } });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.project.status, "draft");
  assert.ok(![...store.projects.values()].some((p) => p.status === "published"));
});

function multipart(bytes, name = "imagem.png", type = "image/png") {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  return form;
}

test("upload de mídia: PNG aceito e servido com tipo correto e nosniff", async () => {
  const { call, media } = setup();
  const up = await call("POST", "/api/admin/media", { body: multipart(PNG_BYTES) });
  assert.equal(up.status, 201);
  assert.equal(up.data.ok, true);
  assert.match(up.data.media.url, /^\/api\/admin\/media\/[a-f0-9]{32}\.png$/);
  assert.equal(media.objects.size, 1);

  const got = await call("GET", up.data.media.url);
  assert.equal(got.status, 200);
  assert.equal(got.response.headers.get("content-type"), "image/png");
  assert.equal(got.response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await got.response.arrayBuffer()), PNG_BYTES);

  assert.equal((await call("GET", "/api/admin/media/ffffffffffffffffffffffffffffffff.png")).status, 404);
  assert.equal((await call("GET", "/api/admin/media/..%2Fsegredo")).status, 404);
});

test("upload de mídia: SVG, tipo falsificado, vazio e >12 MB são recusados", async () => {
  const { call, media } = setup();
  const svg = await call("POST", "/api/admin/media", { body: multipart(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), "x.svg", "image/svg+xml") });
  assert.equal(svg.status, 415);
  const fake = await call("POST", "/api/admin/media", { body: multipart(new TextEncoder().encode("<html>não é png</html>"), "x.png", "image/png") });
  assert.equal(fake.status, 415);
  const empty = await call("POST", "/api/admin/media", { body: multipart(new Uint8Array(0)) });
  assert.equal(empty.status, 422);
  const huge = new Uint8Array(12 * 1024 * 1024 + 1);
  huge.set(PNG_BYTES);
  const big = await call("POST", "/api/admin/media", { body: multipart(huge) });
  assert.equal(big.status, 413);
  const json = await call("POST", "/api/admin/media", { json: {} });
  assert.equal(json.status, 415);
  assert.equal(media.objects.size, 0);
});
