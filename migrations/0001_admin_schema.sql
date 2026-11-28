-- Painel admin: projetos (rascunhos), pedidos de publicação e trilha de auditoria.
-- Aplicar com: npx wrangler d1 migrations apply DB --local   (ou --remote em produção)

CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review_requested', 'published')),
  title       TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  data_json   TEXT NOT NULL,            -- documento completo no formato do painel (schemaVersion 1)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_projects_updated ON projects (updated_at DESC);

CREATE TABLE IF NOT EXISTS publication_requests (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  project_version  INTEGER NOT NULL,
  status           TEXT NOT NULL DEFAULT 'review_requested' CHECK (status IN ('review_requested', 'approved', 'rejected', 'cancelled')),
  snapshot_json    TEXT NOT NULL,       -- cópia do projeto no momento do pedido
  requested_by     TEXT NOT NULL,
  created_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pubreq_project ON publication_requests (project_id, created_at DESC);
-- No máximo um pedido em aberto por versão do projeto.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pubreq_open ON publication_requests (project_id, project_version) WHERE status = 'review_requested';

CREATE TABLE IF NOT EXISTS audit_log (
  id            TEXT PRIMARY KEY,
  at            TEXT NOT NULL,
  actor         TEXT NOT NULL,
  action        TEXT NOT NULL,          -- project.create | project.update | publication.request | media.upload
  target_type   TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  details_json  TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log (target_type, target_id, at DESC);
