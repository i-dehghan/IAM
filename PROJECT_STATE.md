# IAM — current state

Version: 0.26.0, typed modular SDK 0.4, adaptive React console, DDD Access boundaries, independent Audit/Notification receivers, dedicated Sandbox inbox. See latest section.
Independent repository; no production deployment or real SMS sent.

- Product direction: reusable SaaS IAM for unrelated companies and products.
- Stack: Node 24, NestJS, React/TypeScript/Vite, PostgreSQL (embedded PGlite
  only for local development), OIDC/OAuth 2.0 via oidc-provider; Google broker
  via openid-client.
- Implemented: database-backed organization, identity, membership, application
  and role/permission management; password/username/mobile login; real OIDC
  code + PKCE, independent product scopes and sessions, consent, refresh and
  revocation endpoints; manual OTP, isolated encrypted sandbox inbox, optional
  Kavenegar VerifyLookup; independent durable SMS outbox worker, configurable Google federation with explicit subject
  linking; Persian RTL React console; tenant-specific audit events.
- Verified locally: TypeScript builds, HTTP OIDC acceptance covering discovery,
  credential login, grant replay rejection, shared SSO session across two clients,
  permission separation, management isolation, sandbox OTP session revocation, and parallel fake SMS outbox dispatch with unknown-outcome suppression. Real Chromium desktop/mobile acceptance passed: admin login and navigation, isolated sandbox OTP manually entered by a second browser, and SSO across two distinct clients.
- Not yet verified: live Google/Kavenegar/SMTP, independent penetration
  test, real infrastructure HA/load/operational gates and pilot deployment.
- Deployment boundaries: cohesive Identity/Access core, independent Notification and Audit receiver services with separate PostgreSQL stores and private API, frontend feature contexts, independent Sandbox inbox. See ADR 0001 and DDD_MICROSERVICES_FA.md.
- Next: verify exact 0.20.0 hosted CI. Provision authorized sandbox
  infrastructure and real provider configuration; onboard first actual product,
  measure destination load, perform independent security assessment, then
  release 1.0. No production deployment until operator acceptance.

## 0.2.0 — login UI integration

- Versioned OIDC interaction API and public discovery/OpenAPI contract.
- Operator-vetted same-site renderer origins, assigned per application by
  platform administrators only; exact CORS, signed interaction cookie,
  no generic cross-origin access or direct credential-to-token endpoint.
- Independent runnable vanilla HTML/CSS/JS sample and Persian integration guide.
  Existing React page uses the versioned API; old paths remain compatible.
- PostgreSQL additive column for approved renderer origin; no existing data removed.
- Actual 0.2 local checks: locked npm ci, both production builds, HTTP regression including platform-admin-only configuration, denied untrusted origin, credentialed CORS preflight, missing-cookie rejection, revoking an approved origin; Chromium accepted a separate-origin vanilla UI through the versioned API followed by SSO into a second product. All passed. Hosted CI pending for this revision.
- Live Google/Kavenegar and production security acceptance remain outstanding.

## 0.3.0 — lifecycle, MFA, CAPTCHA

- Additive schema: verified email and credential timestamp; account action and
  encrypted sandbox email records; TOTP encrypted credentials, enrollment,
  one-use recovery code digests, pending second-factor interaction and CAPTCHA
  replay digests. No previous data removed.
- Organization invitation, one-use registration acceptance, verified email
  recovery and password reset with revocation; no real outbound email in sandbox.
- Personal account security portal and MFA after primary password/OTP/Google.
- Turnstile site verification with exact hostname/action and replay protection;
  provider is opt-in and fails closed on failure.
- Actual local HTTP and builds passed, including authorization boundaries,
  one-use invitation/recovery, MFA enrollment/recovery/revocation, fake CAPTCHA.
  Chromium verified invitation, choosing password, self-service MFA enrollment,
  recovery-code login after revocation, original OTP and external UI SSO; all passed.
  npm production dependency audit reported zero advisories.
- Hosted CI pending for this revision. Native PostgreSQL and browser evidence on
  0.2.0 (5ed922b) were green. Do not mark the platform production-ready.
- Next ordered stage: real-provider configurable email worker and verified
  delivery adapters; live Google/Kavenegar/Turnstile need dedicated provider
  credentials and explicit live-operation approval. Then OAuth confidential
  clients, client credentials/introspection and SDK examples.

## 0.4.0 — provider integration

- Native CI for 0.3.0 (1a444ab) was green: local, PostgreSQL, Chromium.
- SMTP mode: encrypted transactional outbox, independent TLS-authenticated
  dispatch worker, atomic claim, definitive failure invalidation and no
  repeated sends on unknown outcome.
- Provider configuration status (platform admin only) and non-sending
  connectivity check CLI; secure local configuration documented.
- Actual local build, HTTP and Chromium passed: provider-status ACL, encrypted
  SMTP enqueue, concurrent fake dispatch, unknown outcome suppression, definitive
  rejection and strict TLS configuration; browser provider panel verified.
  Production dependency audit zero advisories. Hosted CI pending for this revision.
- No production credentials configured; live Google/Kavenegar/SMTP/Turnstile
  remain unverified. Do not send live traffic without authorization.
- Next stage: OAuth confidential clients, client credentials with explicit
  audience and machine permissions, introspection and cross-stack SDK examples.

## 0.5.0 — confidential clients, OAuth machine communication and SDK

- Prior 0.4.0 CI was green on 030c853 (local, PostgreSQL, Chromium).
- Additive client metadata: public/confidential/machine modes, protected secret
  ciphertext, same-tenant target and approved scopes. Creation/rotation returns
  the secret once; rotation revokes old client tokens and prior credential.
- Confidential Code+PKCE, Client Credentials requiring explicit resource and
  scope, resource/owner-only introspection, current policy revalidation and
  machine permission check. No browser secrets in OAuth clients.
- Local production build, HTTP regression (confidential PKCE, target and scope
  denial, machine introspection isolation, credential rotation and Node SDK
  invocation) and Chromium confidential-client creation plus prior UI flows all passed.
- Node server SDK tested against real local IAM; PHP/Laravel and .NET adapter
  source supplied, runtime verification pending if toolchains unavailable.
- Next: organization Developer Portal and hash-only API keys with scoped usage,
  groups and advanced policy, then SaaS onboarding and enterprise operations.

## 0.6.0 — organization developer portal and advanced ACL

- Prior 0.5.0 CI green on 88c06bd, including .NET SDK build and PHP syntax/Composer check.
- Separate developer client and panel; organization admin membership required,
  no platform-wide privilege merely from a platform role. Create/rotate OAuth
  clients, issue/rotate/revoke hash-only API keys scoped to product permissions,
  1–90 day expiry, usage counters and last-used time.
- Group-based roles and explicit per-identity allow/deny overrides; deny wins,
  resource authorization re-evaluates current DB policy.
- Tailwind utilities and Radix dialog in the new portal; legacy styles preserved.
  Imbria is a configurable working display name, not a cleared external trademark.
- Actual local API/build/Chromium passed: portal login SSO, tenant access denied
  cross-tenant, one-time key show, consumption counter, rotation/revocation,
  group grant and immediate explicit deny/removal, original regression.
  Node alias ImbriaClient verified. Hosted CI pending; .NET/PHP alias checked in CI.
- Additive database tables/indices only. No production deployment or real delivery.
- Next ordered stages: SaaS organization onboarding, quotas/plans and configurable
  tenant branding; Enterprise operations, cache/outbox audit extraction, HA
  deployment, backup/restore and security/load testing.

## 0.7.0 — SaaS enrollment and internal Imbria migration

- Prior 0.6.0 hosted CI: all five jobs passed (run 51951620564, 184f0ef).
- Organization signup verifies email with one-use encrypted notice before any
  organization is created; owner becomes tenant admin, never platform admin.
  Existing account requires its current password. Existing organizations retain
  their data and remain unmetered until explicit plan assignment.
- Additive plans, organization branding, monthly usage and DNS challenge
  tables; tenant-lock serialized allocation and atomic monthly checks.
  Admin controls plan definition/assignment. Developer portal shows quotas,
  branding, and DNS ownership verification; product login uses verified
  tenant configuration. DNS routing and TLS require operator infrastructure.
- Internal name migration: imbria-platform, @imbria/api, @imbria/console,
  ImbriaClient in three SDKs, internal OAuth panel client IDs and service
  audience. Old panel IDs stay reserved; reauthentication needed. Prior API
  key prefix remains accepted, new keys use imbk_. Existing API URL, issuer,
  env keys, repo name and persisted data retained.
- Real local production build and HTTP suite passed (signup/replay, tenant
  denial, plan enforcement, monthly cap, branding and deterministic DNS TXT
  validation, original regression). Chromium full acceptance passed after
  rerun, including actual signup, email link, founder sign-in and portal
  branding. Production dependency audit: zero findings. PHP/.NET builds,
  native PostgreSQL and hosted browser CI pending at push.
- No live email/SMS or DNS changes, no payment or deployment. Test providers
  and DNS fixtures only. Next phase: enterprise operations, health/metrics,
  optional cache, audit outbox and reliable workers, backup/restore test,
  deployment manifests and security/load validation. Production HA, secrets,
  and live providers remain infrastructure/owner-dependent.

## 0.8.0 — enterprise operations

- Prior 0.7.0 release 78b3ff6 confirmed green: all five jobs,
  run 51952640635 (native PostgreSQL, Chromium, local, SDK .NET/PHP).
- Audit events atomically enqueue durable outbox rows; one-time non-destructive
  historical backfill; independently runnable, idempotent audit projection
  worker. Existing audit reads remain authoritative and immediate.
- Public plan catalog alone uses optional issuer-scoped Redis with a 30-second
  TTL, bounded timeouts and DB fallback. No identity, security, authorization,
  session, OTP, quota or revocation state is cached.
- Privacy-safe bounded-cardinality metrics behind separate bearer token;
  readiness returns 503 when DB unavailable. Migration serialized by
  PostgreSQL advisory lock; no destructive DDL.
- Non-root OCI Dockerfile, local-only Compose topology, private backing
  services, one-time local bootstrap, isolated CI PostgreSQL dump/restore
  drill comparing table counts and digests, example Prometheus alerts.
- Actual final local production Build, HTTP suite and full Chromium suite
  passed (concurrent audit projection and rollback, 8 simultaneous quota
  checks: exactly one allowed, 50 concurrent healthy requests, protected
  metrics, Redis unavailable fallback; all previous SSO/OTP/MFA/SaaS flows).
  Production dependency audit: zero findings. Backup guard rejected non-CI
  invocation; Docker/CI/Prometheus YAML parsed. Hosted native Redis/PostgreSQL,
  actual Docker topology and pg_dump/restore require hosted CI verification
  because these binaries are unavailable in the local test computer.
- No production rollout or live provider calls. No claim of separate audit DB,
  measured production load, HA deployment, real domain routing, or verified
  production credentials. Runbook: docs/ops/ENTERPRISE_FA.md.


## 0.9.0 — product identity and access context

- Prior 0.8.0 commit 2f5080c confirmed green across six hosted CI jobs,
  run 51953472186 (including PostgreSQL/Redis, container, backup/restore).
- OIDC profile adds preferred_username; standard phone scope is opt-in and
  exposes phone_number only when granted. No durable verification of mobile
  ownership is asserted. Product profile endpoint /api/v1/profile returns stable
  issuer, subject, application and organization context, token expiration (Unix
  seconds), and explicitly scope-gated attributes.
- Direct/group roles and effective permissions in one SQL snapshot, active
  membership/application/organization/identity required and explicit deny wins.
  Console and machine tokens cannot access product profile; no cross-tenant
  caller-selected target. Legacy /me still returns granted email/name, and
  platformAdmin only for console tokens. Responses no-store.
- Node, Laravel and .NET server SDK product-context methods validate trusted
  subject, application, tenant, issuer and expiry. Published machine-readable
  product API specification and Persian integration documentation. No DB
  migrations, deleted data, new dependencies or provider sends.
- Actual local HTTP suite passed (scope gating including minimal openid,
  UserInfo phone, expiry, SDK wrong subject/client/tenant, direct/group roles
  and deny precedence, old regression). Production dependency audit: 0 findings.
- Final local React/Nest production build and full Chromium acceptance passed,
  including sample product profile (username, explicitly consented mobile, assigned
  role and permission), second product without mobile or unrelated role, and
  prior login, sandbox OTP, MFA, SSO, developer and SaaS scenarios. PHP syntax and
  .NET build, native PostgreSQL/Redis and hosted browser CI pending at push.
- Remaining: two independent external products using OIDC + local session
  and mapping (not just bundled browser examples), real Google/SMS/SMTP provider
  credentials and production security/load/deployment. No production readiness
  claim. General future platform services (notification, gateway, files, business
  workflow or billing) are separate projects, not added to IAM.


## 0.10.0 — independent product relying-party integration

- 0.9.0 commit baab629 confirmed all six hosted jobs green (52072266114).
- Independently runnable NestJS example on separate origin, confidential
  OIDC code + PKCE, state/nonce and ID Token validation through openid-client;
  validated product profile through typed Node SDK. Separate local SQLite
  user table with stable organization/issuer/subject mapping and no credentials
  or upstream tokens persisted. Locally signed, issuer/audience-specific JWT
  and server-side session <=180s and upstream expiry, HttpOnly cookie.
  Live authorization and central membership checks fail closed; local logout
  removes the session without disrupting the second product.
- Isolated integration test launched actual Imbria and two separate product
  processes with independent signing keys and SQLite files. SSO skips second
  credential entry. Distinct local user IDs, same subject, scope and permission
  separation, modified/replayed callback rejection, wrong-product and tampered JWT denial,
  logout/relogin preserving ID after username/mobile changes, current role deny and revoked membership were
  exercised. Final local core build, HTTP regression, independent product
  integration and production dependency audit (zero findings) passed. Hosted
  container, browser, native DB and other checks pending at push. No schema
  migration or live external calls.
- Added local CI gate and documentation. No production deployment. The example
  is not a full production product (in-memory state/session, no refresh,
  separate product release/secret provisioning/HA/load and Laravel independent
  integration pending). Existing SDKs for Laravel and .NET previously built
  in CI; they are not claimed as separate live framework integrations.


## 0.11.0 — independent Laravel relying party

- 0.10.0 exact commit b25c608 confirmed all six hosted jobs green (52072814004).
- Separate actual Laravel 13.49 application with locked Composer graph and
  explicit confidential OIDC authorization-code PKCE, standard vendor library
  signature verification. Discovery issuer/endpoint same-origin checks, strict
  RS256/JWKS (no untrusted embedded signing key), nonce/state/exp/audience,
  no redirects carrying credentials. Local Laravel encrypted file session,
  unique product key, rotation on login, exact-origin CSRF-protected logout,
  <=180s and central token expiry. User mapping in product SQLite, account
  attributes scope-gated, no credential/token in users table. Live central
  permission and membership recheck every protected request.
- Actual mixed-framework process test on PHP 8.4.27, Laravel 13.49 and NestJS,
  using local Imbria PGlite and independent product SQLite files: SSO skipped
  second credentials; distinct local IDs; mobile scope difference; modified
  and replay callback, foreign/tampered cookie/JWT, CSRF/Origin rejection;
  local rollback-free logout/relogin, stable user ID after name/mobile change,
  live independent deny and revocation. Final mixed acceptance, two-Nest
  regression, core production build and HTTP suite all passed locally. No live
  external calls.
- Composer lock committed; PHP v1.0.2 OIDC library has PHP 8.4 deprecation
  notices. Composer and npm production audits both report zero findings;
  this is not a production-certified sample.
  New hosted PHP CI includes actual mixed-framework runtime test.
- Remaining operator-dependent: real Google/SMS/SMTP configurations and
  provider acceptance, production secret provisioning, security/load, HA and
  deployment. No central schema migrations or production rollout.


## 0.12.0 — tenant-bound SSO authentication

- 0.11.0 exact commit c03330f fully green in all six CI jobs, run 52075231640.
- Product client tenant resolved from active registered organization
  (organizationId = tenant_id). Standard oidc-provider login interaction
  policy requires fresh authentication when requested realm is different from
  the verified browser login realm. Silent cross-tenant requests return
  login_required; same tenant allows SSO but each client obtains its own tokens.
  Platform portals remain a separate trust realm.
- Server-side expiring ImbriaTenantSession records keyed by signed session
  cookie identifier, with session UID and account checks. Only successful
  login interactions can establish a realm; merged consent cannot. Session
  rotation preserves binding for the same realm, logout destroys it and
  member disable deletes affected tenant bindings. Existing unbound cookies
  reauthenticate. No destructive migration or new table.
- Existing application-specific permission and profile SDK checks still
  enforce client/tenant/subject match. Other product-issued tokens cannot
  prove login in another tenant; valid prior client tokens remain limited to
  their original application and current membership.
- Actual local production build, HTTP regression (same-tenant SSO, cross-tenant
  prompt=none and foreign ID token hint denied, switch-back, legacy cookie,
  portal/product boundary, membership revoke/re-grant), full Chromium flow,
  independent two-Nest and mixed Nest/Laravel runtime tests in both same and
  different tenant modes all passed. In distinct-tenant mode even dual-member
  user was prompted for credentials and retained distinct local IDs/tokens.
  Hosted CI pending at push. Production and live providers remain dependent
  on authorized infrastructure and configuration.


## 0.13.0 — independent ASP.NET Core product

- 0.12.0 exact commit 4cd121e confirmed six hosted jobs green (52080888802).
- ASP.NET Core 8 project uses standard OIDC middleware for protected state,
  correlation, nonce and Code+PKCE; confidential client_secret_basic and explicit
  RS256/JWKS validation with same-origin issuer backchannel, no redirects.
  The .NET SDK revalidates subject, issuer, application, tenant and expiry.
- Independent product-owned SQLite users keyed by organization/issuer/subject;
  local HttpOnly protected cookie and bounded server-side ticket store, no
  upstream credentials in user table/browser, local expiry <=180 seconds,
  origin-protected logout and live central authorization.
- Actual .NET 8.0.428 build succeeded (0 warnings/errors), NuGet audit including
  transitive packages reported no vulnerable packages. Actual mixed NestJS/ASP.NET
  Core runtime tests passed both same and different tenant, wrong-product and
  tampered cookie rejection, replay, local logout/re-login, distinct IDs,
  scope separation, live deny/revocation. Locked NuGet graph and both test modes
  wired into hosted CI. No schema migration or external provider calls.
- Sample local in-memory ticket store and ephemeral Data Protection are not
  production-certified; deployment requires independent persistent keys and
  secure distributed ticket storage. Hosted CI pending for this revision.


## 0.14.0 — portal and management console review

- Retain the existing brand and RTL/Vazirmatn. Improve hierarchy, focus and
  navigation, mobile menu dismissal, compact cards, contained horizontal table
  scrolling, loading status and responsive dark developer portal.
- Organization and application switches clear old data immediately; sequence and
  generation checks reject delayed responses and old secret reveals. Scoped
  form state resets on tenant change; in-flight developer mutations cannot
  issue duplicate requests. Server-side ACL remains authoritative.
- React production build and full Chromium desktop/mobile acceptance passed,
  including delayed previous-tenant response in both panels, 390px document
  width, scoped API key creation/use, identity onboarding, MFA, SSO and
  external renderer. Four desktop/mobile screenshots visually reviewed; the
  mobile developer table and metric layout were refined and retested.
- No DB migration; hosted CI pending for this revision.


## 0.15.0 — security regression and abuse hardening

- Account-level password throttling now resolves recognized login aliases to
  the same stable identity before applying the existing count/window limit;
  the IP limit continues to run first. Unknown identities use normalized
  identifier buckets. No change to token lifetime or tenant policy.
- Referrer-Policy and nosniff for protocol routes before oidc-provider;
  HSTS enforced in production as for existing application routes.
- Actual local HTTP regression passed including malformed and wrong-token
  substitution, eight wrong passwords across aliases/IPs with ninth denied,
  client-bound refresh token, explicit offline consent, rotation, replay
  and family invalidation. Production npm dependency audit zero findings.
  Comprehensive acceptance coverage documented in docs/security/RELEASE_GATE_FA.md.
- No DB schema change, external provider usage or claim of independent
  penetration testing. Native PostgreSQL / hosted CI verification pending
  at this checkpoint.


## 0.16.0 — two-replica resilience and measured acceptance

- Native PostgreSQL 17.12 full HTTP/security regression passed, including
  the new refresh and account-alias controls. React/Nest production build,
  Chromium and mixed .NET acceptance passed earlier in this work sequence.
- pg pool idle socket interruption handled without a process-ending unhandled
  error. A new isolated integration gate starts two independent API processes
  using shared issuer/key file and a native PostgreSQL database, round-robin
  without sticky sessions. Tenant isolation and central ACL remain intact.
- Actual 300/300 protected profile requests at concurrency 20, 41.9 req/s,
  p50 500ms and p95 880ms in this test computer. Node restart, simulated DB
  connection outage on the disposable TCP proxy (both readiness 503 and
  protected API denied), reconnection without API restart, live deny and
  revocation all passed. No DB server outage induced or previous data removed.
- Added native PostgreSQL CI gate and runbook. Local numbers are not a
  production SLA. Destination TLS, HA database, real provider credentials,
  measured capacity and independent security assessment still require
  authorized infrastructure. Hosted exact-revision CI pending at push.


## 0.17.0 — isolated HTTPS Sandbox pilot

- 0.16.0 exact commit e3a2310 confirmed all six hosted jobs green (52084636942).
- Explicit IMBRIA_SANDBOX_TLS=1 requires dedicated PostgreSQL configuration,
  HTTPS issuer, explicit secrets file, loopback listener and both synthetic
  inboxes. Live provider configurations are prohibited. Secure cookies, HSTS
  and strict canonical proxy headers apply independently of NODE_ENV;
  production remains incompatible with sandbox OTP/email. No schema change.
- Private bootstrap credentials required for the initial Sandbox administrator,
  no generated password printed in this mode. Added Nginx and non-root systemd
  examples and Persian deployment/rollback/runbook. No actual deployment.
- Actual local Node 24 production build, complete HTTP suite plus configuration
  tests (2/2 suites), same-/different-tenant independent NestJS tests and npm
  production audit (zero findings) passed. Native PostgreSQL 17.12 through a
  certificate-verified temporary HTTPS loopback proxy: spoofed host/forwarded
  headers, direct HTTP denial, Secure cookies, actual admin-inbox OTP and
  product-token denial, same-/different-tenant SSO, 300/300 protected profile
  checks at concurrency 20, node restart, DB outage/recovery and live ACL
  revocation all passed. Observed 139.2 req/s, p50 121ms, p95 268ms, not SLA.
- Hosted CI exact revision pending at push. Actual Nginx/systemd installation,
  target DNS/TLS/network, real provider credentials, first real consuming
  product, independent penetration/capacity/HA/restore acceptance and 1.0
  remain. See docs/ops/SANDBOX_PILOT_FA.md. No live SMS/email, production
  deployment, destructive migration or provider purchase.


## 0.18.0 — configurable authority, private data planes and product catalogs

- Prior 0.17.0 original TLS CI hit an isolated-test fixture issue: fresh key
  attempted to decrypt an earlier suite's synthetic inbox in the shared CI DB.
  No application security relaxation; separate disposable DB wrapper fixed it.
  Exact correction 63a4192, all six hosted jobs green (52252927898).
- Existing tenant ACL default centralized preserved; tenant administrator
  selects centralized or identity_only via a compare-and-set API and Persian
  Developer Portal. Identity only keeps login and membership enforcement
  but emits no product user roles/permissions, central check always denies.
  Current DB policy applies to existing tokens, explicit reactivation restores
  stored rules. Machine scopes, API key and control-plane privileges remain
  separate. Node/PHP/.NET SDKs require the explicit mode and reject nonempty
  identity-only grants. Additive organization column, no deletion.
- Private instance data plane requires HTTPS, dedicated PostgreSQL, separate
  file secrets and stable UUID. New database binding under migration advisory
  lock prevents accidental startup with a shared/other instance or issuer
  and prevents adoption of previously installed unbound database. No
  destructive migration. Actual two independent HTTPS processes, PostgreSQL
  databases/users, keys, same subject/tenant/application IDs and distinct
  issuer, cross-database connection rejection, signed ID-token issuer/key
  validation, wrong-instance bearer denial, repeat setup and wrong-mode/ID/
  issuer rejection; no private users in other or shared directory. Current
  implementation supports customer-owned installation; general customer IdP
  federation (minimal pseudonymous identity) is a future integration, not
  a claim of no central metadata for cloud SSO.
- Tenant-owned ERP product plan catalogs, immutable price/module revisions,
  application-scoped admin CRUD and active status, exact integer prices
  IRR/USD/EUR, monthly/yearly/one-time billing, 100-plan/100-revision caps,
  audited atomic operations, optimistic revision conflict. Composite
  organization/application FK, product token read of current active catalog
  only; forged/cross-tenant and delegated mode tested. Separate from Imbria
  subscription quotas, no automatic ACL or plan activation, real payments
  or subscription ledger. CorePlatform Billing/entitlements integration
  remains next independent work.
- Local exact React/Nest production build, PGlite 3/3 tests and native
  PostgreSQL 17.12 3/3 tests passed. 38-table backup/restore exact digests,
  plain and HTTPS two-replica SSO/300 protected requests/recovery/ACL,
  real protected inbox OTP over HTTPS, and independent private installation
  acceptance passed. Real full Chromium suite passed with 390px mobile
  mode selection, persisted switch and catalog creation, module editing,
  pricing revisions, deactivation, history and product-scope switch;
  screenshots reviewed. No real provider sends or deployed infrastructure.
- Hosted exact-revision CI pending at push; PHP/.NET SDK compilation and
  independent cross-framework scenarios verified only when CI completes.
  Runbooks: docs/architecture/DATA_SOVEREIGNTY_FA.md,
  docs/api/DEVELOPER_PORTAL_FA.md, docs/api/PRODUCT_PLANS_FA.md.


## 0.19.0 — business subscriptions intersect with user-level ACL

- Prior 0.18.0 exact commit 9195386 fully green on all six hosted jobs,
  run 52254248908.
- Three distinct boundaries: vendor commercial catalog, organization/application
  license/subscription, user ACL. Explicit platform-operator binding to a
  catalog, mapping registered permissions to stable module codes (version CAS),
  issuance to subscriber tenant/application with immutable plan/version and
  start/end, contract reference, audit and revocation. Nonoverlapping periods
  serialized by target row lock; no org-admin self-grants, no cross-tenant
  identity sharing or payment confirmation. Two additive tables, index/FK;
  previously unmanaged applications retain explicit not_required behavior.
- One database snapshot reads user active membership, roles, explicit deny,
  subscribed plan and live period. Effective permissions = ACL intersection
  with licensed module mapping. Absent/expired/revoked/ambiguous plan or
  unmapped permission denies when policy is enabled; plan alone never grants
  ACL. Profile/access/me returns separate planEntitlements; access/check
  returns aclAllowed, planAllowed and allowed; identity_only grants no
  central permission and exposes separate access/plan/check for local ACL.
  Existing tokens re-evaluate immediately. Machine scopes remain separate.
- Persian platform console manages catalog binding, mapping, contract grant and
  revocation with confirmation. Product harness shows licensed modules and
  effective permissions. Product OpenAPI and Node/PHP/.NET SDKs strictly
  validate plan response, including inactive/invalid/expired state.
- Actual build, PGlite and native PostgreSQL 17.12 5/5 suites, including cross
  vendor/subscriber tenant, two users with distinct ACL within same plan,
  both directions of denial, explicit deny, revoked/expired license, identity
  only, concurrent one-success/one-conflict, immutable revision, existing
  token re-evaluation and operator-only access. Native backup/restore 40 tables
  exact digests; 300/300 each plain and TLS replica, isolated private data
  planes and previous OTP/SSO/ACL scenarios passed. Real full Chromium suite
  passed, operator granted/revoked a cross-tenant plan through UI, inspected
  390px mobile geometry/screenshots. Independent Nest same/cross-tenant and
  production npm audit checked. Hosted exact-revision CI pending at push.
- No live SMS/payment, production or migration on actual customer data.
  Operator grant is an explicit contract authorization, not settlement.
  Remaining: actual CorePlatform Billing purchase/renewal/automatic entitlement
  integration with approved payment/contract confirmation, configurable numeric
  module limits if needed, target infrastructure/provider/customer pilot.
  See docs/api/BUSINESS_ENTITLEMENTS_FA.md.


## 0.20.0 — independent microservices, DDD and developer SMS inbox

- Prior 0.19.0 commit 850228c was green on all six hosted jobs, run
  52256843511. Access use case delegates through a typed snapshot port to
  PostgreSQL, separate pure policy domain, retains one live authoritative
  membership/ACL/contract snapshot; independent plan/period/mobile rules.
  Existing API response contracts, atomic checks and tenant isolation retained.
- Two independent NestJS services with their own package locks, Dockerfiles,
  database binding/roles and private HTTP v1 contracts: Audit projects only
  structured metadata through leased, idempotent retryable outbox; immediate
  original History remains available. Notification consumes the core worker's
  already-claimed command, records keyed fingerprint/idempotency and state only,
  no raw code/recipient persistence; uncertain send never repeats. Real
  provider config remains opt-in, no real external messages sent. Core migration
  additive audit relay outbox columns and binding; receiver migrations only in
  dedicated stores; cross-store guards. No old rows removed.
- Separate sandbox inbox Vite entry and reserved client/realm, only active
  platform administrator via password/PKCE and enrolled MFA, no OTP/Google or
  refresh login for this client, code reveal audited, no codes in listing,
  active/used/expired and origin checks, production disabled. Legacy platform
  operator endpoint retained for compatibility. Synthetic OTP never reaches
  Kavenegar; no provider credentials needed in Dev/Sandbox.
- Shared Persian RTL/Vazirmatn design system and responsive light/dark
  dashboard, grouped navigation, login/password toggle, shared UI states,
  Developer Portal, plan/contract UI, frontend domain/application clients
  with transport adapter. Separate inbox interface, explicit loading/expiry.
- Component archive tooling (identity, notification, audit, console, inbox),
  independently installable services, static edge sample and delivery docs.
  The remaining Core modules are not falsely described as physical independent
  services; Identity/Access stay cohesive for revocation/security. Older
  admin forms remain partly integrated; console is not full Micro-Frontend.
- Exact revision local and hosted evidence recorded after integrated gates.
  Real DNS/TLS/server, real provider credentials, Billing integration and
  independent operational security assessment remain future work.
- Integrated local acceptance: exact Node/TypeScript builds for three packages;
  PGlite 9/9 and native PostgreSQL 17.12 9/9 core tests, frontend domain/port
  tests 4/4, independent Audit 3/3 and Notification 1/1; both standalone
  receivers tested against separate physical databases, independent roles,
  cross-connect denial, authenticated HTTP and certificate-verified HTTPS.
  Audit competing relays, outage/lost acknowledgement/retry/lease, immutable
  metadata and source binding; notification real core worker synthetic-only
  dispatch, duplicate conflict, no raw OTP storage, restart and binding
  passed. Backup restored 41 core tables with exact digests; plain/TLS
  replica 300/300 each and private two-issuer test passed. Independent Nest
  product same/cross-tenant and full real Chromium desktop/mobile regression
  passed. Dedicated inbox browser passed on an isolated rerun, including
  real OTP through product login, reveal audit, scope/origin/role/production
  denials and token revocation. Initial simultaneous bundle rebuild overlapped
  a browser navigation; use sequential build and browser gates. Five
  component archives created and checksums validated. Hosted CI and actual
  Docker builds remain pending at push; no local Docker executable.

## 0.21.0 — Billing fulfillment and protected worker identity

- Prior 0.20.0 exact commit `46cedecdd6e1b215b873f69a2414c81a43065118` passed all six hosted jobs, run 52263660665. Identity and ACL remain the authoritative single snapshot; CorePlatform Billing owns invoice, plan revision, period and numeric usage ledger. No shared database or new token issuer.
- Operator-only immutable binding: seller organization, confidential resource, platform-managed machine identity, exact Billing plan revision UUID, product-scoped buyer account `buyer:<org>:<app>`, current zero-price Imbria plan/version, currency and period in UTC days. Seller cannot create or rotate the reserved `entitlement.fulfill` machine credential. Developer portal cannot rotate it either. Ordinary existing machine identities remain compatible. Binding disable prevents future contracts; old grants require explicit revoke.
- Additive `platform_managed` column, `billing_entitlement_bindings`, `billing_entitlement_receipts` tables and index/FKs; no prior rows removed. Versioned receiver uses existing OAuth client credentials, live machine policy and protected identity, exact source binding, server-side zero-price/current-version/period checks, target-row serialization shared with manual issue/revoke. Receipt + entitlement + audit atomic; exact replays ACK previous grant even after revoke/expiry; changed payload or overlapping contract fails closed. Domain invariants, application port and PostgreSQL adapter separated. Production fulfillment and paid activation forbidden until a verified real payment contract exists.
- Persian operator UI to create/disable binding and show receipt count; commercial license remains separate from user ACL and from plan quotas. Real browser workflow with mobile width, visual review; both access directions tested. Documentation: docs/api/BUSINESS_ENTITLEMENTS_FA.md. Recipient-side archive smoke gate installs notification from extracted source only.
- Actual isolated local Billing sender integration used three separate native PostgreSQL 17.12 fixture databases (Identity, Billing, Payment), actual worker process and OAuth, operator binding, pre-issued buyer tokens and product-specific schedules, renewal/expiry, overlap/replay and revoke, foreign/unbound machine rejection, numeric quota ledger and refusal to turn a positive payment intent or successful Sandbox settlement into an entitlement. The IAM suite passed local PGlite 10/10 including protected scope/rotation and production denial. Final native and browser runs tracked as below/CI. No real transaction, SMS, account or Production deployment.
- Remaining: real settlement-to-activation integration only after provider selection/approval, product consumption adapter per product (numeric quotas remain atomic Billing-owned), customer-hosted IdP federation, target deployment/pilot and independent security/load assessment. No automatic external users imported.
- Native PostgreSQL 17.12 10/10 passed with protected worker controls, backup/restore 43 tables exact row/data digests and 300/300 two-replica SSO/ACL/restart/outage acceptance passed. Recipient independently extracted Notification archive, `npm ci`, TypeScript build and 1/1 test passed without Identity workspace. Hosted CI will validate exact release (including full browser, SDKs and containers); no Production deployment.

## 0.22.0 — enterprise OIDC federation / BYOI

- 0.21.0 exact IAM commit `6edcdb4d36ba8c5266902388495589810834f972` verified all six hosted jobs green ([52285552404](https://github.com/i-dehghan/IAM/actions/runs/52285552404)); standalone recipient archive smoke and all six exact CI jobs succeeded. CorePlatform 0.3.0 `846416dbbf7abf2292db80edc19a79e07a43006b`, exact tree and all nine hosted jobs green ([52286168962](https://github.com/i-dehghan/CorePlatform/actions/runs/52286168962)), including old 0.16, 0.20 and protected 0.21 pinned compatibility lanes, native cross-repository Billing fulfillment and browser. Paid settlement remains blocked. No external send, payment or deployment.
- Operator-owned private configuration file for explicit provider/tenant/application mappings, mixed or enterprise-only policy, strict declared HTTPS issuer/discovery/token/JWKS/authorization endpoint and no redirects, existing `openid-client` Code+PKCE/state/nonce/signed RS256 ID token/issuer/audience/time/fresh-auth validation. Synthetic test loopback only. No untrusted/tenant-submitted provider URL or secrets. Requires HTTPS and native PostgreSQL for real external provider; no actual external IdP configured or called.
- Stable per-tenant/authority HMAC username-independent subject, no account lookup/link by email and no upstream credentials/contact attributes/tokens saved. Optional explicit JIT, limited by existing membership quota, only ordinary membership; no automatic role, plan or platform/tenant admin privilege. Synthetic internal identity placeholder only (email null in scoped profile, omitted in OIDC claims). Enterprise-only applications acquire durable deny guard; missing or changed config never silently reopens local auth. Federated identity cannot use local OTP/password/Google or another tenant's session; same tenant registered products still get their own tokens. Live Imbria membership/role/contract revocation remains authoritative; upstream status rechecked at login, SCIM/back-channel logout not implemented.
- Four additive tables `enterprise_application_guards`, `enterprise_subjects`, `enterprise_federation_transactions`, `enterprise_federation_finishes` plus expiry indexes; no destructive migration. UI includes accessible RTL enterprise login and independent custom-login API; docs and OpenAPI updated. Private data plane still required where even pseudonymous metadata cannot leave customer infrastructure.
- Local PGlite 11/11 integrated suites including real synthetic IdP, wrong issuer/audience/nonce/signature/expiry/auth_time, state/finish replay, untrusted endpoint, missing/disabled provider, explicit JIT denial and existing mapping, local/other-tenant denial, old-token local membership revocation, redaction of API and OIDC UserInfo. Actual independent mobile Chromium 390px enterprise-only login and disabled-provider state passed, screenshot visually checked. Native full suite and existing regression gates verified in release acceptance; dedicated native fixture DB prevents collisions and independent test keys. Earlier two-suite shared DB fixture conflict resolved by allocating/deleting only the new synthetic database; no other suite's data modified.
- Remaining: real client IdP pilot and enterprise deprovisioning/SCIM/back-channel logout, IdP configuration/key lifecycle operations, legal/provider and deployment approvals, real payment activation, further shared CorePlatform capabilities, independent external security/load/HA assessment. No claim of production release.
- Integrated 0.22 final verification: native PostgreSQL 17.12 11/11, exact backup/restore 47 tables, separate plain and certificate-verified TLS two-replica SSO/ACL/300 protected checks and outage recovery, separate private-data-plane acceptance. Existing full Chromium and dedicated Sandbox inbox browser passed; synthetic mobile enterprise login passed with no horizontal overflow. Frontend build and 4/4 domain/port tests passed. Hosted exact-revision CI will also validate .NET/PHP SDKs, independent containers and recipient-side archive installation.

## 0.23.0 — enterprise lifecycle revocation and subject-only back-channel logout

- Base Git revision: 0.22.0 exact commit c11e3a5948d7104a7595eabfccc05e8f9c7c33fe. No production configuration or deployment.
- Explicit operator mappings opt into subject-only signed OIDC back-channel logout and/or an exact protected tenant/provider/resource machine with only enterprise.deprovision. JWKS from exact configured endpoint, no redirects, fixed RS256, strict issuer/audience/JTI/event/nonce/sid/time checks; exact replay ACK and conflicting JTI denial. Shared issuer/client ID across configured providers prevents enabling logout, so a valid token cannot ambiguously identify two tenants. The supported subset rejects sid-scoped events rather than incorrectly widening their scope.
- SCIM PatchOp subset replaces only active=false for the mapped local pseudonymous User UUID; versioned exact upstream-subject deprovision endpoint also supports unknown subjects (pre-JIT tombstones). Neither route creates roles, enables users, issues paid access, or matches email. Durable tombstone overrides local membership reactivation, preserves historical subjects, and never grants another tenant access.
- Additive PostgreSQL tables for subject revocations, receipts and session leases, plus upstream authenticated time and interaction start fences. Revocation is atomic under the tenant serialization lock with authoritative OIDC credentials/finish/MFA invalidation and audit. OIDC adapter reads/writes validate revoked enterprise credentials, upstream auth-time and non-reused session lease after logout; fresh verified authentication can start another session, while an older interaction/credential cannot resurrect. No previous business rows or tenant data deleted; only auth/session credentials are revoked according to explicit event.
- Read-only platform-admin provider status and RTL cards expose configured controls and counts, not raw subjects, keys, or proof of a real live integration. Persian operator runbook docs/ops/ENTERPRISE_FEDERATION_FA.md.
- Actual provider compatibility, downstream local-product logout notifications, SCIM create/list/reactivation/group operations, sid-specific logout, key migration, real deployment and independent operational assessments remain future. Products must continue to check current Imbria access online. No live external provider call or production traffic.
- Verified 0.23 candidate source b4b7ae2188862c65735953705844f755b9fb7879: React/Vite and Nest/TypeScript build completed, native PostgreSQL 17.12 full suite 11/11, independent in-memory PGlite full suite 11/11. Dedicated real HTTP/native PostgreSQL + Chromium 390 px enterprise login and operator status test passed 1/1; both screenshots visually inspected, no horizontal overflow. Tested actual signed synthetic IdP logout, two simultaneous identical JTI deliveries with one receipt, conflict/replay handling, wrong issuer/audience/nonce/sid/signature/expiry, different-tenant token untouched, old access/refresh and stale writes/reinserted bearer denied, pending interaction denied, fresh login and refresh after logout, real OAuth protected machine controls, SCIM active=false and pre-JIT subject tombstone, reactivation denied, redacted status counts. Earlier fixture-only failures corrected for required offline consent and the oidc-provider InvalidGrant error_detail field; no application check weakened. npm production audit reported zero vulnerabilities. The all-11 native and local regressions also verified normal OTP, invitation/reset, MFA and previous Billing authorization. Hosted CI and external provider/physical deployment remain unverified at this local checkpoint.
- Security lockfile follow-up on remote base 74b533b4bd5982c9dddf4542c9a17bb35587a312: hosted 0.23 run 52299441596 PHP SDK job failed at Composer audit due to newly reported GHSA-5gh6-chcf-gvwv affecting league/commonmark >=2.3.0,<2.12.0. Targeted Composer update resolved only league/commonmark 2.11.5 to 2.12.0 (all other package entries identical, including Carbon 3.17.0); both PHP SDK lint checks, both Composer validation commands (existing non-blocking metadata warnings), clean locked installation of 80 dependencies, installed and locked Composer audits (zero advisories) succeeded on PHP 8.4.29. No application changes, audit ignore, or production/provider traffic; same/cross-tenant SDK integration and hosted CI recheck tracked separately.
- CommonMark hotfix local verification complete: exact source 8b6aa28bd638e23785376eac321178427ae1a123, npm ci and React/Nest production build succeeded; both npm run test:laravel and npm run test:laravel -- --cross-tenant passed with independent real NestJS and Laravel 13.49 processes using PHP 8.4.29, Code+PKCE, same-tenant SSO and different-tenant fresh authentication, scoped tokens/profile and permissions, local SQLite subject/session isolation, wrong-product rejection, replay denial, logout and online revocation. No actual provider traffic. Hosted exact-revision CI remains to be verified separately.

## 0.24.0 — SDK package 0.2.0, typed features, React adapter and flexible console
- Starting exact IAM 0.23 base df5bfda516a4f7d4399d712b296b0434530be73f. No schema/API behavior change in central IAM. Private packable Node SDK has explicit server-only feature subpath, public approved interaction renderer subpath, same-origin product BFF client and React 19 provider/query/mutation hooks. No central token, client secret, protected machine lifecycle operations or API key issuance in React/browser facade. All server authorization remains live and tenant/resource-bound.
- Typed methods cover Identity/profile, login password/OTP/MFA/Google/enterprise/consent/cancel, session read/revoke, ACL, tenants/users, API-key management, product plans/contract module policy, protected SCIM deprovisioning, audit event listing and notification provider status. Coverage matrix and supported exact routes in docs/api/SDK_INTEGRATION_FA.md; not all endpoints wrapped (.NET and PHP SDK retain previous coverage).
- Independent Nest product BFF example explicitly allowlists profile, access/permission/plan checks and product plan list; local HttpOnly session, current central context and CSRF on POST; no admin or generic path proxy. React sample uses loading/error/reload/cancellation, scope-key stale-result invalidation, RTL/responsive styling, theme metadata; sample is not production deployment.
- Actual local source verification: locked npm ci, full React/Node builds, SDK 4/4 transport tests, strict consumer TS compile, independent npm pack/install and Node server/interaction/BFF imports, actual Nest product tests same tenant and cross tenant (including BFF positive/negative requests, CSRF, unavailable admin paths and unauthenticated denial), synthetic Chromium 390 px React hook loading/mutation/tenant scope-change stale response suppression and authorization error/theme/no token Storage. Final integrated release CI pending. No live provider activity.

- Expanded SDK coverage: typed user invite/revoke, server-only create user and OAuth/machine client secret operations, groups and ACL overrides, SaaS quota/branding/domain management, operator contract catalog/details/grant/revoke/zero-price Billing bindings, public safe same-origin signup/invitation/password recovery and MFA status. Existing policy and origin gates unchanged. Added direct actual SDK management read/forbidden assertions to native IAM suite; final combined result pending.

- Adaptive React console integration: shared visual tokens, validated build-time palette/density, tenant login hex accent and user light/dark preference, keyboard/focus and authored contrast checks, compact mobile navigation with selected state, scoped record controls, responsive scrolling rather than clipped tables, loading/empty states. Operator, developer, account/security and isolated Sandbox inbox retain separate existing authority. No central token behavior changed. See docs/architecture/DESIGN_SYSTEM_FA.md.

- Exact integrated 0.24 code candidate `58c5d5c0a442502b7f5fd47f75054e5b58fe1cce`: full native PostgreSQL 17.12 integration 11/11 passed (including real SDK operator reads/tenant denial and enterprise/Billing regressions), SDK + console pure tests 11/11 and strict React consumer type-check passed, real focused 390px SDK browser passed; separately the adaptive console candidate completed full Chromium admin/developer/tenant, two-product SSO, MFA and isolated inbox flows, with desktop/mobile screenshots reviewed. The repeated combined full portal browser process was interrupted by executor restart and no result is claimed for that run. After reconnect, root rebuilt the exact combined React + Nest source and reran both actual independent Nest product/BFF same-tenant and cross-tenant acceptance successfully (PKCE, resource separation, role/ACL/plan checks, CSRF, live revocation, local session isolation); re-ran all 11 SDK/domain UI tests and strict TS React consumer successfully. No real provider traffic, production deployment or public package publishing. Hosted CI will re-run full browser and SDK compatibility on the exact release tree.

## 0.25.0 — privacy-preserving SCIM directory and typed server SDK

- Exact starting main `e47e2ff8485b832435cb0a303936fd9c40d752dc`, tree `5e81d5e616a28371ce404cd471bcd9e52ddee4ce`; prior 0.24 hosted run 52307980895 all six jobs successful. Stage is a separate feature branch `feature/enterprise-scim-directory`; main remains untouched.
- Opt-in directory reader mapping in the private operator-owned IdP config, with dedicated client and target, exactly reserved `enterprise.directory.read` scope and platform-managed credential. Separate from existing deprovision authority; duplicate reader/deprovisioner client IDs rejected, no automatic read authority for previous mappings. Shared protected-machine authorization code preserves the existing transactional app/scope/opaque-token locks, live current policy and exact issuer tenant/provider/resource binding.
- RFC 7643/7644 scoped read subset: GET Users, known User UUID, count-only and bounded 1-based pages (max 100 results), exact local UUID/userName or active flag filters, service provider configuration, resource type and schema discovery. SQL snapshot selects only the local immutable UUID and effective active state from the precise mapped organization/provider/authority; no raw upstream subject, digest, email, roles, password or contact data. Tombstone and disabled membership remain inactive, even if a tenant tries to re-enable a permanently deprovisioned account. No read scope can deactivate, no deprovision scope can read; no create, active=true, profile update, group, DELETE or live provider action.
- Pure directory query/projection domain, typed Application port and independent PostgreSQL adapter in Federation context. Existing central identity transaction boundary remains authoritative. No DB migration, dependency upgrade, change to public login/deprovision rules, real secret, external traffic or production deployment.
- Private Node SDK 0.3.0 server-only methods for all added paths; React/BFF deliberately does not expose protected credentials or directory access. Redacted operator status card shows whether the independently configured directory capability exists, not external identity data. Persian runbook, OpenAPI and SDK docs updated.
- Actual local Node API and React/Vite production build, pure domain/architecture 5/5, SDK plus console domain 11/11, strict React consumer compile, native PostgreSQL 17.12 enterprise suite 1/1 plus other full core suite 11/11 (12 total). Native enterprise test completed with real 390px Chromium login and operator status; visually inspected new configured/off SCIM badges and no horizontal overflow. PGlite enterprise 1/1 and final exact expanded SDK real HTTP suite 1/1 passed. Coverage includes reader vs deprovisioner scope, tenant/provider mismatch, normal user token, unprotected machine, foreign/local user 404, malformed filter, count=0 and page beyond, no data leakage, exact discovery/SDK, disabled machine and revoked opaque credential denial, permanent deactivation and local reenable guard. Current workspace lock and linked example SDK verified 0.3.0; actual independent same-tenant and cross-tenant Nest product/BFF acceptance completed exit 0. Private 0.3.0 tarball packed, independently installed offline and server/BFF boundary import passed; npm production audit reported zero vulnerabilities. Hosted exact-revision CI remains gate.
- Remaining: opt-in downstream product-local session revocation notifications, carefully governed SCIM create/reactivation/group semantics (not claimed supported), actual enterprise IdP/client pilot and physical deployment. Continue with CorePlatform shared services and SDK in the separately authorized next feature branches, not main.

## 0.25.0 — Laravel example security lockfile follow-up

- Exact branch head `e789a3f83235bc50cc9ba8727631bfa616c17df0` (tree `91e57ce9e95884f6e094ac2039fa34c8eb5c68b3`). Hosted `sdk-php` reported two newly published high-severity EmailValidator advisories, GHSA-gqww-hx7q-rvqm and GHSA-8fc8-4g95-gg3h. Actual local Composer audit reproduced both against 4.0.5.
- Targeted Composer resolution upgraded only `egulias/email-validator` 4.0.5 → 4.0.7; both affected ranges end at 4.0.5. All other lockfile packages, dependency metadata and composer.json remain identical. No audit suppression or application, schema, policy or production change.
- Isolated PHP 8.4.29 / Composer 2.11.4: both SDK PHP syntax checks and manifest validation passed; existing manifest metadata warnings remain. Locked no-dev install succeeded; installed and locked Composer audits both reported zero security advisories. Exact NestJS and React/Vite builds succeeded.
- Actual independent mixed NestJS + Laravel product acceptance passed with exit 0 in same-tenant and cross-tenant modes: confidential OIDC + PKCE, same-tenant SSO versus fresh authentication for a different tenant, scoped profile/permissions, separate local SQLite rows and sessions, wrong-product rejection, local logout/re-login, state replay rejection and live denial/revocation. Synthetic fixtures only; hosted exact hotfix CI remains pending.

## 0.26.0 — downstream product-local revocations

- Per-product private operator reader configuration, protected machine scope, exact product/tenant/provider/authority token binding under the existing organization revocation lock. Additive table and indexes; no existing data removed. Events contain only opaque binding ID, type and UTC timestamp.
- Unacknowledged pull pages 1–100 with atomic exact-ID ACK and durable replay. Consumer persists a local SQLite tombstone before ACK, scopes its DB and caps local session at central token expiration. A newly issued token gets a different binding; old event cannot delete fresh local sessions. Existing live central validation remains mandatory.
- Real synthetic federation HTTP passed on PGlite and native isolated PostgreSQL (1/1 each). Three separate SQLite product stores tested: two same-tenant products and cross-tenant product; wrong-token routes, foreign atomic ACK, unprotected credentials, logout + lost ACK, restart, duplicate ACK and fresh auth preservation, permanent SCIM revoke. Nest API and example TypeScript build passed. Independent default Nest products regression (separate processes, confidential OIDC + PKCE, same-tenant SSO) passed. No provider, real user data, paid action or Production.
- Limits: opt-in and enterprise lifecycle only, no generic push/logout callback or retroactive notifications for unbound or expired access credentials. No automatic cleanup of unacknowledged/acknowledged binding records; operator retention and high-availability consumer deployment remain future work.
