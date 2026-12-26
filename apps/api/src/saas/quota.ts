import { HttpException, ForbiddenException } from "@nestjs/common";
import type { Sql } from "../platform/db.js";
export type Capacity = "members" | "apps" | "keys";
export async function assertCapacity(q: Sql, org: string, kind: Capacity) {
  // Serialize allocations within a tenant. This remains safe on native PostgreSQL
  // even across multiple API processes, and avoids a read/count/insert race.
  const [o] = await q.query(
    "SELECT id,plan_id,enabled FROM organizations WHERE id=$1 FOR UPDATE",
    [org],
  );
  if (!o?.enabled) throw new ForbiddenException("Organization unavailable");
  if (!o.plan_id) return; // existing organizations are preserved, plan assignment is explicit
  const [plan] = await q.query(
    "SELECT * FROM saas_plans WHERE id=$1 AND enabled",
    [o.plan_id],
  );
  if (!plan) throw new HttpException("Plan unavailable", 429);
  const statement = {
    members:
      "SELECT count(*)::int AS n FROM memberships WHERE organization_id=$1 AND enabled",
    apps: "SELECT count(*)::int AS n FROM applications WHERE organization_id=$1 AND enabled",
    keys: "SELECT count(*)::int AS n FROM developer_api_keys WHERE organization_id=$1 AND revoked_at IS NULL AND expires_at>now()",
  }[kind];
  const [count] = await q.query(statement, [org]);
  if (Number(count.n) >= Number(plan["max_" + kind]))
    throw new HttpException("Plan " + kind + " quota exceeded", 429);
}
export async function consumeQuota(q: Sql, org: string) {
  const [o] = await q.query(
    "SELECT o.enabled,o.plan_id,p.max_checks,p.enabled AS plan_enabled FROM organizations o LEFT JOIN saas_plans p ON p.id=o.plan_id WHERE o.id=$1",
    [org],
  );
  if (!o?.enabled) throw new ForbiddenException();
  if (o.plan_id && !o.plan_enabled)
    throw new HttpException("Plan unavailable", 429);
  const limit = o.plan_id ? Number(o.max_checks) : null;
  const result = await q.query(
    "INSERT INTO saas_usage(organization_id,month,checks) VALUES($1,date_trunc('month',now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(organization_id,month) DO UPDATE SET checks=saas_usage.checks+1 WHERE $2::integer IS NULL OR saas_usage.checks<$2 RETURNING checks",
    [org, limit],
  );
  if (!result.length)
    throw new HttpException("Monthly API check quota exceeded", 429);
}
