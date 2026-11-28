// Cloudflare Pages Function: atende /api/admin e tudo abaixo. A lógica fica em functions/_lib/.
import { handleAdminRequest } from "../../_lib/router.js";
import { createD1Store, createR2Media } from "../../_lib/store-d1.js";
import { toErrorResponse, HttpError } from "../../_lib/http.js";

export async function onRequest({ request, env }) {
  let store;
  let media;
  try {
    store = createD1Store(env.DB);
    media = createR2Media(env.MEDIA);
  } catch (error) {
    console.error("admin_bindings_missing", error instanceof Error ? error.message : "unknown");
    return toErrorResponse(new HttpError(503, "STORAGE_NOT_CONFIGURED", "O armazenamento do painel não está configurado."));
  }
  return handleAdminRequest(request, env, { store, media });
}
