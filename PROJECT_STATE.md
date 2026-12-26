# IAM — current state

Version: 0.1.0, development foundation. Initial implementation on a new,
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
- Not yet verified: live Google/Kavenegar, native PostgreSQL CI at final commit,
  full production security and operational gates.
- Deployment boundaries: modular Nest core and independent Notification worker via transactional outbox; Audit extraction proposed. See ADR 0001.
- Next: complete hosted native PostgreSQL checks; notification reconciliation, Audit extraction, more user lifecycle and federation/security acceptance,
  SDK examples for .NET/PHP/Node and SaaS onboarding. Do not treat 0.1 as a
  production-certified IAM solution.
