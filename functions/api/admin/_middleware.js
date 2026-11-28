// Toda rota em /api/admin/* passa por aqui: identidade verificada no servidor antes de qualquer handler.
import { requireAdmin } from "../../_lib/auth.js";
import { toErrorResponse } from "../../_lib/http.js";

export async function onRequest(context) {
  try {
    context.data.admin = await requireAdmin(context.request, context.env);
  } catch (error) {
    return toErrorResponse(error);
  }
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-robots-tag", "noindex, nofollow");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
