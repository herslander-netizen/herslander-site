import { HttpError, json, readJson, toErrorResponse } from "../../../_lib/http.js";
import { PROJECT_ID } from "../../../_lib/projects.js";
import { getProject, saveDraft } from "../../../_lib/repository.js";

function projectId(context) {
  const id = String(context.params.id || "");
  if (!PROJECT_ID.test(id)) throw new HttpError(404, "NOT_FOUND", "Projeto não encontrado.");
  return id;
}

export async function onRequestGet(context) {
  try {
    return json({ ok: true, project: await getProject(context.env.PORTFOLIO_DB, projectId(context)) });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** PUT /api/admin/projects/:id — salva rascunho (cria se não existir). Corpo: { project, version? }. */
export async function onRequestPut(context) {
  try {
    const id = projectId(context);
    const body = await readJson(context.request);
    if (body.project && body.project.id !== undefined && body.project.id !== id) {
      throw new HttpError(422, "VALIDATION_ERROR", "Revise os campos indicados.", { id: "O identificador do projeto não corresponde ao endereço." });
    }
    const version = body.version === undefined || body.version === null ? undefined : Number(body.version);
    const project = await saveDraft(context.env.PORTFOLIO_DB, id, body.project, version, context.data.admin.email);
    return json({ ok: true, project, message: "Rascunho salvo." });
  } catch (error) {
    return toErrorResponse(error);
  }
}
