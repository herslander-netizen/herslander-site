CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK(length(token_hash)=64),
  github_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS admin_sessions_expires ON admin_sessions(expires_at);
CREATE TABLE IF NOT EXISTS admin_media (
  media_key TEXT PRIMARY KEY NOT NULL,
  content_type TEXT NOT NULL CHECK(content_type IN ('image/jpeg','image/webp')),
  bytes BLOB NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 300000 AND length(bytes)=size_bytes),
  actor TEXT NOT NULL
) STRICT;
