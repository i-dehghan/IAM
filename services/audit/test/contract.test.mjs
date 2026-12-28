import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import {
  serviceEvent,
  DuplicateEventConflict,
} from "../dist/domain/audit-event.js";
import { auditConfig } from "../dist/infrastructure/config.js";
import { AuditApplication } from "../dist/application/audit.js";
const config = {
  AUDIT_DATABASE_URL: "postgresql://test@localhost/audit_ci",
  AUDIT_INSTANCE_ID: randomUUID(),
  AUDIT_SOURCE_ISSUER: "http://localhost:8080/oidc",
  AUDIT_INGEST_TOKEN: randomBytes(32).toString("hex"),
  AUDIT_REPORT_TOKEN: randomBytes(32).toString("hex"),
  NODE_ENV: "development",
};
const event = {
  schemaVersion: 1,
  eventId: randomUUID(),
  sourceIssuer: config.AUDIT_SOURCE_ISSUER,
  sourceInstanceId: null,
  destinationId: config.AUDIT_INSTANCE_ID,
  organizationId: randomUUID(),
  actorId: randomUUID(),
  action: "membership.added",
  occurredAt: "2026-01-02T03:04:05.001Z",
};
test("metadata-only immutable v1 envelope rejects unknown payload, unsupported versions and malformed dates", () => {
  assert.deepEqual(serviceEvent.parse(event), event);
  for (const bad of [
    { ...event, subject: "private" },
    { ...event, otp: "1111" },
    { ...event, metadata: {} },
    { ...event, schemaVersion: 2 },
    { ...event, eventId: "invalid" },
    { ...event, action: "not a fixed event name" },
    { ...event, occurredAt: "2026-02-31T12:00:00.000Z" },
  ])
    assert.equal(serviceEvent.safeParse(bad).success, false);
});
test("independent config rejects shared, plaintext outside local, missing/equal credentials", () => {
  assert.equal(auditConfig(config).bindHost, "127.0.0.1");
  for (const bad of [
    { AUDIT_DATABASE_URL: "" },
    { AUDIT_DATABASE_URL: "sqlite://test" },
    { AUDIT_INGEST_TOKEN: "short" },
    { AUDIT_REPORT_TOKEN: config.AUDIT_INGEST_TOKEN },
    { AUDIT_BIND_HOST: "0.0.0.0" },
    { NODE_ENV: "production" },
    { AUDIT_SOURCE_INSTANCE_ID: randomUUID() },
    { AUDIT_SOURCE_ISSUER: "http://company.example/oidc" },
    { AUDIT_SOURCE_ISSUER: "http://localhost:8080/oidc?q=secret" },
  ])
    assert.throws(() => auditConfig({ ...config, ...bad }));
});
test("bounded history cursor is application-owned and scopes by organization", async () => {
  const other = { ...event, eventId: randomUUID() };
  const app = new AuditApplication({
    list: async (org, limit, before) => {
      assert.equal(org, event.organizationId);
      assert.equal(limit, 2);
      assert.equal(before, undefined);
      return [event, other];
    },
  });
  const result = await app.history(event.organizationId, 1);
  assert.deepEqual(result.events, [event]);
  assert.deepEqual(
    JSON.parse(Buffer.from(result.nextCursor, "base64url").toString()),
    { occurredAt: event.occurredAt, eventId: event.eventId },
  );
});
