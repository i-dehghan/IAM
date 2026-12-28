import { segment as s, createTransport } from "./transport.mjs";
const org = (o) => "/api/v1/organizations/" + s(o);
const app = (o, a) => org(o) + "/applications/" + s(a);
const dev = (o) => "/api/v1/developer/organizations/" + s(o);
const plans = (o, a) => dev(o) + "/applications/" + s(a) + "/product-plans";
const entitlement = (o, a) =>
  "/api/v1/entitlement-admin/organizations/" + s(o) + "/applications/" + s(a);
/** Explicit user-delegated central API routes. Authentication/authorization remain server authoritative. */
export function featureModules(r, { secrets = false } = {}) {
  const get = (p, signal) => r(p, "GET", undefined, signal);
  const post = (p, b, signal) => r(p, "POST", b, signal);
  return Object.freeze({
    identity: Object.freeze({
      me: (signal) => get("/api/v1/me", signal),
      profile: (signal) => get("/api/v1/profile", signal),
    }),
    sessions: Object.freeze({
      list: (signal) => get("/api/v1/sessions", signal),
      revokeAll: (signal) => post("/api/v1/sessions/revoke-all", {}, signal),
    }),
    acl: Object.freeze({
      permissions: (signal) => get("/api/v1/access/me", signal),
      check: (permission, signal) =>
        post("/api/v1/access/check", { permission }, signal),
      roles: (o, a, signal) => get(app(o, a) + "/roles", signal),
      createRole: (o, a, input, signal) =>
        post(app(o, a) + "/roles", input, signal),
      assignments: (o, a, signal) => get(app(o, a) + "/assignments", signal),
      assign: (o, a, input, signal) =>
        post(app(o, a) + "/assignments", input, signal),
    }),
    groups: Object.freeze({
      list: (o, signal) => get(org(o) + "/groups", signal),
      create: (o, name, signal) => post(org(o) + "/groups", { name }, signal),
      setMember: (o, g, input, signal) =>
        post(org(o) + "/groups/" + s(g) + "/members", input, signal),
      setRole: (o, g, input, signal) =>
        post(org(o) + "/groups/" + s(g) + "/roles", input, signal),
      override: (o, a, input, signal) =>
        post(app(o, a) + "/permission-overrides", input, signal),
    }),
    tenants: Object.freeze({
      list: (signal) => get("/api/v1/organizations", signal),
      create: (input, signal) => post("/api/v1/organizations", input, signal),
      applications: (o, signal) => get(org(o) + "/applications", signal),
      authorizationMode: (o, signal) =>
        get(dev(o) + "/authorization-mode", signal),
      setAuthorizationMode: (o, input, signal) =>
        post(dev(o) + "/authorization-mode", input, signal),
    }),
    oauthClients: Object.freeze({
      scopes: (o, a, signal) =>
        get(dev(o) + "/applications/" + s(a) + "/scopes", signal),
      configureLoginUi: (o, a, origin, signal) =>
        r(app(o, a) + "/login-ui", "PATCH", { origin }, signal),
      ...(secrets
        ? {
            create: (o, input, signal) =>
              post(org(o) + "/applications", input, signal),
            createMachine: (o, input, signal) =>
              post(org(o) + "/machine-clients", input, signal),
            rotateSecret: (o, a, signal) =>
              post(app(o, a) + "/rotate-secret", {}, signal),
          }
        : {}),
    }),
    users: Object.freeze({
      list: (o, signal) => get(org(o) + "/users", signal),
      ...(secrets
        ? {
            create: (o, input, signal) =>
              post(org(o) + "/users", input, signal),
          }
        : {}),
      invitations: (o, signal) => get(org(o) + "/invitations", signal),
      invite: (o, email, signal) =>
        post(org(o) + "/invitations", { email }, signal),
      revokeInvitation: (o, id, signal) =>
        r(org(o) + "/invitations/" + s(id) + "/revoke", "PATCH", {}, signal),

      setEnabled: (o, id, enabled, signal) =>
        r(org(o) + "/users/" + s(id), "PATCH", { enabled }, signal),
    }),
    apiKeys: Object.freeze({
      list: (o, signal) => get(dev(o) + "/api-keys", signal),
      revoke: (o, id, signal) =>
        post(dev(o) + "/api-keys/" + s(id) + "/revoke", {}, signal),
      ...(secrets
        ? {
            create: (o, input, signal) =>
              post(dev(o) + "/api-keys", input, signal),
            rotate: (o, id, days, signal) =>
              post(dev(o) + "/api-keys/" + s(id) + "/rotate", { days }, signal),
          }
        : {}),
    }),
    entitlements: Object.freeze({
      checkModule: (module, signal) =>
        post("/api/v1/access/plan/check", { module }, signal),
      activePlans: (signal) => get("/api/v1/product-plans", signal),
      catalog: (o, a, signal) => get(plans(o, a), signal),
      history: (o, a, id, signal) =>
        get(plans(o, a) + "/" + s(id) + "/history", signal),
      createPlan: (o, a, input, signal) => post(plans(o, a), input, signal),
      revisePlan: (o, a, id, input, signal) =>
        post(plans(o, a) + "/" + s(id) + "/revisions", input, signal),
      operatorCatalog: (signal) =>
        get("/api/v1/entitlement-admin/catalog", signal),
      details: (o, a, signal) => get(entitlement(o, a), signal),
      grant: (o, a, input, signal) =>
        post(entitlement(o, a) + "/subscriptions", input, signal),
      revoke: (o, a, id, signal) =>
        post(
          entitlement(o, a) + "/subscriptions/" + s(id) + "/revoke",
          {},
          signal,
        ),
      bindBilling: (o, a, input, signal) =>
        post(entitlement(o, a) + "/billing-bindings", input, signal),
      disableBilling: (o, a, id, signal) =>
        post(
          entitlement(o, a) + "/billing-bindings/" + s(id) + "/disable",
          {},
          signal,
        ),
      configurePolicy: (o, a, input, signal) =>
        post(entitlement(o, a) + "/policy", input, signal),
    }),
    saas: Object.freeze({
      plans: (signal) => get("/api/v1/saas/plans", signal),
      overview: (o, signal) =>
        get("/api/v1/saas/organizations/" + s(o), signal),
      assignPlan: (o, planId, signal) =>
        r(
          "/api/v1/saas/organizations/" + s(o) + "/plan",
          "PATCH",
          { planId },
          signal,
        ),
      updatePlan: (input, signal) => post("/api/v1/saas/plans", input, signal),
      branding: (o, input, signal) =>
        r(
          "/api/v1/saas/organizations/" + s(o) + "/branding",
          "PATCH",
          input,
          signal,
        ),
      domainRequest: (o, hostname, signal) =>
        post(
          "/api/v1/saas/organizations/" + s(o) + "/domains",
          { hostname },
          signal,
        ),
      domainVerify: (o, hostname, signal) =>
        post(
          "/api/v1/saas/organizations/" + s(o) + "/domains/verify",
          { hostname },
          signal,
        ),
    }),
    account: Object.freeze({
      mfaStatus: (signal) => get("/api/v1/account/mfa", signal),
    }),
    audit: Object.freeze({
      list: (o, signal) => get(org(o) + "/audit", signal),
    }),
    notifications: Object.freeze({
      providerStatus: (signal) => get("/api/v1/providers/status", signal),
    }),
  });
}
export function createBffClient({
  origin = globalThis.location?.origin,
  csrfToken,
  transport,
  timeoutMs,
}) {
  if (typeof csrfToken !== "function")
    throw new TypeError("A product CSRF token callback is required");
  const request = createTransport({
    origin,
    transport,
    timeoutMs,
    credentials: "same-origin",
    csrfToken,
    enforceSameOrigin: true,
  });
  // BFF implements the published allowlist; never forward arbitrary URLs or browser bearer credentials.
  return featureModules((path, ...args) =>
    request("/imbria-bff" + path, ...args),
  );
}
