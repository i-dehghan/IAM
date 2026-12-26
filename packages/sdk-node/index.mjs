/** Server-side IAM client. Never import client credentials into browser bundles. */
export class IamClient {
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
