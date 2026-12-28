import { readFileSync } from "node:fs";
import { uuid } from "../domain/audit-event.js";

export function auditConfig(env: NodeJS.ProcessEnv = process.env) {
  const databaseUrl = env.AUDIT_DATABASE_URL;
  if (
    !databaseUrl ||
    !["postgres:", "postgresql:"].includes(new URL(databaseUrl).protocol)
  )
    throw new Error("Audit requires dedicated PostgreSQL");
  const destinationId = uuid.parse(env.AUDIT_INSTANCE_ID);
  const sourceIssuer = env.AUDIT_SOURCE_ISSUER ?? "";
  const issuer = new URL(sourceIssuer);
  const sourceInstanceId = env.AUDIT_SOURCE_INSTANCE_ID
    ? uuid.parse(env.AUDIT_SOURCE_INSTANCE_ID)
    : null;
  const production = env.NODE_ENV === "production";
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  if (
    issuer.href !== sourceIssuer ||
    issuer.pathname !== "/oidc" ||
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash ||
    (issuer.protocol !== "https:" &&
      (production ||
        !!sourceInstanceId ||
        issuer.protocol !== "http:" ||
        !loopback.includes(issuer.hostname)))
  )
    throw new Error("Invalid expected audit source issuer");
  const writeToken = env.AUDIT_INGEST_TOKEN ?? "";
  const readToken = env.AUDIT_REPORT_TOKEN ?? "";
  if (
    !/^[a-f0-9]{64}$/.test(writeToken) ||
    !/^[a-f0-9]{64}$/.test(readToken) ||
    writeToken === readToken
  )
    throw new Error(
      "Require distinct 256-bit lowercase hexadecimal ingest and report tokens",
    );
  const bindHost = env.AUDIT_BIND_HOST ?? "127.0.0.1";
  const port = Number(env.AUDIT_PORT ?? 8091);
  if (
    !["127.0.0.1", "::1", "0.0.0.0", "::"].includes(bindHost) ||
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new Error("Invalid audit listener");
  if (!!env.AUDIT_TLS_KEY_FILE !== !!env.AUDIT_TLS_CERT_FILE)
    throw new Error("Require both audit TLS cert and key");
  const httpsOptions =
    env.AUDIT_TLS_KEY_FILE && env.AUDIT_TLS_CERT_FILE
      ? {
          key: readFileSync(env.AUDIT_TLS_KEY_FILE),
          cert: readFileSync(env.AUDIT_TLS_CERT_FILE),
          minVersion: "TLSv1.2" as const,
        }
      : undefined;
  if (
    !httpsOptions &&
    (production ||
      !!sourceInstanceId ||
      !["127.0.0.1", "::1"].includes(bindHost))
  )
    throw new Error("Audit plaintext only for local loopback development");
  return {
    databaseUrl,
    destinationId,
    sourceIssuer,
    sourceInstanceId,
    writeToken,
    readToken,
    bindHost,
    port,
    httpsOptions,
  };
}
export type AuditConfig = ReturnType<typeof auditConfig>;
