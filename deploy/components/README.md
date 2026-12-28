# Independent component handoff

Imbria is a multi-service system: the Identity/Access transaction boundary
continues to own the current authorization snapshot; the Notification
dispatch and Audit projection receivers have their own process, versioned
interfaces and PostgreSQL stores. Each receiver can be built from only its own
directory, without installing the Identity workspace. Legacy same-database
workers remain available for existing deployments; using them is not the fully
separated topology.

| Component | Source | Build / handoff |
|---|---|---|
| Identity Core | `apps/api` | `npm ci && npm run build -w @imbria/api`; OIDC, credentials, tenant directory, ACL, contracts are authoritative |
| Access | `apps/api/src/access` | Domain policy, Application port, PostgreSQL snapshot adapter; intentionally same transaction boundary as IAM |
| Notification dispatch | `services/notification` | Independent `npm ci && npm run build && npm test`, own Dockerfile and separate DB |
| Audit projection | `services/audit` | Independent `npm ci && npm run build && npm test`, own Dockerfile and separate DB |
| Console/login/developer/admin | `apps/console` | `npm run build -w @imbria/console`; independent static deployment behind same-origin edge |
| Dev/Sandbox inbox | dedicated inbox entry in console build | `npm run bundle:component -- inbox <output-directory>`; deploy only in synthetic Sandbox with dedicated OIDC authentication; never enable on production |

## Bundle and inspect

Build the exact checkout, then run `npm run bundle:component -- notification <output-directory>`
(or `audit`, `console`, `inbox`, `identity`). The output consists of a tar.gz containing
only the selected tracked source files (or console compiled UI and handoff guide)
and a SHA256 manifest. The service packages include their own lock files and
tests; no local .env, keys, database files, node_modules or user records.

Identity source bundle contains workspace manifests required for the pinned npm
lock and the server source; use its API-only build as above. It includes the
OIDC SDK and contracts. It does not contain independent service source or their
database credentials. Hosted login requires the Console static artifact; the
existing API-bundled console remains supported.

## Deployment contracts

* Identity is the authority for authentication, membership, revocation and
  effective permissions. Product permissions stay a live snapshot, not an
  eventually consistent remote allow. Do not copy identity tables into Audit
  or Notification databases.
* Configure private, authenticated HTTPS transport between hosts; never expose
  internal service paths at the public ingress. Independent databases and DB
  roles with no cross-connect grants are mandatory per deployment. For private
  customer deployments, provide dedicated receiving services, keys and stores
  for that customer; do not route private events to shared infrastructure.
* The static console is not an independent authorization server. Keep pages
  and API under the same externally visible issuer origin; the edge proxies
  each non-shell path to Identity, preserving the existing OIDC security
  contracts. Use versioned immutable assets and no-store HTML. Deploy
  shell/static release atomically, maintain API compatibility, and do not cache
  API responses or tokens. See the existing sandbox nginx example.
* Keep actual secrets in the operator's secret store, not source or bundles.
  The service examples and tests use synthetic data only. No live SMS,
  production deployment, or public network exposure is performed by these
  scripts.


Recipient-side acceptance: CI extracts the Notification source archive into a
fresh directory and runs its own `npm ci`, build and tests without the IAM
workspace. A runtime deployment still requires its documented PostgreSQL
credentials, isolated instance identity, mode and private transport; the API
core plus console/inbox must use the same release. The dedicated Inbox is
restricted to active platform administrators with enrolled MFA.
