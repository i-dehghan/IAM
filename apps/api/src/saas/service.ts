import {
  Injectable,
  ForbiddenException,
  BadRequestException,
  UnauthorizedException,
  ServiceUnavailableException,
  NotFoundException,
} from "@nestjs/common";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { getDomain } from "tldts";
import { z } from "zod";
import { PublicCatalogCache } from "../operations/cache.js";
import { Database, type Sql } from "../platform/db.js";
import { config, readSecrets } from "../platform/config.js";
import { DirectoryService, type Principal } from "../directory/management.js";
import {
  IdentityService,
  hashPassword,
  verifyPassword,
  audit,
} from "../identity/service.js";
import { encryptCode } from "../notification/service.js";
const digest = (purpose: string, value: string) =>
  createHmac("sha256", readSecrets().otpKey)
    .update("saas:v1:" + purpose + ":" + value)
    .digest("hex");
export const signupToken = /^[A-Za-z0-9_-]{43}$/;
@Injectable()
export class SaasService {
  constructor(
    private db: Database,
    private identities: IdentityService,
    private directory: DirectoryService,
    private catalog: PublicCatalogCache,
  ) {}
  async plans() {
    const schema = z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        max_members: z.number().int().positive(),
        max_apps: z.number().int().positive(),
        max_keys: z.number().int().positive(),
        max_checks: z.number().int().positive(),
      }),
    );
    const cached = schema.safeParse(await this.catalog.get());
    if (cached.success) return cached.data;
    const rows = await this.db.query(
      "SELECT id,name,max_members,max_apps,max_keys,max_checks FROM saas_plans WHERE enabled ORDER BY max_members",
    );
    await this.catalog.put(rows);
    return rows;
  }
  async request(
    input: { slug: string; name: string; email: string },
    ip: string,
  ) {
    await this.identities.throttle("signup-ip:" + ip, 10, 3600);
    await this.identities.throttle("signup-email:" + input.email, 3, 600);
    if (config.emailMode === "disabled")
      throw new ServiceUnavailableException("Email delivery unavailable");
    await this.db.tx(async (q) => {
      // Do not leak availability from a public registration request. No tenant exists
      // before proof of email possession and an actual successful final transaction.
      if (
        (
          await q.query("SELECT 1 FROM organizations WHERE slug=$1", [
            input.slug,
          ])
        ).length
      )
        return;
      const token = randomBytes(32).toString("base64url"),
        id = randomUUID();
      await q.query(
        "INSERT INTO account_actions(id,digest,kind,email,expires_at) VALUES($1,$2,'invite',$3,now()+interval '60 minutes')",
        [id, digest("onboard", token), input.email],
      );
      await q.query(
        "INSERT INTO saas_signup(action_id,slug,name) VALUES($1,$2,$3)",
        [id, input.slug, input.name],
      );
      await q.query(
        "INSERT INTO account_notices(id,action_id,recipient,kind,ciphertext,expires_at,state) VALUES($1,$2,$3,'onboard',$4,now()+interval '60 minutes',$5)",
        [
          randomUUID(),
          id,
          input.email,
          encryptCode(
            "account:" + id,
            config.origin + "/account/onboard/accept#" + token,
          ),
          config.emailMode === "sandbox" ? "sandbox" : "pending",
        ],
      );
    });
    return { accepted: true };
  }
  async accept(
    input: { token: string; name: string; password: string },
    ip: string,
  ) {
    await this.identities.throttle("signup-accept-ip:" + ip, 15, 300);
    const [signup] = await this.db.query(
      "SELECT a.id,a.email,s.slug,s.name FROM account_actions a JOIN saas_signup s ON s.action_id=a.id WHERE a.digest=$1 AND a.used_at IS NULL AND a.expires_at>now()",
      [digest("onboard", input.token)],
    );
    if (!signup)
      throw new BadRequestException("Onboarding link invalid or expired");
    const existing = await this.identities.lookup(signup.email);
    if (
      existing &&
      (!existing.enabled ||
        !(await verifyPassword(input.password, existing.password_hash)))
    )
      throw new UnauthorizedException("Use existing account password");
    const hashed = existing ? null : await hashPassword(input.password);
    return this.db.tx(async (q) => {
      const [consumed] = await q.query(
        "UPDATE account_actions a SET used_at=now() FROM saas_signup s WHERE a.id=s.action_id AND a.id=$1 AND a.used_at IS NULL AND a.expires_at>now() RETURNING a.id",
        [signup.id],
      );
      if (!consumed)
        throw new BadRequestException("Onboarding link invalid or expired");
      const id = existing?.id ?? randomUUID(),
        org = randomUUID();
      if (existing) {
        const [active] = await q.query(
          "UPDATE identities SET email_verified_at=coalesce(email_verified_at,now()) WHERE id=$1 AND enabled AND password_hash=$2 RETURNING id",
          [id, existing.password_hash],
        );
        if (!active) throw new UnauthorizedException();
      } else
        await q.query(
          "INSERT INTO identities(id,email,name,password_hash,email_verified_at) VALUES($1,$2,$3,$4,now())",
          [id, signup.email, input.name, hashed],
        );
      // Signup always chooses the free/configurable starter policy; no billing or purchase.
      const [plan] = await q.query(
        "SELECT id FROM saas_plans WHERE id='starter' AND enabled",
      );
      if (!plan)
        throw new ServiceUnavailableException("Starter onboarding unavailable");
      await q.query(
        "INSERT INTO organizations(id,slug,name,brand_name,plan_id) VALUES($1,$2,$3,$3,'starter')",
        [org, signup.slug, signup.name],
      );
      await q.query(
        "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,true)",
        [org, id],
      );
      await audit(q, "organization.onboarded", id, org, org);
      return { ok: true, organizationId: org };
    });
  }
  private async orgAdmin(p: Principal, org: string) {
    if (p.client === "imbria-console") {
      await this.directory.admin(p, org);
      return;
    }
    if (p.client !== "imbria-developer") throw new ForbiddenException();
    if (
      !(
        await this.db.query(
          "SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.identity_id=$1 AND m.organization_id=$2 AND m.org_admin AND m.enabled AND o.enabled",
          [p.id, org],
        )
      ).length
    )
      throw new ForbiddenException();
  }
  async overview(p: Principal, org: string) {
    await this.orgAdmin(p, org);
    const [o] = await this.db.query(
      "SELECT o.id,o.name,o.slug,o.plan_id,o.brand_name,o.brand_color,p.max_members,p.max_apps,p.max_keys,p.max_checks,(SELECT count(*)::int FROM memberships m WHERE m.organization_id=o.id AND m.enabled) AS members,(SELECT count(*)::int FROM applications a WHERE a.organization_id=o.id AND a.enabled) AS apps,(SELECT count(*)::int FROM developer_api_keys k WHERE k.organization_id=o.id AND k.revoked_at IS NULL AND k.expires_at>now()) AS keys,coalesce((SELECT checks FROM saas_usage u WHERE u.organization_id=o.id AND u.month=date_trunc('month',now() AT TIME ZONE 'UTC')::date),0)::text AS monthly_checks FROM organizations o LEFT JOIN saas_plans p ON p.id=o.plan_id WHERE o.id=$1",
      [org],
    );
    if (!o) throw new NotFoundException();
    const domains = await this.db.query(
      "SELECT hostname,verified_at,expires_at FROM organization_domains WHERE organization_id=$1 ORDER BY hostname",
      [org],
    );
    return { ...o, domains };
  }
  async assignPlan(p: Principal, org: string, planId: string) {
    await this.directory.admin(p);
    await this.db.tx(async (q) => {
      const [r] = await q.query(
        "UPDATE organizations SET plan_id=$2 WHERE id=$1 AND EXISTS(SELECT 1 FROM saas_plans WHERE id=$2 AND enabled) RETURNING id",
        [org, planId],
      );
      if (!r) throw new NotFoundException();
      await audit(q, "organization.plan_changed", p.id, org, planId);
    });
    return { ok: true };
  }
  async updatePlan(
    p: Principal,
    plan: {
      id: string;
      name: string;
      members: number;
      apps: number;
      keys: number;
      checks: number;
    },
  ) {
    await this.directory.admin(p);
    await this.db.query(
      "INSERT INTO saas_plans(id,name,max_members,max_apps,max_keys,max_checks) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET name=excluded.name,max_members=excluded.max_members,max_apps=excluded.max_apps,max_keys=excluded.max_keys,max_checks=excluded.max_checks",
      [plan.id, plan.name, plan.members, plan.apps, plan.keys, plan.checks],
    );
    await audit(this.db, "plan.updated", p.id, null, plan.id);
    await this.catalog.invalidate();
    return { ok: true };
  }
  async branding(p: Principal, org: string, label: string, color: string) {
    await this.orgAdmin(p, org);
    await this.db.tx(async (q) => {
      await q.query(
        "UPDATE organizations SET brand_name=$2,brand_color=$3 WHERE id=$1",
        [org, label, color],
      );
      await audit(q, "organization.brand_updated", p.id, org, org);
    });
    return { ok: true };
  }
  async domainRequest(p: Principal, org: string, hostname: string) {
    await this.orgAdmin(p, org);
    await this.identities.throttle("domain-request:" + p.id, 10, 3600);
    hostname = hostname.toLowerCase();
    if (
      !getDomain(hostname, { allowPrivateDomains: true }) ||
      !/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname) ||
      hostname.length > 253
    )
      throw new BadRequestException("Invalid public DNS hostname");
    const verification =
      "imbria-domain=" + randomBytes(32).toString("base64url");
    // A verified domain cannot be reassigned to another organization.
    const [r] = await this.db.query(
      "INSERT INTO organization_domains(hostname,organization_id,challenge_digest,expires_at) VALUES($1,$2,$3,now()+interval '24 hours') ON CONFLICT(hostname) DO UPDATE SET organization_id=excluded.organization_id,challenge_digest=excluded.challenge_digest,expires_at=excluded.expires_at WHERE organization_domains.verified_at IS NULL AND (organization_domains.organization_id=$2 OR organization_domains.expires_at<=now()) RETURNING hostname",
      [hostname, org, digest("domain", verification)],
    );
    if (!r) throw new BadRequestException("Domain already registered");
    return {
      hostname,
      recordName: "_imbria-domain." + hostname,
      recordType: "TXT",
      value: verification,
    };
  }
  async domainVerify(
    p: Principal,
    org: string,
    hostname: string,
    lookup: typeof resolveTxt = resolveTxt,
  ) {
    await this.orgAdmin(p, org);
    await this.identities.throttle("domain-verify:" + p.id, 10, 3600);
    hostname = hostname.toLowerCase();
    const [row] = await this.db.query(
      "SELECT challenge_digest FROM organization_domains WHERE hostname=$1 AND organization_id=$2 AND verified_at IS NULL AND expires_at>now()",
      [hostname, org],
    );
    if (!row)
      throw new BadRequestException(
        "Domain verification expired or unavailable",
      );
    let values: string[][];
    try {
      values = await lookup("_imbria-domain." + hostname);
    } catch {
      throw new BadRequestException("DNS verification record not found");
    }
    if (
      !values.some((v) => digest("domain", v.join("")) === row.challenge_digest)
    )
      throw new BadRequestException("DNS ownership verification failed");
    const [r] = await this.db.query(
      "UPDATE organization_domains SET verified_at=now() WHERE hostname=$1 AND organization_id=$2 AND challenge_digest=$3 AND expires_at>now() AND verified_at IS NULL RETURNING hostname",
      [hostname, org, row.challenge_digest],
    );
    if (!r) throw new BadRequestException("Domain verification changed");
    return {
      verified: true,
      hostname,
      routing: "operator-configuration-required",
    };
  }
}
