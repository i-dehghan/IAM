import { Pool, type PoolClient } from "pg";
import {
  DuplicateEventConflict,
  type AuditEvent,
  type AuditRepository,
} from "../domain/audit-event.js";
import type { AuditConfig } from "./config.js";

export class PostgresAuditRepository implements AuditRepository {
  readonly pool: Pool;
  constructor(private readonly config: AuditConfig) {
    this.pool = new Pool({
      connectionString: config.databaseUrl,
      max: 8,
      connectionTimeoutMillis: 3000,
      statement_timeout: 6000,
    });
    this.pool.on("error", () =>
      console.warn("Audit store idle connection interrupted"),
    );
  }
  async migrate() {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(190728311)");
      const {
        rows: [core],
      } = await db.query(
        "SELECT to_regclass('identities') IS NOT NULL OR to_regclass('imbria_schema_migrations') IS NOT NULL OR to_regclass('imbria_deployment_binding') IS NOT NULL OR to_regclass('notification_instance') IS NOT NULL AS installed",
      );
      if (core.installed)
        throw new Error("Audit must not adopt a core identity database");
      await db.query(`CREATE TABLE IF NOT EXISTS audit_service_binding (
        singleton boolean PRIMARY KEY CHECK(singleton), destination_id uuid NOT NULL,
        source_issuer text NOT NULL, source_instance_id uuid);
      CREATE TABLE IF NOT EXISTS audit_service_events (
        event_id uuid PRIMARY KEY, organization_id uuid, actor_id uuid,
        action text NOT NULL, occurred_at timestamptz NOT NULL,
        received_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX IF NOT EXISTS audit_service_org_history_idx ON audit_service_events(organization_id,occurred_at DESC,event_id DESC);`);
      const {
        rows: [binding],
      } = await db.query(
        "SELECT destination_id::text, source_issuer, source_instance_id::text FROM audit_service_binding WHERE singleton=true",
      );
      if (!binding) {
        const {
          rows: [existing],
        } = await db.query(
          "SELECT EXISTS(SELECT 1 FROM audit_service_events) AS found",
        );
        if (existing.found)
          throw new Error("Audit cannot adopt an unbound event database");
        await db.query(
          "INSERT INTO audit_service_binding(singleton,destination_id,source_issuer,source_instance_id) VALUES(true,$1,$2,$3)",
          [
            this.config.destinationId,
            this.config.sourceIssuer,
            this.config.sourceInstanceId,
          ],
        );
      } else if (
        binding.destination_id !== this.config.destinationId ||
        binding.source_issuer !== this.config.sourceIssuer ||
        binding.source_instance_id !== this.config.sourceInstanceId
      )
        throw new Error(
          "Audit database belongs to another destination or source",
        );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
  private async assertBinding(c: PoolClient, lock = "") {
    // Re-check the actual connection's binding even after pool reconnection or
    // a database failover/routing change, before reading or writing metadata.
    const { rows } = await c.query(
      "SELECT 1 FROM audit_service_binding WHERE singleton=true AND destination_id=$1 AND source_issuer=$2 AND source_instance_id IS NOT DISTINCT FROM $3::uuid " +
        lock,
      [
        this.config.destinationId,
        this.config.sourceIssuer,
        this.config.sourceInstanceId,
      ],
    );
    if (!rows.length) throw new Error("Audit database binding unavailable");
  }
  async record(event: AuditEvent) {
    // Append only: duplicate delivery succeeds iff the immutable metadata is
    // exactly unchanged. Concurrent identical inserts serialize on the PK.
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      await this.assertBinding(c, "FOR SHARE");
      const args = [
        event.eventId,
        event.organizationId,
        event.actorId,
        event.action,
        event.occurredAt,
      ];
      const inserted = await c.query(
        `INSERT INTO audit_service_events(event_id,organization_id,actor_id,action,occurred_at)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(event_id) DO NOTHING`,
        args,
      );
      if (!inserted.rowCount) {
        const {
          rows: [same],
        } = await c.query(
          `SELECT organization_id IS NOT DISTINCT FROM $2::uuid AND actor_id IS NOT DISTINCT FROM $3::uuid
          AND action=$4 AND occurred_at=$5::timestamptz AS identical FROM audit_service_events WHERE event_id=$1`,
          args,
        );
        if (!same?.identical)
          throw new DuplicateEventConflict("Immutable event conflict");
      }
      await c.query("COMMIT");
      return inserted.rowCount ? ("inserted" as const) : ("duplicate" as const);
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    } finally {
      c.release();
    }
  }
  async list(
    organizationId: string,
    limit: number,
    before?: { occurredAt: string; eventId: string },
  ) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      await this.assertBinding(c, "FOR SHARE");
      const { rows } = await c.query(
        `SELECT event_id,organization_id,actor_id,action,occurred_at FROM audit_service_events
      WHERE organization_id=$1 AND ($2::timestamptz IS NULL OR (occurred_at,event_id)<($2::timestamptz,$3::uuid))
      ORDER BY occurred_at DESC,event_id DESC LIMIT $4`,
        [
          organizationId,
          before?.occurredAt ?? null,
          before?.eventId ?? null,
          limit,
        ],
      );
      await c.query("COMMIT");
      return rows.map((row): AuditEvent => ({
        schemaVersion: 1,
        eventId: row.event_id,
        sourceIssuer: this.config.sourceIssuer,
        sourceInstanceId: this.config.sourceInstanceId,
        destinationId: this.config.destinationId,
        organizationId: row.organization_id,
        actorId: row.actor_id,
        action: row.action,
        occurredAt: row.occurred_at.toISOString(),
      }));
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    } finally {
      c.release();
    }
  }
  async ready() {
    const c = await this.pool.connect();
    try {
      await this.assertBinding(c);
    } finally {
      c.release();
    }
  }
  async onModuleDestroy() {
    await this.pool.end();
  }
}
