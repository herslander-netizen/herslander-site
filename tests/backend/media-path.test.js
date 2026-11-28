// Regressão (achado do QA no outro branch): caminhos de mídia não podem escapar do prefixo.
import test from "node:test";
import assert from "node:assert/strict";
import { isSafeMediaSrc, validateProject } from "../../functions/_lib/projects.js";

const UUID = "123e4567-e89b-42d3-a456-426614174000";
const hostile = [
  "/api/admin/media/../../admin/x",
  `/api/admin/media/${UUID}/../../admin/x`,
  "/api/admin/media/%2e%2e/%2e%2e/admin/x",
  `/api/admin/media/${UUID}%2f..%2fx`,
  "/api/admin/media/..\\..\\admin\\x",
  `/api/admin/media/${UUID}\\x`,
  "/api/admin/media/",
  "/assets/%2e%2e/admin/index.html",
  "/assets/..\\admin",
  "//evil.example/a.png",
];

test("recusa travessia de caminho e codificações no endereço de mídia", () => {
  for (const src of hostile) assert.equal(isSafeMediaSrc(src), false, src);
  assert.equal(isSafeMediaSrc(`/api/admin/media/${UUID}`), true);
});

test("projeto com capa hostil é recusado com erro no campo cover.src", () => {
  for (const src of hostile) {
    assert.throws(() => validateProject({ title: "P", slug: "p", year: 2026, cover: { src, alt: "x" } }),
      (error) => error.status === 422 && Boolean(error.fields?.["cover.src"]), src);
  }
});
