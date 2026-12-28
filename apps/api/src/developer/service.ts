import {
  Injectable,
  ForbiddenException,
  BadRequestException,
  UnauthorizedException,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { assertCapacity, consumeQuota } from "../saas/quota.js";
import { Database, type Sql } from "../platform/db.js";
import { readSecrets } from "../platform/config.js";
import { audit, IdentityService } from "../identity/service.js";
import type { Principal } from "../directory/management.js";
import {
  createClientSecret,
  revokeClientTokens,
  audience,
} from "../protocol/client-policy.js";
const keyPattern =
  /^(?:iamk_|imbk_)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
const digest = (id: string, secret: string) =>
  createHmac("sha256", readSecrets().otpKey)
    .update("business-api-key:v1:" + id + ":" + secret)
    .digest("hex");
@Injectable()
export class DeveloperService {
  constructor(
    private db: Database,
    private identities: IdentityService,
  ) {}
  async authorize(p: Principal, org: string, q: Sql = this.db) {
    if (p.client !== "imbria-developer") throw new ForbiddenException();
    const [m] = await q.query(
      "SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id JOIN identities i ON i.id=m.identity_id WHERE m.organization_id=$1 AND m.identity_id=$2 AND m.org_admin AND m.enabled AND o.enabled AND i.enabled",
      [org, p.id],
    );
    if (!m) throw new ForbiddenException();
  }
  async organizations(p: Principal) {
    if (p.client !== "imbria-developer") throw new ForbiddenException();
    return this.db.query(
      "SELECT o.id,o.name,o.slug FROM organizations o JOIN memberships m ON m.organization_id=o.id WHERE m.identity_id=$1 AND m.enabled AND m.org_admin AND o.enabled ORDER BY o.name",
      [p.id],
    );
  }
  async authorizationMode(p: Principal, org: string) {
    await this.authorize(p, org);
    const [row] = await this.db.query(
      "SELECT authorization_mode AS mode FROM organizations WHERE id=$1",
      [org],
    );
    return row;
  }
  async setAuthorizationMode(
    p: Principal, org: string,
    mode: "centralized" | "identity_only",
    expectedMode: "centralized" | "identity_only",
  ) {
    return this.db.tx(async (q) => {
      await this.authorize(p, org, q);
      // An optimistic compare-and-set avoids silently overwriting another admin.
      const [row] = await q.query(
        "UPDATE organizations o SET authorization_mode=$2 WHERE o.id=$1 AND o.authorization_mode=$3 AND o.enabled AND EXISTS (SELECT 1 FROM memberships m JOIN identities i ON i.id=m.identity_id WHERE m.organization_id=o.id AND m.identity_id=$4 AND m.enabled AND m.org_admin AND i.enabled) RETURNING authorization_mode AS mode",
        [org, mode, expectedMode, p.id],
      );
      if (!row) throw new ConflictException("Authorization mode or access changed; reload settings");
      if (mode !== expectedMode)
        await audit(q, "organization.authorization_mode_changed", p.id, org, mode);
      return row;
    });
  }
  async apps(p: Principal, org: string) {
    await this.authorize(p, org);
    return this.db.query(
      "SELECT id,name,auth_type,redirect_uris,enabled,machine_target_id,machine_scopes,secret_rotated_at,platform_managed FROM applications WHERE organization_id=$1 ORDER BY name",
      [org],
    );
  }
  async scopes(p: Principal, org: string, app: string) {
    await this.authorize(p, org);
    await this.target(this.db, org, app);
    return this.db.query(
      "SELECT code FROM permissions WHERE application_id=$1 ORDER BY code",
      [app],
    );
  }
  private async target(q: Sql, org: string, app: string) {
    const [r] = await q.query(
      "SELECT id,auth_type FROM applications WHERE id=$1 AND organization_id=$2 AND enabled AND auth_type<>'machine'",
      [app, org],
    );
    if (!r) throw new NotFoundException();
    return r;
  }
  private async approvedScopes(q: Sql, app: string, scopes: string[]) {
    const values = [...new Set(scopes)];
    const rows = await q.query(
      "SELECT code FROM permissions WHERE application_id=$1 AND code=ANY($2::text[])",
      [app, values],
    );
    if (!values.length || rows.length !== values.length)
      throw new BadRequestException("Unknown application permission");
    return values;
  }
  async list(p: Principal, org: string) {
    await this.authorize(p, org);
    return this.db.query(
      "SELECT id,application_id,label,preview,scopes,created_at,expires_at,revoked_at,last_used_at,use_count::text AS use_count FROM developer_api_keys WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 200",
      [org],
    );
  }
  private async issue(
    q: Sql,
    p: Principal,
    org: string,
    input: {
      label: string;
      applicationId: string;
      scopes: string[];
      days: number;
    },
  ) {
    await assertCapacity(q, org, "keys");
    await this.target(q, org, input.applicationId);
    const scopes = await this.approvedScopes(
      q,
      input.applicationId,
      input.scopes,
    );
    const id = randomUUID(),
      secret = randomBytes(32).toString("base64url"),
      key = "imbk_" + id + "." + secret;
    const [row] = await q.query(
      "INSERT INTO developer_api_keys(id,organization_id,application_id,label,digest,preview,scopes,created_by,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+$9*interval '1 day') RETURNING id,expires_at",
      [
        id,
        org,
        input.applicationId,
        input.label,
        digest(id, secret),
        "imbk_" + id.slice(0, 8) + "…",
        JSON.stringify(scopes),
        p.id,
        input.days,
      ],
    );
    await audit(q, "api_key.created", p.id, org, id);
    return { id, key, expiresAt: row.expires_at };
  }
  async create(
    p: Principal,
    org: string,
    input: {
      label: string;
      applicationId: string;
      scopes: string[];
      days: number;
    },
  ) {
    await this.identities.throttle("api-key-create:" + p.id, 30, 3600);
    return this.db.tx(async (q) => {
      await this.authorize(p, org, q);
      return this.issue(q, p, org, input);
    });
  }
  async revoke(p: Principal, org: string, id: string) {
    return this.db.tx(async (q) => {
      await this.authorize(p, org, q);
      const [row] = await q.query(
        "UPDATE developer_api_keys SET revoked_at=now() WHERE id=$1 AND organization_id=$2 AND revoked_at IS NULL RETURNING id",
        [id, org],
      );
      if (!row) throw new NotFoundException();
      await audit(q, "api_key.revoked", p.id, org, id);
      return { ok: true };
    });
  }
  async rotate(p: Principal, org: string, id: string, days: number) {
    await this.identities.throttle("api-key-create:" + p.id, 30, 3600);
    return this.db.tx(async (q) => {
      await this.authorize(p, org, q);
      const [old] = await q.query(
        "UPDATE developer_api_keys SET revoked_at=now() WHERE id=$1 AND organization_id=$2 AND revoked_at IS NULL RETURNING *",
        [id, org],
      );
      if (!old) throw new NotFoundException();
      const replacement = await this.issue(q, p, org, {
        label: old.label,
        applicationId: old.application_id,
        scopes: old.scopes,
        days,
      });
      await audit(q, "api_key.rotated", p.id, org, id);
      return replacement;
    });
  }
  async check(raw: string, resource: string, permission: string, ip: string) {
    // Never log raw credential. Rate limit invalid requests by IP without using the
    // raw key as a bucket label.
    await this.identities.throttle("api-key-check-ip:" + ip, 600, 60);
    const parsed = raw.match(keyPattern);
    if (!parsed) throw new UnauthorizedException();
    return this.db.tx(async (q) => {
      const [key] = await q.query(
        "SELECT k.* FROM developer_api_keys k JOIN applications a ON a.id=k.application_id AND a.organization_id=k.organization_id JOIN organizations o ON o.id=k.organization_id WHERE k.id=$1 AND k.digest=$2 AND k.revoked_at IS NULL AND k.expires_at>now() AND a.enabled AND o.enabled FOR UPDATE OF k",
        [parsed[1], digest(parsed[1], parsed[2])],
      );
      if (!key) throw new UnauthorizedException();
      if (key.application_id !== resource)
        throw new ForbiddenException("Wrong API key audience");
      const allowed =
        key.scopes.includes(permission) &&
        !!(
          await q.query(
            "SELECT code FROM permissions WHERE application_id=$1 AND code=$2",
            [resource, permission],
          )
        ).length;
      if (allowed) await consumeQuota(q, key.organization_id);
      if (allowed)
        await q.query(
          "UPDATE developer_api_keys SET use_count=use_count+1,last_used_at=now() WHERE id=$1",
          [key.id],
        );
      return {
        allowed,
        keyId: key.id,
        organizationId: key.organization_id,
        resource: key.application_id,
        audience: audience(key.application_id),
      };
    });
  }
  async createClient(
    p: Principal,
    org: string,
    x: {
      id: string;
      name: string;
      authType: "public" | "confidential";
      redirectUris: string[];
      logoutUris: string[];
    },
  ) {
    if (
      [
        "imbria-console",
        "imbria-account",
        "imbria-developer",
        "imbria-sandbox-inbox",
        "iam-console",
        "iam-account",
        "iam-developer",
      ].includes(x.id)
    )
      throw new ForbiddenException();
    const secret =
      x.authType === "confidential" ? createClientSecret(x.id) : undefined;
    await this.db.tx(async (q) => {
      await this.authorize(p, org, q);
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
          secret?.ciphertext ?? null,
        ],
      );
      await audit(q, "application.created", p.id, org, x.id);
    });
    return {
      id: x.id,
      authType: x.authType,
      ...(secret ? { clientSecret: secret.secret } : {}),
    };
  }
  async rotateClient(p: Principal, org: string, id: string) {
    const cred = createClientSecret(id);
    await this.db.tx(async (q) => {
      await this.authorize(p, org, q);
      const [r] = await q.query(
        "UPDATE applications SET client_secret_ciphertext=$3,secret_rotated_at=now() WHERE id=$1 AND organization_id=$2 AND auth_type IN ('confidential','machine') AND enabled AND NOT platform_managed RETURNING id",
        [id, org, cred.ciphertext],
      );
      if (!r) throw new NotFoundException();
      await revokeClientTokens(q, id);
      await audit(q, "application.secret_rotated", p.id, org, id);
    });
    return { id, clientSecret: cred.secret };
  }
}
