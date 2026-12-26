# IAM — current state

Version: 0.2.0, development foundation with external trusted login UI API. Initial implementation on a new,
independent repository; no production deployment or real SMS sent.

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
- Not yet verified: live Google/Kavenegar,
  full production security and operational gates.
- Deployment boundaries: modular Nest core and independent Notification worker via transactional outbox; Audit extraction proposed. See ADR 0001.
- Next: baseline 0.1.0 CI had all three jobs green on 08f5160; current revision CI pending; notification reconciliation, Audit extraction, more user lifecycle and federation/security acceptance,
  SDK examples for .NET/PHP/Node and SaaS onboarding. Do not treat 0.2 as a
  production-certified IAM solution.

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
