import { HttpError, json, toErrorResponse } from "../../../../_lib/http.js";
import { PROJECT_ID } from "../../../../_lib/projects.js";
import { requestPublication } from "../../../../_lib/repository.js";

/** POST /api/admin/projects/:id/request-publication — entra na fila de revisão; nada é publicado. */
export async function onRequestPost(context) {
  try {
    const id = String(context.params.id || "");
    if (!PROJECT_ID.test(id)) throw new HttpError(404, "NOT_FOUND", "Projeto não encontrado.");
    const { project, alreadyRequested } = await requestPublication(context.env.PORTFOLIO_DB, id, context.data.admin.email);
    const message = alreadyRequested
      ? "Este projeto já está aguardando revisão. Nada foi publicado."
      : "Solicitação registrada para revisão. Nada foi publicado.";
    return json({ ok: true, project, message }, alreadyRequested ? 200 : 202);
  } catch (error) {
    return toErrorResponse(error);
  }
}
