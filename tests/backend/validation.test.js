import test from "node:test";
import assert from "node:assert/strict";
import { isSafeMediaSrc, validateProject } from "../../functions/_lib/projects.js";
import { safeFilename, sniffImageType, validateImage } from "../../functions/_lib/media.js";
import { readJson } from "../../functions/_lib/http.js";

const base = { title: "  Quartier ", slug: "quartier", summary: "Resumo", year: 2026, tags: ["Marca", "Marca", " "], cover: { src: "../assets/work/img/q.webp", alt: "Capa" }, blocks: [] };
const fieldsOf = (fn) => { try { fn(); } catch (error) { return error.fields || {}; } return {}; };

test("rascunho válido é normalizado; status/versão do cliente são ignorados", () => {
  const doc = validateProject({ ...base, status: "published", version: 99 });
  assert.equal(doc.title, "Quartier");
  assert.deepEqual(doc.tags, ["Marca"]);
  assert.equal(doc.status, undefined);
  assert.equal(doc.version, undefined);
});

test("slug e título inválidos voltam com erro por campo", () => {
  assert.deepEqual(Object.keys(fieldsOf(() => validateProject({ ...base, title: "", slug: "../Etc" }))).sort(), ["slug", "title"]);
});

test("publicação exige resumo, capa com descrição e ao menos um bloco", () => {
  const fields = fieldsOf(() => validateProject({ ...base, summary: "", cover: { src: "", alt: "" }, blocks: [] }, { requireComplete: true }));
  assert.ok(fields.summary && fields["cover.src"] && fields["cover.alt"] && fields.blocks);
});

test("imagem decorativa dispensa descrição", () => {
  const doc = validateProject({ ...base, cover: { src: "/api/admin/media/123e4567-e89b-42d3-a456-426614174000", alt: "x", decorative: true }, blocks: [{ type: "paragraph", text: "Oi" }] }, { requireComplete: true });
  assert.equal(doc.cover.alt, "");
});

test("recusa URLs perigosas de mídia e de vídeo", () => {
  for (const src of ["javascript:alert(1)", "data:image/png;base64,AA", "blob:https://x/1", "http://inseguro.example/a.png", "/assets/../admin/x", "https://user:pw@x.example/a.png"]) {
    assert.equal(isSafeMediaSrc(src), false, src);
  }
  assert.equal(isSafeMediaSrc("https://cdn.example/a.webp"), true);
  const fields = fieldsOf(() => validateProject({ ...base, blocks: [{ type: "embed", url: "https://evil.example/video", title: "V" }] }));
  assert.ok(fields["blocks.0.url"]);
});

test("recusa tipo de bloco desconhecido (ex.: HTML cru)", () => {
  assert.ok(fieldsOf(() => validateProject({ ...base, blocks: [{ type: "html", content: "<script>" }] }))["blocks.0"]);
});

test("detecta formato pelos bytes e recusa SVG disfarçado", async () => {
  assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  const svg = new File(["<svg onload=alert(1)>"], "foto.png", { type: "image/png" });
  await assert.rejects(validateImage(svg), (error) => error.status === 415);
  const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], "a.png", { type: "image/png" });
  assert.deepEqual(await validateImage(png), { type: "image/png", size: 9 });
});

test("nome de arquivo não carrega caminho", () => {
  assert.equal(safeFilename("../../Minha capa final.png"), "Minha-capa-final.png");
});

test("JSON: exige content-type e recusa corpo inválido", async () => {
  await assert.rejects(readJson(new Request("https://x.test", { method: "POST", body: "{}" })), (e) => e.status === 415);
  await assert.rejects(readJson(new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: "{" })), (e) => e.status === 400);
});
