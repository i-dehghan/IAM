# Security release gates

This is an early development platform. Do not onboard production tenants or
connect real products until the following are independently verified.

Implemented controls: signed server session cookies, exact redirect URI
registration, Authorization Code with required S256 PKCE, explicit consent,
short-lived opaque access tokens and one-use authorization codes, refresh
rotation, per-client token checks, server-side membership and permissions,
strict DTO validation, salted scrypt passwords, persisted throttles, one-use
six-digit OTP hashes with expiry and attempt limit, sandbox-only encrypted test
OTP inbox restricted to platform admins, manual input, Google state/nonce/PKCE
and explicit immutable-subject linking. Custom renderers require an exact
operator-approved same-site origin and platform-admin assignment; third-party
clients use OIDC redirects and are not given unrestricted credential-entry APIs.
External trusted UI code can observe typed credentials, so deploy it only on
a controlled origin after security review.

Remaining gates:

- Security threat-model and review of all OIDC configuration and supported client
  types; conformance, confidential clients/service-to-service flows, separate
  audience/resource authorization and introspection contracts.
- Forced initial password rotation for legacy direct-created accounts,
  organization-wide MFA policies and recovery escalation, public company onboarding.
  Invitation, password reset, TOTP/recovery codes and configurable CAPTCHA now
  implemented; live provider and full concurrency/security acceptance remain.
- Live notification delivery-status reconciliation, worker HA and crash recovery; separate
  sandbox/production credentials and databases; live Google/Kavenegar testing.
- Refresh replay and revocation tests under real concurrency and process failure;
  comprehensive multi-tenant access tests, platform admin boundaries and RLS.
- Harden the React console as a BFF with server-side tokens before production.
  Current access tokens reside in memory only; OIDC request state/PKCE verifier
  uses sessionStorage temporarily. Cross-origin HTTP resource API access is not
  opened broadly.
- Secret rotation, key rollover, TLS/proxy configuration with trusted proxies,
  monitoring, backup/restore, retention and deletion policies, HA and load tests.
- SaaS tenant self-service, plan/billing quotas, custom domains, branding,
  enterprise federation/SAML/SCIM, support and operational procedures.

No production secrets, customer data or private employer system artifacts are
required to develop or test this repository.
