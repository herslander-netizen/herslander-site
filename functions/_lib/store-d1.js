// Implementação da interface de armazenamento sobre D1 (binding DB) e Workers KV (binding MEDIA).
// A interface é a mesma do fake em memória usado nos testes (tests/helpers/fakes.js):
//
//   listProjects() -> Project[]
//   getProject(id) -> Project | null
//   insertProject(project, audit) -> { ok: true } | { ok: false, reason: 'slug_taken' | 'exists' }
//   updateProject(project, expectedVersion, audit) -> { ok: true } | { ok: false, reason: 'conflict' | 'slug_taken' }
//   findOpenPublicationRequest(projectId, version) -> Request | null
//   createPublicationRequest(request, audit) -> { ok: true } | { ok: false, reason: 'conflict' }
//   appendAudit(audit)
//
//   media.put(key, bytes, { contentType, uploadedBy }) / media.get(key) -> { body, contentType, size } | null

const SELECT = "SELECT id, slug, status, title, version, data_json, created_at, updated_at FROM projects";

function rowToProject(row) {
  const data = JSON.parse(row.data_json);
  return { ...data, id: row.id, slug: row.slug, status: row.status, title: row.title, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at };
}

function dataJson(project) {
  const { version, createdAt, updatedAt, status, ...data } = project;
  return JSON.stringify(data);
}

function uniqueReason(error) {
  const message = String(error?.message || "");
  if (!message.includes("UNIQUE")) return null;
  return message.includes("projects.slug") ? "slug_taken" : "exists";
}

const AUDIT_COLUMNS = "id, at, actor, action, target_type, target_id, details_json";
const auditValues = (a) => [a.id, a.at, a.actor, a.action, a.targetType, a.targetId, JSON.stringify(a.details || {})];

export function createD1Store(db) {
  if (!db) throw new Error("Binding D1 'DB' ausente.");
  return {
    async listProjects() {
      const { results = [] } = await db.prepare(`${SELECT} ORDER BY updated_at DESC LIMIT 500`).all();
      return results.map(rowToProject);
    },

    async getProject(id) {
      const row = await db.prepare(`${SELECT} WHERE id = ?`).bind(id).first();
      return row ? rowToProject(row) : null;
    },

    async insertProject(p, audit) {
      try {
        await db.batch([
          db.prepare("INSERT INTO projects (id, slug, status, title, version, data_json, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(p.id, p.slug, p.status, p.title, p.version, dataJson(p), p.createdAt, p.updatedAt, audit.actor),
          db.prepare(`INSERT INTO audit_log (${AUDIT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(...auditValues(audit)),
        ]);
        return { ok: true };
      } catch (error) {
        const reason = uniqueReason(error);
        if (reason) return { ok: false, reason };
        throw error;
      }
    },

    async updateProject(p, expectedVersion, audit) {
      try {
        // Transação: o UPDATE só vale se a versão não mudou; a auditoria só é gravada se o UPDATE alterou a linha.
        const [update] = await db.batch([
          db.prepare("UPDATE projects SET slug = ?, status = ?, title = ?, version = ?, data_json = ?, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?")
            .bind(p.slug, p.status, p.title, p.version, dataJson(p), p.updatedAt, audit.actor, p.id, expectedVersion),
          db.prepare(`INSERT INTO audit_log (${AUDIT_COLUMNS}) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`).bind(...auditValues(audit)),
        ]);
        return update.meta?.changes === 1 ? { ok: true } : { ok: false, reason: "conflict" };
      } catch (error) {
        const reason = uniqueReason(error);
        if (reason === "slug_taken") return { ok: false, reason };
        throw error;
      }
    },

    async findOpenPublicationRequest(projectId, version) {
      const row = await db.prepare("SELECT id, project_id, project_version, status, requested_by, created_at FROM publication_requests WHERE project_id = ? AND project_version = ? AND status = 'review_requested'")
        .bind(projectId, version).first();
      return row ? { id: row.id, projectId: row.project_id, projectVersion: row.project_version, status: row.status, requestedBy: row.requested_by, createdAt: row.created_at } : null;
    },

    async createPublicationRequest(r, audit) {
      const guard = "EXISTS (SELECT 1 FROM projects WHERE id = ? AND version = ?)";
      try {
        const [insert] = await db.batch([
          db.prepare(`INSERT INTO publication_requests (id, project_id, project_version, status, snapshot_json, requested_by, created_at) SELECT ?, ?, ?, 'review_requested', ?, ?, ? WHERE ${guard}`)
            .bind(r.id, r.projectId, r.projectVersion, JSON.stringify(r.snapshot), r.requestedBy, r.createdAt, r.projectId, r.projectVersion),
          // Só muda o rótulo de status (não publica e não altera versão/updatedAt do rascunho).
          db.prepare("UPDATE projects SET status = 'review_requested' WHERE id = ? AND version = ? AND status <> 'published'").bind(r.projectId, r.projectVersion),
          db.prepare(`INSERT INTO audit_log (${AUDIT_COLUMNS}) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`).bind(...auditValues(audit), r.projectId, r.projectVersion),
        ]);
        return insert.meta?.changes === 1 ? { ok: true } : { ok: false, reason: "conflict" };
      } catch (error) {
        if (uniqueReason(error)) return { ok: false, reason: "conflict" };
        throw error;
      }
    },

    async appendAudit(audit) {
      await db.prepare(`INSERT INTO audit_log (${AUDIT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(...auditValues(audit)).run();
    },
  };
}

export function createKVMedia(namespace) {
  if (!namespace || typeof namespace.put !== "function" || typeof namespace.getWithMetadata !== "function") throw new Error("Binding KV 'MEDIA' ausente.");
  return {
    async put(key, bytes, { contentType, uploadedBy }) {
      const value = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await namespace.put(key, value, { metadata: { contentType, uploadedBy, size: bytes.byteLength } });
    },
    async get(key) {
      const { value, metadata } = await namespace.getWithMetadata(key, { type: "arrayBuffer" });
      if (value === null) return null;
      return { body: value, contentType: metadata?.contentType, size: value.byteLength };
    },
  };
}
