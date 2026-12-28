import { randomUUID } from "node:crypto";
import { config } from "../platform/config.js";
import { Database, type Sql } from "../platform/db.js";

// Standalone outbound worker. Identity owns authoritative audit writes and
// this transactional outbox; the independent receiver never opens Identity DB.
interface RelayConfig {
  endpoint: string;
  token: string;
  destinationId: string;
  sourceIssuer: string;
  sourceInstanceId: string | null;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function relayConfig(): RelayConfig {
  const endpoint = new URL(process.env.IMBRIA_AUDIT_INGEST_URL ?? "");
  const token = process.env.IMBRIA_AUDIT_INGEST_TOKEN ?? "";
  const destinationId = process.env.IMBRIA_AUDIT_SINK_ID ?? "";
  if (
    !config.databaseUrl ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !uuid.test(destinationId) ||
    endpoint.pathname !== "/internal/v1/events" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    (endpoint.protocol !== "https:" &&
      (config.secureTransport ||
        config.dataPlane === "private" ||
        endpoint.protocol !== "http:" ||
        !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)))
  )
    throw new Error(
      "Audit relay requires PostgreSQL, explicit destination/key and HTTPS (loopback HTTP only in local development)",
    );
  return {
    endpoint: endpoint.href,
    token,
    destinationId,
    sourceIssuer: config.origin + "/oidc",
    sourceInstanceId: config.instanceId || null,
  };
}
export class AuditRelay {
  constructor(
    private readonly db: Database,
    private readonly target: RelayConfig,
  ) {}
  async bind() {
    await this.db.tx(async (q) => {
      await q.query(
        `INSERT INTO audit_relay_binding(singleton,destination_id,source_issuer,source_instance_id) VALUES(true,$1,$2,$3) ON CONFLICT(singleton) DO NOTHING`,
        [
          this.target.destinationId,
          this.target.sourceIssuer,
          this.target.sourceInstanceId,
        ],
      );
      const [binding] = await q.query(
        "SELECT destination_id::text,source_issuer,source_instance_id::text FROM audit_relay_binding WHERE singleton=true FOR UPDATE",
      );
      if (
        !binding ||
        binding.destination_id !== this.target.destinationId ||
        binding.source_issuer !== this.target.sourceIssuer ||
        binding.source_instance_id !== this.target.sourceInstanceId
      )
        throw new Error(
          "Core audit relay is bound to a different source/destination; restore existing deployment",
        );
    });
  }
  private async verifyBinding(q: Sql) {
    const rows = await q.query(
      "SELECT 1 FROM audit_relay_binding WHERE singleton=true AND destination_id=$1 AND source_issuer=$2 AND source_instance_id IS NOT DISTINCT FROM $3::uuid FOR SHARE",
      [
        this.target.destinationId,
        this.target.sourceIssuer,
        this.target.sourceInstanceId,
      ],
    );
    if (!rows.length) throw new Error("Audit relay binding unavailable");
  }
  async processOne(): Promise<"idle" | "delivered" | "retry"> {
    const lease = randomUUID();
    // Lease and release DB before network operation. A crash can reclaim after
    // 30 seconds; only current lease holder may ACK or backoff the outbox row.
    const [row] = await this.db.tx(async (q) => {
      await this.verifyBinding(q);
      return q.query(
        `WITH candidate AS (
      SELECT event_id FROM audit_outbox WHERE remote_delivered_at IS NULL
        AND remote_next_attempt_at<=now() AND (remote_lease_until IS NULL OR remote_lease_until<=now())
      ORDER BY remote_next_attempt_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE audit_outbox o SET remote_lease_id=$1,remote_lease_until=now()+interval '30 seconds',remote_attempts=least(remote_attempts+1,10000)
        FROM candidate c WHERE o.event_id=c.event_id RETURNING o.event_id,o.remote_attempts
      ) SELECT c.event_id,c.remote_attempts,e.organization_id,e.actor_id,e.action,e.created_at
      FROM claimed c JOIN audit_events e ON e.id=c.event_id`,
        [lease],
      );
    });
    if (!row) return "idle";
    const envelope = {
      schemaVersion: 1,
      eventId: row.event_id,
      sourceIssuer: this.target.sourceIssuer,
      sourceInstanceId: this.target.sourceInstanceId,
      destinationId: this.target.destinationId,
      organizationId: row.organization_id,
      actorId: row.actor_id,
      action: row.action,
      occurredAt: new Date(row.created_at).toISOString(),
    };
    let acknowledged = false;
    try {
      const response = await fetch(this.target.endpoint, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.target.token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(envelope),
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
      acknowledged =
        response.status === 204 &&
        response.headers.get("x-imbria-audit-event") === row.event_id &&
        response.headers.get("x-imbria-audit-sink") ===
          this.target.destinationId;
      if (response.body) await response.body.cancel();
    } catch {
      /* delivery may have succeeded before ACK was interrupted; repeat exact event */
    }
    if (acknowledged) {
      const changed = await this.db.tx(async (q) => {
        await this.verifyBinding(q);
        return q.query(
          "UPDATE audit_outbox SET remote_delivered_at=now(),remote_lease_id=NULL,remote_lease_until=NULL WHERE event_id=$1 AND remote_lease_id=$2 AND remote_delivered_at IS NULL RETURNING event_id",
          [row.event_id, lease],
        );
      });
      return changed.length ? "delivered" : "retry";
    }
    const delay = Math.min(300, 2 ** Math.min(Number(row.remote_attempts), 9));
    await this.db.tx(async (q) => {
      await this.verifyBinding(q);
      return q.query(
        "UPDATE audit_outbox SET remote_next_attempt_at=now()+($3::int*interval '1 second'),remote_lease_id=NULL,remote_lease_until=NULL WHERE event_id=$1 AND remote_lease_id=$2 AND remote_delivered_at IS NULL",
        [row.event_id, lease, delay],
      );
    });
    return "retry";
  }
}
async function run() {
  const target = relayConfig();
  const db = new Database();
  let running = true;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      running = false;
    });
  try {
    await db.migrate();
    const relay = new AuditRelay(db, target);
    await relay.bind();
    console.log("Independent audit relay ready");
    const once = process.argv.includes("--once");
    let delivered = 0,
      retried = 0;
    do {
      try {
        const result = await relay.processOne();
        if (result === "idle") {
          if (once) break;
          await new Promise((r) => setTimeout(r, 500));
        } else if (result === "retry") {
          retried++;
          console.warn("Audit event not acknowledged; retained for retry");
        } else delivered++;
      } catch {
        if (once) throw new Error("Audit relay batch unavailable");
        console.warn("Audit relay unavailable; pending events retained");
        await new Promise((r) => setTimeout(r, 2000));
      }
    } while (running && (!once || delivered + retried < 500));
    if (once)
      console.log(
        `Audit relay batch: ${delivered} delivered, ${retried} retained`,
      );
  } finally {
    await db.onModuleDestroy();
  }
}
if (
  process.argv[1] &&
  import.meta.url === new URL("file://" + process.argv[1]).href
) {
  try {
    await run();
  } catch {
    console.error(
      "Audit relay stopped; check dedicated endpoint, bound destination and PostgreSQL",
    );
    process.exitCode = 1;
  }
}
