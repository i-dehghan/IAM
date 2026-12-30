import { ForbiddenException, Injectable } from "@nestjs/common";
import { Database } from "../../platform/db.js";
import { configuredEnterpriseProviderById } from "../enterprise-config.js";
import {
  DIRECTORY_READ_SCOPE,
  type DirectoryQuery,
  type DirectoryRow,
} from "../domain/scim-directory.js";
import {
  EnterpriseDirectoryPort,
  type DirectoryResult,
  type EnterpriseMachine,
} from "../application/scim-directory-port.js";
import { assertProtectedEnterpriseMachine } from "./protected-machine.js";

@Injectable()
export class PostgresEnterpriseDirectory implements EnterpriseDirectoryPort {
  constructor(private readonly db: Database) {}
  /** Exact tenant + provider + authority, live credential and one-snapshot page. */
  async read(
    providerId: string,
    machine: EnterpriseMachine,
    query?: DirectoryQuery,
  ): Promise<DirectoryResult> {
    const p = configuredEnterpriseProviderById(providerId);
    if (!p) throw new ForbiddenException();
    return this.db.tx(async (q) => {
      const [org] = await q.query(
        "SELECT id FROM organizations WHERE id=$1 AND enabled FOR SHARE",
        [p.organizationId],
      );
      if (!org) throw new ForbiddenException();
      await assertProtectedEnterpriseMachine(
        q,
        p,
        machine,
        p.directoryReader,
        DIRECTORY_READ_SCOPE,
      );
      if (!query)
        return {
          patchConfigured: !!p.deprovisioner,
          rows: [] as DirectoryRow[],
          total: 0,
        };
      const [result] = await q.query<{ total: number; rows: DirectoryRow[] }>(
        `
        WITH scoped AS (
          SELECT s.identity_id::text AS id,
            coalesce(i.enabled AND m.enabled AND r.deprovisioned_at IS NULL,false) AS active
          FROM enterprise_subjects s JOIN identities i ON i.id=s.identity_id
          LEFT JOIN memberships m ON m.identity_id=s.identity_id AND m.organization_id=s.organization_id
          LEFT JOIN enterprise_subject_revocations r
            ON (r.organization_id,r.provider_id,r.authority,r.subject_digest)=(s.organization_id,s.provider_id,s.authority,s.subject_digest)
          WHERE s.organization_id=$1 AND s.provider_id=$2 AND s.authority=$3
        ), filtered AS (
          SELECT id,active FROM scoped
          WHERE ($4::text IS NULL OR id=$4) AND ($5::boolean IS NULL OR active=$5)
        )
        SELECT (SELECT count(*)::int FROM filtered) AS total,
          coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.id),'[]'::jsonb) AS rows
        FROM (SELECT id,active FROM filtered ORDER BY id LIMIT $6 OFFSET $7) page
      `,
        [
          p.organizationId,
          p.id,
          p.authority,
          query.id,
          query.active,
          query.count,
          query.startIndex - 1,
        ],
      );
      return {
        patchConfigured: !!p.deprovisioner,
        rows: result.rows,
        total: Number(result.total),
      };
    });
  }
}
