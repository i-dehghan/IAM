import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "../platform/db.js";
import type { Principal } from "../directory/management.js";
import { audit } from "../identity/service.js";

import { validPlanSnapshot, validModuleCode, MAX_PRODUCT_PLANS, nextRevision, type ProductPlanSnapshot } from "./domain/plan.js";
export type { ProductPlanSnapshot } from "./domain/plan.js";

@Injectable()
export class ProductPlanService {
  constructor(private readonly db: Database) {}
  private async scope(q: Sql, p: Principal, org: string, app: string) {
    if (p.client !== "imbria-developer") throw new ForbiddenException();
    const [membership] = await q.query(
      "SELECT m.identity_id FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN identities i ON i.id=m.identity_id WHERE m.organization_id=$1 AND m.identity_id=$2 AND m.org_admin AND m.enabled AND o.enabled AND i.enabled FOR UPDATE OF m,o,i",
      [org, p.id],
    );
    if (!membership) throw new ForbiddenException();
    const [target] = await q.query(
      "SELECT id FROM applications WHERE id=$1 AND organization_id=$2 AND enabled AND auth_type<>'machine' FOR UPDATE",
      [app, org],
    );
    if (!target) throw new NotFoundException();
  }
  private async current(q: Sql, org: string, app: string, plan?: string) {
    return q.query(
      "SELECT p.id,p.code,p.application_id,v.version,v.name,v.currency,v.price_minor::text AS price_minor,v.billing_interval,v.modules,v.enabled,v.created_at FROM product_plans p JOIN product_plan_versions v ON v.plan_id=p.id AND v.version=p.latest_version WHERE p.organization_id=$1 AND p.application_id=$2" +
        (plan ? " AND p.id=$3" : "") +
        " ORDER BY p.code",
      plan ? [org, app, plan] : [org, app],
    );
  }
  async activeCatalog(p: Principal) {
    if (!p.scopes.includes("openid") ||
        ["imbria-console", "imbria-account", "imbria-developer", "imbria-sandbox-inbox"].includes(p.client))
      throw new ForbiddenException("Application user token required");
    // Authorization and plan reads use one snapshot. The application and
    // tenant are resolved from the verified token, never query parameters.
    const [context] = await this.db.query(
      `WITH target AS (
        SELECT a.id,a.organization_id FROM applications a
        JOIN organizations o ON o.id=a.organization_id
        JOIN memberships m ON m.organization_id=o.id AND m.identity_id=$1
        JOIN identities i ON i.id=m.identity_id
        WHERE a.id=$2 AND a.enabled AND a.auth_type<>'machine' AND o.enabled AND m.enabled AND i.enabled
      )
      SELECT t.id,COALESCE((SELECT jsonb_agg(plan ORDER BY plan.code) FROM (
        SELECT p.id,p.code,p.application_id,v.version,v.name,v.currency,
          v.price_minor::text AS price_minor,v.billing_interval,v.modules,v.enabled
        FROM product_plans p JOIN product_plan_versions v ON v.plan_id=p.id AND v.version=p.latest_version
        WHERE p.application_id=t.id AND p.organization_id=t.organization_id AND v.enabled
      ) plan),'[]'::jsonb) AS plans FROM target t`,
      [p.id, p.client],
    );
    if (!context) throw new ForbiddenException();
    return context.plans;
  }
  async list(p: Principal, org: string, app: string) {
    return this.db.tx(async (q) => {
      await this.scope(q, p, org, app);
      return this.current(q, org, app);
    });
  }
  async history(p: Principal, org: string, app: string, plan: string) {
    return this.db.tx(async (q) => {
      await this.scope(q, p, org, app);
      if (!(await this.current(q, org, app, plan))[0])
        throw new NotFoundException();
      return q.query(
        "SELECT version,name,currency,price_minor::text AS price_minor,billing_interval,modules,enabled,created_at FROM product_plan_versions WHERE plan_id=$1 ORDER BY version DESC",
        [plan],
      );
    });
  }
  private async insertVersion(
    q: Sql,
    id: string,
    version: number,
    x: ProductPlanSnapshot,
  ) {
    await q.query(
      "INSERT INTO product_plan_versions(plan_id,version,name,currency,price_minor,billing_interval,modules,enabled) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        id,
        version,
        x.name,
        x.currency,
        x.priceMinor,
        x.billingInterval,
        JSON.stringify(x.modules),
        x.enabled,
      ],
    );
  }
  async create(
    p: Principal,
    org: string,
    app: string,
    code: string,
    x: ProductPlanSnapshot,
  ) {
    if (!validModuleCode(code) || !validPlanSnapshot(x)) throw new BadRequestException("Invalid product plan");
    return this.db.tx(async (q) => {
      await this.scope(q, p, org, app);
      const [count] = await q.query(
        "SELECT count(*)::int AS n FROM product_plans WHERE organization_id=$1 AND application_id=$2",
        [org, app],
      );
      if (count.n >= MAX_PRODUCT_PLANS)
        throw new ConflictException("Product plan limit reached");
      const id = randomUUID();
      const [inserted] = await q.query(
        "INSERT INTO product_plans(id,organization_id,application_id,code,latest_version) VALUES($1,$2,$3,$4,1) ON CONFLICT(application_id,code) DO NOTHING RETURNING id",
        [id, org, app, code],
      );
      if (!inserted)
        throw new ConflictException("Product plan code already exists");
      await this.insertVersion(q, id, 1, x);
      await audit(q, "product_plan.created", p.id, org, id);
      return (await this.current(q, org, app, id))[0];
    });
  }
  async revise(
    p: Principal,
    org: string,
    app: string,
    id: string,
    expected: number,
    x: ProductPlanSnapshot,
  ) {
    if (!validPlanSnapshot(x)) throw new BadRequestException("Invalid product plan");
    return this.db.tx(async (q) => {
      await this.scope(q, p, org, app);
      const [previous] = await this.current(q, org, app, id);
      if (!previous) throw new NotFoundException();
      if (previous.version !== expected)
        throw new ConflictException(
          "Product plan changed; reload before editing",
        );
      const revision = nextRevision(previous.version, expected);
      if (revision === null)
        throw new ConflictException("Product plan revision limit reached");
      await this.insertVersion(q, id, revision, x);
      await q.query("UPDATE product_plans SET latest_version=$2 WHERE id=$1", [
        id,
        revision,
      ]);
      await audit(q, "product_plan.revised", p.id, org, id);
      return (await this.current(q, org, app, id))[0];
    });
  }
}
