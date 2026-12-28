import { errors } from "oidc-provider";
import type { Database, Sql } from "../platform/db.js";
import type { EnterpriseDefinition } from "./enterprise-config.js";

export async function subjectRevocation(
  q: Sql,
  p: EnterpriseDefinition,
  subjectDigest: string,
) {
  return (
    await q.query(
      "SELECT deprovisioned_at,logout_before FROM enterprise_subject_revocations WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND subject_digest=$4",
      [p.organizationId, p.id, p.authority, subjectDigest],
    )
  )[0];
}

/** Query current revocation on every protected credential read, not only on
 * issuance. Old federation identities without a revocation marker remain
 * compatible until their first logout/deprovision. */
export async function identityRevocation(q: Sql, id: string) {
  return (
    await q.query(
      `SELECT s.organization_id, r.deprovisioned_at, coalesce(r.logout_before,0)::bigint AS logout_before
    FROM enterprise_subjects s LEFT JOIN enterprise_subject_revocations r
      ON (r.organization_id,r.provider_id,r.authority,r.subject_digest)=(s.organization_id,s.provider_id,s.authority,s.subject_digest)
    WHERE s.identity_id=$1`,
      [id],
    )
  )[0];
}

export async function validEnterpriseRecord(
  q: Sql,
  model: string,
  payload: Record<string, any>,
  known?: Record<string, any>,
) {
  if (typeof payload.accountId !== "string") return true;
  const r = known ?? (await identityRevocation(q, payload.accountId));
  if (!r) return true;
  if (r.deprovisioned_at) return false;
  const cutoff = Number(r.logout_before);
  if (!cutoff) return true;
  if (model === "Session") {
    if (!(Number.isSafeInteger(payload.loginTs) && payload.loginTs > cutoff))
      return false;
    return validLease(q, payload.uid, payload.accountId, cutoff);
  }
  if (model === "AuthorizationCode" || model === "RefreshToken") {
    if (!(Number.isSafeInteger(payload.authTime) && payload.authTime > cutoff))
      return false;
    return validLease(q, payload.sessionUid, payload.accountId, cutoff);
  }
  if (model === "AccessToken") {
    if (!(await validLease(q, payload.sessionUid, payload.accountId, cutoff)))
      return false;
    // A grant removed by logout may not authorize a newly-created stale access
    // token. No trust based on a client-supplied session or grant identifier.
    return !!(
      await q.query(
        "SELECT id FROM oidc_records WHERE model='Grant' AND id=$1 AND payload->>'accountId'=$2 AND payload->>'clientId'=$3 AND (expires_at IS NULL OR expires_at>now())",
        [payload.grantId ?? "", payload.accountId, payload.clientId ?? ""],
      )
    ).length;
  }
  return true;
}

async function validLease(
  q: Sql,
  uid: unknown,
  identityId: string,
  cutoff: number,
) {
  if (typeof uid !== "string" || !uid) return false;
  return !!(
    await q.query(
      "SELECT session_uid FROM enterprise_session_leases WHERE session_uid=$1 AND identity_id=$2 AND auth_time>$3 AND revoked_at IS NULL AND expires_at>now()",
      [uid, identityId, cutoff],
    )
  ).length;
}

/** All writes carrying an enterprise account serialize on its owning tenant
 * row (same lock as revocation and callback). A token read before a logout
 * may not be saved after that committed logout. */
export async function fencedCredentialWrite<T>(
  db: Database,
  model: string,
  payload: Record<string, any>,
  write: (q: Sql) => Promise<T>,
) {
  if (
    typeof payload.accountId !== "string" ||
    ![
      "Session",
      "AuthorizationCode",
      "RefreshToken",
      "AccessToken",
      "Grant",
    ].includes(model)
  )
    return write(db);
  const known = await identityRevocation(db, payload.accountId);
  if (!known) return write(db);
  return db.tx(async (q) => {
    await q.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [
      known.organization_id,
    ]);
    if (!(await validEnterpriseRecord(q, model, payload)))
      throw new errors.InvalidGrant("Enterprise session revoked");
    return write(q);
  });
}

/** Bind only a proven server-side OIDC session. The upstream authentication
 * time is carried in login.ts and inherited by code/refresh tokens. A revoked
 * UID is never reused even when the same person reauthenticates. */
export async function bindEnterpriseSession(
  db: Database,
  id: string,
  uid: string,
  authTime: unknown,
) {
  const known = await identityRevocation(db, id);
  if (!known) return true;
  if (!Number.isSafeInteger(authTime) || Number(authTime) <= 0) return false;
  return db.tx(async (q) => {
    await q.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [
      known.organization_id,
    ]);
    const r = await identityRevocation(q, id);
    if (!r || r.deprovisioned_at || Number(authTime) <= Number(r.logout_before))
      return false;
    const rows = await q.query(
      `INSERT INTO enterprise_session_leases(session_uid,identity_id,auth_time,expires_at)
      VALUES($1,$2,$3,now()+interval '10 hours')
      ON CONFLICT(session_uid) DO UPDATE SET auth_time=greatest(enterprise_session_leases.auth_time,excluded.auth_time),expires_at=excluded.expires_at
      WHERE enterprise_session_leases.identity_id=excluded.identity_id AND enterprise_session_leases.revoked_at IS NULL
      RETURNING session_uid`,
      [uid, id, authTime],
    );
    return rows.length === 1;
  });
}
