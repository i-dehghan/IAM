import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const temp = mkdtempSync(join(tmpdir(), "iam-test-"));
process.env.IAM_SECRETS_FILE = join(temp, "secrets.json");
if (process.env.IAM_TEST_EXTERNAL_POSTGRES !== "1")
  delete process.env.DATABASE_URL;
else {
  const u = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ||
    !u.pathname.endsWith("_ci")
  )
    throw new Error("Tests require an isolated loopback database ending _ci");
}
process.env.IAM_TEST_DB = "memory";
process.env.OTP_MODE = "sandbox";
process.env.PUBLIC_ORIGIN = "http://127.0.0.1:18080";
process.env.IAM_TRUSTED_LOGIN_UI_ORIGINS = "http://127.0.0.1:18082";
const { provisionSecrets, config } = await import("../dist/platform/config.js");
provisionSecrets();
const { createApp } = await import("../dist/main.js");
const { Database } = await import("../dist/platform/db.js");
const { hashPassword, normalizeMobile } =
  await import("../dist/identity/service.js");
const { IdentityService } = await import("../dist/identity/service.js");
const { DeliveryWorker, encryptCode } =
  await import("../dist/notification/service.js");
const app = await createApp();
await app.listen(18080, "127.0.0.1");
const db = app.get(Database),
  identity = app.get(IdentityService);
const pass = randomBytes(20).toString("base64url"),
  admin = randomUUID(),
  member = randomUUID(),
  other = randomUUID(),
  org = randomUUID(),
  org2 = randomUUID();
const hash = await hashPassword(pass);
await db.query(
  "INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3),($4,$5,$6)",
  [org, "org-one", "Organization A", org2, "org-two", "Organization B"],
);
await db.query(
  "INSERT INTO identities(id,email,username,name,password_hash,platform_admin) VALUES($1,$2,$3,$4,$5,true),($6,$7,$8,$9,$5,false),($10,$11,$12,$13,$5,false)",
  [
    admin,
    "admin@example.test",
    "admin",
    "Admin",
    hash,
    member,
    "member@example.test",
    "member",
    "Member",
    other,
    "other@example.test",
    "other",
    "Other",
  ],
);
await db.query("UPDATE identities SET mobile='+989000000001' WHERE id=$1", [
  member,
]);
await db.query(
  "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,true),($3,$4,true)",
  [org, member, org2, other],
);
for (const [id, tenant] of [
  ["client-a", org],
  ["client-b", org],
  ["client-c", org2],
])
  await db.query(
    "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES($1,$2,$3,$4,$5)",
    [
      id,
      tenant,
      id,
      JSON.stringify([config.origin + "/" + id + "/callback"]),
      JSON.stringify([config.origin + "/" + id]),
    ],
  );
const role = randomUUID();
await db.query("INSERT INTO roles(id,application_id,name) VALUES($1,$2,$3)", [
  role,
  "client-a",
  "reader",
]);
await db.query("INSERT INTO permissions(application_id,code) VALUES($1,$2)", [
  "client-a",
  "orders.read",
]);
await db.query(
  "INSERT INTO role_permissions(role_id,application_id,code) VALUES($1,$2,$3)",
  [role, "client-a", "orders.read"],
);
await db.query("INSERT INTO assignments(identity_id,role_id) VALUES($1,$2)", [
  member,
  role,
]);
class Browser {
  cookies = new Map();
  async request(path, options = {}) {
    const u = new URL(path, config.origin);
    const headers = { ...(options.headers ?? {}) };
    if (this.cookies.size)
      headers.Cookie = [...this.cookies]
        .map(([k, v]) => k + "=" + v)
        .join("; ");
    const r = await fetch(u, { ...options, headers, redirect: "manual" });
    for (const cookie of r.headers.getSetCookie()) {
      const [pair] = cookie.split(";"),
        i = pair.indexOf("=");
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return r;
  }
  async json(path, body, token) {
    const r = await this.request(path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined
          ? {}
          : { "content-type": "application/json", origin: config.origin }),
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return [r, await r.json()];
  }
}
const auth = (client, challenge, state, redirect) =>
  "/oidc/auth?" +
  new URLSearchParams({
    client_id: client,
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid profile email offline_access",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    nonce: randomBytes(12).toString("hex"),
  });
async function login(browser, client, identifier = "member", password = pass) {
  const callback =
    config.origin +
    (client === "iam-console" ? "/console" : "/" + client) +
    "/callback";
  const verifier = randomBytes(32).toString("base64url"),
    challenge = createHash("sha256").update(verifier).digest("base64url"),
    state = randomUUID();
  let r = await browser.request(auth(client, challenge, state, callback));
  let prompted = false;
  for (let i = 0; i < 10; i++) {
    const loc = r.headers.get("location");
    assert.ok(
      loc,
      "redirect expected, status " + r.status + " " + (await r.text()),
    );
    const u = new URL(loc, config.origin);
    if (u.href.startsWith(callback)) {
      assert.equal(u.searchParams.get("state"), state);
      assert.ok(
        u.searchParams.get("code"),
        u.searchParams.get("error_description"),
      );
      const code = u.searchParams.get("code");
      const tokenReq = () =>
        browser.request("/oidc/token", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            code_verifier: verifier,
            redirect_uri: callback,
            client_id: client,
          }),
        });
      const t = await tokenReq(),
        tokens = await t.json();
      assert.equal(t.status, 200, JSON.stringify(tokens));
      return { tokens, prompted, tokenReq };
    }
    if (u.pathname.startsWith("/interaction/")) {
      const [dr, d] = await browser.json(u.pathname + "/details");
      assert.equal(dr.status, 200, JSON.stringify(d));
      const [ar, result] =
        d.prompt === "login"
          ? await browser.json(u.pathname + "/password", {
              identifier,
              password,
            })
          : await browser.json(u.pathname + "/consent", { accept: true });
      if (d.prompt === "login") prompted = true;
      assert.equal(ar.status, 201, JSON.stringify(result));
      r = await browser.request(result.redirect);
    } else r = await browser.request(u.href);
  }
  throw Error("Too many redirects");
}
test("OIDC discovery, manual password, PKCE replay, SSO, tenant and client-scoped permissions, management ACL, sandbox OTP", async () => {
  try {
    const openid = await fetch(
      config.origin + "/oidc/.well-known/openid-configuration",
    );
    assert.equal(openid.status, 200);
    assert.equal((await openid.json()).issuer, config.origin + "/oidc");
    const browser = new Browser();
    const a = await login(browser, "client-a");
    assert.equal(a.prompted, true);
    const [ra, permissions] = await browser.json(
      "/api/v1/access/me",
      undefined,
      a.tokens.access_token,
    );
    assert.equal(ra.status, 200);
    assert.deepEqual(permissions.permissions, ["orders.read"]);
    const replay = await a.tokenReq();
    assert.equal(replay.status, 400);
    // Use fresh token because code replay invalidates previous grant by design.
    const second = await login(browser, "client-b");
    assert.equal(second.prompted, false);
    const [rb, bPerm] = await browser.json(
      "/api/v1/access/me",
      undefined,
      second.tokens.access_token,
    );
    assert.equal(rb.status, 200);
    assert.deepEqual(bPerm.permissions, []);
    const [denied] = await browser.json(
      "/api/v1/organizations",
      undefined,
      second.tokens.access_token,
    );
    assert.equal(denied.status, 403);
    const consoleBrowser = new Browser(),
      management = await login(consoleBrowser, "iam-console");
    const [ro, organizations] = await consoleBrowser.json(
      "/api/v1/organizations",
      undefined,
      management.tokens.access_token,
    );
    assert.equal(ro.status, 200);
    assert.equal(organizations.length, 1);
    assert.equal(organizations[0].id, org);
    const [forbid] = await consoleBrowser.json(
      "/api/v1/organizations/" + org2 + "/users",
      undefined,
      management.tokens.access_token,
    );
    assert.equal(forbid.status, 403);
    const [sandboxForbidden] = await consoleBrowser.json(
      "/api/v1/sandbox/messages",
      undefined,
      management.tokens.access_token,
    );
    assert.equal(sandboxForbidden.status, 403);
    const adminBrowser = new Browser(),
      administrator = await login(adminBrowser, "iam-console", "admin");
    const [adminList, allOrgs] = await adminBrowser.json(
      "/api/v1/organizations",
      undefined,
      administrator.tokens.access_token,
    );
    assert.equal(adminList.status, 200);
    assert.equal(allOrgs.length, 2);
    const loginUiPath =
      "/api/v1/organizations/" + org + "/applications/client-a/login-ui";
    const configure = (token, origin) =>
      fetch(config.origin + loginUiPath, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ origin }),
      });
    assert.equal(
      (
        await configure(
          management.tokens.access_token,
          "http://127.0.0.1:18082",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await configure(
          administrator.tokens.access_token,
          "https://attacker.example",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await configure(
          administrator.tokens.access_token,
          "http://127.0.0.1:18082",
        )
      ).status,
      200,
    );
    const customBrowser = new Browser();
    const customVerifier = randomBytes(32).toString("base64url");
    const customChallenge = createHash("sha256")
      .update(customVerifier)
      .digest("base64url");
    const challengeResponse = await customBrowser.request(
      auth(
        "client-a",
        customChallenge,
        randomUUID(),
        config.origin + "/client-a/callback",
      ),
    );
    const customLocation = new URL(challengeResponse.headers.get("location"));
    assert.equal(customLocation.origin, "http://127.0.0.1:18082");
    const customApi = config.origin + customLocation.pathname + "/api/v1";
    const preflight = (origin) =>
      fetch(customApi + "/password", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      });
    const validPreflight = await preflight("http://127.0.0.1:18082");
    assert.equal(validPreflight.status, 204);
    assert.equal(
      validPreflight.headers.get("access-control-allow-origin"),
      "http://127.0.0.1:18082",
    );
    assert.equal(
      validPreflight.headers.get("access-control-allow-credentials"),
      "true",
    );
    assert.equal((await preflight("http://127.0.0.1:18083")).status, 403);
    const missingCookie = await fetch(customApi + "/details", {
      headers: { Origin: "http://127.0.0.1:18082" },
    });
    assert.equal(missingCookie.status, 400);
    const allowedDetails = await customBrowser.request(customApi + "/details", {
      headers: { Origin: "http://127.0.0.1:18082" },
    });
    assert.equal(allowedDetails.status, 200);
    assert.equal((await allowedDetails.json()).apiVersion, "1");
    assert.equal(
      (await configure(administrator.tokens.access_token, null)).status,
      200,
    );
    assert.equal((await preflight("http://127.0.0.1:18082")).status, 403);
    const contract = await fetch(config.origin + "/api/v1/auth/openapi.json");
    assert.equal(contract.status, 200);
    assert.equal((await contract.json()).openapi, "3.1.0");

    const uid = randomUUID(),
      mobile = "09000000001";
    assert.equal(normalizeMobile("۰۹۰۰۰۰۰۰۰۰۱"), "+989000000001");
    await identity.requestOtp(uid, mobile, "client-a", "test-ip");
    const [s, msgs] = await adminBrowser.json(
      "/api/v1/sandbox/messages",
      undefined,
      administrator.tokens.access_token,
    );
    assert.equal(s.status, 200);
    assert.equal(msgs.length, 1);
    assert.match(msgs[0].code, /^\d{6}$/);
    assert.equal(
      (await identity.verifyOtp(uid, msgs[0].code, "client-a", "test-ip")).id,
      member,
    );
    await assert.rejects(
      identity.verifyOtp(uid, msgs[0].code, "client-a", "test-ip"),
    );
    const deliveryId = randomUUID(),
      deliveryUid = randomUUID(),
      deliveryDigest = "synthetic-digest";
    await db.query(
      "INSERT INTO otp_challenges(interaction_id,identity_id,digest,expires_at) VALUES($1,$2,$3,now()+interval '3 minutes')",
      [deliveryUid, member, deliveryDigest],
    );
    await db.query(
      "INSERT INTO otp_delivery(id,interaction_id,challenge_digest,recipient,ciphertext,expires_at,state) VALUES($1,$2,$3,$4,$5,now()+interval '3 minutes','pending')",
      [
        deliveryId,
        deliveryUid,
        deliveryDigest,
        "+989000000001",
        encryptCode(deliveryUid, "123456"),
      ],
    );
    let sends = 0;
    const worker = new DeliveryWorker(db, {
      send: async (recipient, code) => {
        sends++;
        assert.equal(code, "123456");
        return "unknown";
      },
    });
    await Promise.all([
      worker.processOne(),
      worker.processOne(),
      worker.processOne(),
    ]);
    assert.equal(sends, 1);
    const [delivery] = await db.query(
      "SELECT state,ciphertext FROM otp_delivery WHERE id=$1",
      [deliveryId],
    );
    assert.equal(delivery.state, "unknown");
    assert.equal(delivery.ciphertext, null);
    assert.equal(await worker.processOne(), false);

    const [revoked] = await browser.json(
      "/api/v1/sessions/revoke-all",
      {},
      second.tokens.access_token,
    );
    assert.equal(revoked.status, 201);
    const [after] = await browser.json(
      "/api/v1/access/me",
      undefined,
      second.tokens.access_token,
    );
    assert.equal(after.status, 401);
  } finally {
    await app.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
