import test from "node:test";
import assert from "node:assert/strict";
import { isSafeMediaUrl, validateProject } from "../functions/_lib/validation.js";
import { MEDIA_KEY_RE, randomMediaKey, sniffImageType } from "../functions/_lib/media.js";
import { PNG_BYTES, sampleProject } from "./helpers/fakes.js";

test("projeto válido é normalizado (campos de servidor descartados)", () => {
  const result = validateProject({ ...sampleProject(), status: "published", version: 9, extra: "x" }, { id: "project-teste" });
  assert.equal(result.ok, true);
  assert.equal(result.project.status, undefined);
  assert.equal(result.project.extra, undefined);
  assert.equal(result.project.title, "Projeto teste");
});

test("mesmas chaves de erro do validateProject do ui.js", () => {
  const result = validateProject(sampleProject({
    title: "  ", slug: "Slug Inválido", summary: "", year: 1999,
    cover: { src: "", alt: "", decorative: false },
    blocks: [
      { id: "i1", type: "image", src: "/assets/a.webp", alt: "" },
      { id: "g1", type: "gallery", images: [{ src: "/assets/b.webp", alt: "ok" }, { src: "/assets/c.webp", alt: "" }] },
    ],
  }));
  assert.equal(result.ok, false);
  assert.deepEqual(Object.keys(result.fields).sort(), ["blocks.0.alt", "blocks.1.images.1.alt", "cover.alt", "cover.src", "slug", "summary", "title", "year"].sort());
});

test("imagem decorativa dispensa descrição", () => {
  const result = validateProject(sampleProject({ cover: { src: "/assets/x.webp", alt: "", decorative: true } }));
  assert.equal(result.ok, true);
});

test("URLs perigosas e limites são recusados", () => {
  for (const url of ["javascript:alert(1)", "data:image/png;base64,AA", "http://inseguro.example.com/a.png", "//evil.example.com/x", "/api/admin/media/x\" onerror=1"]) {
    assert.equal(isSafeMediaUrl(url), false, url);
  }
  assert.equal(validateProject(sampleProject({ summary: "x".repeat(301) })).ok, false);
  assert.equal(validateProject(sampleProject({ blocks: [{ id: "e1", type: "embed", url: "javascript:alert(1)" }] })).fields["blocks.0.url"] !== undefined, true);
  assert.equal(validateProject(sampleProject({ blocks: [{ id: "s1", type: "script" }] })).ok, false);
  assert.equal(validateProject(sampleProject({ id: "outro" }), { id: "project-teste" }).fields.id !== undefined, true);
});

test("magic bytes: PNG, JPEG, WebP, AVIF aceitos; SVG/GIF/texto recusados", () => {
  assert.equal(sniffImageType(PNG_BYTES), "image/png");
  assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])), "image/jpeg");
  assert.equal(sniffImageType(new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBPVP8 ")), "image/webp");
  assert.equal(sniffImageType(new Uint8Array([0, 0, 0, 0x1c, ...new TextEncoder().encode("ftypavif"), 0, 0, 0, 0, ...new TextEncoder().encode("avifmif1miaf")])), "image/avif");
  assert.equal(sniffImageType(new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypmp42"), 0, 0, 0, 0, ...new TextEncoder().encode("isommp42")])), null);
  assert.equal(sniffImageType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
  assert.equal(sniffImageType(new TextEncoder().encode("GIF89a\x01\x00\x01\x00\x00\x00")), null);
});

test("chave de mídia aleatória e no formato esperado", () => {
  const a = randomMediaKey("image/png");
  const b = randomMediaKey("image/png");
  assert.match(a, MEDIA_KEY_RE);
  assert.notEqual(a, b);
  assert.ok(a.endsWith(".png"));
});

test("URL de mídia com traversal ou chave fora do formato é recusada", () => {
  for (const url of [
    "/api/admin/media/../../admin/x",
    "/api/admin/media/..%2F..%2Fadmin%2Fx",
    "/api/admin/media/0123456789abcdef0123456789abcdef.png/../x",
    "/api/admin/media/0123456789abcdef0123456789abcdef.svg",
    "/api/admin/media/",
    "/assets/../admin/x",
    "/assets/a/../../admin",
    "../assets/./x.webp",
    "/assets/%2e%2e/x",
    "/assets/x.webp?y=1#a",
    "/assets/x.webp?a?b",
    "/assets/",
  ]) {
    assert.equal(isSafeMediaUrl(url), false, url);
  }
  for (const url of [
    "/api/admin/media/0123456789abcdef0123456789abcdef.png",
    "/assets/projetos/capa-1.webp",
    "../assets/x.webp",
    "/assets/img/icon-herslander-192.png?v=20261116",
    "https://cdn.example.com/a.png?w=800",
  ]) {
    assert.equal(isSafeMediaUrl(url), true, url);
  }
  const result = validateProject(sampleProject({ cover: { src: "/api/admin/media/../../admin/x", alt: "Capa" } }));
  assert.equal(result.ok, false);
  assert.ok(result.fields["cover.src"]);
});
