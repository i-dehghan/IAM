import { ForbiddenException } from "@nestjs/common";
import type { Sql } from "../../platform/db.js";
import { machinePolicy } from "../../protocol/client-policy.js";
import type { EnterpriseDefinition } from "../enterprise-config.js";

import type { EnterpriseMachine } from "../application/scim-directory-port.js";
export type { EnterpriseMachine } from "../application/scim-directory-port.js";

/** Recheck the live, operator-pinned machine, resource, exact scope and opaque
 * credential under the caller's tenant transaction. Rotation or revoked
 * permissions must never leave a previously issued token privileged. */
export async function assertProtectedEnterpriseMachine(
  q: Sql,
  p: EnterpriseDefinition,
  m: EnterpriseMachine,
  binding: { clientId: string; resource: string } | undefined,
  scopeCode: string,
) {
  if (
    !p.enabled ||
    !binding ||
    m.organizationId !== p.organizationId ||
    m.clientId !== binding.clientId ||
    m.resource !== binding.resource ||
    m.audience !== "urn:imbria:api:" + binding.resource ||
    m.scopes.length !== 1 ||
    m.scopes[0] !== scopeCode
  )
    throw new ForbiddenException();
  const apps = await q.query(
    "SELECT id FROM applications WHERE organization_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR SHARE",
    [p.organizationId, [m.clientId, m.resource]],
  );
  if (apps.length !== 2) throw new ForbiddenException();
  const [scope] = await q.query(
    "SELECT code FROM permissions WHERE application_id=$1 AND code=$2 FOR SHARE",
    [m.resource, scopeCode],
  );
  if (!scope) throw new ForbiddenException();
  const [credential] = await q.query(
    "SELECT id FROM oidc_records WHERE model='ClientCredentials' AND id=$1 AND payload->>'clientId'=$2 AND payload->>'aud'=$3 AND payload->>'scope'=$4 AND (expires_at IS NULL OR expires_at>clock_timestamp()) AND (payload->>'exp')::bigint>extract(epoch FROM clock_timestamp()) FOR SHARE",
    [m.credential, m.clientId, m.audience, scopeCode],
  );
  if (!credential) throw new ForbiddenException();
  const current = await machinePolicy(q, m.clientId);
  if (
    !current ||
    !current.row.platform_managed ||
    current.row.organization_id !== p.organizationId ||
    current.target.id !== binding.resource ||
    current.scopes.length !== 1 ||
    current.scopes[0] !== scopeCode
  )
    throw new ForbiddenException();
}
