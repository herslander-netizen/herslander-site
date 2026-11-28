// Persistência em Cloudflare D1. Toda escrita usa controle de versão otimista e grava revisão.
import { HttpError } from "./http.js";
import { validateProject } from "./projects.js";

const SELECT = "SELECT id, slug, status, title, doc_json, version, created_at, updated_at FROM projects";

function requireDb(db) {
  if (!db) throw new HttpError(503, "STORAGE_NOT_CONFIGURED", "O armazenamento do painel não está configurado.");
  return db;
}

export function projectFromRow(row) {
  const doc = JSON.parse(row.doc_json);
  return { ...doc, schemaVersion: 1, id: row.id, slug: row.slug, title: row.title, status: row.status, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at };
}

function isUniqueError(error) {
  return /UNIQUE/i.test(String(error?.message || ""));
}

export async function listProjects(db) {
  const result = await requireDb(db).prepare(`${SELECT} ORDER BY updated_at DESC LIMIT 500`).all();
  return (result.results || []).map(projectFromRow);
}

export async function findProject(db, id) {
  const row = await requireDb(db).prepare(`${SELECT} WHERE id = ?`).bind(id).first();
  return row ? projectFromRow(row) : null;
}

export async function getProject(db, id) {
  const project = await findProject(db, id);
  if (!project) throw new HttpError(404, "NOT_FOUND", "Projeto não encontrado.");
  return project;
}

function revision(db, projectId, version, actor, operation, snapshot, now) {
  return db.prepare("INSERT INTO project_revisions (id, project_id, version, actor_email, operation, snapshot_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), projectId, version, actor, operation, JSON.stringify(snapshot), now);
}

/**
 * Cria ou atualiza o rascunho. `expectedVersion` é obrigatório para atualizar um projeto existente.
 * Editar um projeto em revisão o devolve para rascunho (o pedido anterior fica superado).
 */
export async function saveDraft(db, id, input, expectedVersion, actor) {
  requireDb(db);
  const doc = validateProject(input);
  const now = new Date().toISOString();
  const current = await findProject(db, id);

  try {
    if (!current) {
      await db.batch([
        db.prepare("INSERT INTO projects (id, slug, status, title, doc_json, version, created_by, updated_by, created_at, updated_at) VALUES (?, ?, 'draft', ?, ?, 1, ?, ?, ?, ?)")
          .bind(id, doc.slug, doc.title, JSON.stringify(doc), actor, actor, now, now),
        revision(db, id, 1, actor, "create", doc, now),
      ]);
      return getProject(db, id);
    }

    if (!Number.isInteger(expectedVersion)) throw new HttpError(428, "VERSION_REQUIRED", "Recarregue o projeto antes de salvar.");
    if (current.version !== expectedVersion) {
      throw new HttpError(409, "CONFLICT", "O projeto foi alterado em outro lugar. Recarregue antes de continuar.");
    }
    const status = current.status === "review_requested" ? "draft" : current.status;
    const version = current.version + 1;
    const statements = [
      db.prepare("UPDATE projects SET slug = ?, status = ?, title = ?, doc_json = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ? AND version = ?")
        .bind(doc.slug, status, doc.title, JSON.stringify(doc), version, actor, now, id, expectedVersion),
      revision(db, id, version, actor, "update", doc, now),
    ];
    if (current.status === "review_requested") {
      statements.push(db.prepare("UPDATE publication_requests SET state = 'superseded' WHERE project_id = ? AND state = 'pending'").bind(id));
    }
    const results = await db.batch(statements);
    if (!results[0]?.meta?.changes) throw new HttpError(409, "CONFLICT", "O projeto foi alterado em outro lugar. Recarregue antes de continuar.");
    return getProject(db, id);
  } catch (error) {
    if (isUniqueError(error)) {
      // Pode ser slug repetido ou corrida na mesma versão.
      const other = await db.prepare("SELECT id FROM projects WHERE slug = ? AND id <> ?").bind(doc.slug, id).first();
      if (other) throw new HttpError(409, "VALIDATION_ERROR", "Revise os campos indicados.", { slug: "Já existe um projeto com este endereço." });
      throw new HttpError(409, "CONFLICT", "O projeto foi alterado em outro lugar. Recarregue antes de continuar.");
    }
    throw error;
  }
}

/**
 * Registra o pedido de publicação. Não publica nada: só valida o conteúdo completo,
 * muda o status para `review_requested` e cria um item na fila de revisão.
 */
export async function requestPublication(db, id, actor) {
  requireDb(db);
  const project = await getProject(db, id);
  if (project.status === "review_requested") return { project, alreadyRequested: true };
  validateProject(project, { requireComplete: true });
  const now = new Date().toISOString();
  const snapshot = { ...project };
  const results = await db.batch([
    db.prepare("UPDATE projects SET status = 'review_requested', updated_by = ?, updated_at = ? WHERE id = ? AND version = ? AND status <> 'review_requested'")
      .bind(actor, now, id, project.version),
    db.prepare("UPDATE publication_requests SET state = 'superseded' WHERE project_id = ? AND state = 'pending' AND project_version < ?").bind(id, project.version),
    // Só entra na fila se a mudança de status acima realmente aconteceu nesta versão.
    db.prepare(`INSERT INTO publication_requests (id, project_id, project_version, requested_by, requested_at, state, snapshot_json)
      SELECT ?, ?, ?, ?, ?, 'pending', ? WHERE EXISTS (SELECT 1 FROM projects WHERE id = ? AND version = ? AND status = 'review_requested' AND updated_at = ?)`)
      .bind(crypto.randomUUID(), id, project.version, actor, now, JSON.stringify(snapshot), id, project.version, now),
  ]);
  if (!results[0]?.meta?.changes) throw new HttpError(409, "CONFLICT", "O projeto foi alterado em outro lugar. Recarregue antes de continuar.");
  return { project: await getProject(db, id), alreadyRequested: false };
}

export async function insertAsset(db, asset) {
  await requireDb(db).prepare("INSERT INTO assets (id, storage_key, original_name, mime_type, byte_size, alt_text, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(asset.id, asset.storageKey, asset.originalName, asset.mimeType, asset.byteSize, asset.altText, asset.createdBy, asset.createdAt).run();
}

export async function findAsset(db, id) {
  return requireDb(db).prepare("SELECT id, storage_key, mime_type FROM assets WHERE id = ?").bind(id).first();
}
