import { HttpError, toErrorResponse } from "../../../_lib/http.js";
import { MEDIA_ID } from "../../../_lib/media.js";
import { findAsset } from "../../../_lib/repository.js";

/** GET /api/admin/media/:id — entrega a imagem só para administradores (middleware). */
export async function onRequestGet(context) {
  try {
    const id = String(context.params.id || "");
    if (!MEDIA_ID.test(id)) throw new HttpError(404, "NOT_FOUND", "Imagem não encontrada.");
    const row = await findAsset(context.env.PORTFOLIO_DB, id);
    const object = row && context.env.PORTFOLIO_MEDIA ? await context.env.PORTFOLIO_MEDIA.get(row.storage_key) : null;
    if (!object) throw new HttpError(404, "NOT_FOUND", "Imagem não encontrada.");
    return new Response(object.body, {
      headers: {
        "content-type": row.mime_type,
        "cache-control": "private, max-age=3600",
        "content-disposition": "inline",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        etag: object.httpEtag,
      },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
