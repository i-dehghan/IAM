# Changelog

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
