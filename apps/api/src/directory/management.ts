import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Req,
  UseGuards,
  CanActivate,
  ExecutionContext,
} from "@nestjs/common";
import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Database, Sql } from "../platform/db.js";
import {
  IdentityService,
  hashPassword,
  normalizeMobile,
  audit,
} from "../identity/service.js";
import {
  createClientSecret,
  revokeClientTokens,
  audience,
} from "../protocol/client-policy.js";
import { assertCapacity } from "../saas/quota.js";
import { OidcService } from "../protocol/service.js";
import { decryptCode as readSandboxCode } from "../notification/service.js";
import { LoginUiPolicy } from "../protocol/login-ui.js";
import { config } from "../platform/config.js";
import { planContext, planAllowsPermission, planAllowsModule, effectivePermissions, type PlanPolicy, type ActiveSubscription } from "../entitlements/policy.js";
import {
  parse,
  uuid,
  slug,
  name,
  email,
  password,
  redirect,
} from "../platform/validation.js";
export type Principal = {
  id: string;
  client: string;
  grantId: string;
  sessionUid?: string;
  scopes: string[];
  expiresAt: number;
};
export type ApiRequest = Request & { principal: Principal };
@Injectable()
export class TokenGuard implements CanActivate {
  constructor(
    private oidc: OidcService,
    private identities: IdentityService,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<ApiRequest>();
    const t = req
      .get("authorization")
      ?.match(/^Bearer ([A-Za-z0-9._~-]+)$/i)?.[1];
    const p = t ? await this.oidc.principal(t) : undefined;
    if (!p || !(await this.identities.allowed(p.id, p.client)))
      throw new UnauthorizedException();
    req.principal = p;
    return true;
  }
}
@Injectable()
export class DirectoryService {
  constructor(
    private db: Database,
    private identities: IdentityService,
  ) {}
  async admin(p: Principal, org?: string) {
    if (p.client !== "imbria-console") throw new ForbiddenException();
    const u = await this.identities.user(p.id);
    if (!u) throw new UnauthorizedException();
    if (u.platform_admin) return u;
    if (
      org &&
      (
        await this.db.query(
          "SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.organization_id=$1 AND m.identity_id=$2 AND m.org_admin AND m.enabled AND o.enabled",
          [org, p.id],
        )
      ).length
    )
      return u;
    throw new ForbiddenException();
  }
  async organizations(p: Principal) {
    if (p.client !== "imbria-console") throw new ForbiddenException();
    const u = await this.identities.user(p.id);
    if (u?.platform_admin)
      return this.db.query("SELECT * FROM organizations ORDER BY name");
    return this.db.query(
      "SELECT o.* FROM organizations o JOIN memberships m ON m.organization_id=o.id WHERE m.identity_id=$1 AND m.org_admin AND m.enabled AND o.enabled ORDER BY o.name",
      [p.id],
    );
  }
  async createOrg(p: Principal, input: { slug: string; name: string }) {
    await this.admin(p);
    const id = randomUUID();
    await this.db.tx(async (q) => {
      await q.query(
        "INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)",
        [id, input.slug, input.name],
      );
      await audit(q, "organization.created", p.id, id, id);
    });
    return { id };
  }
  async app(org: string, id: string, q: Sql = this.db) {
    const [a] = await q.query(
      "SELECT * FROM applications WHERE organization_id=$1 AND id=$2",
      [org, id],
    );
    if (!a) throw new NotFoundException();
    return a;
  }
  async roles(org: string, id: string) {
    await this.app(org, id);
    return this.db.query(
      "SELECT r.id,r.name,coalesce(jsonb_agg(rp.code) FILTER(WHERE rp.code IS NOT NULL),'[]'::jsonb) AS permissions FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id WHERE r.application_id=$1 GROUP BY r.id ORDER BY r.name",
      [id],
    );
  }
  async addMember(
    p: Principal,
    org: string,
    input: {
      email: string;
      username?: string;
      name: string;
      password: string;
      mobile?: string;
      orgAdmin: boolean;
    },
  ) {
    await this.admin(p, org);
    const mobile = input.mobile ? normalizeMobile(input.mobile) : undefined;
    if (input.mobile && !mobile) throw new ForbiddenException("Invalid mobile");
    const hash = await hashPassword(input.password);
    return this.db.tx(async (q) => {
      await assertCapacity(q, org, "members");
      // Existing global identities cannot be overwritten by a tenant administrator.
      const [created] = await q.query(
        "INSERT INTO identities(id,email,mobile,name,password_hash,username) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(email) DO NOTHING RETURNING id",
        [
          randomUUID(),
          input.email,
          mobile ?? null,
          input.name,
          hash,
          input.username ?? null,
        ],
      );
      const id =
        created?.id ??
        (
          await q.query("SELECT id FROM identities WHERE email=$1", [
            input.email,
          ])
        )[0]?.id;
      if (!id) throw new ForbiddenException();
      await q.query(
        "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [org, id, input.orgAdmin],
      );
      await audit(q, "membership.added", p.id, org, id);
      return { id };
    });
  }
  async setMembership(p: Principal, org: string, id: string, enabled: boolean) {
    await this.admin(p, org);
    if (id === p.id && !enabled)
      throw new ForbiddenException("Cannot disable own membership");
    await this.db.tx(async (q) => {
      if (
        enabled &&
        !(
          await q.query(
            "SELECT 1 FROM memberships WHERE organization_id=$1 AND identity_id=$2 AND enabled",
            [org, id],
          )
        ).length
      )
        await assertCapacity(q, org, "members");
      const r = await q.query(
        "UPDATE memberships SET enabled=$3 WHERE organization_id=$1 AND identity_id=$2 RETURNING identity_id",
        [org, id, enabled],
      );
      if (!r.length) throw new NotFoundException();
      if (!enabled) {
        await q.query(
          "DELETE FROM oidc_records WHERE payload->>'accountId'=$2 AND (payload->>'clientId' IN (SELECT id FROM applications WHERE organization_id=$1) OR payload->>'clientId'='imbria-console' OR (model='ImbriaTenantSession' AND payload->>'realm'='tenant:'||$1::text))",
          [org, id],
        );
      }
      await audit(
        q,
        enabled ? "membership.enabled" : "membership.disabled",
        p.id,
        org,
        id,
      );
    });
  }
  // One snapshot covers membership, application status, identity, roles and
  // explicit denies. Neither caller-provided tenant IDs nor platform roles
  // may widen the application token's authorization.
  private async applicationContext(p: Principal) {
    if (
      !p.scopes.includes("openid") ||
      ["imbria-console", "imbria-account", "imbria-developer"].includes(
        p.client,
      )
    )
      throw new ForbiddenException("Application user token required");
    const [context] = await this.db.query<{
      organization_id:string;
      authorization_mode:"centralized"|"identity_only";
      name:string; username:string|null; email:string|null; email_verified_at:string|null; mobile:string|null;
      roles:{id:string;name:string}[]; acl_permissions:string[];
      plan_policy:PlanPolicy|null; active_subscriptions:ActiveSubscription[];
    }>(
      `WITH target AS (
        SELECT a.id,a.organization_id,o.authorization_mode,i.name,i.username,i.email,i.email_verified_at,i.mobile
        FROM applications a JOIN memberships m ON m.organization_id=a.organization_id AND m.identity_id=$1
        JOIN organizations o ON o.id=a.organization_id JOIN identities i ON i.id=m.identity_id
        WHERE a.id=$2 AND a.enabled AND o.enabled AND m.enabled AND i.enabled
      ), plan_policy AS (
        SELECT p.catalog_application_id,p.permission_modules
        FROM application_plan_policies p JOIN target t ON t.id=p.application_id AND t.organization_id=p.organization_id
      ), active_subscriptions AS (
        SELECT s.id,s.plan_id,s.plan_version,v.name,v.modules,s.starts_at,s.ends_at
        FROM business_plan_subscriptions s
        JOIN target t ON t.id=s.application_id AND t.organization_id=s.organization_id
        JOIN plan_policy p ON p.catalog_application_id=s.catalog_application_id
        JOIN product_plan_versions v ON v.plan_id=s.plan_id AND v.version=s.plan_version
        WHERE s.revoked_at IS NULL AND s.starts_at<=now() AND s.ends_at>now() AND v.enabled
      ), assigned_roles AS (
        SELECT r.id,r.name FROM assignments x JOIN roles r ON r.id=x.role_id
        JOIN target t ON t.id=r.application_id WHERE x.identity_id=$1
        UNION
        SELECT r.id,r.name FROM access_group_members gm JOIN access_groups g ON g.id=gm.group_id
        JOIN access_group_roles gr ON gr.group_id=g.id JOIN roles r ON r.id=gr.role_id
        JOIN target t ON t.id=r.application_id AND t.organization_id=g.organization_id
        WHERE gm.identity_id=$1
      ), grants AS (
        SELECT rp.code FROM assigned_roles r JOIN role_permissions rp ON rp.role_id=r.id
        JOIN target t ON t.id=rp.application_id
        UNION
        SELECT ao.code FROM access_overrides ao JOIN target t ON t.id=ao.application_id
        WHERE ao.identity_id=$1 AND ao.allowed
      ), effective AS (
        SELECT DISTINCT grants.code FROM grants WHERE NOT EXISTS(
          SELECT 1 FROM access_overrides d WHERE d.identity_id=$1
          AND d.application_id=$2 AND d.code=grants.code AND NOT d.allowed
        )
      )
      SELECT target.*,
        CASE WHEN target.authorization_mode='centralized' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id) FROM assigned_roles),'[]'::jsonb) ELSE '[]'::jsonb END AS roles,
        CASE WHEN target.authorization_mode='centralized' THEN COALESCE((SELECT jsonb_agg(code ORDER BY code) FROM effective),'[]'::jsonb) ELSE '[]'::jsonb END AS acl_permissions,
        (SELECT to_jsonb(p) FROM plan_policy p) AS plan_policy,
        COALESCE((SELECT jsonb_agg(s) FROM active_subscriptions s),'[]'::jsonb) AS active_subscriptions
      FROM target`,
      [p.id, p.client],
    );
    if (!context) throw new ForbiddenException();
    const policy = context.plan_policy as PlanPolicy | null;
    const plan = planContext(policy, context.active_subscriptions as ActiveSubscription[]);
    const mapping = policy?.permission_modules ?? [];
    const mode = context.authorization_mode as "centralized" | "identity_only";
    const acl = context.acl_permissions as string[];
    return {...context, plan, mapping, acl, mode, permissions:effectivePermissions(mode,acl,plan,mapping)};
  }
  async permissions(p: Principal) {
    const context = await this.applicationContext(p);
    return {
      subject: p.id,
      application: p.client,
      organizationId: context.organization_id,
      authorizationMode: context.mode,
      planEntitlements: context.plan,
      roles: context.roles as { id: string; name: string }[],
      permissions: context.permissions as string[],
    };
  }
  async accessDecision(p: Principal, permission: string) {
    const context = await this.applicationContext(p);
    const aclAllowed = context.mode === "centralized" ? context.acl.includes(permission) : null;
    const planAllowed = planAllowsPermission(context.plan,context.mapping,permission);
    return {
      subject:p.id,application:p.client,organizationId:context.organization_id,
      authorizationMode:context.mode,roles:context.roles,permissions:context.permissions,
      planEntitlements:context.plan,aclAllowed,planAllowed,allowed:aclAllowed === true && planAllowed,
    };
  }
  async moduleDecision(p: Principal,module: string) {
    const context=await this.applicationContext(p);
    return {subject:p.id,application:p.client,organizationId:context.organization_id,
      authorizationMode:context.mode,module,planEntitlements:context.plan,
      planAllowed:planAllowsModule(context.plan,module)};
  }
  async profile(p: Principal) {
    const context = await this.applicationContext(p);
    return {
      issuer: config.origin + "/oidc",
      subject: p.id,
      application: p.client,
      organizationId: context.organization_id,
      authorizationMode: context.mode,
      planEntitlements: context.plan,
      tokenExpiresAt: p.expiresAt,
      roles: context.roles as { id: string; name: string }[],
      permissions: context.permissions as string[],
      ...(p.scopes.includes("profile")
        ? {
            name: context.name,
            username: context.username,
          }
        : {}),
      ...(p.scopes.includes("email")
        ? {
            email: context.email,
            emailVerified: !!context.email_verified_at,
          }
        : {}),
      ...(p.scopes.includes("phone")
        ? {
            mobile: context.mobile,
            // A stored mobile or a sandbox OTP is not durable proof of ownership.
            mobileVerified: false,
          }
        : {}),
    };
  }
}
const orgBody = z.object({ slug, name }).strict();
const memberBody = z
  .object({
    email,
    name,
    password,
    username: z
      .string()
      .regex(/^[a-z][a-z0-9._-]{2,63}$/)
      .optional(),
    mobile: z.string().max(25).optional(),
    orgAdmin: z.boolean().default(false),
  })
  .strict();
const appBody = z
  .object({
    id: slug,
    name,
    redirectUris: z.array(redirect).min(1).max(10),
    logoutUris: z.array(redirect).max(10).default([]),
    authType: z.enum(["public", "confidential"]).default("public"),
  })
  .strict();
const roleBody = z
  .object({
    name,
    permissions: z
      .array(z.string().regex(/^[a-z][a-z0-9._:-]{1,79}$/))
      .max(100),
  })
  .strict();
@Controller("api/v1")
@UseGuards(TokenGuard)
export class ManagementController {
  constructor(
    private db: Database,
    private directory: DirectoryService,
    private identities: IdentityService,
    private loginUi: LoginUiPolicy,
  ) {}
  private oid(v: string) {
    return parse(uuid, v);
  }
  @Get("me")
  async me(@Req() r: ApiRequest) {
    const u = await this.identities.user(r.principal.id);
    if (!u) throw new UnauthorizedException();
    const p = r.principal;
    return {
      id: u.id,
      ...(p.scopes.includes("email") ? { email: u.email } : {}),
      ...(p.scopes.includes("profile") ? { name: u.name } : {}),
      platformAdmin: p.client === "imbria-console" && u.platform_admin,
      client: p.client,
    };
  }
  @Get("organizations")
  list(@Req() r: ApiRequest) {
    return this.directory.organizations(r.principal);
  }
  @Post("organizations")
  create(@Req() r: ApiRequest, @Body() b: unknown) {
    return this.directory.createOrg(r.principal, parse(orgBody, b));
  }
  @Get("organizations/:org/users")
  async users(@Req() r: ApiRequest, @Param("org") v: string) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    return this.db.query(
      "SELECT i.id,i.email,i.username,i.name,i.mobile,i.email_verified_at,m.org_admin,m.enabled FROM memberships m JOIN identities i ON i.id=m.identity_id WHERE m.organization_id=$1 ORDER BY i.name",
      [org],
    );
  }
  @Post("organizations/:org/users")
  addUser(@Req() r: ApiRequest, @Param("org") v: string, @Body() b: unknown) {
    return this.directory.addMember(
      r.principal,
      this.oid(v),
      parse(memberBody, b),
    );
  }
  @Patch("organizations/:org/users/:id")
  async status(
    @Req() r: ApiRequest,
    @Param("org") v: string,
    @Param("id") id: string,
    @Body() b: unknown,
  ) {
    await this.directory.setMembership(
      r.principal,
      this.oid(v),
      this.oid(id),
      parse(z.object({ enabled: z.boolean() }).strict(), b).enabled,
    );
    return { ok: true };
  }
  @Get("organizations/:org/applications")
  async apps(@Req() r: ApiRequest, @Param("org") v: string) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    return this.db.query(
      "SELECT id,organization_id,name,redirect_uris,logout_uris,enabled,created_at,login_ui_origin,auth_type,machine_target_id,machine_scopes,secret_rotated_at FROM applications WHERE organization_id=$1 ORDER BY name",
      [org],
    );
  }
  @Post("organizations/:org/applications")
  async createApp(
    @Req() r: ApiRequest,
    @Param("org") v: string,
    @Body() b: unknown,
  ) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    const x = parse(appBody, b);
    if (
      [
        "imbria-console",
        "imbria-account",
        "imbria-developer",
        "iam-console",
        "iam-account",
        "iam-developer",
      ].includes(x.id)
    )
      throw new ForbiddenException();
    const credential =
      x.authType === "confidential" ? createClientSecret(x.id) : undefined;
    await this.db.tx(async (q) => {
      await assertCapacity(q, org, "apps");
      await q.query(
        "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext,secret_rotated_at) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7::text IS NULL THEN NULL ELSE now() END)",
        [
          x.id,
          org,
          x.name,
          JSON.stringify(x.redirectUris),
          JSON.stringify(x.logoutUris),
          x.authType,
          credential?.ciphertext ?? null,
        ],
      );
      await audit(q, "application.created", r.principal.id, org, x.id);
    });
    return {
      id: x.id,
      authType: x.authType,
      ...(credential ? { clientSecret: credential.secret } : {}),
    };
  }

  @Post("organizations/:org/machine-clients")
  async createMachine(
    @Req() r: ApiRequest,
    @Param("org") value: string,
    @Body() b: unknown,
  ) {
    const org = this.oid(value);
    await this.directory.admin(r.principal, org);
    const x = parse(
      z
        .object({
          id: slug,
          name,
          targetId: slug,
          scopes: z
            .array(z.string().regex(/^[a-z][a-z0-9._:-]{1,79}$/))
            .min(1)
            .max(100),
        })
        .strict(),
      b,
    );
    if (
      [
        "imbria-console",
        "imbria-account",
        "imbria-developer",
        "iam-console",
        "iam-account",
        "iam-developer",
      ].includes(x.id) ||
      x.id === x.targetId
    )
      throw new ForbiddenException();
    const credential = createClientSecret(x.id);
    await this.db.tx(async (q) => {
      await assertCapacity(q, org, "apps");
      const target = await this.directory.app(org, x.targetId, q);
      if (!target.enabled || target.auth_type !== "confidential")
        throw new BadRequestException(
          "Machine target must be an enabled confidential application",
        );
      const scopes = [...new Set(x.scopes)];
      const valid = await q.query(
        "SELECT code FROM permissions WHERE application_id=$1 AND code=ANY($2::text[])",
        [x.targetId, scopes],
      );
      if (valid.length !== scopes.length)
        throw new BadRequestException("Unknown target permission");
      await q.query(
        "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext,machine_target_id,machine_scopes,secret_rotated_at) VALUES($1,$2,$3,'[]','[]','machine',$4,$5,$6,now())",
        [
          x.id,
          org,
          x.name,
          credential.ciphertext,
          x.targetId,
          JSON.stringify(scopes),
        ],
      );
      await audit(q, "machine.created", r.principal.id, org, x.id);
    });
    return {
      id: x.id,
      clientSecret: credential.secret,
      audience: audience(x.targetId),
    };
  }
  @Post("organizations/:org/applications/:app/rotate-secret")
  async rotateSecret(
    @Req() r: ApiRequest,
    @Param("org") value: string,
    @Param("app") app: string,
  ) {
    const org = this.oid(value);
    await this.directory.admin(r.principal, org);
    const credential = createClientSecret(app);
    await this.db.tx(async (q) => {
      const target = await this.directory.app(org, app, q);
      if (target.auth_type === "public" || !target.enabled)
        throw new BadRequestException("No confidential secret to rotate");
      await q.query(
        "UPDATE applications SET client_secret_ciphertext=$3,secret_rotated_at=now() WHERE organization_id=$1 AND id=$2",
        [org, app, credential.ciphertext],
      );
      await revokeClientTokens(q, app);
      await audit(q, "application.secret_rotated", r.principal.id, org, app);
    });
    return { id: app, clientSecret: credential.secret };
  }

  @Patch("organizations/:org/applications/:app/login-ui")
  async configureLoginUi(
    @Req() r: ApiRequest,
    @Param("org") value: string,
    @Param("app") app: string,
    @Body() b: unknown,
  ) {
    const org = this.oid(value);
    // Tenant administrators cannot delegate credential-entry UI themselves.
    await this.directory.admin(r.principal);
    const { origin } = parse(
      z.object({ origin: z.string().max(300).nullable() }).strict(),
      b,
    );
    this.loginUi.validateConfiguredOrigin(origin);
    await this.db.tx(async (q) => {
      await this.directory.app(org, app, q);
      await q.query(
        "UPDATE applications SET login_ui_origin=$3 WHERE organization_id=$1 AND id=$2",
        [org, app, origin],
      );
      await audit(q, "application.login_ui_updated", r.principal.id, org, app);
    });
    return { origin };
  }
  @Get("organizations/:org/applications/:app/roles")
  async roles(
    @Req() r: ApiRequest,
    @Param("org") v: string,
    @Param("app") id: string,
  ) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    return this.directory.roles(org, id);
  }
  @Post("organizations/:org/applications/:app/roles")
  async createRole(
    @Req() r: ApiRequest,
    @Param("org") v: string,
    @Param("app") app: string,
    @Body() b: unknown,
  ) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    await this.directory.app(org, app);
    const x = parse(roleBody, b);
    const id = randomUUID();
    await this.db.tx(async (q) => {
      await q.query(
        "INSERT INTO roles(id,application_id,name) VALUES($1,$2,$3)",
        [id, app, x.name],
      );
      for (const code of new Set(x.permissions)) {
        await q.query(
          "INSERT INTO permissions(application_id,code) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [app, code],
        );
        await q.query(
          "INSERT INTO role_permissions(role_id,application_id,code) VALUES($1,$2,$3)",
          [id, app, code],
        );
      }
      await audit(q, "role.created", r.principal.id, org, id);
    });
    return { id };
  }
  @Post("organizations/:org/applications/:app/assignments")
  async assign(
    @Req() r: ApiRequest,
    @Param("org") v: string,
    @Param("app") app: string,
    @Body() b: unknown,
  ) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    await this.directory.app(org, app);
    const x = parse(
      z
        .object({
          identityId: uuid,
          roleId: uuid,
          enabled: z.boolean().default(true),
        })
        .strict(),
      b,
    );
    await this.db.tx(async (q) => {
      const ok = await q.query(
        "SELECT 1 FROM memberships m JOIN roles r ON r.application_id=$3 WHERE m.organization_id=$1 AND m.identity_id=$2 AND m.enabled AND r.id=$4",
        [org, x.identityId, app, x.roleId],
      );
      if (!ok.length) throw new NotFoundException();
      if (x.enabled)
        await q.query(
          "INSERT INTO assignments(identity_id,role_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [x.identityId, x.roleId],
        );
      else
        await q.query(
          "DELETE FROM assignments WHERE identity_id=$1 AND role_id=$2",
          [x.identityId, x.roleId],
        );
      await audit(
        q,
        x.enabled ? "role.assigned" : "role.revoked",
        r.principal.id,
        org,
        x.roleId,
      );
    });
    return { ok: true };
  }
  @Get("organizations/:org/applications/:app/assignments")
  async assignments(
    @Req() r: ApiRequest,
    @Param("org") v: string,
    @Param("app") app: string,
  ) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    await this.directory.app(org, app);
    return this.db.query(
      "SELECT x.identity_id,x.role_id FROM assignments x JOIN roles r ON r.id=x.role_id JOIN memberships m ON m.identity_id=x.identity_id AND m.organization_id=$2 WHERE r.application_id=$1 AND m.enabled",
      [app, org],
    );
  }
  @Get("organizations/:org/audit")
  async events(@Req() r: ApiRequest, @Param("org") v: string) {
    const org = this.oid(v);
    await this.directory.admin(r.principal, org);
    return this.db.query(
      "SELECT * FROM audit_events WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 100",
      [org],
    );
  }
  @Get("profile")
  profile(@Req() r: ApiRequest) {
    return this.directory.profile(r.principal);
  }
  @Get("access/me")
  permissionList(@Req() r: ApiRequest) {
    return this.directory.permissions(r.principal);
  }
  @Post("access/check")
  async check(@Req() r: ApiRequest, @Body() b: unknown) {
    const { permission } = parse(
      z.object({ permission: z.string().max(80) }).strict(),
      b,
    );
    return this.directory.accessDecision(r.principal,permission);
  }
  @Post("access/plan/check")
  async planCheck(@Req() r:ApiRequest,@Body() b:unknown){
    const {module}=parse(z.object({module:z.string().regex(/^[a-z][a-z0-9._-]{0,62}$/)}).strict(),b);
    return this.directory.moduleDecision(r.principal,module);
  }
  @Get("sandbox/messages")
  async sandbox(@Req() r: ApiRequest) {
    await this.directory.admin(r.principal);
    if (config.production || config.otpMode !== "sandbox")
      throw new NotFoundException();
    const rows = await this.db.query(
      "SELECT id,interaction_id,recipient,ciphertext,created_at,expires_at FROM sandbox_messages WHERE expires_at>now() ORDER BY created_at DESC LIMIT 50",
    );
    return rows.map(({ ciphertext, interaction_id, ...m }) => ({
      ...m,
      code: readSandboxCode(interaction_id, ciphertext),
    }));
  }
  @Post("identities/:id/google")
  async linkGoogle(
    @Req() r: ApiRequest,
    @Param("id") v: string,
    @Body() b: unknown,
  ) {
    await this.directory.admin(r.principal);
    const id = this.oid(v);
    const x = parse(
      z.object({ subject: z.string().regex(/^[0-9]{5,64}$/) }).strict(),
      b,
    );
    await this.db.tx(async (q) => {
      await q.query(
        "INSERT INTO external_identities(issuer,subject,identity_id) VALUES($1,$2,$3)",
        ["https://accounts.google.com", x.subject, id],
      );
      await audit(q, "identity.google_linked", r.principal.id, null, id);
    });
    return { ok: true };
  }
  @Get("sessions")
  async sessions(@Req() r: ApiRequest) {
    return this.db.query(
      "SELECT id,payload->>'uid' AS uid,payload->>'loginTs' AS login_ts,expires_at FROM oidc_records WHERE model='Session' AND payload->>'accountId'=$1 AND expires_at>now()",
      [r.principal.id],
    );
  }
  @Post("sessions/revoke-all")
  async revoke(@Req() r: ApiRequest) {
    await this.db.tx(async (q) => {
      await q.query("DELETE FROM oidc_records WHERE payload->>'accountId'=$1", [
        r.principal.id,
      ]);
      await audit(q, "sessions.revoked", r.principal.id, null, r.principal.id);
    });
    return { ok: true };
  }
}
