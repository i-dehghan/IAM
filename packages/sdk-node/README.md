# Imbria client 0.2
Private, packable package for authorized recipients (not published). This SDK never issues tokens itself.

- `@imbria/client`: existing Node confidential OAuth/product context/introspection/revocation/API key check.
- `@imbria/client/server`: framework-independent authenticated REST feature modules. **Server only**. Pass a callback returning a currently valid, resource/tenant-specific access token from your server-side session or machine OAuth client. Never import in React.
- `@imbria/client/interaction`: custom approved login UI tied to Imbria's signed interaction cookie (password, OTP, MFA, consent, cancellation, Google/enterprise redirect). No token exchange or OTP reveal. Use a standard OIDC implementation for Authorization Code + PKCE, state, nonce and callback validation.
- `@imbria/client/bff`: headless browser client uses only local same-origin cookies and a product-supplied CSRF token for writes. No central token, client secret, API key issuance or protected federation operations in this client.
- `@imbria/client/react`: React 19 provider, query and mutation hooks, resource dependency (tenant/session change), loading, error and cancellation; theme/direction/locale metadata for your own components. No forced visual library.

See repository docs/api/SDK_INTEGRATION_FA.md for exact coverage, trust boundaries, BFF implementation and sample. Do not treat any UI claim or cached SDK result as an authorization decision; API still validates live role/membership/plan and tenant.
