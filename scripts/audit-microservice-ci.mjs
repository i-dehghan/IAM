/** Native PostgreSQL / separate process acceptance. Creates and removes only
 * its own disposable databases/roles; never targets a live installation. */
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { Client } from "pg";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const upstream = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
if (
  process.env.IAM_TEST_EXTERNAL_POSTGRES !== "1" ||
  !["127.0.0.1", "localhost", "[::1]"].includes(upstream.hostname) ||
  !/^\/\w+_ci$/.test(upstream.pathname)
)
  throw new Error(
    "Audit acceptance requires native disposable loopback *_ci parent database",
  );
const tag = randomBytes(5).toString("hex"),
  coreName = `auditcore_${tag}_ci`,
  auditName = `auditstore_${tag}_ci`,
  coreRole = `auditcore_${tag}`,
  auditRole = `auditstore_${tag}`;
const corePassword = randomBytes(20).toString("hex"),
  auditPassword = randomBytes(20).toString("hex");
function connection(db, role, password) {
  const url = new URL(upstream);
  url.pathname = "/" + db;
  url.username = role;
  url.password = password;
  return url.href;
}
const coreUrl = connection(coreName, coreRole, corePassword),
  auditUrl = connection(auditName, auditRole, auditPassword);
const admin = new Client({ connectionString: upstream.href });
const madeRoles = [],
  madeDbs = [],
  children = new Set();
const directory = mkdtempSync(join(tmpdir(), "imbria-audit-svc-"));
const ingressPort = 18191,
  proxyPort = 18192,
  issuer = "http://127.0.0.1:18080/oidc",
  destination = randomUUID(),
  writeToken = randomBytes(32).toString("hex"),
  readToken = randomBytes(32).toString("hex");
const publicOrigin = issuer.slice(0, -5),
  url = `http://127.0.0.1:${ingressPort}`;
const auditEnv = {
  ...process.env,
  NODE_ENV: "development",
  AUDIT_DATABASE_URL: auditUrl,
  AUDIT_INSTANCE_ID: destination,
  AUDIT_SOURCE_ISSUER: issuer,
  AUDIT_SOURCE_INSTANCE_ID: "",
  AUDIT_INGEST_TOKEN: writeToken,
  AUDIT_REPORT_TOKEN: readToken,
  AUDIT_PORT: String(ingressPort),
  AUDIT_BIND_HOST: "127.0.0.1",
  AUDIT_TLS_KEY_FILE: "",
  AUDIT_TLS_CERT_FILE: "",
};
// Receiver process has no access to the identity store or identity secrets.
delete auditEnv.DATABASE_URL;
delete auditEnv.IAM_SECRETS_FILE;
delete auditEnv.IAM_BOOTSTRAP_PASSWORD;
const relayEnv = {
  ...process.env,
  NODE_ENV: "development",
  DATABASE_URL: coreUrl,
  PUBLIC_ORIGIN: publicOrigin,
  IMBRIA_DATA_PLANE: "shared",
  IMBRIA_INSTANCE_ID: "",
  IMBRIA_SANDBOX_TLS: "0",
  IAM_SECRETS_FILE: join(directory, "core-keys.json"),
  OTP_MODE: "disabled",
  EMAIL_MODE: "disabled",
  IMBRIA_AUDIT_SINK_ID: destination,
  IMBRIA_AUDIT_INGEST_TOKEN: writeToken,
  IMBRIA_AUDIT_INGEST_URL: url + "/internal/v1/events",
};
function child(script, env, args = []) {
  const p = spawn(process.execPath, [script, ...args], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(p);
  let lines = "";
  for (const port of [p.stdout, p.stderr])
    port.on("data", (data) => {
      lines += data;
      if (lines.length > 8000) lines = lines.slice(-8000);
    });
  const exited = new Promise((resolve) =>
    p.on("exit", (code, signal) => {
      children.delete(p);
      resolve({ code, signal, lines });
    }),
  );
  return { p, exited };
}
async function untilReady(c, origin = url) {
  for (let i = 0; i < 80; i++) {
    if (c.p.exitCode !== null)
      throw new Error(
        "Audit service failed startup: " + (await c.exited).lines,
      );
    try {
      const r = await fetch(origin + "/health/ready", {
        signal: AbortSignal.timeout(500),
      });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Audit readiness timeout");
}
async function stop(c) {
  if (c.p.exitCode === null) c.p.kill("SIGTERM");
  await c.exited;
}
async function relay(overrides = {}, expect = 0) {
  const c = child(
    "apps/api/dist/operations/audit-relay.js",
    { ...relayEnv, ...overrides },
    ["--once"],
  );
  const r = await c.exited;
  assert.equal(r.code, expect, r.lines);
  return r.lines;
}
const ingest = (body, token = writeToken) =>
  fetch(url + "/internal/v1/events", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
const report = (org, token = readToken, query = "") =>
  fetch(url + `/internal/v1/organizations/${org}/events${query}`, {
    headers: { authorization: "Bearer " + token },
  });
let core, store, service, proxy;
try {
  await admin.connect();
  for (const [role, password] of [
    [coreRole, corePassword],
    [auditRole, auditPassword],
  ]) {
    await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}'`);
    madeRoles.push(role);
  }
  for (const [db, role] of [
    [coreName, coreRole],
    [auditName, auditRole],
  ]) {
    await admin.query(`CREATE DATABASE "${db}" OWNER "${role}"`);
    madeDbs.push(db);
    await admin.query(`REVOKE CONNECT ON DATABASE "${db}" FROM PUBLIC`);
  }
  for (const wrong of [
    connection(coreName, auditRole, auditPassword),
    connection(auditName, coreRole, corePassword),
  ]) {
    const c = new Client({ connectionString: wrong });
    await assert.rejects(c.connect());
    await c.end();
  }
  Object.assign(process.env, relayEnv);
  const { Database } = await import("../apps/api/dist/platform/db.js");
  const { audit } = await import("../apps/api/dist/identity/service.js");
  const { AuditWorker } =
    await import("../apps/api/dist/operations/audit-worker.js");
  core = new Database();
  await core.migrate();
  store = new Client({ connectionString: auditUrl });
  await store.connect();
  const org1 = randomUUID(),
    org2 = randomUUID(),
    actor = randomUUID();
  await core.query(
    "INSERT INTO organizations(id,slug,name) VALUES($1,'audit-one','Synthetic Org 1'),($2,'audit-two','Synthetic Org 2')",
    [org1, org2],
  );
  await core.tx((q) =>
    audit(
      q,
      "membership.added",
      actor,
      org1,
      "DO_NOT_EXPORT_FREE_TEXT@example.test",
    ),
  );
  await core.tx((q) => audit(q, "role.created", actor, org1, randomUUID()));
  await core.tx((q) =>
    audit(q, "application.created", actor, org2, "private_subject"),
  );
  assert.equal(await new AuditWorker(core).processBatch(), 3);
  assert.equal(
    Number(
      (await core.query("SELECT count(*) FROM audit_projection"))[0].count,
    ),
    3,
  );
  // Receiver is down, all three events remain durable independently of the
  // legacy projection ACK. The core stays usable during the outage.
  assert.match(await relay(), /3 retained/);
  assert.equal(
    Number(
      (
        await core.query(
          "SELECT count(*) FROM audit_outbox WHERE processed_at IS NOT NULL AND remote_delivered_at IS NULL",
        )
      )[0].count,
    ),
    3,
  );
  assert.equal((await core.query("SELECT 1 AS ok"))[0].ok, 1);
  service = child("services/audit/dist/main.js", auditEnv);
  await untilReady(service);
  await core.query(
    "UPDATE audit_outbox SET remote_next_attempt_at=now() WHERE remote_delivered_at IS NULL",
  );
  // Deliberately lose the acknowledgement after the receiver durably inserts.
  // Relay must retain the event and recover on retry without duplicates.
  proxy = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await fetch(url + "/internal/v1/events", {
        method: "POST",
        headers: {
          authorization: req.headers.authorization,
          "content-type": "application/json",
        },
        body: Buffer.concat(chunks),
      });
      res.writeHead(response.status === 204 ? 503 : response.status);
      res.end();
    } catch {
      res.writeHead(502);
      res.end();
    }
  });
  proxy.listen(proxyPort, "127.0.0.1");
  await once(proxy, "listening");
  assert.match(
    await relay({
      IMBRIA_AUDIT_INGEST_URL: `http://127.0.0.1:${proxyPort}/internal/v1/events`,
    }),
    /3 retained/,
  );
  assert.equal(
    Number(
      (await store.query("SELECT count(*) FROM audit_service_events")).rows[0]
        .count,
    ),
    3,
  );
  assert.equal(
    Number(
      (
        await core.query(
          "SELECT count(*) FROM audit_outbox WHERE remote_delivered_at IS NULL",
        )
      )[0].count,
    ),
    3,
  );
  await new Promise((resolve) => proxy.close(resolve));
  proxy = undefined;
  await core.query(
    "UPDATE audit_outbox SET remote_next_attempt_at=now() WHERE remote_delivered_at IS NULL",
  );
  // Two independent relay worker processes compete for the same durable rows.
  await Promise.all([relay(), relay()]);
  assert.equal(
    Number(
      (await store.query("SELECT count(*) FROM audit_service_events")).rows[0]
        .count,
    ),
    3,
  );
  assert.equal(
    Number(
      (
        await core.query(
          "SELECT count(*) FROM audit_outbox WHERE remote_delivered_at IS NOT NULL",
        )
      )[0].count,
    ),
    3,
  );
  const first = await report(org1, readToken, "?limit=1");
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "no-store");
  const page = await first.json();
  assert.equal(page.events.length, 1);
  assert.ok(page.nextCursor);
  const second = await (
    await report(org1, readToken, "?limit=1&before=" + page.nextCursor)
  ).json();
  assert.equal(second.events.length, 1);
  assert.notEqual(page.events[0].eventId, second.events[0].eventId);
  assert.equal(second.nextCursor, null);
  assert.ok(
    [...page.events, ...second.events].every(
      (e) => e.organizationId === org1 && !("subject" in e),
    ),
  );
  assert.ok(!JSON.stringify(page).includes("DO_NOT_EXPORT_FREE_TEXT"));
  const other = await (await report(org2)).json();
  assert.equal(other.events.length, 1);
  assert.equal(other.events[0].organizationId, org2);
  assert.equal((await report(org1, writeToken)).status, 401);
  assert.equal((await report(org1, "wrong")).status, 401);
  assert.equal((await report(org1, readToken, "?limit=101")).status, 400);
  const existing = page.events[0];
  assert.equal((await ingest(existing, readToken)).status, 401);
  assert.equal(
    (
      await ingest({
        ...existing,
        sourceIssuer: "https://unrelated.example/oidc",
      })
    ).status,
    403,
  );
  assert.equal(
    (await ingest({ ...existing, sourceInstanceId: randomUUID() })).status,
    403,
  );
  assert.equal(
    (await ingest({ ...existing, destinationId: randomUUID() })).status,
    403,
  );
  assert.equal((await ingest({ ...existing, subject: "secret" })).status, 400);
  const duplicate = await ingest(existing);
  assert.equal(duplicate.status, 204);
  assert.equal(duplicate.headers.get("x-imbria-audit-event"), existing.eventId);
  assert.equal(
    (await ingest({ ...existing, action: "role.changed" })).status,
    409,
  );
  assert.equal(
    (await ingest({ ...existing, organizationId: org2 })).status,
    409,
  );
  assert.equal(
    Number(
      (await store.query("SELECT count(*) FROM audit_service_events")).rows[0]
        .count,
    ),
    3,
  );
  // Simulate restored/rerouted store connection with different binding while
  // the existing process is running. It must not read or append metadata.
  await store.query(
    "UPDATE audit_service_binding SET source_issuer='https://wrong.example/oidc'",
  );
  assert.equal((await fetch(url + "/health/ready")).status, 503);
  assert.equal((await report(org1)).status, 503);
  assert.equal(
    (await ingest({ ...existing, eventId: randomUUID() })).status,
    503,
  );
  await store.query("UPDATE audit_service_binding SET source_issuer=$1", [
    issuer,
  ]);
  assert.equal((await fetch(url + "/health/ready")).status, 200);
  assert.equal((await report(org1)).status, 200);
  assert.equal(
    Number(
      (await store.query("SELECT count(*) FROM audit_service_events")).rows[0]
        .count,
    ),
    3,
  );
  await relay({ IMBRIA_AUDIT_SINK_ID: randomUUID() }, 1);
  // The next event is claimed by a fixture simulating a killed worker, with
  // expired lease. New process recovers the event, independent of legacy ACK.
  await core.tx((q) => audit(q, "role.revoked", actor, org1, null));
  await core.query(
    "UPDATE audit_outbox SET remote_lease_id=$1,remote_lease_until=now()-interval '1 second' WHERE remote_delivered_at IS NULL",
    [randomUUID()],
  );
  await relay();
  assert.equal(
    Number(
      (await store.query("SELECT count(*) FROM audit_service_events")).rows[0]
        .count,
    ),
    4,
  );
  // Receiver restart and independent immutable store binding.
  await stop(service);
  service = undefined;
  const badBinding = child("services/audit/dist/main.js", {
    ...auditEnv,
    AUDIT_INSTANCE_ID: randomUUID(),
  });
  assert.equal((await badBinding.exited).code, 1);
  const badCore = child("services/audit/dist/main.js", {
    ...auditEnv,
    AUDIT_DATABASE_URL: coreUrl,
  });
  assert.equal((await badCore.exited).code, 1);
  await relay({ DATABASE_URL: auditUrl }, 1);
  service = child("services/audit/dist/main.js", auditEnv);
  await untilReady(service);
  assert.equal((await (await report(org1)).json()).events.length, 3);
  await stop(service);
  service = undefined;
  // A real TLS transport, with certificate validation in the independent
  // worker (no disable-TLS escape hatch). Dedicated receiver retains its store.
  const cert = join(directory, "cert.pem"),
    key = join(directory, "key.pem");
  const generated = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  assert.equal(generated.status, 0);
  service = child("services/audit/dist/main.js", {
    ...auditEnv,
    AUDIT_TLS_KEY_FILE: key,
    AUDIT_TLS_CERT_FILE: cert,
  });
  // Poll TLS readiness using a certificate-verified child fetch.
  for (let i = 0; i < 80; i++) {
    const ready = spawnSync(
      process.execPath,
      [
        "-e",
        `fetch('https://127.0.0.1:${ingressPort}/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))`,
      ],
      { env: { ...process.env, NODE_EXTRA_CA_CERTS: cert }, stdio: "ignore" },
    );
    if (ready.status === 0) break;
    if (i === 79) throw new Error("TLS audit readiness timeout");
    await new Promise((r) => setTimeout(r, 150));
  }
  await core.tx((q) => audit(q, "role.created", actor, org1, null));
  await relay({
    NODE_EXTRA_CA_CERTS: cert,
    IMBRIA_AUDIT_INGEST_URL: `https://127.0.0.1:${ingressPort}/internal/v1/events`,
  });
  assert.equal(
    Number(
      (await store.query("SELECT count(*) FROM audit_service_events")).rows[0]
        .count,
    ),
    5,
  );
  assert.equal(
    Number(
      (
        await core.query(
          "SELECT count(*) FROM audit_outbox WHERE remote_delivered_at IS NULL",
        )
      )[0].count,
    ),
    0,
  );
  assert.equal(
    (await store.query("SELECT to_regclass('identities') IS NULL AS isolated"))
      .rows[0].isolated,
    true,
  );
  console.log(
    "Independent Audit passed: native PG roles/databases, separate receiver + competing relay processes, outage/retry/lost ACK, expired lease, strict source and immutable event enforcement, selected-tenant pagination, TLS validated, legacy projection and core preserved.",
  );
} finally {
  if (proxy) await new Promise((resolve) => proxy.close(resolve));
  for (const p of children) p.kill("SIGTERM");
  await Promise.all(
    [...children].map((p) =>
      p.exitCode === null ? once(p, "exit") : Promise.resolve(),
    ),
  );
  if (core) await core.onModuleDestroy();
  if (store) await store.end();
  for (const db of madeDbs.reverse())
    await admin.query(`DROP DATABASE "${db}" WITH (FORCE)`);
  for (const role of madeRoles.reverse())
    await admin.query(`DROP ROLE "${role}"`);
  await admin.end();
  rmSync(directory, { recursive: true, force: true });
}
