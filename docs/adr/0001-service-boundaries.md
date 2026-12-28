# ADR 0001 — IAM service boundaries and evolution

Status: accepted for initial implementation, pending production acceptance.

## Context

The platform is not an authentication feature of one product: it must be
integrable by unrelated organizations and .NET, PHP, Node or other systems.
The initial technology choice is NestJS/TypeScript, React, PostgreSQL and
a standards-based OIDC engine. The architecture must support future independent
scaling and ownership, without introducing inconsistent security decisions.

## Decision

Start with tightly cohesive, transactionally consistent Identity/Protocol and
Directory/Authorization bounded contexts with explicitly exported Nest modules.
Deploy a single core API process and an optional independent notification worker
process in the first increment (PostgreSQL transactional outbox). Design for extraction
through published API/event contracts, not cross-service table ownership.
Use the maintained oidc-provider package for issuance and validation, avoiding
custom OAuth token protocols.

| Target service            | Owns                                                                                      | Interface                                   | Extraction order                                       |
| ------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------ |
| Identity Core             | identities, authenticator credentials, OIDC grant/interaction/session state, signing keys | OIDC, lifecycle events                      | keep cohesive                                          |
| Directory & Authorization | organizations, memberships, registered applications, roles/permissions/assignments        | scoped management API, access decisions     | after measured demand and consistent revocation design |
| Notification              | SMS/email transports, delivery status, retry policy                                       | durable outbox and versioned event envelope | first independent worker                               |
| Audit                     | append-only event projection, reporting, retention                                        | versioned events and query API              | second independent worker                              |
| Console and edge          | React login and administration; TLS and routing                                           | HTTPS API/OIDC                              | independent static deployment/BFF later                |

The core modules are not independent microservices yet. The SMS dispatcher
already runs as a separate worker process with atomic claims; its outbox belongs
to Identity and no worker-side independent database is required for this step. In a split
topology use separate stores, transactional outbox/inbox, idempotency keys
and retry/dead-letter queues, service identities, mTLS, correlation IDs.
Do not place passwords or raw OTPs in generic event payloads or logs. Keep
the challenge and its consume transaction with Identity. Redis may be added
for cache and distributed abuse control but must fail closed or fall back to
authoritative PostgreSQL controls. No security-sensitive state depends on
browser storage. Never use eventual consistency to silently allow revoked
permissions.

A company may be served as a tenant in a shared deployment or as a separate
private deployment with its own issuer, DB, keys and callback configuration.
An application client belongs to exactly one organization. Cross-tenant
resource checks remain the application's responsibility. Control-plane
administrators have explicitly separate authority; tenant administrators
never get platform privileges merely by membership.

## Tenant-bound browser authentication (0.12.0)

The shared issuer is not a shared cross-tenant login. The login interaction
policy permits silent SSO only for the same registered organization realm;
other tenants and the platform portal realm require fresh authentication.
The signed browser session record identifier, session UID and account are bound
server-side to the verified login realm in expiring OIDC records; consent or
client-provided parameters cannot change it. Legacy cookies have no valid realm
binding. Client tokens and product-local sessions remain independent, even
within the same tenant. Existing product/tenant membership and permission
checks still apply, including live denial and revocation.

## Alternatives and rationale

- Fully distributed from day one: independent scaling, but requires distributed
  revocation consistency, service discovery, broker, observability and operations
  capacity. Authentication, token and session state are one cohesive workflow;
  fragmenting them would create avoidable calls and security failure modes.
- Hosted off-the-shelf IdP (e.g. Keycloak): mature federation/standards and
  deployment options; worth benchmarking for procurement. Custom product
  administration and domain authorization remain separate. The owner selected
  NestJS/React, so use an established engine within that stack and retain a
  replaceable protocol boundary.
- Custom OAuth/JWT implementation: rejected. Protocol edge cases, code replay,
  PKCE, redirect checks, consent, refresh and logout are security-critical.

## Primary references

- [Microsoft Azure Architecture Center — Microservices](https://learn.microsoft.com/azure/architecture/microservices/)
- [AWS — Decompose by transactions](https://docs.aws.amazon.com/prescriptive-guidance/latest/modernization-decomposing-monoliths/decompose-transactions.html)
- [AWS — Decompose by business capability](https://docs.aws.amazon.com/prescriptive-guidance/latest/modernization-decomposing-monoliths/decompose-business-capability.html)
- [RFC 9700 OAuth security best current practice](https://datatracker.ietf.org/doc/html/rfc9700)
- [oidc-provider](https://github.com/panva/node-oidc-provider)
- [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
- [Keycloak high availability](https://www.keycloak.org/high-availability/introduction)

## Stage 6 implementation checkpoint

An independent audit projection worker now consumes a PostgreSQL transactional outbox with idempotent projection. The authoritative audit history is still read directly for immediate reporting; no distributed authorization state. Optional Redis caches only the public plan catalog per issuer for at most 30 seconds; all security decisions remain in PostgreSQL. Separate physical data ownership and production HA are future work requiring measured workload and operator-provided infrastructure.

## 0.20 checkpoint — separated deployment and DDD

The owner selected actual DDD and microservices with independent handoffs.
ADR 0001 is retained for the historical starting point. The new independent
Audit and Notification receivers own separate PostgreSQL databases, process,
package lock, deployment files and versioned private APIs; the core's
transactional outbox relays remain core-side. Identity/token/session and
authoritative Access snapshot stay cohesive; legacy co-located workers remain
compatible. See [current architecture](../architecture/DDD_MICROSERVICES_FA.md)
and [component handoff](../../deploy/components/README.md). Static console and
a separate sandbox-only inbox client are independently packaged; other console
screens are still one build, not independently deployed micro-frontends.
