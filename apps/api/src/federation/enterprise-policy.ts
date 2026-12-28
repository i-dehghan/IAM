import type { Database, Sql } from "../platform/db.js";
import {
  configuredEnterpriseProvider,
  enterpriseOnlyApplications,
} from "./enterprise-config.js";

// Persist only a deny guard, not a credential or trust grant. Removing an
// operator file, disabling a provider, or booting a replica without it must
// never silently reactivate local password/OTP/Google access for such an app.
// The guard intentionally cannot be removed by ordinary file edits.
export async function bindEnterpriseOnlyApplications(db: Database) {
  const mappings = enterpriseOnlyApplications();
  if (!mappings.length) return;
  await db.tx(async (q) => {
    for (const p of mappings.sort((a, b) =>
      a.applicationId.localeCompare(b.applicationId),
    )) {
      const rows = await q.query(
        "INSERT INTO enterprise_application_guards(application_id,organization_id) VALUES($1,$2) ON CONFLICT(application_id) DO UPDATE SET organization_id=excluded.organization_id WHERE enterprise_application_guards.organization_id=excluded.organization_id RETURNING application_id",
        [p.applicationId, p.organizationId],
      );
      if (!rows.length)
        throw Error("Enterprise-only application is bound to another tenant");
    }
  });
}

async function configuredProviderForClient(q: Sql, clientId: string) {
  const p = configuredEnterpriseProvider(clientId);
  const [a] = await q.query(
    `SELECT a.organization_id, a.enabled AS app_enabled, a.auth_type, o.enabled AS org_enabled,
      g.organization_id AS guarded_org
      FROM (SELECT $1::text AS id) t
      LEFT JOIN applications a ON a.id=t.id
      LEFT JOIN organizations o ON o.id=a.organization_id
      LEFT JOIN enterprise_application_guards g ON g.application_id=t.id`,
    [clientId],
  );
  const enterpriseOnly = !!a?.guarded_org || p?.mode === "enterprise_only";
  // A mapped application mismatch never falls back to local credentials.
  if (
    p &&
    (a?.organization_id !== p.organizationId ||
      !a.app_enabled ||
      !a.org_enabled ||
      a.auth_type === "machine" ||
      (a.guarded_org && a.guarded_org !== p.organizationId))
  )
    return { enterpriseOnly: true, provider: undefined };
  return { enterpriseOnly, provider: p?.enabled ? p : undefined };
}

export async function providerForClient(q: Sql, clientId: string) {
  return (await configuredProviderForClient(q, clientId)).provider;
}

export async function enterpriseLoginMethod(q: Sql, clientId: string) {
  const { provider, enterpriseOnly } = await configuredProviderForClient(
    q,
    clientId,
  );
  return {
    enterprise: provider ? { label: provider.label } : null,
    enterpriseOnly,
  };
}

export async function enterpriseIdentity(q: Sql, identityId: string) {
  return (
    await q.query(
      "SELECT s.organization_id,s.provider_id,s.authority,r.deprovisioned_at FROM enterprise_subjects s LEFT JOIN enterprise_subject_revocations r ON (r.organization_id,r.provider_id,r.authority,r.subject_digest)=(s.organization_id,s.provider_id,s.authority,s.subject_digest) WHERE s.identity_id=$1",
      [identityId],
    )
  )[0];
}

/** No federation principal can cross a tenant, enter a management realm,
 * fall back to local credentials, or silently gain access to an unmapped app. */
export async function enterpriseAccess(
  q: Sql,
  identityId: string,
  clientId: string,
): Promise<boolean | undefined> {
  const subject = await enterpriseIdentity(q, identityId);
  const { provider: p, enterpriseOnly } = await configuredProviderForClient(
    q,
    clientId,
  );
  if (!subject) return enterpriseOnly ? false : undefined;
  if (
    subject.deprovisioned_at ||
    !p ||
    p.organizationId !== subject.organization_id ||
    p.id !== subject.provider_id ||
    p.authority !== subject.authority
  )
    return false;
  return !!(
    await q.query(
      "SELECT 1 FROM identities i JOIN memberships m ON m.identity_id=i.id WHERE i.id=$1 AND i.enabled AND NOT i.platform_admin AND m.organization_id=$2 AND m.enabled AND NOT m.org_admin",
      [identityId, p.organizationId],
    )
  ).length;
}
