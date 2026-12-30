import { readFileSync } from "node:fs";
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { config } from "../platform/config.js";

// Operator-owned, mounted read-only configuration. No tenant-supplied URL is
// used for discovery or credential-bearing requests.
const id = z.string().regex(/^[a-z][a-z0-9-]{2,62}$/);
const url = z.string().min(1).max(2048);
const definition = z
  .object({
    id,
    label: z.string().trim().min(1).max(80),
    organizationId: z.uuid().refine((v) => v === v.toLowerCase()),
    applicationIds: z.array(id).min(1).max(100),
    enabled: z.boolean(),
    mode: z.enum(["enterprise_only", "mixed"]),
    allowJitProvisioning: z.boolean(),
    backchannelLogout: z.boolean().optional().default(false),
    deprovisioner: z.object({ clientId: id, resource: id }).strict().optional(),
    sessionReaders: z.array(z.object({applicationId:id,clientId:id,resource:id}).strict()).max(100).default([]),
    directoryReader: z.object({ clientId: id, resource: id }).strict().optional(),
    issuer: url,
    discoveryUrl: url,
    authorizationEndpoint: url,
    tokenEndpoint: url,
    jwksUri: url,
    clientId: z.string().min(1).max(256),
    clientSecret: z.string().min(24).max(1024),
  })
  .strict();
const fileSchema = z
  .object({
    subjectKey: z.string().regex(/^[a-f0-9]{64}$/),
    providers: z.array(definition).max(100),
  })
  .strict();

export type EnterpriseDefinition = z.infer<typeof definition> & {
  authority: string;
};
const reserved = new Set([
  "imbria-console",
  "imbria-account",
  "imbria-developer",
  "imbria-sandbox-inbox",
  "iam-console",
  "iam-account",
  "iam-developer",
]);
// HTTP only in an explicitly isolated synthetic acceptance environment.
export const syntheticEnterprise =
  process.env.IAM_ENTERPRISE_SYNTHETIC === "1" &&
  process.env.IAM_TEST_DB === "memory" &&
  !config.production &&
  !config.secureTransport &&
  (!config.databaseUrl ||
    (process.env.IAM_TEST_EXTERNAL_POSTGRES === "1" &&
      (() => {
        const u = new URL(config.databaseUrl!);
        return (
          ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) &&
          /^\/[a-zA-Z0-9_]+_ci$/.test(u.pathname)
        );
      })()));
if (process.env.IAM_ENTERPRISE_SYNTHETIC && !syntheticEnterprise)
  throw new Error(
    "Enterprise synthetic federation requires isolated loopback test mode",
  );

function exactUrl(raw: string, issuer = false): URL {
  const u = new URL(raw);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    (!issuer && u.href !== raw) ||
    (issuer && u.href !== raw && u.origin !== raw) ||
    !(
      u.protocol === "https:" ||
      (syntheticEnterprise &&
        u.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    )
  )
    throw new Error("Invalid enterprise federation HTTPS endpoint");
  if (
    syntheticEnterprise &&
    !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)
  )
    throw new Error("Synthetic enterprise federation must stay on loopback");
  return u;
}

export function parseEnterpriseDefinitions(raw: unknown) {
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success)
    throw new Error("Invalid enterprise federation configuration");
  const { subjectKey, providers } = parsed.data;
  const ids = new Set<string>(),
    apps = new Set<string>(),
    machines = new Set<string>(), sessionResources=new Set<string>(), sessionClients=new Set<string>();
  const entries = providers.map((p) => {
    const issuer = exactUrl(p.issuer, true);
    for (const endpoint of [
      p.discoveryUrl,
      p.authorizationEndpoint,
      p.tokenEndpoint,
      p.jwksUri,
    ])
      exactUrl(endpoint);
    // Exact OIDC discovery location; metadata still has to return the same
    // issuer and explicitly trusted endpoints. No issuer alias/normalization.
    const expected =
      issuer.href.replace(/\/$/, "") + "/.well-known/openid-configuration";
    if (
      p.discoveryUrl !== expected ||
      ids.has(p.id) ||
      new Set(p.applicationIds).size !== p.applicationIds.length
    )
      throw new Error("Invalid or duplicate enterprise federation provider");
    ids.add(p.id);
    // A logout token must identify exactly one upstream client trust realm.
    // Never infer which tenant is intended from a route when issuer/audience
    // are shared across configured mappings.
    if (
      p.backchannelLogout &&
      providers.filter(
        (o) => o.issuer === p.issuer && o.clientId === p.clientId,
      ).length !== 1
    )
      throw new Error(
        "Back-channel logout requires a unique upstream issuer/client binding",
      );
    // A read credential is independently pinned: an existing deprovisioner
    // must not implicitly gain directory visibility or share its client ID.
    const readerApps=new Set<string>();
    for(const reader of p.sessionReaders){
      if(!p.applicationIds.includes(reader.applicationId)||readerApps.has(reader.applicationId)||sessionResources.has(reader.resource))
        throw new Error("Invalid enterprise product session reader");
      readerApps.add(reader.applicationId);sessionResources.add(reader.resource);sessionClients.add(reader.clientId);
    }
    for (const binding of [p.deprovisioner,p.directoryReader,...p.sessionReaders]) {
      if (!binding) continue;
      if (
        binding.clientId === binding.resource ||
        reserved.has(binding.clientId) ||
        reserved.has(binding.resource) ||
        machines.has(binding.clientId)
      )
        throw new Error("Invalid or duplicate enterprise machine binding");
      machines.add(binding.clientId);
    }
    for (const a of p.applicationIds) {
      if (reserved.has(a) || apps.has(a))
        throw new Error("Invalid or duplicate enterprise application mapping");
      apps.add(a);
    }
    const authority = createHmac("sha256", Buffer.from(subjectKey, "hex"))
      .update(
        JSON.stringify([
          "enterprise-authority-v1",
          p.id,
          p.organizationId,
          p.issuer,
          p.clientId,
        ]),
      )
      .digest("hex");
    return { ...p, authority };
  });
  if([...sessionResources].some(r=>apps.has(r)||machines.has(r))||[...sessionClients].some(r=>apps.has(r))||
    entries.some(p=>[p.deprovisioner,p.directoryReader].some(b=>b&&sessionResources.has(b.resource))))
      throw new Error("Enterprise session reader resources must be dedicated");
  return { entries, subjectKey };
}

function load() {
  const file = process.env.IMBRIA_ENTERPRISE_IDPS_FILE;
  if (!file) return { entries: [] as EnterpriseDefinition[], subjectKey: "" };
  // TLS Sandbox remains synthetic-only by policy. Real enterprise IdPs
  // require secure transport and PostgreSQL; ordinary dev cannot call them.
  if (
    !syntheticEnterprise &&
    (!config.secureTransport || config.sandboxTls || !config.databaseUrl)
  )
    throw new Error(
      "Enterprise federation requires production HTTPS and PostgreSQL or isolated synthetic test mode",
    );
  try {
    return parseEnterpriseDefinitions(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    throw new Error("Invalid enterprise federation configuration");
  }
}
const loaded = load();
export function configuredEnterpriseProvider(clientId: string) {
  return loaded.entries.find((p) => p.applicationIds.includes(clientId));
}
export function enterpriseSubjectDigest(
  provider: EnterpriseDefinition,
  subject: string,
) {
  return createHmac("sha256", Buffer.from(loaded.subjectKey, "hex"))
    .update(
      JSON.stringify(["enterprise-subject-v1", provider.authority, subject]),
    )
    .digest("hex");
}
export function enterpriseConfigFingerprint(provider: EnterpriseDefinition) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        provider.authority,
        provider.discoveryUrl,
        provider.authorizationEndpoint,
        provider.tokenEndpoint,
        provider.jwksUri,
      ]),
    )
    .digest("hex");
}

export function enterpriseOnlyApplications() {
  return loaded.entries
    .filter((p) => p.mode === "enterprise_only")
    .flatMap((p) =>
      p.applicationIds.map((applicationId) => ({
        applicationId,
        organizationId: p.organizationId,
      })),
    );
}

export function configuredEnterpriseProviderById(id: string) {
  return loaded.entries.find((p) => p.id === id);
}
/** Server-only provider inventory. Callers must map to a redacted status
 * projection; never return definition/clientSecret/subject key directly. */
export function enterpriseProviderInventory() {
  return loaded.entries;
}
