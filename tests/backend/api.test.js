// Fluxo de ponta a ponta pelas rotas reais (middleware + handlers), com D1 em SQLite e R2 em memória.
import test from "node:test";
import assert from "node:assert/strict";
import * as apiGuard from "../../functions/api/admin/_middleware.js";
import * as pageGuard from "../../functions/admin/_middleware.js";
import * as projectsIndex from "../../functions/api/admin/projects/index.js";
import * as projectById from "../../functions/api/admin/projects/[id].js";
import * as requestPub from "../../functions/api/admin/projects/[id]/request-publication.js";
import * as mediaIndex from "../../functions/api/admin/media/index.js";
import * as mediaById from "../../functions/api/admin/media/[id].js";
import * as session from "../../functions/api/admin/session.js";
import { clearJwksCache } from "../../functions/_lib/access-jwt.js";
import { createAccessIssuer, createD1, createR2 } from "./helpers/fakes.js";

const ORIGIN = "https://herslander.com";
const issuer = await createAccessIssuer();
globalThis.fetch = issuer.fetchImpl; // o middleware busca o JWKS com o fetch global

const routes = [
  [/^\/api\/admin\/session$/, session, {}],
  [/^\/api\/admin\/projects$/, projectsIndex, {}],
  [/^\/api\/admin\/projects\/([^/]+)\/request-publication$/, requestPub, { id: 1 }],
  [/^\/api\/admin\/projects\/([^/]+)$/, projectById, { id: 1 }],
  [/^\/api\/admin\/media$/, mediaIndex, {}],
  [/^\/api\/admin\/media\/([^/]+)$/, mediaById, { id: 1 }],
];

function app(env) {
  return async (request) => {
    const { pathname } = new URL(request.url);
    const data = {};
    if (pathname.startsWith("/admin")) {
      return pageGuard.onRequest({ request, env, data, params: {}, next: async () => new Response("<h1>painel</h1>", { headers: { "content-type": "text/html" } }) });
    }
    for (const [pattern, mod, names] of routes) {
      const match = pathname.match(pattern);
      if (!match) continue;
      const params = Object.fromEntries(Object.entries(names).map(([name, index]) => [name, decodeURIComponent(match[index])]));
      const method = request.method[0] + request.method.slice(1).toLowerCase();
      const handler = mod[`onRequest${method}`];
      const next = async () => (handler ? handler({ request, env, data, params }) : new Response(null, { status: 405 }));
      return apiGuard.onRequest({ request, env, data, params, next });
    }
    return new Response("not found", { status: 404 });
  };
}

async function setup() {
  clearJwksCache();
  const env = { ADMIN_EMAILS: "admin@example.com", ACCESS_TEAM_DOMAIN: issuer.teamDomain, ACCESS_AUD: issuer.aud, PORTFOLIO_DB: createD1(), PORTFOLIO_MEDIA: createR2() };
  const token = await issuer.sign();
  const call = app(env);
  const send = async (method, path, body, { auth = true, form } = {}) => {
    const headers = { accept: "application/json" };
    if (auth) headers["cf-access-jwt-assertion"] = token;
    if (method !== "GET") headers.origin = ORIGIN;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { payload = JSON.stringify(body); headers["content-type"] = "application/json"; }
    const response = await call(new Request(`${ORIGIN}${path}`, { method, headers, body: payload }));
    const type = response.headers.get("content-type") || "";
    return { status: response.status, headers: response.headers, body: type.includes("json") ? await response.json() : await response.arrayBuffer() };
  };
  return { env, send };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const draft = (extra = {}) => ({ schemaVersion: 1, id: "project-abc", slug: "novo-projeto", status: "draft", title: "Novo projeto", summary: "", year: 2026, tags: ["Marca"], cover: { src: "", alt: "", decorative: false }, blocks: [], ...extra });

test("sem login: API responde 401 e a página do painel não é entregue", async () => {
  const { send } = await setup();
  const api = await send("GET", "/api/admin/projects", undefined, { auth: false });
  assert.equal(api.status, 401);
  assert.equal(api.body.code, "UNAUTHORIZED");
  const page = await send("GET", "/admin/", undefined, { auth: false });
  assert.equal(page.status, 401);
  assert.doesNotMatch(new TextDecoder().decode(page.body), /painel<\/h1>/);
});

test("com login: página do painel sai com cabeçalhos de segurança", async () => {
  const { send } = await setup();
  const page = await send("GET", "/admin/");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal((await send("GET", "/api/admin/session")).body.email, "admin@example.com");
});

test("fluxo completo: criar, listar, editar, enviar imagem, solicitar publicação", async () => {
  const { env, send } = await setup();

  const created = await send("PUT", "/api/admin/projects/project-abc", { project: draft() });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.project.version, 1);
  assert.equal(created.body.project.status, "draft");

  const list = await send("GET", "/api/admin/projects");
  assert.deepEqual(list.body.projects.map((p) => p.id), ["project-abc"]);

  // Pedir publicação de rascunho incompleto é recusado com erros por campo.
  const early = await send("POST", "/api/admin/projects/project-abc/request-publication");
  assert.equal(early.status, 422);
  assert.ok(early.body.fields.summary && early.body.fields["cover.src"] && early.body.fields.blocks);

  const form = new FormData();
  form.append("file", new File([PNG], "capa final.png", { type: "image/png" }));
  form.append("altText", "Capa");
  const upload = await send("POST", "/api/admin/media", undefined, { form });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  assert.match(upload.body.asset.url, /^\/api\/admin\/media\/[0-9a-f-]{36}$/);
  assert.equal(env.PORTFOLIO_MEDIA.objects.size, 1);

  const media = await send("GET", upload.body.asset.url);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(media.body), PNG);
  assert.equal((await send("GET", upload.body.asset.url, undefined, { auth: false })).status, 401);

  const complete = draft({ summary: "Resumo", cover: { src: upload.body.asset.url, alt: "Capa do projeto" }, blocks: [{ id: "p-1", type: "paragraph", text: "Texto" }] });
  const updated = await send("PUT", "/api/admin/projects/project-abc", { project: complete, version: 1 });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.project.version, 2);
  assert.equal(updated.body.project.cover.src, upload.body.asset.url);

  const stale = await send("PUT", "/api/admin/projects/project-abc", { project: complete, version: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "CONFLICT");

  const requested = await send("POST", "/api/admin/projects/project-abc/request-publication");
  assert.equal(requested.status, 202, JSON.stringify(requested.body));
  assert.equal(requested.body.project.status, "review_requested");
  assert.match(requested.body.message, /Nada foi publicado/);
  const queue = env.PORTFOLIO_DB.raw.prepare("SELECT project_id, project_version, requested_by, state FROM publication_requests").all();
  assert.deepEqual(queue.map((r) => ({ ...r })), [{ project_id: "project-abc", project_version: 2, requested_by: "admin@example.com", state: "pending" }]);
  assert.equal(env.PORTFOLIO_DB.raw.prepare("SELECT COUNT(*) AS n FROM projects WHERE status = 'published'").get().n, 0);

  // Editar depois do pedido volta para rascunho e supera o pedido.
  const again = await send("PUT", "/api/admin/projects/project-abc", { project: { ...complete, title: "Novo título" }, version: 2 });
  assert.equal(again.body.project.status, "draft");
  assert.equal(env.PORTFOLIO_DB.raw.prepare("SELECT state FROM publication_requests").get().state, "superseded");
  assert.equal(env.PORTFOLIO_DB.raw.prepare("SELECT COUNT(*) AS n FROM project_revisions WHERE project_id = 'project-abc'").get().n, 3);
});

test("slug repetido e status vindo do cliente são tratados", async () => {
  const { send } = await setup();
  await send("PUT", "/api/admin/projects/project-a", { project: draft({ id: "project-a" }) });
  const duplicate = await send("PUT", "/api/admin/projects/project-b", { project: draft({ id: "project-b", status: "published" }) });
  assert.equal(duplicate.status, 409);
  assert.ok(duplicate.body.fields.slug);
  const other = await send("PUT", "/api/admin/projects/project-b", { project: draft({ id: "project-b", slug: "outro", status: "published" }) });
  assert.equal(other.body.project.status, "draft");
});

test("upload recusa SVG e mutação de outra origem", async () => {
  const { send, env } = await setup();
  const form = new FormData();
  form.append("file", new File(["<svg/>"], "x.svg", { type: "image/svg+xml" }));
  const svg = await send("POST", "/api/admin/media", undefined, { form });
  assert.equal(svg.status, 415);
  assert.equal(env.PORTFOLIO_MEDIA.objects.size, 0);

  const token = await issuer.sign();
  const evil = await app(env)(new Request(`${ORIGIN}/api/admin/projects/p-1`, {
    method: "PUT", headers: { "cf-access-jwt-assertion": token, origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify({ project: draft() }),
  }));
  assert.equal(evil.status, 403);
});

test("id inválido na rota não chega ao banco", async () => {
  const { send } = await setup();
  assert.equal((await send("GET", "/api/admin/projects/..%2F..%2Fetc")).status, 404);
  assert.equal((await send("GET", "/api/admin/media/nao-e-uuid")).status, 404);
});

test("sem banco configurado: 503 claro, sem vazar detalhes", async () => {
  const { env, send } = await setup();
  delete env.PORTFOLIO_DB;
  const result = await send("GET", "/api/admin/projects");
  assert.equal(result.status, 503);
  assert.equal(result.body.code, "STORAGE_NOT_CONFIGURED");
});
