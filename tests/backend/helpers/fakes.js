// Dublês locais para testes: D1 sobre node:sqlite (SQL real, mesma migração) e R2 em memória.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MIGRATION = fileURLToPath(new URL("../../../migrations/0001_portfolio_admin.sql", import.meta.url));

class Statement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.db, this.sql, params); }
  first() { return Promise.resolve(this.db.prepare(this.sql).get(...this.params) ?? null); }
  all() { return Promise.resolve({ results: this.db.prepare(this.sql).all(...this.params) }); }
  run() { return Promise.resolve(this.exec()); }
  exec() {
    const info = this.db.prepare(this.sql).run(...this.params);
    return { success: true, meta: { changes: Number(info.changes) } };
  }
}

export function createD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(readFileSync(MIGRATION, "utf8"));
  return {
    raw: db,
    prepare: (sql) => new Statement(db, sql),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.exec());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

export function createR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, value, options = {}) {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(await new Response(value).arrayBuffer());
      objects.set(key, { bytes, options });
    },
    async get(key) {
      const item = objects.get(key);
      if (!item) return null;
      return { body: new Blob([item.bytes]).stream(), httpEtag: `"${key.length}-${item.bytes.length}"` };
    },
    async delete(key) { objects.delete(key); },
  };
}

/** Emissor de JWT de teste no formato do Cloudflare Access, com JWKS servido por um fetch falso. */
export async function createAccessIssuer({ teamDomain = "https://exemplo.cloudflareaccess.com", aud = "aud-de-teste", kid = "kid-1" } = {}) {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, alg: "RS256", use: "sig" };
  const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
  let fetchCount = 0;
  return {
    teamDomain,
    aud,
    get fetchCount() { return fetchCount; },
    fetchImpl: async (url) => {
      fetchCount += 1;
      if (url !== `${teamDomain}/cdn-cgi/access/certs`) return new Response("not found", { status: 404 });
      return Response.json({ keys: [jwk] });
    },
    async sign(claims = {}, header = {}) {
      const now = Math.floor(Date.now() / 1000);
      const payload = { iss: teamDomain, aud: [aud], email: "admin@example.com", sub: "user-1", iat: now, nbf: now, exp: now + 600, ...claims };
      const head = b64({ alg: "RS256", kid, typ: "JWT", ...header });
      const body = b64(payload);
      const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
      return `${head}.${body}.${Buffer.from(signature).toString("base64url")}`;
    },
  };
}
