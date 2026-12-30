# Imbria (working name) | پلتفرم هویت و دسترسی

A standalone, multi-organization identity platform using NestJS, React,
TypeScript, PostgreSQL, OpenID Connect and OAuth 2.0. One identity across
applications with separate organization and application permissions.

**0.26.0 – opt-in product session revocation inboxes, enterprise federation and privacy-preserving SCIM directory, independently deployable Audit and Notification services. Not approved for production.**

[DDD and microservice architecture (FA)](docs/architecture/DDD_MICROSERVICES_FA.md) · [Component handoff](deploy/components/README.md) · [Independent Sandbox SMS inbox (FA)](docs/ops/SANDBOX_SMS_INBOX_FA.md).

[Business subscription and effective permission guide (FA)](docs/api/BUSINESS_ENTITLEMENTS_FA.md).

[Sandbox HTTPS pilot runbook (FA)](docs/ops/SANDBOX_PILOT_FA.md).

[Private customer data plane and sovereignty (FA)](docs/architecture/DATA_SOVEREIGNTY_FA.md) · [Business product plans and catalog API (FA)](docs/api/PRODUCT_PLANS_FA.md) · [Optional centralized ACL (FA)](docs/api/DEVELOPER_PORTAL_FA.md#انتخاب-مدل-مدیریت-دسترسی-acl-اختیاری).

SSO only within the same tenant (organizationId); different tenant requires fresh authentication. Even same-tenant clients must obtain their own tokens.

[Independent ASP.NET Core product example (FA)](examples/dotnet-product/README.md) — build the locked .NET 8 project, then run `npm run test:dotnet` after the core build.

[Independent Laravel product example (FA)](examples/laravel-product/README.md) — install its locked Composer dependencies, then run `npm run test:laravel` after the core build.

[Independent NestJS product example (FA)](examples/nest-product/README.md) — run `npm run test:products` after the core build.

[Security release gate (FA)](docs/security/RELEASE_GATE_FA.md).

[Product integration, OIDC claims, local sessions, SDK and API (FA)](docs/api/PRODUCT_INTEGRATION_FA.md).

## Run locally (Windows / Linux / macOS)

Install Node.js 24 LTS. In the repository root:

```bash
npm ci
npm run build
npm run setup
npm start
```

Open http://localhost:8080/console. Setup creates a persistent local
PostgreSQL-compatible PGlite database under ignored `.data/`, random signing
and cookie keys, and a single administrator named `admin`. If no bootstrap
password is configured, a strong random password is displayed **once**.
Repeated setup preserves existing data and credentials. Do not copy the
generated keys or database into source control.

To use the isolated development SMS inbox, copy `.env.example` to `.env`
and restart. `OTP_MODE=sandbox` never contacts a network SMS provider. A
platform administrator can open http://localhost:8080/sandbox-inbox using the dedicated password/PKCE login (and enrolled MFA). Use synthetic
mobile numbers only; the mode is rejected in Production. For Kavenegar, configure a dedicated PostgreSQL database,
`OTP_MODE=kavenegar`, `KAVENEGAR_API_KEY` and an approved
`KAVENEGAR_TEMPLATE`; start the independent delivery process with
`npm run worker` in a separate terminal. The API writes a transactional
outbox and the worker atomically claims messages, removes encrypted payloads
after dispatch, and does not retry unknown outcomes. Actual sending requires
separate operational acceptance.
No key is included. The separate [Notification service](services/notification/README.md) can own the provider credentials and delivery ledger; the existing core worker relays over its private authenticated API. [Audit service](services/audit/README.md) owns an independent projection store. Both services have standalone package locks and deployment files.

To use an external PostgreSQL instance, configure a dedicated empty development
database via `DATABASE_URL` before setup. Never run the integrated test suite
against a customer database.

## SSO integration

OIDC discovery: `http://localhost:8080/oidc/.well-known/openid-configuration`.
Create organizations, membership users, applications and product roles in the
console. Register **exact** redirect and logout URIs. Clients use Authorization
Code + S256 PKCE, with state/nonce validation in their OIDC client.
The initial release supports public clients. Access tokens are opaque and
short-lived; the ID token is a signed JWT for authentication, not an API access
token. Applications must not trust an ID token as an API bearer credential.
With a product access token call `GET /api/v1/access/me` and
`POST /api/v1/access/check` with `{"permission":"orders.read"}`.
The server determines organization and application from the token, not request
input. The product API must also enforce resource-level permissions.

For a local two-client check register `client-a` and `client-b` under the same
organization, callback addresses `http://localhost:8080/client-a/callback`
and `http://localhost:8080/client-b/callback`, respective logout addresses
without `/callback`. Assign different roles to a member. Open
`/client-a` then `/client-b` in the same browser. The IdP reuses its session;
each client has its own consent/token. These pages are integration harnesses,
not customer products.

## Google sign-in

Register a Google OAuth web client with an authorized redirect URI of
`PUBLIC_ORIGIN/federation/google/callback`. Set `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` privately. Link the immutable Google subject to a
pre-existing identity using the platform-admin API
`POST /api/v1/identities/{id}/google` with `{"subject":"..."}`.
There is deliberately no auto-account creation or linking by email. Google
provider activation and signed upstream responses require live acceptance.

## Quality gates

```bash
npm run build
npm test
npm audit --omit=dev
# Optional browser suite after installing Playwright Chromium:
npx playwright-core install chromium
npm run test:browser
```

See [architecture decision](docs/adr/0001-service-boundaries.md),
[project state](PROJECT_STATE.md), [security gates](docs/SECURITY.md).

## Custom login UI integration

Use the versioned interaction API to build an independent trusted login design.
The operator approves an exact same-site renderer origin; a platform admin
selects it per product. A runnable independent HTML/CSS/JavaScript sample is
provided via `npm run example:login`. No ROPC or direct password-to-token
endpoint is introduced. See [integration guide (FA)](docs/api/CUSTOM_LOGIN_FA.md),
[OpenAPI JSON](docs/api/login-v1.openapi.json) and
`GET /api/v1/auth/config` on your issuer.

## Account lifecycle and MFA

In local development set `EMAIL_MODE=sandbox` to enable the isolated account
email inbox. Invite people from the organization Users tab, accept the one-use
link, choose a password, and use `/account/recover` for reset. The account
security portal `/account` supports TOTP and single-use recovery codes.
Actual Turnstile verification is gated by `CAPTCHA_MODE=turnstile` and private
provider configuration. See [account lifecycle integration guide](docs/api/ACCOUNT_LIFECYCLE_FA.md).

## Provider setup

Email invitations and password recovery can be dispatched by an independent
SMTP worker using mandatory TLS and an encrypted transactional outbox.
Use the [provider configuration guide](docs/api/PROVIDERS_FA.md) for private
SMTP, Google, Kavenegar, Turnstile settings and the optional non-sending
provider-check CLI.

## Confidential and service clients

Register backend clients with Authorization Code + PKCE and a one-time-issued
confidential credential, or a machine client with explicit resource audience
and approved scopes. Introspection only discloses active tokens to their
authorized client or confidential target resource. SDK source for Node, .NET
and Laravel is in `packages/`. See [OAuth client guide](docs/api/OAUTH_CLIENTS_FA.md).

## Developer Portal

The separate organization-scoped portal is available at `/developer`. It can
issue, rotate and revoke scoped hash-only API credentials, view usage and
register OAuth clients. The portal uses Tailwind and Radix Dialog without
resetting the legacy styles. See [Developer Portal and access policy guide](docs/api/DEVELOPER_PORTAL_FA.md).

Imbria is a configurable internal display name only; repository IAM, OIDC
issuer/client identifiers and API paths remain unchanged. Formal trademark
clearance and domain ownership have not been established.

## Imbria (internal project name)

The internal workspace packages and client identifiers use Imbria. Existing
environment configuration and API routes are preserved. See the [SaaS guide](docs/api/SAAS_FA.md)
for email-verified organization onboarding, quotas, branding, and DNS ownership verification.

## Enterprise operations

See the [operations guide (FA)](docs/ops/ENTERPRISE_FA.md) for the independent audit worker, optional non-authoritative Redis cache, safe metrics, local container topology, isolated backup/restore and production acceptance boundaries.


## Product plans, Billing and customer-owned identities

Business entitlements intersect organization/application license and individual
ACL; they do not replace user roles. CorePlatform Billing owns invoice and
numeric quota usage. The 0.21 release supports only verified zero-charge
Sandbox events from a dedicated platform-managed OAuth worker, not paid
settlement. See [Business entitlements (FA)](docs/api/BUSINESS_ENTITLEMENTS_FA.md).

From 0.22, an operator can configure an enterprise-owned OIDC IdP (BYOI) for
explicit tenant/applications, with pseudonymous local membership and optional
JIT enrollment, no copied upstream credentials or contact profile. A customer
that requires zero identity metadata outside its infrastructure should use the
private data plane. See [data sovereignty](docs/architecture/DATA_SOVEREIGNTY_FA.md)
and [enterprise federation runbook (FA)](docs/ops/ENTERPRISE_FEDERATION_FA.md).
Version 0.25 adds an operator-pinned read-only SCIM directory for existing
pseudonymous enterprise accounts, using a distinct protected OAuth machine
scope. It supports bounded list/detail, exact local-ID or active-state filters,
and capability discovery. The separate active=false deprovision authority
does not implicitly gain directory read access. No create/reactivation or
upstream profile synchronization. The Node SDK provides server-only methods.

No actual customer IdP, production deployment or external provider traffic is
claimed by the synthetic acceptance suite.
