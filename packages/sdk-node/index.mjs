function validPlanContext(profile) {
  const p = profile.planEntitlements;
  if (!p || typeof p.required !== "boolean" || !Array.isArray(p.modules) ||
      !p.modules.every(m=>typeof m==="string")) return false;
  if (!p.required) return p.status==="not_required" && p.subscription===null && p.modules.length===0;
  if (p.status==="inactive") return p.subscription===null && p.modules.length===0 && profile.permissions.length===0;
  const s=p.subscription;
  return p.status==="active" && p.modules.length>0 && !!s && typeof s.id==="string" && typeof s.planId==="string" &&
    Number.isSafeInteger(s.version) && s.version>0 && typeof s.name==="string" &&
    Number.isFinite(Date.parse(s.startsAt)) && Date.parse(s.startsAt)<=Date.now() && Date.parse(s.endsAt)>Date.now();
}
/** Server-side IAM client. Never import client credentials into browser bundles. */
export class ImbriaClient {
  constructor({ issuer, clientId, clientSecret, transport = fetch }) {
    const u = new URL(issuer);
    if (
      u.protocol !== "https:" &&
      !(
        u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
      )
    )
      throw new Error("IAM issuer must use HTTPS");
    if (u.username || u.password || u.search || u.hash)
      throw new Error("Invalid issuer");
    this.issuer = issuer.replace(/\/$/, "");
    this.clientId = clientId;
    this.secret = clientSecret;
    this.transport = transport;
  }
  async discovery() {
    if (!this.metadata) {
      const r = await this.transport(
        this.issuer + "/.well-known/openid-configuration",
        { redirect: "error", signal: AbortSignal.timeout(8000) },
      );
      if (!r.ok) throw Error("IAM discovery failed");
      const m = await r.json();
      if (m.issuer !== this.issuer) throw Error("IAM issuer mismatch");
      for (const v of [
        m.token_endpoint,
        m.introspection_endpoint,
        m.revocation_endpoint,
      ])
        if (
          typeof v !== "string" ||
          new URL(v).origin !== new URL(this.issuer).origin
        )
          throw Error("Untrusted IAM endpoint");
      this.metadata = m;
    }
    return this.metadata;
  }
  async form(endpoint, parameters) {
    const m = await this.discovery();
    const encode = (v) => new URLSearchParams({ v }).toString().slice(2);
    const authorization =
      "Basic " +
      Buffer.from(encode(this.clientId) + ":" + encode(this.secret)).toString(
        "base64",
      );
    const r = await this.transport(m[endpoint], {
      method: "POST",
      redirect: "error",
      headers: {
        authorization,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(parameters),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw Error("IAM request failed (" + r.status + ")");
    return r.status === 204 ? {} : await r.json().catch(() => ({}));
  }
  /** Access token obtained by this server via OIDC Code+PKCE, after validating ID token.
   * Subject comes from the validated ID token and organization from trusted product config. */
  async productContext(accessToken, { subject, organizationId }) {
    if (!subject || !organizationId || !accessToken)
      throw Error("Missing expected IAM identity");
    const result = await this.transport(
      new URL("/api/v1/profile", this.issuer),
      {
        headers: { authorization: "Bearer " + accessToken },
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!result.ok) throw Error("IAM profile rejected (" + result.status + ")");
    const profile = await result.json();
    if (
      profile.issuer !== this.issuer ||
      profile.application !== this.clientId ||
      profile.subject !== subject ||
      profile.organizationId !== organizationId ||
      !Number.isSafeInteger(profile.tokenExpiresAt) ||
      profile.tokenExpiresAt <= Math.floor(Date.now() / 1000) ||
      !["centralized", "identity_only"].includes(profile.authorizationMode) ||
      !Array.isArray(profile.roles) ||
      !Array.isArray(profile.permissions) ||
      !profile.permissions.every((p) => typeof p === "string") ||
      !validPlanContext(profile) ||
      (profile.authorizationMode === "identity_only" && (profile.roles.length > 0 || profile.permissions.length > 0))
    )
      throw Error("IAM product context mismatch");
    return profile;
  }
  async clientCredentials(resource, scopes) {
    const result = await this.form("token_endpoint", {
      grant_type: "client_credentials",
      resource,
      scope: scopes.join(" "),
    });
    if (!result.access_token || result.token_type?.toLowerCase() !== "bearer")
      throw Error("Missing access token");
    return result;
  }
  async introspect(token, expectedAudience) {
    const r = await this.form("introspection_endpoint", { token });
    if (
      r.active !== true ||
      r.iss !== this.issuer ||
      (expectedAudience &&
        !(Array.isArray(r.aud)
          ? r.aud.includes(expectedAudience)
          : r.aud === expectedAudience))
    )
      return { active: false };
    return r;
  }
  async revoke(token) {
    await this.form("revocation_endpoint", { token });
  }
}

/** Validate a received API key against the resource server's own configured ID. */
export async function checkApiKey({
  origin,
  apiKey,
  resource,
  permission,
  transport = fetch,
}) {
  const url = new URL(origin);
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    throw Error("IAM origin must be HTTPS");
  const r = await transport(url.origin + "/api/v1/service/api-key/check", {
    method: "POST",
    redirect: "error",
    headers: {
      authorization: "ApiKey " + apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({ resource, permission }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return { allowed: false };
  const result = await r.json();
  return result.resource === resource && result.allowed === true
    ? result
    : { allowed: false };
}

// New product-facing name; the former API remains source-compatible.
export { ImbriaClient as IamClient };
