import type { DirectoryQuery, DirectoryRow } from "../domain/scim-directory.js";

/** Request-scoped authenticated machine principal. The adapter rechecks the
 * opaque credential and live binding inside its authoritative transaction. */
export type EnterpriseMachine = {
  clientId: string;
  organizationId: string;
  resource: string;
  audience: string;
  scopes: string[];
  credential: string;
};
export type DirectoryResult = {
  patchConfigured: boolean;
  rows: DirectoryRow[];
  total: number;
};
export abstract class EnterpriseDirectoryPort {
  abstract read(
    provider: string,
    machine: EnterpriseMachine,
    query?: DirectoryQuery,
  ): Promise<DirectoryResult>;
}
