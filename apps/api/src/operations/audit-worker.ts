import { Database } from "../platform/db.js";

/** Only sanitized existing audit fields are projected. A crash or rollback leaves
 * the durable event pending, and concurrent workers cannot project twice. */
export class AuditWorker {
  constructor(private db: Database) {}
  async processBatch(limit = 100): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500)
      throw new RangeError("Invalid batch size");
    return this.db.tx(async (q) => {
      const rows = await q.query(
        "SELECT event_id FROM audit_outbox WHERE processed_at IS NULL ORDER BY created_at,event_id LIMIT $1 FOR UPDATE SKIP LOCKED",
        [limit],
      );
      for (const row of rows) {
        await q.query(
          "INSERT INTO audit_projection(event_id,organization_id,actor_id,action,subject,occurred_at) SELECT id,organization_id,actor_id,action,subject,created_at FROM audit_events WHERE id=$1 ON CONFLICT(event_id) DO NOTHING",
          [row.event_id],
        );
        await q.query(
          "UPDATE audit_outbox SET processed_at=now() WHERE event_id=$1",
          [row.event_id],
        );
      }
      return rows.length;
    });
  }
}
