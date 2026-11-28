import { json, toErrorResponse } from "../../../_lib/http.js";
import { listProjects } from "../../../_lib/repository.js";

export async function onRequestGet(context) {
  try {
    return json({ ok: true, projects: await listProjects(context.env.PORTFOLIO_DB) });
  } catch (error) {
    return toErrorResponse(error);
  }
}
