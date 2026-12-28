import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { Database, type Sql } from "../../platform/db.js";
import { audit } from "../../identity/service.js";
import { machinePolicy } from "../../protocol/client-policy.js";
import {
  configuredEnterpriseProviderById,
  enterpriseSubjectDigest,
  type EnterpriseDefinition,
} from "../enterprise-config.js";
import { DEPROVISION_SCOPE } from "../domain/revocation.js";
import { verifyEnterpriseLogout } from "../infrastructure/logout-validator.js";
import type { OidcService } from "../../protocol/service.js";
type Machine = NonNullable<
  Awaited<ReturnType<OidcService["machinePrincipal"]>>
> & { credential: string };
type Kind = "logout" | "scim" | "deprovision";
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
@Injectable()
export class EnterpriseRevocations {
  constructor(private readonly db: Database) {}
  private async lock(q: Sql, p: EnterpriseDefinition) {
    const [org] = await q.query(
      "SELECT id FROM organizations WHERE id=$1 FOR UPDATE",
      [p.organizationId],
    );
    if (!org) throw new ForbiddenException();
    // A disabled tenant cannot use its applications; a signed logout for a
    // known binding still cleans credentials; machine deprovision requires active policy.
  }
  private async machine(q: Sql, p: EnterpriseDefinition, m: Machine) {
    const binding = p.deprovisioner;
    if (
      !p.enabled ||
      !binding ||
      m.organizationId !== p.organizationId ||
      m.clientId !== binding.clientId ||
      m.resource !== binding.resource ||
      m.audience !== "urn:imbria:api:" + binding.resource ||
      m.scopes.length !== 1 ||
      m.scopes[0] !== DEPROVISION_SCOPE
    )
      throw new ForbiddenException();
    // Live machine lookup inside the tenant serialization transaction. Other
    // ordinary machine clients cannot consume reserved deprovision authority.
    // Serialize with the protected client's secret rotation and token
    // revocation. Lock app/scope before the existing opaque token row.
    const apps = await q.query(
      "SELECT id FROM applications WHERE organization_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE",
      [p.organizationId, [m.clientId, m.resource]],
    );
    if (apps.length !== 2) throw new ForbiddenException();
    const [scope] = await q.query(
      "SELECT code FROM permissions WHERE application_id=$1 AND code=$2 FOR SHARE",
      [m.resource, DEPROVISION_SCOPE],
    );
    if (!scope) throw new ForbiddenException();
    const [credential] = await q.query(
      "SELECT id FROM oidc_records WHERE model='ClientCredentials' AND id=$1 AND payload->>'clientId'=$2 AND payload->>'aud'=$3 AND payload->>'scope'=$4 AND (expires_at IS NULL OR expires_at>clock_timestamp()) AND (payload->>'exp')::bigint>extract(epoch FROM clock_timestamp()) FOR SHARE",
      [m.credential, m.clientId, m.audience, DEPROVISION_SCOPE],
    );
    if (!credential) throw new ForbiddenException();
    const current = await machinePolicy(q, m.clientId);
    if (
      !current ||
      !current.row.platform_managed ||
      current.row.organization_id !== p.organizationId ||
      current.target.id !== binding.resource ||
      current.scopes.length !== 1 ||
      current.scopes[0] !== DEPROVISION_SCOPE
    )
      throw new ForbiddenException();
  }
  private async apply(
    q: Sql,
    p: EnterpriseDefinition,
    subjectHash: string,
    kind: Kind,
    eventId: string,
    fingerprint: string,
  ) {
    const eventHash = digest(eventId);
    const [existing] = await q.query(
      "SELECT subject_digest,fingerprint FROM enterprise_revocation_receipts WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND kind=$4 AND event_digest=$5",
      [p.organizationId, p.id, p.authority, kind, eventHash],
    );
    if (existing) {
      if (
        existing.subject_digest !== subjectHash ||
        existing.fingerprint !== fingerprint
      )
        throw kind === "logout"
          ? new BadRequestException("Enterprise logout identifier already used")
          : new ConflictException("Enterprise event identifier already used");
      return; // identical retry ACK, no repeat revoke of a newly logged-in session
    }
    const [subject] = await q.query(
      "SELECT identity_id FROM enterprise_subjects WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND subject_digest=$4",
      [p.organizationId, p.id, p.authority, subjectHash],
    );
    const [previous] = await q.query(
      "SELECT deprovisioned_at FROM enterprise_subject_revocations WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND subject_digest=$4",
      [p.organizationId, p.id, p.authority, subjectHash],
    );
    const shouldRevoke = !previous?.deprovisioned_at;
    // Permanent tombstone even for a not-yet-provisioned subject. No
    // reactivation endpoint; later JIT and stale tokens fail closed.
    if (shouldRevoke) {
      await q.query(
        `INSERT INTO enterprise_subject_revocations(organization_id,provider_id,authority,subject_digest,deprovisioned_at,logout_before)
        VALUES($1,$2,$3,$4,CASE WHEN $5::boolean THEN now() ELSE NULL END,floor(extract(epoch from clock_timestamp()))::bigint)
        ON CONFLICT(organization_id,provider_id,authority,subject_digest) DO UPDATE SET
          deprovisioned_at=coalesce(enterprise_subject_revocations.deprovisioned_at,excluded.deprovisioned_at),
          logout_before=greatest(enterprise_subject_revocations.logout_before,excluded.logout_before),updated_at=now()`,
        [p.organizationId, p.id, p.authority, subjectHash, kind !== "logout"],
      );
      if (subject) {
        const id = subject.identity_id;
        if (kind !== "logout")
          await q.query(
            "UPDATE memberships SET enabled=false WHERE organization_id=$1 AND identity_id=$2",
            [p.organizationId, id],
          );
        // Every external identity is unique to this provider/tenant; normal
        // identities and another tenant's separately pseudonymous subject
        // cannot be selected by this mapping.
        await q.query(
          "UPDATE enterprise_session_leases SET revoked_at=coalesce(revoked_at,now()) WHERE identity_id=$1",
          [id],
        );
        await q.query(
          "DELETE FROM oidc_records WHERE payload->>'accountId'=$1 OR payload->'session'->>'accountId'=$1 OR payload->'result'->'login'->>'accountId'=$1",
          [id],
        );
        await q.query(
          "DELETE FROM enterprise_federation_finishes WHERE identity_id=$1 AND organization_id=$2 AND provider_id=$3",
          [id, p.organizationId, p.id],
        );
        await q.query(
          "UPDATE mfa_pending_login SET used=true WHERE identity_id=$1",
          [id],
        );
        await q.query(
          "UPDATE otp_challenges SET used=true WHERE identity_id=$1",
          [id],
        );
      }
      await audit(
        q,
        kind === "logout" ? "enterprise.logout" : "enterprise.deprovisioned",
        null,
        p.organizationId,
        subject?.identity_id ?? null,
      );
    }
    await q.query(
      "INSERT INTO enterprise_revocation_receipts(organization_id,provider_id,authority,kind,event_digest,subject_digest,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        p.organizationId,
        p.id,
        p.authority,
        kind,
        eventHash,
        subjectHash,
        fingerprint,
      ],
    );
  }
  async bySubject(
    provider: string,
    m: Machine,
    subject: string,
    eventId: string,
  ) {
    const p = configuredEnterpriseProviderById(provider);
    if (!p) throw new ForbiddenException();
    await this.db.tx(async (q) => {
      await this.lock(q, p);
      await this.machine(q, p, m);
      const h = enterpriseSubjectDigest(p, subject);
      await this.apply(q, p, h, "deprovision", eventId, digest(h));
    });
  }
  async scim(provider: string, m: Machine, identityId: string) {
    const p = configuredEnterpriseProviderById(provider);
    if (!p) throw new ForbiddenException();
    await this.db.tx(async (q) => {
      await this.lock(q, p);
      await this.machine(q, p, m);
      const [subject] = await q.query(
        "SELECT subject_digest FROM enterprise_subjects WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND identity_id=$4",
        [p.organizationId, p.id, p.authority, identityId],
      );
      if (!subject) throw new NotFoundException();
      await this.apply(
        q,
        p,
        subject.subject_digest,
        "scim",
        identityId,
        digest(subject.subject_digest),
      );
    });
  }
  async logout(provider: string, token: string) {
    const p = configuredEnterpriseProviderById(provider);
    if (!p?.enabled || !p.backchannelLogout)
      throw new BadRequestException("Enterprise logout unavailable");
    const claims = await verifyEnterpriseLogout(p, token);
    await this.db.tx(async (q) => {
      await this.lock(q, p);
      // Recheck age on lock acquisition; an overloaded queue must not apply a
      // now-expired security event. Retry with a fresh signed JTI.
      const [now] = await q.query(
        "SELECT floor(extract(epoch from clock_timestamp()))::bigint AS n",
      );
      if (
        Number(now.n) - claims.iat > 125 ||
        claims.iat > Number(now.n) + 5 ||
        (claims.exp !== undefined && claims.exp <= Number(now.n))
      )
        throw new BadRequestException("Expired enterprise logout");
      const h = enterpriseSubjectDigest(p, claims.sub);
      const fingerprint = digest(
        JSON.stringify([h, claims.iat, claims.exp ?? null, claims.nbf ?? null]),
      );
      await this.apply(q, p, h, "logout", claims.jti, fingerprint);
    });
  }
}
