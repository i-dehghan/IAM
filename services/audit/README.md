# Imbria Audit — independent service 0.1

A separately installable NestJS/TypeScript service, with its own lockfile,
container build, runtime, PostgreSQL store and domain/application/infrastructure/
HTTP boundaries. It is an append-only **metadata projection**, not the authority
for login, membership, revocation or live user ACL. Identity's existing audit
history remains available immediately even when this service is unavailable.

## Independent installation

From this directory, Node 24 and a dedicated PostgreSQL database:

```sh
npm ci
npm run build
npm test
npm start
# Build without the rest of the monorepo:
docker build -t imbria-audit:0.1 .
```

Inject configuration through an operator-managed secret store/environment;
never add actual credentials to source control, frontend or logs. Create a
non-superuser role owning only the audit database; revoke PUBLIC CONNECT on
both the Identity and Audit databases and grant only their respective roles.
The receiver must never have the Identity connection string or its signing,
OTP, session or provider keys. An initialization binding rejects a database
already owned by Identity and a database bound to any other configured source
or destination. Core migration reciprocally rejects an audit-owned database.

| Variable | Required contract |
|---|---|
| `AUDIT_DATABASE_URL` | Dedicated PostgreSQL database and login |
| `AUDIT_INSTANCE_ID` | Stable lowercase UUID, matches core relay sink ID |
| `AUDIT_SOURCE_ISSUER` | Exact Imbria issuer including `/oidc` |
| `AUDIT_SOURCE_INSTANCE_ID` | Required to match private Imbria instance UUID; absent for shared installation |
| `AUDIT_INGEST_TOKEN` | 32 independently random bytes, lowercase hex (64 chars) |
| `AUDIT_REPORT_TOKEN` | Separate 32-byte random hex report-operator token |
| `AUDIT_PORT` | Default `8091` |
| `AUDIT_BIND_HOST` | Default `127.0.0.1`; other addresses require TLS |
| `AUDIT_TLS_KEY_FILE`, `AUDIT_TLS_CERT_FILE` | Certificate and key paths; both mandatory in production, private-instance mode, or non-loopback listener |
| `NODE_ENV` | `production` enforces HTTPS expected issuer and TLS; HTTP allowed only local loopback development |

Use a trusted certificate and TLS (not `NODE_TLS_REJECT_UNAUTHORIZED=0`),
firewall/ACL the listener, and mount the key file read-only. In a private
customer installation the audit store, TLS endpoint and credentials are owned
by that customer and remain inside their chosen private deployment. Do not
configure a customer private relay to export to the shared Imbria service.
Never expose service machine credentials to tenant users or browser clients.
Report token is an explicitly trusted platform-operator reporting principal
for this one deployment, **not** a tenant-user token; the reporting endpoint
selects a specific organization partition. Existing tenant-user audit UI uses
the authoritative Identity API and remains scoped by live role/membership.

## Producer / relay installation

On the trusted Identity side (not the audit host), run the already compiled
relay independently from the API and legacy local projection worker:

```sh
node apps/api/dist/operations/audit-relay.js
# controlled maintenance / isolated CI (max 500 due records per invocation)
node apps/api/dist/operations/audit-relay.js --once
```

In addition to existing Identity database/config, inject only:

- `IMBRIA_AUDIT_INGEST_URL`: exact `https://audit-host/internal/v1/events`
  (HTTP loopback only allowed in non-TLS local development).
- `IMBRIA_AUDIT_INGEST_TOKEN`: the receiver ingest token. Never provision the
  report token to the relay.
- `IMBRIA_AUDIT_SINK_ID`: stable receiver UUID, equal to `AUDIT_INSTANCE_ID`.

This worker is opt-in. The core creates an additive delivery cursor in its
transactional audit outbox; enabling the relay exports previous authoritative
metadata as well as future events. Migration does not delete or rewrite old
records. The stable destination/source binding prevents accidentally switching
an existing producer to another sink. Changing the network endpoint or
rotating the ingest token is possible without changing the sink identity.
Restore the matching audit store and producer binding when recovering from a
backup; do not generate a new sink UUID or silently change an existing binding.

Outbox lease is atomic (`FOR UPDATE SKIP LOCKED`), reclaimed after 30 seconds;
network I/O does not hold a DB transaction. Failure, timeout, invalid ACK or
lost response retains the event, exponential retry (2–300s), independent of
other events. Receiver ACK is sent only after durable commit, exact repeated
metadata is idempotent and reuse of the event UUID with different metadata
returns conflict. The lease holder alone can acknowledge its row. No generic
broker payload includes OTPs, raw subject IDs/text, mobile numbers, passwords,
usernames, emails, request bodies, tokens or credentials; only schema v1
metadata including pseudonymous actor/organization UUIDs is transferred.

This is at-least-once delivery with deduplication, not an exactly-once transport
or a transactional cross-service security decision. Pending data remains in
Identity until acknowledged. Monitor oldest pending age, retries and available
storage; alert operators when the receiver is unavailable. Neither this service
nor the relay deletes history; retention, external SIEM delivery, operator
mTLS/workload identity integration, backup/restore and HA operational acceptance
require the customer's approved infrastructure. Bearer credentials are
256-bit, distinct, accepted only over TLS except loopback dev, and may be
rotated by the operator by restarting the receiver and relay with new secrets.

## Versioned service HTTP contract

- `GET /health/live`, `GET /health/ready`: no sensitive info; readiness uses
  store availability.
- `POST /internal/v1/events`: ingest token in Authorization bearer header;
  strict JSON schema (8KB body cap); 204 with `X-Imbria-Audit-Event` and
  `X-Imbria-Audit-Sink` headers only after commit. 401 wrong token, 403 wrong
  issuer/instance/destination, 400 invalid schema, 409 immutable event conflict,
  503 unavailable store. Example **fictional** metadata:

```json
{
  "schemaVersion": 1,
  "eventId": "c846c5f6-4832-4c72-9101-af7dadb0dc1e",
  "sourceIssuer": "https://identity.example.test/oidc",
  "sourceInstanceId": null,
  "destinationId": "98dc0b53-4a14-4914-9a7f-df328d71e526",
  "organizationId": "da26d089-c520-441d-8c29-9ead278cd8c7",
  "actorId": "0b16bca4-351d-4c22-99a6-88ea5f86f1d0",
  "action": "membership.added",
  "occurredAt": "2026-01-02T03:04:05.001Z"
}
```

- `GET /internal/v1/organizations/{uuid}/events?limit=50&before={cursor}`:
  report token only, exact organization partition, max 100, stable descending
  `(occurredAt,eventId)` keyset pagination. Returns `{events,nextCursor}`.
  The ingest token cannot read reports; report token cannot ingest. No public
  browser CORS, no product/user token or public audit report endpoint.

## Native test from repository root

```sh
npm run build
npm --prefix services/audit ci
npm --prefix services/audit run build
npm --prefix services/audit test
# Dedicated loopback *_ci parent DB with temporary-role/database creation privilege:
IAM_TEST_EXTERNAL_POSTGRES=1 DATABASE_URL=postgresql://<ci-role>@127.0.0.1:5432/<disposable_ci> node scripts/audit-microservice-ci.mjs
```

The native script creates two new role-isolated databases, then real separate
receiver and competing relay processes. It exercises receiver outage, lost
ACK, retry and lease recovery, immutable conflict, authorization/source
checks, partitioned reports, old local projector compatibility, cross-database
connection rejection, database binding and certificate-verified HTTPS.
It removes only its own random disposable test databases/roles. It is not a
production deployment or production security certification.
