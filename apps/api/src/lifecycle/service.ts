import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { Database, type Sql } from "../platform/db.js";
import { config, readSecrets } from "../platform/config.js";
import {
  IdentityService,
  hashPassword,
  verifyPassword,
  audit,
} from "../identity/service.js";
import { encryptCode, decryptCode } from "../notification/service.js";
import { assertCapacity } from "../saas/quota.js";
import { revokeIdentitySessions } from "../identity/mfa.js";
import type { Principal } from "../directory/management.js";

const tokenDigest = (kind: string, token: string) =>
  createHmac("sha256", readSecrets().otpKey)
    .update("account-action:v1:" + kind + ":" + token)
    .digest("hex");
export const validActionToken = /^[A-Za-z0-9_-]{43}$/;
@Injectable()
export class AccountLifecycleService {
  constructor(
    private db: Database,
    private identities: IdentityService,
  ) {}
  private async admin(p: Principal, organization: string) {
    if (p.client !== "imbria-console") throw new ForbiddenException();
    const user = await this.identities.user(p.id);
    if (!user) throw new UnauthorizedException();
    const allowed = await this.db.query(
      "SELECT o.id FROM organizations o WHERE o.id=$1 AND o.enabled AND ($2::boolean OR EXISTS(SELECT 1 FROM memberships m WHERE m.identity_id=$3 AND m.organization_id=o.id AND m.enabled AND m.org_admin))",
      [organization, user.platform_admin, p.id],
    );
    if (!allowed.length) throw new ForbiddenException();
  }
  private async issue(
    q: Sql,
    kind: "invite" | "reset",
    email: string,
    org: string | null,
    identity: string | null,
    actor: string | null,
    minutes: number,
  ) {
    const token = randomBytes(32).toString("base64url"),
      id = randomUUID();
    await q.query(
      "UPDATE account_actions SET used_at=now() WHERE kind=$1 AND email=$2 AND organization_id IS NOT DISTINCT FROM $3::uuid AND used_at IS NULL",
      [kind, email, org],
    );
    await q.query(
      "INSERT INTO account_actions(id,digest,kind,email,organization_id,identity_id,created_by,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+$8*interval '1 minute')",
      [
        id,
        tokenDigest(kind, token),
        kind,
        email,
        org,
        identity,
        actor,
        minutes,
      ],
    );
    // Use a fragment to keep tokens out of HTTP request URLs and referrer headers.
    const link = config.origin + "/account/" + kind + "#" + token;
    await q.query(
      "INSERT INTO account_notices(id,action_id,recipient,kind,ciphertext,expires_at,state) VALUES($1,$2,$3,$4,$5,now()+$6*interval '1 minute',$7)",
      [
        randomUUID(),
        id,
        email,
        kind,
        encryptCode("account:" + id, link),
        minutes,
        config.emailMode === "sandbox" ? "sandbox" : "pending",
      ],
    );
    return id;
  }
  async invite(p: Principal, org: string, email: string) {
    await this.admin(p, org);
    if (email.endsWith("@enterprise.invalid")) throw new BadRequestException("Enterprise identities use the organization identity provider");
    if (config.emailMode === "disabled")
      throw new ServiceUnavailableException("Email delivery is not configured");
    await this.identities.throttle("invite-admin:" + p.id, 30, 3600);
    await this.identities.throttle("invite-org:" + org + ":" + email, 3, 300);
    const id = await this.db.tx(async (q) => {
      // Serialise issuance for the organization; earlier grants are revoked before a new one is created.
      await q.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [
        org,
      ]);
      const id = await this.issue(q, "invite", email, org, null, p.id, 24 * 60);
      await audit(q, "invite.issued", p.id, org, id);
      return id;
    });
    return { accepted: true, id };
  }
  async invites(p: Principal, org: string) {
    await this.admin(p, org);
    return this.db.query(
      "SELECT id,email,expires_at,created_at,used_at FROM account_actions WHERE kind='invite' AND organization_id=$1 ORDER BY created_at DESC LIMIT 100",
      [org],
    );
  }
  async revoke(p: Principal, org: string, id: string) {
    await this.admin(p, org);
    await this.db.tx(async (q) => {
      const [r] = await q.query(
        "UPDATE account_actions SET used_at=now() WHERE id=$1 AND organization_id=$2 AND kind='invite' AND used_at IS NULL RETURNING id",
        [id, org],
      );
      if (!r) throw new BadRequestException("Invitation unavailable");
      await audit(q, "invite.revoked", p.id, org, id);
    });
    return { ok: true };
  }
  async accept(token: string, name: string, password: string, ip: string) {
    await this.identities.throttle("invite-accept-ip:" + ip, 25, 300);
    const digest = tokenDigest("invite", token);
    const [action] = await this.db.query(
      "SELECT * FROM account_actions WHERE digest=$1 AND kind='invite' AND used_at IS NULL AND expires_at>now()",
      [digest],
    );
    if (!action) throw new BadRequestException("Invitation invalid or expired");
    const existing = await this.identities.lookup(action.email);
    // An invitation must never reset an existing identity's credentials or promote it to organization admin.
    if (
      existing &&
      (!existing.enabled ||
        !(await verifyPassword(password, existing.password_hash)))
    )
      throw new UnauthorizedException(
        "Use the existing account password to accept this invitation",
      );
    const hash = existing ? null : await hashPassword(password);
    return this.db.tx(async (q) => {
      const [consumed] = await q.query(
        "UPDATE account_actions a SET used_at=now() FROM organizations o WHERE a.digest=$1 AND a.kind='invite' AND a.used_at IS NULL AND a.expires_at>now() AND o.id=a.organization_id AND o.enabled RETURNING a.*",
        [digest],
      );
      if (!consumed)
        throw new BadRequestException("Invitation invalid or expired");
      const id = existing?.id ?? randomUUID();
      if (!existing)
        await q.query(
          "INSERT INTO identities(id,email,name,password_hash,email_verified_at) VALUES($1,$2,$3,$4,now())",
          [id, action.email, name, hash],
        );
      else {
        // Do not race a password change or a disabled account.
        const [active] = await q.query(
          "UPDATE identities SET email_verified_at=coalesce(email_verified_at,now()) WHERE id=$1 AND enabled AND password_hash=$2 RETURNING id",
          [id, existing.password_hash],
        );
        if (!active) throw new UnauthorizedException("Account has changed");
      }
      if (
        !(
          await q.query(
            "SELECT 1 FROM memberships WHERE organization_id=$1 AND identity_id=$2 AND enabled",
            [consumed.organization_id, id],
          )
        ).length
      )
        await assertCapacity(q, consumed.organization_id, "members");
      await q.query(
        "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,false) ON CONFLICT DO NOTHING",
        [consumed.organization_id, id],
      );
      await audit(
        q,
        "invite.accepted",
        id,
        consumed.organization_id,
        consumed.id,
      );
      return { ok: true };
    });
  }
  async resetRequest(email: string, ip: string) {
    await this.identities.throttle("reset-ip:" + ip, 20, 300);
    await this.identities.throttle("reset-email:" + email, 3, 600);
    // Response is identical whether the account exists or delivery is disabled.
    if (config.emailMode !== "disabled" && !email.endsWith("@enterprise.invalid"))
      await this.db.tx(async (q) => {
        const [u] = await q.query(
          "SELECT id,email FROM identities WHERE email=$1 AND enabled AND email_verified_at IS NOT NULL FOR UPDATE",
          [email],
        );
        if (u) {
          await this.issue(q, "reset", u.email, null, u.id, null, 20);
          await audit(q, "password.reset_requested", u.id, null, u.id);
        }
      });
    return { accepted: true };
  }
  async resetComplete(token: string, password: string, ip: string) {
    await this.identities.throttle("reset-complete-ip:" + ip, 15, 300);
    const digest = tokenDigest("reset", token);
    const hash = await hashPassword(password);
    return this.db.tx(async (q) => {
      const [r] = await q.query(
        "UPDATE account_actions a SET used_at=now() FROM identities i WHERE a.digest=$1 AND a.kind='reset' AND a.used_at IS NULL AND a.expires_at>now() AND i.id=a.identity_id AND i.enabled AND i.email=a.email AND i.email_verified_at IS NOT NULL RETURNING a.*",
        [digest],
      );
      if (!r) throw new BadRequestException("Reset link invalid or expired");
      await q.query(
        "UPDATE identities SET password_hash=$2,credential_changed_at=now() WHERE id=$1",
        [r.identity_id, hash],
      );
      // Revoke current grants, sessions, refresh/access tokens, and unfinished OTP challenges.
      await revokeIdentitySessions(q, r.identity_id);
      await q.query("DELETE FROM mfa_enrollments WHERE identity_id=$1", [
        r.identity_id,
      ]);
      await q.query(
        "UPDATE account_actions SET used_at=now() WHERE identity_id=$1 AND kind='reset' AND used_at IS NULL",
        [r.identity_id],
      );
      await audit(
        q,
        "password.reset_completed",
        r.identity_id,
        null,
        r.identity_id,
      );
      return { ok: true };
    });
  }
  async sandbox(p: Principal) {
    const u = await this.identities.user(p.id);
    if (
      p.client !== "imbria-console" ||
      !u?.platform_admin ||
      config.production ||
      config.emailMode !== "sandbox"
    )
      throw new ForbiddenException();
    const rows = await this.db.query(
      "SELECT n.id,n.action_id,n.recipient,n.kind,n.ciphertext,n.created_at,n.expires_at FROM account_notices n JOIN account_actions a ON a.id=n.action_id WHERE n.state='sandbox' AND n.expires_at>now() AND a.used_at IS NULL ORDER BY n.created_at DESC LIMIT 100",
    );
    return rows.map(({ action_id, ciphertext, ...m }) => ({
      ...m,
      link: decryptCode("account:" + action_id, ciphertext),
    }));
  }
}
