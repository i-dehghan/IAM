import { randomBytes } from "node:crypto";
import { Database, type Sql } from "../platform/db.js";
import { encryptCode, decryptCode } from "../notification/service.js";
export const protectedMachineScopes = new Set(["entitlement.fulfill","enterprise.deprovision","enterprise.directory.read","enterprise.sessions.consume"]);
export const audience = (app: string) => "urn:imbria:api:" + app;
export const createClientSecret = (id: string) => {
  const secret = randomBytes(32).toString("base64url");
  return { secret, ciphertext: encryptCode("oauth-client:" + id, secret) };
};
export const decryptClientSecret = (id: string, ciphertext: string) =>
  decryptCode("oauth-client:" + id, ciphertext);
export async function activeClient(db: Sql, id: string) {
  return (
    await db.query(
      "SELECT a.* FROM applications a JOIN organizations o ON o.id=a.organization_id WHERE a.id=$1 AND a.enabled AND o.enabled",
      [id],
    )
  )[0];
}
export async function machinePolicy(db: Sql, id: string) {
  const row = await activeClient(db, id);
  if (!row || row.auth_type !== "machine" || !row.machine_target_id) return;
  const target = await activeClient(db, row.machine_target_id);
  if (
    !target ||
    target.organization_id !== row.organization_id ||
    target.auth_type !== "confidential"
  )
    return;
  // Check the currently existing permissions; a removed permission is denied.
  const permitted = await db.query(
    "SELECT code FROM permissions WHERE application_id=$1 AND code=ANY($2::text[]) ORDER BY code",
    [target.id, row.machine_scopes ?? []],
  );
  const scopes = permitted.map((x) => String(x.code)).filter(code=>!protectedMachineScopes.has(code)||(row.platform_managed===true&&row.machine_scopes?.length===1));
  if (!scopes.length) return;
  return { row, target, scopes, audience: audience(target.id) };
}
export async function revokeClientTokens(q: Sql, id: string) {
  await q.query("DELETE FROM oidc_records WHERE payload->>'clientId'=$1", [id]);
}
