// Toda a lógica da API /api/admin/*, independente da Cloudflare: recebe Request + env + deps
// (store, media, fetchImpl, now) e devolve Response. Testada com fakes em memória (node --test).
import { HttpError, json, readJson, toErrorResponse, SECURITY_HEADERS } from "./http.js";
import { requireAdmin } from "./auth.js";
import { PROJECT_ID_RE, validateProject } from "./validation.js";
import { MAX_MEDIA_BYTES, MEDIA_KEY_RE, randomMediaKey, sniffImageType, typeForKey } from "./media.js";

const PREFIX = "/api/admin";
async function readMultipart(request, maxBytes) {
  if (!request.body) throw new HttpError(400, "INVALID_MULTIPART", "Arquivo não recebido.");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) {
        void reader.cancel().catch(() => {});
        throw new HttpError(413, "PAYLOAD_TOO_LARGE", "A imagem excede o limite permitido.");
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally { reader.releaseLock(); }
  return new Response(bytes.subarray(0, offset), { headers: { "content-type": request.headers.get("content-type") } }).formData();
}

const notFound = (message = "Recurso não encontrado.") => new HttpError(404, "NOT_FOUND", message);
const methodNotAllowed = (allow) => new HttpError(405, "METHOD_NOT_ALLOWED", "Método não permitido.", undefined, { allow });
const validationError = (fields) => new HttpError(422, "VALIDATION_ERROR", "Revise os campos indicados.", fields);
const conflict = (message = "O projeto foi alterado em outro lugar. Recarregue antes de continuar.") => new HttpError(409, "CONFLICT", message);
const slugTaken = () => validationError({ slug: "Já existe outro projeto com este endereço (slug)." });

function projectId(raw) {
  let id;
  try { id = decodeURIComponent(raw); } catch { throw notFound("Projeto não encontrado."); }
  if (!PROJECT_ID_RE.test(id)) throw notFound("Projeto não encontrado.");
  return id;
}

function audit(deps, actor, action, targetType, targetId, details) {
  return { id: crypto.randomUUID(), at: deps.now().toISOString(), actor, action, targetType, targetId, details };
}

async function saveDraft(request, deps, id, actor) {
  const body = await readJson(request);
  const checked = validateProject(body, { id });
  if (!checked.ok) throw validationError(checked.fields);

  const { store } = deps;
  const now = deps.now().toISOString();
  const current = await store.getProject(id);

  if (!current) {
    const project = { ...checked.project, id, status: "draft", version: 1, createdAt: now, updatedAt: now };
    const result = await store.insertProject(project, audit(deps, actor, "project.create", "project", id, { version: 1 }));
    if (!result.ok) throw result.reason === "slug_taken" ? slugTaken() : conflict();
    return json({ ok: true, project, message: "Rascunho salvo." }, 201);
  }

  // Concorrência otimista: o cliente devolve a versão (ou o updatedAt) que carregou.
  const hasVersion = Number.isInteger(body.version);
  if (!hasVersion && typeof body.updatedAt !== "string") {
    throw new HttpError(428, "PRECONDITION_REQUIRED", "Recarregue o projeto antes de salvar.");
  }
  if (hasVersion ? body.version !== current.version : body.updatedAt !== current.updatedAt) throw conflict();

  // Editar um rascunho em revisão o devolve para rascunho; publicado continua publicado (publicação é fora do painel).
  const status = current.status === "published" ? "published" : "draft";
  const project = { ...checked.project, id, status, version: current.version + 1, createdAt: current.createdAt, updatedAt: now };
  const result = await store.updateProject(project, current.version, audit(deps, actor, "project.update", "project", id, { version: project.version }));
  if (!result.ok) throw result.reason === "slug_taken" ? slugTaken() : conflict();
  return json({ ok: true, project, message: "Rascunho salvo." });
}

async function requestPublication(request, deps, id, actor) {
  await readJson(request, 4 * 1024); // corpo ignorado; exige JSON para fechar CSRF via formulário
  const { store } = deps;
  const current = await store.getProject(id);
  if (!current) throw notFound("Salve o rascunho antes de solicitar a publicação.");
  const checked = validateProject(current, { id });
  if (!checked.ok) throw validationError(checked.fields);

  const existing = await store.findOpenPublicationRequest(id, current.version);
  const project = { ...current, status: current.status === "published" ? "published" : "review_requested" };
  if (existing) {
    return json({ ok: true, project, request: { id: existing.id, status: existing.status }, message: "Este projeto já está aguardando revisão. Nada foi publicado." });
  }
  const now = deps.now().toISOString();
  const pubRequest = { id: crypto.randomUUID(), projectId: id, projectVersion: current.version, status: "review_requested", snapshot: current, requestedBy: actor, createdAt: now };
  const result = await store.createPublicationRequest(pubRequest, audit(deps, actor, "publication.request", "project", id, { requestId: pubRequest.id, version: current.version }));
  if (!result.ok) throw conflict();
  return json({ ok: true, project, request: { id: pubRequest.id, status: pubRequest.status }, message: "Solicitação registrada para revisão. Nada foi publicado." }, 201);
}

async function uploadMedia(request, deps, actor) {
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("multipart/form-data")) throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Envie a imagem como multipart/form-data.");
  const maxBytes = deps.maxMedia ?? MAX_MEDIA_BYTES;
  const maxMultipart = maxBytes + 16 * 1024;
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxMultipart) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "A imagem excede o limite permitido.");

  let form;
  try { form = await readMultipart(request, maxMultipart); } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, "INVALID_MULTIPART", "Não foi possível ler o arquivo enviado."); }
  const file = form.get("file");
  if (!file || typeof file === "string") throw validationError({ file: "Selecione uma imagem." });
  if (file.size <= 0) throw validationError({ file: "O arquivo está vazio." });
  if (file.size > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "A imagem excede o limite permitido.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type || (deps.acceptedMedia && !deps.acceptedMedia.has(type))) throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "O formato desta imagem não é aceito.");

  const key = randomMediaKey(type);
  await deps.media.put(key, bytes, { contentType: type, uploadedBy: actor });
  await deps.store.appendAudit(audit(deps, actor, "media.upload", "media", key, { contentType: type, size: bytes.byteLength }));
  return json({ ok: true, media: { key, url: `${PREFIX}/media/${key}`, contentType: type, size: bytes.byteLength } }, 201);
}

async function serveMedia(deps, rawKey) {
  const key = String(rawKey || "");
  if (!MEDIA_KEY_RE.test(key)) throw notFound("Imagem não encontrada.");
  const object = await deps.media.get(key);
  if (!object) throw notFound("Imagem não encontrada.");
  return new Response(object.body, {
    status: 200,
    headers: {
      ...SECURITY_HEADERS,
      // Tipo derivado da extensão gerada pelo servidor (já validada por magic bytes no upload).
      "content-type": typeForKey(key),
      "cache-control": "private, no-store",
      "content-disposition": "inline",
      "content-security-policy": "default-src 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
    },
  });
}

export async function handleAdminRequest(request, env, deps) {
  const ctx = { now: () => new Date(), ...deps };
  try {
    const url = new URL(request.url);
    if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) throw notFound();

    // Autenticação antes de qualquer roteamento: nada em /api/admin/* responde sem sessão válida.
    const identity = await (ctx.authenticate ?? requireAdmin)(request, env, { fetchImpl: ctx.fetchImpl, nowMs: ctx.nowMs });
    const parts = url.pathname.slice(PREFIX.length).split("/").filter(Boolean);
    const method = request.method.toUpperCase();

    if (parts[0] === "projects") {
      if (parts.length === 1) {
        if (method !== "GET") throw methodNotAllowed("GET");
        return json({ ok: true, projects: await ctx.store.listProjects() });
      }
      const id = projectId(parts[1]);
      if (parts.length === 2) {
        if (method === "GET") {
          const project = await ctx.store.getProject(id);
          if (!project) throw notFound("Projeto não encontrado.");
          return json({ ok: true, project });
        }
        if (method === "PUT") return await saveDraft(request, ctx, id, identity.email);
        throw methodNotAllowed("GET, PUT");
      }
      if (parts.length === 3 && parts[2] === "publication-requests") {
        if (method !== "POST") throw methodNotAllowed("POST");
        return await requestPublication(request, ctx, id, identity.email);
      }
    }

    if (parts[0] === "media") {
      if (parts.length === 1) {
        if (method !== "POST") throw methodNotAllowed("POST");
        return await uploadMedia(request, ctx, identity.email);
      }
      if (parts.length === 2) {
        if (method !== "GET") throw methodNotAllowed("GET");
        return await serveMedia(ctx, parts[1]);
      }
    }
    throw notFound();
  } catch (error) {
    return toErrorResponse(error);
  }
}
