import test from "node:test";
import assert from "node:assert/strict";
import { createKVMedia } from "../functions/_lib/store-d1.js";
test("KV: bytes exatos, metadados e recuperação privada", async () => {
  const data = new Map();
  const kv = {
    async put(key, value, options) { assert.ok(value instanceof ArrayBuffer); data.set(key, { value, metadata: options.metadata }); },
    async getWithMetadata(key, options) { assert.equal(options.type, "arrayBuffer"); return data.get(key) || { value: null, metadata: null }; }
  };
  const media = createKVMedia(kv);
  const bytes = new Uint8Array([0, 255, 128, 0]).subarray(1, 3);
  await media.put("image.png", bytes, { contentType: "image/png", uploadedBy: "admin@example.test" });
  const result = await media.get("image.png");
  assert.deepEqual(new Uint8Array(result.body), bytes);
  assert.equal(result.size, 2);
  assert.equal(result.contentType, "image/png");
  assert.equal(data.get("image.png").metadata.uploadedBy, "admin@example.test");
  assert.equal(await media.get("missing"), null);
  assert.throws(() => createKVMedia(undefined), /Binding KV/);
});
