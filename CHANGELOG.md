# Changelog

## 0.26.0 — downstream product-local revocations

- Operator opt-in per enterprise provider/product, independently protected OAuth scope. Exact opaque access-token binding with issuer-side expiry; no subject or personal data in events.
- Transactional durable pending/ACK, atomic cross-product denial, replay-safe SQLite product consumer with receipt-before-ACK, server-only SDK 0.4.0. No external delivery or Production deployment.

## 0.25.0 — privacy-preserving SCIM directory

- Security-only Laravel example lock update: `egulias/email-validator` 4.0.5 → 4.0.7 (GHSA-gqww-hx7q-rvqm and GHSA-8fc8-4g95-gg3h); no other dependency, application or policy change and no audit suppression.

- Added explicitly operator-pinned read-only SCIM directory machine scope, independent of the existing permanent-deprovision authority. Bounded pseudonymous User list/detail/filter and service capability discovery; tenant/provider/authority and live credentials verified transactionally. No upstream identifiers/contact attributes, no reactivation or automatic grant.
- Pure directory policy, application port and PostgreSQL adapter; server-only SDK 0.3.0 methods and redacted operator status. Existing consent/logout behavior and schema remain unchanged.

## 0.24.0 — modular typed SDK 0.2 and adaptive React console

- Typed feature clients for Identity, OTP/MFA/federation, sessions, ACL, tenants, users, API keys, plans, protected enterprise deprovisioning, audit and notification status. Existing .NET/PHP SDK contracts unchanged.
- Separate renderer and same-origin cookie BFF entrypoints with CSRF, sanitized errors and React 19 provider/query/mutation hooks. Explicit Nest product BFF and responsive React sample; private recipient tarball, not public npm release.
- Additional wrappers: users/invitations/groups, OAuth client and machine-secret management (server only), SaaS/branding/domains, entitlement contract and Billing binding management, same-origin public account recovery/signup and MFA status.
- Console: independent reusable visual tokens, accessible palettes and density/font controls, RTL/LTR preference, compact mobile navigation, responsive record/table controls, loading/empty/error states and stale-tenant scope guards.
- No database or production/provider change; documented method coverage and independent actual integration/browser acceptance.

## 0.23.0 — enterprise account lifecycle revocation

- Security lockfile follow-up: Laravel example dependency `league/commonmark` 2.11.5 → 2.12.0 (GHSA-5gh6-chcf-gvwv); single-package targeted update, unchanged Carbon 3.17.0, no audit bypass or application changes.

- Optional protected machine deprovisioning with exact provider/tenant/resource mapping; bounded SCIM PatchOp active=false and exact upstream-subject tombstone bridge. No automatic account reactivation or access grants.
- Subject-only signed OIDC back-channel logout with unique issuer/audience binding, strict RS256/JWKS/time/event/JTI validation, durable idempotency receipts and synchronized local credential/session revocation. SID-scoped events intentionally unsupported.
- Persistent revocation fence and session leases, upstream auth-time and interaction-start guards; stale in-flight token/refresh writes fail closed while fresh verified authentication can resume after non-permanent logout.
- Read-only RTL operator provider status and Persian runbook; additive schema, no real provider traffic or Production deployment.

## 0.22.0 — customer-owned enterprise identity federation

- Operator-controlled per-tenant/product OIDC broker, strict trusted endpoints/issuer/JWKS/PKCE/state/nonce, explicit opt-in JIT and pseudonymous account mapping. No email-based linking or copied contact attributes.
- Durable enterprise-only local-auth deny guard, tenant-restricted live membership validation, no cross-tenant SSO or privilege assignment; local password/OTP/Google blocked for federated accounts.
- RTL login and custom renderer support, versioned API/OpenAPI and private data-plane runbook. Synthetic HTTP/native PostgreSQL and real mobile browser acceptance with isolated fixture database, no live provider call.

## 0.21.0 — zero-charge Billing fulfillment

- Operator-pinned product/account and plan version binding; reserved platform-managed OAuth worker identity, seller credential rotation blocked.
- Transactional receiver, idempotent receipt, immutable periods, overlap/replay checks and live ACL intersection. Independent Billing retains invoices and quota; paid or Production fulfillment remains disabled.
- Responsive binding management and separate commercial policy, additive schema, isolated real cross-repository acceptance and independent recipient-side package install CI.

## 0.20.0 — independently deliverable microservices and professional UI

- Independent NestJS Audit and Notification services, separate PostgreSQL stores and credentials, internal versioned contracts, durable core-side audit relay and SMS dispatch idempotency; same-database legacy workers remain supported.
- DDD Access domain/application/port/adapter, plan and identity domain invariants, frontend feature contexts and shared UI primitives. Authoritative tenant and current ACL/plan checks stay atomic.
- RTL dashboard, responsive mobile and hosted login, light/dark theme, consistent developer/management panels; a separate sandbox-only PKCE inbox with protected reveal/audit and no actual SMS.
- Individual service build and test commands, source/static component bundles, deployment and architecture guides, independent integration and architecture CI gates. No production deployment or real provider traffic.

## 0.19.0 — business subscription entitlements and user ACL intersection

- Separate platform-admin-owned product licensing policy, vendor catalog binding, immutable versioned business subscription periods and explicit revocation; no financial operation or self-granted upgrade.
- Effective user permissions are the intersection of live ACL (including explicit deny) and licensed plan module mapping. Missing, expired, revoked and unmapped access deny. Existing unmanaged applications retain explicit not_required policy; identity_only offers independent module decision only.
- Profile and access API return planEntitlements separately; access/check reports both decisions and effective result. Updated Node/.NET/PHP SDK validation and Persian admin UI.
- Actual cross-tenant vendor/subscriber and two-user policy tests, concurrent grants, revision pinning, expiry/revocation of existing tokens, desktop/mobile browser issue and revoke. Additive migration only. Billing checkout/automatic activation follows as separate integration.

## 0.18.0 — modular customer offering and data sovereignty

- Organization administrators choose centralized product ACL or identity-only SSO; explicit authorizationMode with fail-closed central checks, independent service scopes, SDK validation and audit.
- Private data plane with dedicated PostgreSQL, separate keys/issuer, immutable instance binding and fail-closed database misconfiguration guard. Two actual independent HTTPS instances and cross-issuer isolation tested.
- Business-owned product plans with application/tenant-scoped versioned modules, exact prices, currencies, billing interval, active state, audit history and member-scoped active catalog API. Separate from Imbria quotas and from payment/subscription activation.
- Added Persian portal UI, API/OpenAPI documentation, cross-tenant/concurrency tests, native PostgreSQL and browser acceptance. Generic external IdP federation and CorePlatform Billing assignment remain separate future integrations.

## 0.17.0 — isolated HTTPS Sandbox pilot

- Explicit TLS Sandbox mode: PostgreSQL and separate secrets, HTTPS-only cookies, HSTS, canonical issuer/loopback ingress and no live delivery configuration. Production still rejects sandbox inboxes.
- Added restricted Nginx/systemd examples, private initial administrator configuration, operator runbook and HTTPS two-replica native PostgreSQL CI gate.
- Actual local TLS OTP from the protected inbox, denied product access, SSO/tenant isolation, 300 concurrent profile requests, replica restart and DB connection recovery passed.
- Actual DNS/TLS deployment, real provider credentials, first real product pilot and independent release assessment remain operator-dependent.

## 0.16.0 — replica resilience and measured acceptance

- Recover idle PostgreSQL pool interruptions without an unhandled process error.
- Two independent API replicas and isolated native PostgreSQL through local round-robin and failure proxy; SSO, 300 concurrent profile checks, replica restart, DB outage/503/recovery and current ACL verified.
- Native PostgreSQL CI adds the replica gate; document local measurements and remaining production readiness conditions.

## 0.15.0 — security regression and identity abuse hardening

- Account password throttle applies across username, email and normalized mobile aliases, while retaining the IP limit.
- Protocol-safe referrer and content-type headers before OIDC routing, HSTS in production.
- Added token substitution, wrong-client refresh, explicit offline consent, refresh rotation/replay and cross-alias rate tests; documented production security acceptance gate.

## 0.14.0 — console and developer portal acceptance

- Responsive RTL dashboard, mobile navigation, compact metrics and scroll-contained tables; clearer loading and active navigation.
- Generation-scoped organization/application requests prevent late data, permissions or one-time keys appearing under a different selected tenant.
- Chromium desktop/mobile race simulation and full user workflow acceptance.

## 0.13.0 — independent ASP.NET Core relying party

- ASP.NET Core 8 standard OIDC middleware, confidential Code+PKCE, explicit RS256/JWKS signature validation and .NET SDK product context.
- Product-owned SQLite user mapping, protected server-side ticket store, short-lived independent cookie, origin-protected logout and live central ACL.
- Real NestJS/.NET same-tenant and cross-tenant acceptance, locked NuGet dependencies and CI coverage.

## 0.12.0 — tenant-bound SSO authentication realm

- Bind the verified login realm to the actual signed browser session identifier, session UID and account. Same-tenant SSO only; cross-tenant and platform-to-product transfers require fresh authentication, silent requests fail with login_required.
- Legacy browser sessions without a realm binding reauthenticate; expiry, rotation, logout and membership revocation invalidate matching binding.
- Product access tokens remain app-scoped even within a tenant; no cross-tenant credentials, tokens or local session reuse. Independent same/different tenant acceptance scenarios.

## 0.11.0 — independent Laravel relying party

- Laravel 13 example with locked OIDC and Composer dependencies; confidential authorization-code + PKCE, strict state/nonce/issuer/audience/expiry and RS256 JWKS validation.
- Separate SQLite user mapping, Laravel encrypted file session and independent APP_KEY, CSRF protected local logout and live authorization checks.
- Mixed real NestJS + Laravel process acceptance added to PHP CI including scope separation, wrong-product cookie/JWT denial, state replay, stable ID, role deny and central membership revocation.
- No central schema change or production deployment.

## 0.10.0 — independently runnable product integration

- Standalone NestJS relying-party example uses confidential OIDC Code+PKCE and signed ID Token validation.
- Separate SQLite user table keyed by organization/issuer/subject and locally signed short-lived JWT; central access token stays server-side.
- Live authorization via Imbria product context, local logout, state replay and wrong-product token rejection.
- Node SDK typed surface and CI integration check exercises two independent product processes and isolated databases. No central schema change.

## 0.9.0 — product identity integration contract

- OIDC preferred_username and opt-in phone scope; no claim of verified mobile ownership.
- Product profile API exposes stable subject, issuer, tenant/application, token expiration and scope-gated attributes with live role/permission context.
- Role metadata includes direct and group roles of only the token application; deny overrides still win.
- Product-context methods in Node, Laravel and .NET server SDKs; reject mismatched issuer, application, subject, tenant or expiration.
- Published separate v1 product OpenAPI and integration guide. No schema migration.

## 0.8.0 — enterprise operations

- Atomic audit outbox, additive history backfill, independent idempotent audit projection worker.
- Optional issuer-namespaced Redis public catalog cache with bounded DB fallback; no security decisions cached.
- Privacy-safe token-protected metrics, health/readiness, serialized PostgreSQL migration, monitoring examples.
- Non-root OCI container and local Compose topology; native PostgreSQL/Redis and isolated backup/restore/container CI gates.

## 0.7.0 — SaaS enrollment and Imbria internal identifiers

- Email-verified organization self-service signup, owner membership and configurable plans.
- Transactional member, application, API-key and monthly permission-check quotas.
- Tenant branding on product sign-in, DNS TXT ownership verification and organization settings UI.
- Primary Imbria workspace packages, OAuth panel IDs, service audience and SDK types; old panel IDs reserved, previous API keys supported. No database deletion or repository rename.

## 0.6.0 — Developer Portal, group policies and working brand

- Separate tenant-only Developer Portal with Tailwind and Radix visual components.
- Hash-only one-time API key issuance, product scope, expiry, rotation, revocation and usage.
- Group membership/role assignments, explicit deny overrides and live access evaluation.
- Configurable working display name; repository and protocols unchanged.

## 0.5.0 — OAuth service and confidential clients

- Confidential Authorization Code + PKCE clients; encrypted secret, one-time reveal and rotation with revocation.
- Machine client credentials constrained by same-tenant target resource and exact scopes.
- Owner/authorized resource introspection, machine check API, three server-side SDK sources.

## 0.4.0 — provider delivery and readiness

- TLS-only transactional SMTP delivery worker; atomic claim, no replay of unknown outcomes.
- Sanitized provider configuration status and queue counters, optional non-sending connectivity CLI.
- Dedicated PostgreSQL and explicit credentials required for real SMS/email mode.

## 0.3.0 — account lifecycle and MFA

- One-use organization invitation, user-selected password and verified email recovery.
- Password reset revokes sessions and unfinished login challenges; MFA remains enabled.
- TOTP enrollment, second-factor checks after all three primary methods, atomic
  consumption and one-time recovery codes, personal account security portal.
- Turnstile adapter and optional widget, hostname/action and replay checks.
- Isolated sandbox email inbox and versioned API/OpenAPI updates.

## 0.2.0 — Bring-your-own login UI

- Versioned interaction API, OpenAPI and discovery, independent UI sample.
- Per-application operator-approved same-site renderer; no password grant.
- Exact-origin CORS and signed interaction cookie enforcement.

## 0.1.0 — foundation

- Standalone NestJS / React workspace and persistent local setup.
- OIDC standard login, PKCE, roles, organization and product separation.
- Password via username/email/mobile; manual OTP with sandbox inbox and gated
  SMS provider via separate durable worker; Google federation with explicit subject link.
- RTL console and API management; local integration suite and native PostgreSQL CI.
