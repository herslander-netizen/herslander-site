import { json } from "../../_lib/http.js";

/** GET /api/admin/session — quem está conectado (o middleware já verificou). */
export function onRequestGet(context) {
  return json({ ok: true, email: context.data.admin.email });
}
