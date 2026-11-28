import { HttpError } from "./http.js";
export const IMAGE_MAX = 300_000;
export const IMAGE_TOTAL_MAX = 30_000_000;
export function createD1Media(db, totalLimit = IMAGE_TOTAL_MAX) {
  if (!db) throw new Error("D1 binding required");
  return {
    async put(key, bytes, { contentType, uploadedBy }) {
      if (!bytes.length || bytes.length > IMAGE_MAX) throw new HttpError(413,"PAYLOAD_TOO_LARGE","A foto precisa ter até 300 KB.");
      const result = await db.prepare(`INSERT INTO admin_media(media_key, content_type, bytes, size_bytes, actor)
        SELECT ?, ?, ?, ?, ?
        WHERE (SELECT COALESCE(SUM(size_bytes),0) FROM admin_media) + ? <= ?`)
        .bind(key, contentType, bytes, bytes.length, uploadedBy, bytes.length, totalLimit).run();
      if (!result.meta.changes) throw new HttpError(409,"MEDIA_QUOTA","O painel chegou ao limite de imagens do plano inicial.");
    },
    async get(key) {
      const row = await db.prepare("SELECT bytes FROM admin_media WHERE media_key = ?").bind(key).first();
      return row ? { body: new Uint8Array(row.bytes) } : null;
    },
  };
}
