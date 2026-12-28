import { Pool } from "pg";
import { timingSafeEqual } from "node:crypto";
import type { DispatchLedger } from "../application/dispatch.js";
import type { Claim, Outcome } from "../domain/delivery.js";

export class PostgresLedger implements DispatchLedger {
  private readonly pool: Pool;
  private instance: string | null = null;
  constructor(url: string) { this.pool = new Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 3000, statement_timeout: 6000 }); this.pool.on("error",()=>console.warn("Notification store idle connection interrupted")); }
  async migrate(instance: string) {
    // Bind this dedicated store to the source instance. Never adopt an existing
    // IAM identity database or silently mix independent deployments.
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT pg_advisory_xact_lock(190728311)");
      const forbidden = await c.query("SELECT to_regclass('public.identities') AS identities,to_regclass('public.oidc_records') AS oidc,to_regclass('public.audit_service_binding') AS audit,to_regclass('public.imbria_deployment_binding') AS binding");
      if (forbidden.rows[0].identities || forbidden.rows[0].oidc || forbidden.rows[0].audit || forbidden.rows[0].binding) throw new Error("Dedicated notification database required");
      await c.query("CREATE TABLE IF NOT EXISTS notification_instance (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), instance_id uuid NOT NULL)");
      await c.query("INSERT INTO notification_instance(singleton,instance_id) VALUES(true,$1) ON CONFLICT DO NOTHING",[instance]);
      const binding=await c.query("SELECT instance_id::text FROM notification_instance WHERE singleton");
      if(binding.rows[0]?.instance_id!==instance) throw new Error("Notification database belongs to another instance");
      await c.query(`CREATE TABLE IF NOT EXISTS sms_dispatch (
        id uuid PRIMARY KEY, fingerprint text NOT NULL CHECK(length(fingerprint)=64),
        state text NOT NULL CHECK(state IN ('sending','sent','failed','unknown')),
        created_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz
      )`);
      await c.query("COMMIT");
      this.instance=instance;
    } catch (e) { await c.query("ROLLBACK"); throw e; }
    finally { c.release(); }
  }
  private async bound() {
    const binding=await this.pool.query("SELECT 1 FROM notification_instance WHERE singleton AND instance_id=$1",[this.instance]);
    if(binding.rowCount!==1)throw new Error("Notification database binding unavailable");
  }
  async ready() { await this.bound(); }
  async claim(id: string, fingerprint: string): Promise<Claim> {
    const inserted = await this.pool.query("INSERT INTO sms_dispatch(id,fingerprint,state) SELECT $1,$2,'sending' FROM notification_instance WHERE singleton AND instance_id=$3 ON CONFLICT DO NOTHING RETURNING id",[id,fingerprint,this.instance]);
    if (inserted.rowCount===1) return "claimed";
    const result = await this.pool.query("SELECT fingerprint,state FROM sms_dispatch WHERE id=$1 AND EXISTS(SELECT 1 FROM notification_instance WHERE singleton AND instance_id=$2)",[id,this.instance]);
    const prior=result.rows[0];
    if (!prior) throw new Error("Notification database binding or command unavailable");
    if (!timingSafeEqual(Buffer.from(prior.fingerprint,"hex"),Buffer.from(fingerprint,"hex"))) return "conflict";
    return prior.state==="sending" ? "unknown" : prior.state;
  }
  async finish(id: string, result: Outcome) {
    const written=await this.pool.query("UPDATE sms_dispatch SET state=$2,finished_at=now() WHERE id=$1 AND state='sending' AND EXISTS(SELECT 1 FROM notification_instance WHERE singleton AND instance_id=$3)",[id,result,this.instance]);
    if(written.rowCount!==1)throw new Error("Notification database binding or command unavailable");
  }
  async close() { await this.pool.end(); }
}
