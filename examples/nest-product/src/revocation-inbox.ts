import { DatabaseSync } from "node:sqlite";
import type {
  ProductSessionBinding,
  ProductSessionRevocation,
} from "@imbria/client/server";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const now = () => Math.floor(Date.now() / 1000);
export function validBinding(binding: ProductSessionBinding): boolean {
  return (
    !!binding &&
    typeof binding.bindingId === "string" &&
    uuid.test(binding.bindingId) &&
    Number.isSafeInteger(binding.expiresAt) &&
    binding.expiresAt > now()
  );
}
function validEvent(e: ProductSessionRevocation) {
  return (
    !!e &&
    e.type === "session.revoked" &&
    typeof e.bindingId === "string" &&
    uuid.test(e.bindingId) &&
    typeof e.revokedAt === "string" &&
    Number.isFinite(Date.parse(e.revokedAt))
  );
}
/** Commit deletion and replay fence locally before ACK. Exact product/provider/tenant/issuer DB. */
export class RevocationInbox {
  private db: DatabaseSync;
  constructor(path: string, scope: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS revocation_scope(singleton INTEGER PRIMARY KEY CHECK(singleton=1),scope TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS local_session_bindings(session_id TEXT PRIMARY KEY,binding_id TEXT NOT NULL,expires_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS local_session_binding_idx ON local_session_bindings(binding_id);
   CREATE TABLE IF NOT EXISTS local_session_revocations(binding_id TEXT PRIMARY KEY,revoked_at TEXT NOT NULL);`);
    this.db
      .prepare(
        "INSERT OR IGNORE INTO revocation_scope(singleton,scope) VALUES(1,?)",
      )
      .run(scope);
    if (
      this.db
        .prepare("SELECT scope FROM revocation_scope WHERE singleton=1")
        .get()?.scope !== scope
    ) {
      this.db.close();
      throw new Error("Revocation database belongs to another product");
    }
  }
  bind(
    sessionId: string,
    binding: ProductSessionBinding,
    expiresAt: number,
  ): boolean {
    if (
      !uuid.test(sessionId) ||
      !validBinding(binding) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt > binding.expiresAt ||
      expiresAt <= now()
    )
      return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("DELETE FROM local_session_bindings WHERE expires_at<=?")
        .run(now());
      const result = this.db
        .prepare(
          "INSERT INTO local_session_bindings(session_id,binding_id,expires_at) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM local_session_revocations WHERE binding_id=?) ON CONFLICT(session_id) DO NOTHING",
        )
        .run(sessionId, binding.bindingId, expiresAt, binding.bindingId);
      this.db.exec("COMMIT");
      return result.changes === 1;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  active(sessionId: string, bindingId: string): boolean {
    return !!this.db
      .prepare(
        "SELECT 1 FROM local_session_bindings WHERE session_id=? AND binding_id=? AND expires_at>?",
      )
      .get(sessionId, bindingId, now());
  }
  end(sessionId: string) {
    this.db
      .prepare("DELETE FROM local_session_bindings WHERE session_id=?")
      .run(sessionId);
  }
  apply(events: ProductSessionRevocation[]): string[] {
    if (
      !Array.isArray(events) ||
      events.length > 100 ||
      !events.every(validEvent)
    )
      throw new Error("Invalid revocation page");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const remember = this.db.prepare(
          "INSERT OR IGNORE INTO local_session_revocations(binding_id,revoked_at) VALUES(?,?)",
        ),
        remove = this.db.prepare(
          "DELETE FROM local_session_bindings WHERE binding_id=?",
        );
      for (const event of events) {
        remember.run(event.bindingId, event.revokedAt);
        remove.run(event.bindingId);
      }
      this.db.exec("COMMIT");
      return [...new Set(events.map((e) => e.bindingId))];
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  close() {
    this.db.close();
  }
}
