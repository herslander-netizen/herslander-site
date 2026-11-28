// Cloudflare Pages Function: atende /api/admin e tudo abaixo. A lógica fica em functions/_lib/.
import { oauth, githubAdmin } from "../../_lib/github-auth.js";
import { createD1Media, IMAGE_MAX } from "../../_lib/media-d1.js";
import { handleAdminRequest } from "../../_lib/router.js";
import { createD1Store, createR2Media } from "../../_lib/store-d1.js";
import { toErrorResponse, HttpError } from "../../_lib/http.js";

export async function onRequest({ request, env }) {
  const github = env.ADMIN_AUTH_MODE === "github";
  if (github && new URL(request.url).pathname.startsWith("/api/admin/auth/")) return oauth(request, env);
  if (github) {
    try {
      const identity = await githubAdmin(request, env);
      return handleAdminRequest(request, env, {
        store: createD1Store(env.DB), media: createD1Media(env.DB), authenticate: async () => identity,
        maxMedia: IMAGE_MAX, acceptedMedia: new Set(["image/jpeg", "image/webp"]),
      });
    } catch (error) { return toErrorResponse(error); }
  }
  if (env.ADMIN_DEV_AUTH !== "1" || !["localhost","127.0.0.1","[::1]"].includes(new URL(request.url).hostname)) {
    return toErrorResponse(new HttpError(503, "AUTH_NOT_CONFIGURED", "O login do painel ainda não foi configurado."));
  }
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
