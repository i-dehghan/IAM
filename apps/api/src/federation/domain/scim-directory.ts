import { z } from "zod";

export const DIRECTORY_READ_SCOPE = "enterprise.directory.read";
export const SCIM_USER = "urn:ietf:params:scim:schemas:core:2.0:User";
export const SCIM_LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
export const SCIM_CONFIG =
  "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig";
export const SCIM_TYPE = "urn:ietf:params:scim:schemas:core:2.0:ResourceType";
export const SCIM_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Schema";
export class ScimQueryError extends Error {
  constructor(readonly scimType: "invalidFilter" | "invalidValue") {
    super("Unsupported SCIM query");
  }
}
export type DirectoryQuery = {
  startIndex: number;
  count: number;
  id: string | null;
  active: boolean | null;
};
const localId = z.uuid();
/** Explicit bounded subset: no upstream subject/email or profile lookup. */
export function directoryQuery(input: unknown): DirectoryQuery {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new ScimQueryError("invalidValue");
  const x = input as Record<string, unknown>;
  if (
    Object.keys(x).some((k) => !["startIndex", "count", "filter"].includes(k))
  )
    throw new ScimQueryError("invalidValue");
  const number = (v: unknown, fallback: number, min: number, max: number) => {
    if (v === undefined) return fallback;
    if (typeof v !== "string" || !/^\d{1,6}$/.test(v))
      throw new ScimQueryError("invalidValue");
    const n = Number(v);
    if (n < min || n > max) throw new ScimQueryError("invalidValue");
    return n;
  };
  const page = {
    startIndex: number(x.startIndex, 1, 1, 10000),
    count: number(x.count, 50, 0, 100),
    id: null as string | null,
    active: null as boolean | null,
  };
  if (x.filter === undefined) return page;
  if (typeof x.filter !== "string" || x.filter.length > 100)
    throw new ScimQueryError("invalidFilter");
  const id = x.filter.match(/^(?:id|userName) eq "([a-fA-F0-9-]{36})"$/i);
  if (id && localId.safeParse(id[1]).success)
    return { ...page, id: id[1].toLowerCase() };
  const active = x.filter.match(/^active eq (true|false)$/i);
  if (active) return { ...page, active: active[1].toLowerCase() === "true" };
  throw new ScimQueryError("invalidFilter");
}
export type DirectoryRow = { id: string; active: boolean };
export function scimUser(row: DirectoryRow, base: string) {
  return {
    schemas: [SCIM_USER],
    id: row.id,
    userName: row.id,
    active: row.active,
    meta: { resourceType: "User", location: base + "/Users/" + row.id },
  };
}
export function scimList<T>(resources: T[], total: number, startIndex = 1) {
  return {
    schemas: [SCIM_LIST],
    totalResults: total,
    startIndex,
    itemsPerPage: resources.length,
    Resources: resources,
  };
}
export function scimConfig(base: string, patchConfigured: boolean) {
  return {
    schemas: [SCIM_CONFIG],
    documentationUri: "https://www.rfc-editor.org/rfc/rfc7644.html",
    patch: { supported: patchConfigured },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: 100 },
    changePassword: { supported: false },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes: [
      {
        type: "oauthbearertoken",
        name: "OAuth Bearer Token",
        description: "Operator-bound confidential machine token",
        specUri: "https://www.rfc-editor.org/rfc/rfc6750.html",
        primary: true,
      },
    ],
    meta: {
      resourceType: "ServiceProviderConfig",
      location: base + "/ServiceProviderConfig",
    },
  };
}
export function scimResourceType(base: string) {
  return {
    schemas: [SCIM_TYPE],
    id: "User",
    name: "User",
    endpoint: "/Users",
    description: "Pseudonymous provisioned enterprise user",
    schema: SCIM_USER,
    schemaExtensions: [],
    meta: {
      resourceType: "ResourceType",
      location: base + "/ResourceTypes/User",
    },
  };
}
export function scimSchema(base: string) {
  const attribute = (
    name: string,
    type: string,
    description: string,
    required: boolean,
    mutability: string,
    uniqueness: string,
  ) => ({
    name,
    type,
    multiValued: false,
    description,
    required,
    caseExact: true,
    mutability,
    returned: "always",
    uniqueness,
  });
  return {
    schemas: [SCIM_SCHEMA],
    id: SCIM_USER,
    name: "User",
    description: "Minimal pseudonymous enterprise identity",
    attributes: [
      attribute(
        "id",
        "string",
        "Immutable local identity identifier",
        true,
        "readOnly",
        "global",
      ),
      attribute(
        "userName",
        "string",
        "Pseudonymous local ID, not upstream login name",
        true,
        "readOnly",
        "global",
      ),
      attribute(
        "active",
        "boolean",
        "Current local authorization state; only active=false supported by separate deprovisioner",
        false,
        "readWrite",
        "none",
      ),
    ],
    meta: {
      resourceType: "Schema",
      location: base + "/Schemas/" + encodeURIComponent(SCIM_USER),
    },
  };
}
