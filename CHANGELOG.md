# Changelog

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
