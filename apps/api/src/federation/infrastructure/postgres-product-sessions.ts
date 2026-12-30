import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { Database, type Sql } from "../../platform/db.js";
import {
  configuredEnterpriseProviderById,
  type EnterpriseDefinition,
} from "../enterprise-config.js";
import { enterpriseAccess } from "../enterprise-policy.js";
import { validEnterpriseRecord } from "../enterprise-session-fence.js";
import { assertProtectedEnterpriseMachine } from "./protected-machine.js";
import {
  ProductSessionPort,
  type ProductAccess,
} from "../application/product-session-port.js";
import type { EnterpriseMachine } from "../application/scim-directory-port.js";
import {
  SESSION_CONSUME_SCOPE,
  type ProductSessionBinding,
  type ProductSessionRevocation,
} from "../domain/product-sessions.js";
function scope(providerId: string, product: string) {
  const p = configuredEnterpriseProviderById(providerId),
    reader = p?.sessionReaders.find((x) => x.applicationId === product);
  if (!p?.enabled || !reader) throw new ForbiddenException();
  return { p, reader };
}
function scopeParams(
  p: EnterpriseDefinition,
  reader: { applicationId: string; clientId: string; resource: string },
) {
  return [
    p.organizationId,
    p.id,
    p.authority,
    reader.applicationId,
    reader.clientId,
    reader.resource,
  ];
}
@Injectable()
export class PostgresProductSessions implements ProductSessionPort {
  constructor(private readonly db: Database) {}
  private async lock(q: Sql, p: EnterpriseDefinition, product: string) {
    const [org] = await q.query(
      "SELECT id FROM organizations WHERE id=$1 AND enabled FOR UPDATE",
      [p.organizationId],
    );
    if (!org) throw new ForbiddenException();
    const [app] = await q.query(
      "SELECT id FROM applications WHERE id=$1 AND organization_id=$2 AND enabled AND auth_type<>'machine' FOR SHARE",
      [product, p.organizationId],
    );
    if (!app) throw new ForbiddenException();
  }
  async bind(
    providerId: string,
    product: string,
    access: ProductAccess,
  ): Promise<ProductSessionBinding> {
    const { p, reader } = scope(providerId, product);
    if (access.client !== product) throw new ForbiddenException();
    return this.db.tx(async (q) => {
      // Same tenant transaction fence as enterprise credential issuance/revocation.
      await this.lock(q, p, product);
      const [token] = await q.query(
        "SELECT payload,floor(extract(epoch from expires_at))::bigint AS exp FROM oidc_records WHERE model='AccessToken' AND id=$1 AND payload->>'accountId'=$2 AND payload->>'clientId'=$3 AND expires_at>clock_timestamp() FOR SHARE",
        [access.credential, access.id, product],
      );
      if (
        !token ||
        !(await validEnterpriseRecord(q, "AccessToken", token.payload)) ||
        !(await enterpriseAccess(q, access.id, product))
      )
        throw new UnauthorizedException();
      const [subject] = await q.query(
        "SELECT identity_id FROM enterprise_subjects WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND identity_id=$4",
        [p.organizationId, p.id, p.authority, access.id],
      );
      if (!subject) throw new ForbiddenException();
      const expiresAt = Math.min(Number(token.exp), Number(token.payload.exp));
      if (
        !Number.isSafeInteger(expiresAt) ||
        expiresAt <= Math.floor(Date.now() / 1000)
      )
        throw new UnauthorizedException();
      const digest = createHash("sha256")
        .update(
          JSON.stringify([
            "imbria-product-binding-v1",
            p.organizationId,
            p.id,
            p.authority,
            product,
            access.credential,
          ]),
        )
        .digest("hex");
      const [binding] = await q.query(
        `INSERT INTO enterprise_product_sessions(id,organization_id,provider_id,authority,application_id,reader_client_id,reader_resource,identity_id,credential_digest,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,to_timestamp($10))
   ON CONFLICT(organization_id,provider_id,authority,application_id,credential_digest)
   DO UPDATE SET expires_at=least(enterprise_product_sessions.expires_at,excluded.expires_at)
   WHERE enterprise_product_sessions.identity_id=excluded.identity_id AND enterprise_product_sessions.reader_client_id=excluded.reader_client_id AND enterprise_product_sessions.reader_resource=excluded.reader_resource AND enterprise_product_sessions.revoked_at IS NULL AND enterprise_product_sessions.expires_at>clock_timestamp()
   RETURNING id,floor(extract(epoch from expires_at))::bigint AS exp`,
        [randomUUID(), ...scopeParams(p, reader), access.id, digest, expiresAt],
      );
      if (!binding) throw new ForbiddenException();
      return { bindingId: String(binding.id), expiresAt: Number(binding.exp) };
    });
  }
  async pending(
    providerId: string,
    product: string,
    machine: EnterpriseMachine,
    limit: number,
  ): Promise<ProductSessionRevocation[]> {
    const { p, reader } = scope(providerId, product);
    return this.db.tx(async (q) => {
      await this.lock(q, p, product);
      await assertProtectedEnterpriseMachine(
        q,
        p,
        machine,
        reader,
        SESSION_CONSUME_SCOPE,
      );
      const rows = await q.query(
        `SELECT id,revoked_at FROM enterprise_product_sessions WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND application_id=$4 AND reader_client_id=$5 AND reader_resource=$6
   AND revoked_at IS NOT NULL AND acknowledged_at IS NULL ORDER BY revoked_at,id LIMIT $7`,
        [...scopeParams(p, reader), limit],
      );
      return rows.map((r) => ({
        bindingId: String(r.id),
        type: "session.revoked",
        revokedAt: new Date(r.revoked_at).toISOString(),
      }));
    });
  }
  async acknowledge(
    providerId: string,
    product: string,
    machine: EnterpriseMachine,
    ids: string[],
  ): Promise<void> {
    const { p, reader } = scope(providerId, product);
    await this.db.tx(async (q) => {
      await this.lock(q, p, product);
      await assertProtectedEnterpriseMachine(
        q,
        p,
        machine,
        reader,
        SESSION_CONSUME_SCOPE,
      );
      const rows = await q.query(
        `UPDATE enterprise_product_sessions SET acknowledged_at=coalesce(acknowledged_at,now()) WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND application_id=$4 AND reader_client_id=$5 AND reader_resource=$6
   AND revoked_at IS NOT NULL AND id=ANY($7::uuid[]) RETURNING id`,
        [...scopeParams(p, reader), ids],
      );
      if (rows.length !== ids.length) throw new ForbiddenException();
    });
  }
}
export async function revokeProductBindings(
  q: Sql,
  p: EnterpriseDefinition,
  identityId: string,
) {
  // Previously bound unexpired credentials only. Never retarget persisted events.
  await q.query(
    "UPDATE enterprise_product_sessions SET revoked_at=now() WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND identity_id=$4 AND revoked_at IS NULL AND expires_at>clock_timestamp()",
    [p.organizationId, p.id, p.authority, identityId],
  );
}
