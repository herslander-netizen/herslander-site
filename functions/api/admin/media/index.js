import { HttpError, json, toErrorResponse } from "../../../_lib/http.js";
import { MAX_MEDIA_BYTES, safeFilename, validateImage } from "../../../_lib/media.js";
import { insertAsset } from "../../../_lib/repository.js";

/** POST /api/admin/media — multipart com `file` (e `altText` opcional). Guarda no R2 privado. */
export async function onRequestPost(context) {
  try {
    const bucket = context.env.PORTFOLIO_MEDIA;
    if (!bucket || !context.env.PORTFOLIO_DB) throw new HttpError(503, "STORAGE_NOT_CONFIGURED", "O armazenamento de imagens não está configurado.");
    const type = context.request.headers.get("content-type") || "";
    if (!type.toLowerCase().startsWith("multipart/form-data")) throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Envie a imagem como multipart/form-data.");
    const declared = Number(context.request.headers.get("content-length") || 0);
    if (declared > MAX_MEDIA_BYTES + 64 * 1024) throw new HttpError(413, "VALIDATION_ERROR", "A imagem deve ter no máximo 12 MB.", { coverFile: "A imagem deve ter no máximo 12 MB." });

    const form = await context.request.formData();
    const file = form.get("file");
    const altText = String(form.get("altText") || "").trim().slice(0, 300);
    const checked = await validateImage(file);

    const id = crypto.randomUUID();
    const name = safeFilename(file.name);
    const storageKey = `portfolio/${new Date().toISOString().slice(0, 7)}/${id}`;
    const admin = context.data.admin;
    await bucket.put(storageKey, await file.arrayBuffer(), {
      httpMetadata: { contentType: checked.type, cacheControl: "private, max-age=3600" },
      customMetadata: { originalName: name },
    });
    try {
      await insertAsset(context.env.PORTFOLIO_DB, {
        id, storageKey, originalName: name, mimeType: checked.type, byteSize: checked.size, altText, createdBy: admin.email, createdAt: new Date().toISOString(),
      });
    } catch (error) {
      await bucket.delete(storageKey); // não deixa objeto órfão
      throw error;
    }
    return json({ ok: true, asset: { id, url: `/api/admin/media/${id}`, mimeType: checked.type, byteSize: checked.size, alt: altText } }, 201);
  } catch (error) {
    return toErrorResponse(error);
  }
}
