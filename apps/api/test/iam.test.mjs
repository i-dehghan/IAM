import { createServerClient, ImbriaError } from "../../../packages/sdk-node/server.mjs";
import { ImbriaClient } from "../../../packages/sdk-node/index.mjs";
import * as OTPAuth from "otpauth";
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
process.env.EMAIL_MODE = "sandbox";
process.env.CAPTCHA_MODE = "disabled";
process.env.IMBRIA_METRICS_TOKEN = randomBytes(32).toString("hex");
const realCache = !!process.env.IMBRIA_REDIS_URL;
if (
  realCache &&
  !["127.0.0.1", "localhost"].includes(
    new URL(process.env.IMBRIA_REDIS_URL).hostname,
  )
)
  throw new Error("Tests need isolated loopback Redis");
if (!realCache) process.env.IMBRIA_REDIS_URL = "redis://127.0.0.1:1";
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
const auth = (
  client,
  challenge,
  state,
  redirect,
  scope = "openid profile email offline_access",
) =>
  "/oidc/auth?" +
  new URLSearchParams({
    client_id: client,
    redirect_uri: redirect,
    response_type: "code",
    scope,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    nonce: randomBytes(12).toString("hex"),
  });
async function login(
  browser,
  client,
  identifier = "member",
  password = pass,
  mfaCode,
  clientSecret,
  scope,
  forceConsent = false,
) {
  const callback =
    config.origin +
    (client === "imbria-console"
      ? "/console"
      : client === "imbria-account"
        ? "/account"
        : client === "imbria-developer"
          ? "/developer"
          : client === "imbria-sandbox-inbox"
            ? "/sandbox-inbox"
            : "/" + client) +
    "/callback";
  const verifier = randomBytes(32).toString("base64url"),
    challenge = createHash("sha256").update(verifier).digest("base64url"),
    state = randomUUID();
  let r = await browser.request(
    auth(client, challenge, state, callback, scope) + (forceConsent ? "&prompt=consent" : ""),
  );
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
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            ...(clientSecret
              ? {
                  Authorization:
                    "Basic " +
                    Buffer.from(client + ":" + clientSecret).toString("base64"),
                }
              : {}),
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            code_verifier: verifier,
            redirect_uri: callback,
            ...(clientSecret ? {} : { client_id: client }),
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
      if (result.mfaRequired) {
        assert.equal(result.redirect, undefined);
        assert.ok(mfaCode, "MFA must be completed");
        const [mr, mfa] = await browser.json(
          u.pathname + "/api/v1/mfa/verify",
          { code: mfaCode },
        );
        assert.equal(mr.status, 201, JSON.stringify(mfa));
        r = await browser.request(mfa.redirect);
      } else r = await browser.request(result.redirect);
    } else r = await browser.request(u.href);
  }
  throw Error("Too many redirects");
}
test("OIDC, tenant isolation, sandbox OTP, invitations, recovery, MFA and CAPTCHA", async () => {
  try {
    const openid = await fetch(
      config.origin + "/oidc/.well-known/openid-configuration",
    );
    assert.equal(openid.status, 200);
    assert.equal(openid.headers.get("referrer-policy"), "no-referrer");
    assert.equal(openid.headers.get("x-content-type-options"), "nosniff");
    const metadata = await openid.json();
    assert.equal(metadata.issuer, config.origin + "/oidc");
    assert.ok(metadata.scopes_supported.includes("phone"));
    const discovery = await (
      await fetch(config.origin + "/api/v1/auth/config")
    ).json();
    assert.equal(discovery.productProfile, config.origin + "/api/v1/profile");
    const apiSpec = await (await fetch(discovery.productOpenapi)).json();
    assert.equal(apiSpec.openapi, "3.1.0");
    assert.ok(apiSpec.paths["/api/v1/profile"]);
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
    assert.deepEqual(permissions.roles, [{ id: role, name: "reader" }]);
    // Product contract: PII is scope-gated, not inferred from the token's client.
    const [baseResponse, baseProfile] = await browser.json(
      "/api/v1/profile",
      undefined,
      a.tokens.access_token,
    );
    assert.equal(baseResponse.status, 200);
    // ID token and refresh token are not interchangeable with access tokens.
    for (const invalid of [a.tokens.id_token, a.tokens.refresh_token, randomBytes(32).toString("base64url"), a.tokens.access_token+"x"].filter(Boolean)) {
      const wrong = await browser.json("/api/v1/profile",undefined,invalid);
      assert.equal(wrong[0].status,401);
      assert.ok(!JSON.stringify(wrong[1]).includes(member));
    }
    assert.equal(baseResponse.headers.get("cache-control"), "no-store");
    assert.equal(baseProfile.subject, member);
    assert.equal(baseProfile.organizationId, org);
    assert.equal(baseProfile.application, "client-a");
    assert.equal(baseProfile.username, "member");
    assert.equal(baseProfile.email, "member@example.test");
    assert.equal(baseProfile.emailVerified, false);
    assert.deepEqual(baseProfile.roles, permissions.roles);
    assert.deepEqual(baseProfile.permissions, permissions.permissions);
    const productSdk = new ImbriaClient({
      issuer: config.origin + "/oidc",
      clientId: "client-a",
    });
    assert.equal(
      (
        await productSdk.productContext(a.tokens.access_token, {
          subject: member,
          organizationId: org,
        })
      ).subject,
      member,
    );
    await assert.rejects(
      () =>
        productSdk.productContext(a.tokens.access_token, {
          subject: other,
          organizationId: org,
        }),
      /context mismatch/,
    );
    await assert.rejects(
      () =>
        productSdk.productContext(a.tokens.access_token, {
          subject: member,
          organizationId: org2,
        }),
      /context mismatch/,
    );
    await assert.rejects(
      () =>
        new ImbriaClient({
          issuer: config.origin + "/oidc",
          clientId: "client-b",
        }).productContext(a.tokens.access_token, {
          subject: member,
          organizationId: org,
        }),
      /context mismatch/,
    );
    assert.ok(!("mobile" in baseProfile));
    assert.ok(!("platformAdmin" in baseProfile));
    assert.ok(baseProfile.tokenExpiresAt > Date.now() / 1000);
    assert.ok(baseProfile.tokenExpiresAt <= Date.now() / 1000 + 300);
    const noPhoneInfo = await browser.json(
      "/oidc/me",
      undefined,
      a.tokens.access_token,
    );
    assert.equal(noPhoneInfo[0].status, 200);
    assert.equal(noPhoneInfo[1].preferred_username, "member");
    assert.ok(!("phone_number" in noPhoneInfo[1]));
    const allBrowser = new Browser();
    const all = await login(
      allBrowser,
      "client-a",
      "member",
      pass,
      undefined,
      undefined,
      "openid profile email phone",
    );
    const [allResponse, allProfile] = await allBrowser.json(
      "/api/v1/profile",
      undefined,
      all.tokens.access_token,
    );
    assert.equal(allResponse.status, 200);
    assert.equal(allProfile.mobile, "+989000000001");
    assert.equal(allProfile.mobileVerified, false);
    const [infoResponse, info] = await allBrowser.json(
      "/oidc/me",
      undefined,
      all.tokens.access_token,
    );
    assert.equal(infoResponse.status, 200);
    assert.equal(info.sub, member);
    assert.equal(info.preferred_username, "member");
    assert.equal(info.phone_number, "+989000000001");
    assert.equal(info.phone_number_verified, false);
    const minimalBrowser = new Browser();
    const minimal = await login(
      minimalBrowser,
      "client-b",
      "member",
      pass,
      undefined,
      undefined,
      "openid",
    );
    const [minimalResponse, minimalProfile] = await minimalBrowser.json(
      "/api/v1/profile",
      undefined,
      minimal.tokens.access_token,
    );
    assert.equal(minimalResponse.status, 200);
    for (const key of [
      "name",
      "email",
      "emailVerified",
      "username",
      "mobile",
      "mobileVerified",
    ])
      assert.ok(!(key in minimalProfile), key);
    const [minimalMeResponse, minimalMe] = await minimalBrowser.json(
      "/api/v1/me",
      undefined,
      minimal.tokens.access_token,
    );
    assert.equal(minimalMeResponse.status, 200);
    assert.ok(!("email" in minimalMe) && !("name" in minimalMe));
    assert.equal(minimalMe.platformAdmin, false);
    const [, minimalAccess] = await minimalBrowser.json(
      "/api/v1/access/me",
      undefined,
      minimal.tokens.access_token,
    );
    assert.deepEqual(minimalAccess.roles, []);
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
    assert.deepEqual(bPerm.roles, []);
    const [denied] = await browser.json(
      "/api/v1/organizations",
      undefined,
      second.tokens.access_token,
    );
    assert.equal(denied.status, 403);
    // A user can be a member of two tenants, but membership is NOT proof
    // of authentication in the other tenant. SSO only follows a verified
    // tenant-bound central browser session; each token remains app-specific.
    const realmUser = randomUUID();
    await db.query(
      "INSERT INTO identities(id,email,username,name,password_hash) VALUES($1,'realm-member@example.test','realm-member','Realm Member',$2)",
      [realmUser, hash],
    );
    await db.query(
      "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$3,true),($2,$3,false)",
      [org, org2, realmUser],
    );
    const realmBrowser = new Browser();
    const realmA = await login(realmBrowser, "client-a", "realm-member");
    assert.equal(realmA.prompted, true);
    const realmB = await login(realmBrowser, "client-b", "realm-member");
    assert.equal(realmB.prompted, false);
    const silent = async (client, idTokenHint) => {
      const callback = config.origin + "/" + client + "/callback";
      const v = randomBytes(32).toString("base64url"),
        challenge = createHash("sha256").update(v).digest("base64url"),
        state = randomUUID();
      const r = await realmBrowser.request(
        auth(client, challenge, state, callback) +
          "&prompt=none" +
          (idTokenHint
            ? "&id_token_hint=" + encodeURIComponent(idTokenHint)
            : ""),
      );
      const redirect = new URL(r.headers.get("location"), config.origin);
      assert.equal(redirect.origin + redirect.pathname, callback);
      assert.equal(redirect.searchParams.get("state"), state);
      return redirect.searchParams;
    };
    assert.equal((await silent("client-a")).has("code"), true);
    const crossSilent = await silent("client-c");
    assert.equal(crossSilent.get("error"), "login_required");
    assert.equal(crossSilent.has("code"), false);
    const crossHint = await silent("client-c", realmA.tokens.id_token);
    assert.ok(crossHint.has("error"));
    assert.equal(crossHint.has("code"), false);
    const realmC = await login(realmBrowser, "client-c", "realm-member");
    assert.equal(realmC.prompted, true);
    assert.equal((await silent("client-c")).has("code"), true);
    assert.equal((await silent("client-a")).get("error"), "login_required");
    const [, originalProfile] = await realmBrowser.json(
      "/api/v1/profile",
      undefined,
      realmA.tokens.access_token,
    );
    const [, secondTenantProfile] = await realmBrowser.json(
      "/api/v1/profile",
      undefined,
      realmC.tokens.access_token,
    );
    assert.equal(originalProfile.organizationId, org);
    assert.equal(originalProfile.application, "client-a");
    assert.equal(secondTenantProfile.organizationId, org2);
    assert.equal(secondTenantProfile.application, "client-c");
    assert.equal(secondTenantProfile.subject, realmUser);
    assert.deepEqual(secondTenantProfile.permissions, []);
    const returned = await login(realmBrowser, "client-a", "realm-member");
    assert.equal(returned.prompted, true);
    assert.equal(
      (await login(realmBrowser, "client-b", "realm-member")).prompted,
      false,
    );
    // Existing cookies from an upgrade without realm binding fail closed.
    const sessionId = realmBrowser.cookies.get("_session");
    assert.ok(sessionId);
    assert.equal(
      (
        await db.query(
          "DELETE FROM oidc_records WHERE model='ImbriaTenantSession' AND id=$1 RETURNING id",
          [sessionId],
        )
      ).length,
      1,
    );
    assert.equal((await silent("client-a")).get("error"), "login_required");
    assert.equal(
      (await login(realmBrowser, "client-a", "realm-member")).prompted,
      true,
    );
    // Portal sessions are not tenant product sessions.
    assert.equal(
      (await login(realmBrowser, "imbria-console", "realm-member")).prompted,
      true,
    );
    assert.equal((await silent("client-a")).get("error"), "login_required");
    assert.equal(
      (await login(realmBrowser, "client-a", "realm-member")).prompted,
      true,
    );
    const consoleBrowser = new Browser(),
      management = await login(consoleBrowser, "imbria-console");
    assert.equal(
      (
        await consoleBrowser.json(
          "/api/v1/profile",
          undefined,
          management.tokens.access_token,
        )
      )[0].status,
      403,
    );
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
      administrator = await login(adminBrowser, "imbria-console", "admin");
    const [adminList, allOrgs] = await adminBrowser.json(
      "/api/v1/organizations",
      undefined,
      administrator.tokens.access_token,
    );
    assert.equal(adminList.status, 200);
    assert.equal(allOrgs.length, 2);
    // Real SDK server methods use these same live principal/audience boundaries.
    const tenantSdk=createServerClient({origin:config.origin,token:()=>management.tokens.access_token});
    const operatorSdk=createServerClient({origin:config.origin,token:()=>administrator.tokens.access_token});
    assert.deepEqual((await tenantSdk.tenants.list()).map(x=>x.id),[org]);
    assert.ok((await tenantSdk.users.list(org)).some(x=>x.id===member));
    await assert.rejects(tenantSdk.users.list(org2),e=>e instanceof ImbriaError&&e.status===403);
    assert.ok((await operatorSdk.tenants.list()).some(x=>x.id===org2));
    assert.ok(Array.isArray(await operatorSdk.saas.plans()));
    assert.equal((await operatorSdk.saas.overview(org)).id,org);
    assert.ok(Array.isArray(await operatorSdk.users.invitations(org)));
    assert.ok(Array.isArray(await operatorSdk.audit.list(org)));
    assert.equal((await operatorSdk.notifications.providerStatus()).sms.liveVerified,false);

    // Revoking and re-granting membership must not resurrect a previous
    // tenant-bound browser authentication proof.
    const membershipPath =
      "/api/v1/organizations/" + org + "/users/" + realmUser;
    for (const enabled of [false, true]) {
      const r = await adminBrowser.request(membershipPath, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: config.origin,
          authorization: "Bearer " + administrator.tokens.access_token,
        },
        body: JSON.stringify({ enabled }),
      });
      assert.equal(r.status, 200, await r.text());
    }
    assert.equal((await silent("client-a")).get("error"), "login_required");
    assert.equal(
      (await login(realmBrowser, "client-a", "realm-member")).prompted,
      true,
    );
    // Separate Developer Portal is scoped only to enabled organization-admin membership.
    const developerBrowser = new Browser();
    const developer = await login(developerBrowser, "imbria-developer");
    const devToken = developer.tokens.access_token;
    const [devOrgs, devList] = await developerBrowser.json(
      "/api/v1/developer/organizations",
      undefined,
      devToken,
    );
    assert.equal(devOrgs.status, 200);
    assert.equal(devList.length, 1);
    assert.equal(devList[0].id, org);
    const [devCross] = await developerBrowser.json(
      "/api/v1/developer/organizations/" + org2 + "/api-keys",
      undefined,
      devToken,
    );
    assert.equal(devCross.status, 403);
    const [devControl] = await developerBrowser.json(
      "/api/v1/organizations",
      undefined,
      devToken,
    );
    assert.equal(devControl.status, 403);
    const devRoot = "/api/v1/developer/organizations/" + org;
    // Business-owned commercial catalog, separate from IAM subscription quota.
    const planRoot=devRoot+"/applications/client-a/product-plans";
    const snapshot={name:"ERP Basic",currency:"IRR",priceMinor:1500000,billingInterval:"monthly",
      modules:[{code:"accounting",name:"Accounting"},{code:"warehouse",name:"Warehouse"}],enabled:true};
    const [createPlan,createdPlan]=await developerBrowser.json(planRoot,{...snapshot,code:"erp-basic"},devToken);
    assert.equal(createPlan.status,201);
    assert.equal(createdPlan.price_minor,"1500000");
    assert.equal(createdPlan.version,1);
    const devSdk=createServerClient({origin:config.origin,token:()=>devToken});
    assert.ok((await devSdk.entitlements.catalog(org,"client-a")).some(x=>x.id===createdPlan.id));
    assert.equal((await devSdk.entitlements.history(org,"client-a",createdPlan.id))[0].version,1);
    assert.ok(Array.isArray(await devSdk.oauthClients.scopes(org,"client-a")));
    await assert.rejects(devSdk.entitlements.catalog(org2,"client-a"),e=>e.status===403);

    const catalogA = await allBrowser.json("/api/v1/product-plans",undefined,all.tokens.access_token);
    assert.equal(catalogA[0].status,200);
    assert.deepEqual(catalogA[1].map(x=>[x.code,x.version,x.price_minor]),[["erp-basic",1,"1500000"]]);
    const catalogB=await minimalBrowser.json("/api/v1/product-plans",undefined,minimal.tokens.access_token);
    assert.equal(catalogB[0].status,200);assert.deepEqual(catalogB[1],[]);
    const catalogC = await realmBrowser.json("/api/v1/product-plans?organizationId="+org+"&application=client-a",undefined,realmC.tokens.access_token);
    assert.equal(catalogC[0].status,200);assert.deepEqual(catalogC[1],[]);
    assert.equal((await developerBrowser.json("/api/v1/product-plans",undefined,devToken))[0].status,403);
    assert.equal((await developerBrowser.json("/api/v1/product-plans",undefined,administrator.tokens.access_token))[0].status,403);
    assert.equal((await developerBrowser.json(planRoot,{...snapshot,code:"erp-basic"},devToken))[0].status,409);
    for(const invalid of [{priceMinor:-1},{priceMinor:1.5},{priceMinor:Number.MAX_SAFE_INTEGER+1},{currency:"IRT"},{modules:[snapshot.modules[0],snapshot.modules[0]]},{organizationId:org2}]){
      assert.equal((await developerBrowser.json(planRoot,{...snapshot,...invalid,code:"bad-plan"},devToken))[0].status,400);
    }
    const [revisePlan,revision]=await developerBrowser.json(planRoot+"/"+createdPlan.id+"/revisions",{...snapshot,expectedVersion:1,priceMinor:1800000,enabled:false},devToken);
    assert.equal(revisePlan.status,201);assert.equal(revision.version,2);assert.equal(revision.enabled,false);
    assert.deepEqual((await allBrowser.json("/api/v1/product-plans",undefined,all.tokens.access_token))[1],[]);
    assert.equal((await developerBrowser.json(planRoot+"/"+createdPlan.id+"/revisions",{...snapshot,expectedVersion:1},devToken))[0].status,409);
    const [histResponse,history]=await developerBrowser.json(planRoot+"/"+createdPlan.id+"/history",undefined,devToken);
    assert.equal(histResponse.status,200);assert.deepEqual(history.map(v=>[v.version,v.price_minor,v.enabled]),[[2,"1800000",false],[1,"1500000",true]]);
    const [otherProductPlan,otherProductList]=await developerBrowser.json(devRoot+"/applications/client-b/product-plans",undefined,devToken);
    assert.equal(otherProductPlan.status,200);assert.deepEqual(otherProductList,[]);
    assert.equal((await developerBrowser.json(devRoot+"/applications/client-b/product-plans/"+createdPlan.id+"/history",undefined,devToken))[0].status,404);
    assert.equal((await developerBrowser.json(devRoot+"/applications/client-c/product-plans",undefined,devToken))[0].status,404);
    assert.equal((await developerBrowser.json("/api/v1/developer/organizations/"+org2+"/applications/client-c/product-plans",undefined,devToken))[0].status,403);
    assert.equal((await developerBrowser.json(planRoot,undefined,administrator.tokens.access_token))[0].status,403);
    const concurrent=await Promise.all([
      developerBrowser.json(planRoot+"/"+createdPlan.id+"/revisions",{...snapshot,expectedVersion:2,priceMinor:1900000},devToken),
      developerBrowser.json(planRoot+"/"+createdPlan.id+"/revisions",{...snapshot,expectedVersion:2,priceMinor:1950000},devToken)
    ]);
    assert.deepEqual(concurrent.map(([res])=>res.status).sort(),[201,409]);

    const [keyResult, key] = await developerBrowser.json(
      devRoot + "/api-keys",
      {
        label: "Service key",
        applicationId: "client-a",
        scopes: ["orders.read"],
        days: 30,
      },
      devToken,
    );
    assert.equal(keyResult.status, 201);
    assert.match(key.key, /^imbk_.+\.[A-Za-z0-9_-]{43}$/);
    const [, keys] = await developerBrowser.json(
      devRoot + "/api-keys",
      undefined,
      devToken,
    );
    assert.equal(keys.length, 1);
    assert.equal(keys[0].digest, undefined);
    assert.equal(keys[0].key, undefined);
    const apiKeyCheck = (raw, resource, permission) =>
      fetch(config.origin + "/api/v1/service/api-key/check", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "ApiKey " + raw,
        },
        body: JSON.stringify({ resource, permission }),
      });
    const keyAllowed = await apiKeyCheck(key.key, "client-a", "orders.read");
    assert.equal(keyAllowed.status, 201);
    assert.equal((await keyAllowed.json()).allowed, true);
    // Authority is tenant-scoped and live for previously-issued user tokens.
    const modePath = devRoot + "/authorization-mode";
    const originalMode = await developerBrowser.json(modePath, undefined, devToken);
    assert.deepEqual(originalMode[1], {mode:"centralized"});
    assert.equal((await developerBrowser.json("/api/v1/developer/organizations/" + org2 + "/authorization-mode", {mode:"identity_only",expectedMode:"centralized"},devToken))[0].status,403);
    assert.equal((await browser.json(modePath,{mode:"identity_only",expectedMode:"centralized"},all.tokens.access_token))[0].status,403);
    assert.equal((await developerBrowser.json(modePath,{mode:"invalid",expectedMode:"centralized"},devToken))[0].status,400);
    const changed = await developerBrowser.json(modePath,{mode:"identity_only",expectedMode:"centralized"},devToken);
    assert.equal(changed[0].status,201);
    assert.equal((await developerBrowser.json(modePath,{mode:"centralized",expectedMode:"centralized"},devToken))[0].status,409);
    const identityOnlyProfile = await productSdk.productContext(all.tokens.access_token, {subject:member,organizationId:org});
    assert.equal(identityOnlyProfile.authorizationMode,"identity_only");
    assert.equal(identityOnlyProfile.username,"member");
    assert.deepEqual(identityOnlyProfile.roles,[]);
    assert.deepEqual(identityOnlyProfile.permissions,[]);
    const identityCatalog=await allBrowser.json("/api/v1/product-plans",undefined,all.tokens.access_token);
    assert.equal(identityCatalog[0].status,200);
    assert.equal(identityCatalog[1][0].version,3);
    const check = await allBrowser.json("/api/v1/access/check",{permission:"orders.read"},all.tokens.access_token);
    assert.equal(check[0].status,201);
    assert.equal(check[1].allowed,false);
    assert.equal(check[1].authorizationMode,"identity_only");
    const [, otherMode] = await realmBrowser.json("/api/v1/profile",undefined,realmC.tokens.access_token);
    assert.equal(otherMode.authorizationMode,"centralized");
    // Machine resource permissions still require their separately approved key scopes.
    assert.equal((await (await apiKeyCheck(key.key,"client-a","orders.read")).json()).allowed,true);
    assert.equal((await developerBrowser.json(modePath,{mode:"centralized",expectedMode:"identity_only"},devToken))[0].status,201);
    const restoredProfile = await productSdk.productContext(all.tokens.access_token,{subject:member,organizationId:org});
    assert.equal(restoredProfile.authorizationMode,"centralized");
    assert.deepEqual(restoredProfile.permissions,["orders.read"]);
    {
    // A vendor plan and user ACL are separate policies. An ERP subscriber
    // has its own organization/client; no vendor directory or identity sharing.
    const subscriberOrg=randomUUID(), subscriberApp="erp-subscriber";
    await db.query("INSERT INTO organizations(id,slug,name) VALUES($1,'erp-subscriber','ERP subscriber')",[subscriberOrg]);
    await db.query("INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,true),($1,$3,false)",[subscriberOrg,member,other]);
    await db.query("INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES($1,$2,'ERP subscriber',$3,$4)",[
      subscriberApp,subscriberOrg,JSON.stringify([config.origin+"/"+subscriberApp+"/callback"]),JSON.stringify([config.origin])]);
    const subRole=randomUUID(),subOtherRole=randomUUID();
    await db.query("INSERT INTO roles(id,application_id,name) VALUES($1,$3,'operator'),($2,$3,'write-only')",[subRole,subOtherRole,subscriberApp]);
    for(const code of ["accounting.read","warehouse.read","accounting.write","unmapped.read"])
      await db.query("INSERT INTO permissions(application_id,code) VALUES($1,$2)",[subscriberApp,code]);
    for(const code of ["accounting.read","warehouse.read","unmapped.read"])
      await db.query("INSERT INTO role_permissions(role_id,application_id,code) VALUES($1,$2,$3)",[subRole,subscriberApp,code]);
    await db.query("INSERT INTO role_permissions(role_id,application_id,code) VALUES($1,$2,'accounting.write')",[subOtherRole,subscriberApp]);
    await db.query("INSERT INTO assignments(identity_id,role_id) VALUES($1,$2),($3,$4)",[member,subRole,other,subOtherRole]);
    const basicSnapshot={...snapshot,modules:[snapshot.modules[0]],enabled:true,name:"Accounting only"};
    const [narrowRes,narrow]=await developerBrowser.json(planRoot,{...basicSnapshot,code:"erp-accounting"},devToken);
    assert.equal(narrowRes.status,201);
    const subUserBrowser=new Browser(), subOtherBrowser=new Browser();
    const subUser=await login(subUserBrowser,subscriberApp,"member",pass,undefined,undefined,"openid profile");
    const subOther=await login(subOtherBrowser,subscriberApp,"other",pass,undefined,undefined,"openid profile");
    const subToken=subUser.tokens.access_token, subOtherToken=subOther.tokens.access_token;
    const subProfile=(token=subToken)=>subUserBrowser.json("/api/v1/profile",undefined,token);
    const decide=(permission,token=subToken)=>subUserBrowser.json("/api/v1/access/check",{permission},token);
    const moduleDecision=(module,token=subToken)=>subUserBrowser.json("/api/v1/access/plan/check",{module},token);
    const operatorRoot="/api/v1/entitlement-admin/organizations/"+subscriberOrg+"/applications/"+subscriberApp;
    const operatorToken=administrator.tokens.access_token;
    const operator=(suffix,body,token=operatorToken)=>adminBrowser.json(operatorRoot+suffix,body,token);
    const mapInput={catalogApplicationId:"client-a",expectedVersion:0,mappings:[
      {permission:"accounting.read",module:"accounting"},{permission:"accounting.write",module:"accounting"},
      {permission:"warehouse.read",module:"warehouse"}]};
    assert.equal((await subProfile())[1].planEntitlements.status,"not_required");
    assert.equal((await decide("warehouse.read"))[1].allowed,true);
    assert.equal((await operator("/policy",mapInput,devToken))[0].status,403);
    assert.equal((await operator("/policy",mapInput,subToken))[0].status,403);
    assert.equal((await adminBrowser.json("/api/v1/entitlement-admin/organizations/"+org+"/applications/"+subscriberApp+"/policy",mapInput,operatorToken))[0].status,404);
    assert.equal((await operator("/policy",{...mapInput,mappings:[{permission:"warehouse.read",module:"unknown"}]}))[0].status,400);
    assert.equal((await operator("/policy",mapInput))[0].status,201);
    assert.equal((await operator("/policy",mapInput))[0].status,409);
    assert.equal((await decide("warehouse.read"))[1].aclAllowed,true);
    assert.equal((await decide("warehouse.read"))[1].planAllowed,false);
    assert.deepEqual((await subProfile())[1].permissions,[]);
    const now=Date.now(), iso=offset=>new Date(now+offset).toISOString();
    const license={planId:narrow.id,planVersion:1,startsAt:iso(-60000),endsAt:iso(86400000),contractReference:"synthetic-contract"};
    assert.equal((await operator("/subscriptions",license,devToken))[0].status,403);
    assert.equal((await operator("/subscriptions",{...license,planVersion:2}))[0].status,409);
    assert.equal((await operator("/subscriptions",{...license,startsAt:iso(86400000),endsAt:iso(0)}))[0].status,400);
    const [expired,expiredGrant]=await operator("/subscriptions",{...license,startsAt:iso(-172800000),endsAt:iso(-86400000),contractReference:"synthetic-expired"});
    assert.equal(expired.status,201);assert.ok(expiredGrant.id);
    assert.equal((await subProfile())[1].planEntitlements.status,"inactive");
    const grants=await Promise.all([operator("/subscriptions",license),operator("/subscriptions",license)]);
    assert.deepEqual(grants.map(([x])=>x.status).sort(),[201,409]);
    const issued=grants.find(([x])=>x.status===201)[1];
    const [profResponse,prof]=await subProfile();
    assert.equal(profResponse.status,200);assert.deepEqual(prof.permissions,["accounting.read"]);
    assert.equal(prof.planEntitlements.subscription.id,issued.id);
    assert.deepEqual(prof.planEntitlements.modules,["accounting"]);
    const subSdk=new ImbriaClient({issuer:config.origin+"/oidc",clientId:subscriberApp});
    const sdkProfile=await subSdk.productContext(subToken,{subject:member,organizationId:subscriberOrg});
    assert.deepEqual(sdkProfile.permissions,["accounting.read"]);
    assert.equal(sdkProfile.planEntitlements.subscription.version,1);
    const samePlanOther=(await subProfile(subOtherToken))[1];
    assert.equal(samePlanOther.planEntitlements.subscription.id,issued.id);
    assert.deepEqual(samePlanOther.permissions,["accounting.write"]);
    assert.equal((await decide("accounting.read",subOtherToken))[1].aclAllowed,false);
    assert.equal((await decide("accounting.read",subOtherToken))[1].planAllowed,true);
    assert.equal((await decide("accounting.read",subOtherToken))[1].allowed,false);
    assert.equal((await decide("warehouse.read"))[1].aclAllowed,true);
    assert.equal((await decide("warehouse.read"))[1].allowed,false);
    assert.equal((await decide("unmapped.read"))[1].allowed,false);
    assert.equal((await decide("accounting.read"))[1].allowed,true);
    // Explicit user deny wins even when licensed.
    await db.query("INSERT INTO access_overrides(identity_id,application_id,code,allowed) VALUES($1,$2,'accounting.read',false)",[member,subscriberApp]);
    assert.equal((await decide("accounting.read"))[1].allowed,false);
    await db.query("DELETE FROM access_overrides WHERE identity_id=$1 AND application_id=$2 AND code='accounting.read'",[member,subscriberApp]);
    assert.equal((await decide("accounting.read"))[1].allowed,true);
    // Existing contracts stay pinned to the original immutable version
    // even if the vendor publishes a bigger or disabled new plan.
    const [newOffer]=await developerBrowser.json(planRoot+"/"+narrow.id+"/revisions",{...snapshot,expectedVersion:1,enabled:false},devToken);
    assert.equal(newOffer.status,201);
    assert.equal((await subProfile())[1].planEntitlements.subscription.version,1);
    assert.equal((await decide("warehouse.read"))[1].allowed,false);
    assert.equal((await operator("/subscriptions",{...license,startsAt:iso(86400000),endsAt:iso(172800000)}))[0].status,409);
    const subMode="/api/v1/developer/organizations/"+subscriberOrg+"/authorization-mode";
    assert.equal((await developerBrowser.json(subMode,{mode:"identity_only",expectedMode:"centralized"},devToken))[0].status,201);
    assert.deepEqual((await subProfile())[1].permissions,[]);
    assert.equal((await decide("accounting.read"))[1].aclAllowed,null);
    assert.equal((await decide("accounting.read"))[1].allowed,false);
    assert.equal((await moduleDecision("accounting"))[1].planAllowed,true);
    assert.equal((await moduleDecision("warehouse"))[1].planAllowed,false);
    assert.equal((await developerBrowser.json(subMode,{mode:"centralized",expectedMode:"identity_only"},devToken))[0].status,201);
    assert.equal((await operator("/subscriptions/"+issued.id+"/revoke",{},devToken))[0].status,403);
    assert.equal((await operator("/subscriptions/"+issued.id+"/revoke",{}))[0].status,201);
    assert.equal((await decide("accounting.read"))[1].allowed,false);
    assert.equal((await subProfile(subOtherToken))[1].planEntitlements.status,"inactive");
    assert.equal((await subSdk.productContext(subToken,{subject:member,organizationId:subscriberOrg})).planEntitlements.status,"inactive");
    assert.equal((await allBrowser.json("/api/v1/profile",undefined,all.tokens.access_token))[1].planEntitlements.status,"not_required");
    assert.equal((await operator("",undefined))[1].subscriptions.length,2);
    // Real OAuth client credentials, explicit operator binding and a zero-charge
    // delivery. Billing keeps the financial record; IAM grants only the mapped contract.
    const [freeRes,freePlan]=await developerBrowser.json(planRoot,{...basicSnapshot,priceMinor:0,code:"erp-free"},devToken);
    assert.equal(freeRes.status,201);
    const billingResource="billing-fulfillment-resource",billingClient="billing-fulfillment-job",otherClient="billing-unbound-job";
    const {createClientSecret}=await import("../dist/protocol/client-policy.js");
    const resourceSecret=createClientSecret(billingResource);
    await db.query(`INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext)
      VALUES($1,$2,'Billing resource','[]','[]','confidential',$3)`,[billingResource,org,resourceSecret.ciphertext]);
    await db.query("INSERT INTO permissions(application_id,code) VALUES($1,'entitlement.fulfill')",[billingResource]);
    const secrets=new Map();
    for(const id of [billingClient,otherClient]){
      const credential=createClientSecret(id);secrets.set(id,credential.secret);
      await db.query(`INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext,machine_target_id,machine_scopes,platform_managed)
        VALUES($1,$2,$1,'[]','[]','machine',$3,$4,'["entitlement.fulfill"]',true)`,[id,org,credential.ciphertext,billingResource]);
    }
    async function billingToken(id){
      const response=await fetch(config.origin+"/oidc/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",authorization:"Basic "+Buffer.from(id+":"+secrets.get(id)).toString("base64")},body:new URLSearchParams({grant_type:"client_credentials",resource:"urn:imbria:api:"+billingResource,scope:"entitlement.fulfill"})});
      const token=await response.json();assert.equal(response.status,200,JSON.stringify(token));return token.access_token;
    }
    const machineEndpoint="/api/v1/organizations/"+org+"/machine-clients";
    const machineBody={id:"billing-protected-test",name:"Billing protected",targetId:billingResource,scopes:["entitlement.fulfill"]};
    assert.equal((await consoleBrowser.json(machineEndpoint,machineBody,management.tokens.access_token))[0].status,403);
    const [trustedResponse,trusted]=await adminBrowser.json(machineEndpoint,machineBody,operatorToken);
    assert.equal(trustedResponse.status,201);assert.ok(trusted.clientSecret);
    assert.equal((await db.query("SELECT platform_managed FROM applications WHERE id=$1",[trusted.id]))[0].platform_managed,true);
    const rotatePath="/api/v1/organizations/"+org+"/applications/"+billingClient+"/rotate-secret";
    assert.equal((await consoleBrowser.json(rotatePath,{},management.tokens.access_token))[0].status,403);
    assert.equal((await developerBrowser.json(devRoot+"/applications/"+billingClient+"/rotate-secret",{},devToken))[0].status,404);
    await db.query("INSERT INTO permissions(application_id,code) VALUES($1,'enterprise.deprovision')",[billingResource]);
    const deprovisionMachine={id:"enterprise-protected-test",name:"Enterprise deprovision",targetId:billingResource,scopes:["enterprise.deprovision"]};
    assert.equal((await consoleBrowser.json(machineEndpoint,deprovisionMachine,management.tokens.access_token))[0].status,403);
    assert.equal((await adminBrowser.json(machineEndpoint,{...deprovisionMachine,scopes:["enterprise.deprovision","entitlement.fulfill"]},operatorToken))[0].status,400);
    const [deprovisionCreated,deprovisionCredential]=await adminBrowser.json(machineEndpoint,deprovisionMachine,operatorToken);
    assert.equal(deprovisionCreated.status,201);assert.ok(deprovisionCredential.clientSecret);
    assert.equal((await db.query("SELECT platform_managed FROM applications WHERE id=$1",[deprovisionMachine.id]))[0].platform_managed,true);
    assert.equal((await consoleBrowser.json("/api/v1/organizations/"+org+"/applications/"+deprovisionMachine.id+"/rotate-secret",{},management.tokens.access_token))[0].status,403);
    assert.equal((await developerBrowser.json(devRoot+"/applications/"+deprovisionMachine.id+"/rotate-secret",{},devToken))[0].status,404);

    const billingPlanId=randomUUID();
    const bind={billingOrganizationId:org,billingResource,billingClientId:billingClient,billingPlanId,planId:freePlan.id,planVersion:1,periodDays:1};
    assert.equal((await operator("/billing-bindings",bind,devToken))[0].status,403);
    assert.equal((await operator("/billing-bindings",{...bind,billingOrganizationId:org2}))[0].status,409);
    await db.query("UPDATE applications SET platform_managed=false WHERE id=$1",[otherClient]);
    assert.equal((await operator("/billing-bindings",{...bind,billingClientId:otherClient}))[0].status,409);
    await db.query("UPDATE applications SET platform_managed=true WHERE id=$1",[otherClient]);
    assert.equal((await operator("/billing-bindings",{...bind,planId:narrow.id,planVersion:1}))[0].status,409);
    assert.equal((await operator("/billing-bindings",{...bind,planId:createdPlan.id,planVersion:3}))[0].status,409); // active but paid
    const [bindingResponse,binding]=await operator("/billing-bindings",bind);assert.equal(bindingResponse.status,201);
    assert.equal((await operator("/billing-bindings",bind))[0].status,409);
    const bt=await billingToken(billingClient),unbound=await billingToken(otherClient);
    const post=(payload,token=bt,resource=billingResource)=>fetch(config.origin+"/api/v1/billing-fulfillment",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token,"x-imbria-resource":resource},body:JSON.stringify(payload)});
    const period=86400000;
    const freeEvent={subscriptionId:randomUUID(),billingPlanId,customerRef:`buyer:${subscriberOrg}:${subscriberApp}`,startsAt:iso(-60000),endsAt:iso(period-60000),amount:"0",currency:"IRR"};
    assert.equal((await post(freeEvent,subToken)).status,401);
    assert.equal((await post(freeEvent,bt,"wrong-resource")).status,403);
    assert.equal((await post(freeEvent,unbound)).status,404);
    assert.equal((await post({...freeEvent,customerRef:`buyer:${org}:client-a`})).status,404);
    assert.equal((await post({...freeEvent,billingPlanId:randomUUID()})).status,404);
    assert.equal((await post({...freeEvent,amount:"1"})).status,400);
    assert.equal((await post({...freeEvent,paymentVerified:true})).status,400);
    assert.equal((await post({...freeEvent,currency:"USD"})).status,409);
    assert.equal((await post({...freeEvent,endsAt:iso(period*2)})).status,409);
    const historical={...freeEvent,subscriptionId:randomUUID(),startsAt:iso(-period*5),endsAt:iso(-period*4)};
    assert.equal((await post(historical)).status,201);
    assert.equal((await subProfile())[1].planEntitlements.status,"inactive");
    const concurrent=await Promise.all([post(freeEvent),post(freeEvent)]);
    assert.deepEqual(concurrent.map(r=>r.status),[201,201]);
    const results=await Promise.all(concurrent.map(r=>r.json()));assert.equal(results[0].id,results[1].id);
    assert.equal((await post({...freeEvent,subscriptionId:randomUUID()})).status,409);
    assert.equal((await post({...freeEvent,startsAt:iso(-50000),endsAt:iso(period-50000)})).status,409);
    assert.equal((await decide("accounting.read"))[1].allowed,true);
    assert.equal((await decide("warehouse.read"))[1].allowed,false);
    assert.equal((await decide("accounting.read",subOtherToken))[1].allowed,false);
    const renewal={...freeEvent,subscriptionId:randomUUID(),startsAt:freeEvent.endsAt,endsAt:iso(2*period-60000)};
    assert.equal((await post(renewal)).status,201);
    assert.equal((await operator("/subscriptions/"+results[0].id+"/revoke",{}))[0].status,201);
    assert.equal((await post(freeEvent)).status,201); // lost ACK after revoke is not a new grant
    assert.equal((await subProfile())[1].planEntitlements.status,"inactive");
    const revised=await developerBrowser.json(planRoot+"/"+freePlan.id+"/revisions",{...basicSnapshot,priceMinor:100,expectedVersion:1},devToken);
    assert.equal(revised[0].status,201);
    assert.equal((await post({...renewal,subscriptionId:randomUUID(),startsAt:renewal.endsAt,endsAt:iso(3*period-60000)})).status,409); // old mapping cannot activate a new grant
    assert.equal((await post(renewal)).status,201); // historical ACK stays idempotent
    assert.equal((await operator("/billing-bindings/"+binding.id+"/disable",{}))[0].status,201);
    assert.equal((await post({...renewal,subscriptionId:randomUUID(),startsAt:renewal.endsAt,endsAt:iso(3*period-60000)})).status,409);
    assert.equal((await post(renewal)).status,201);
    const [detailsResponse,billingDetails]=await operator("",undefined);assert.equal(detailsResponse.status,200);
    assert.equal(billingDetails.billingBindings[0].fulfilled_count,3);
    assert.ok(billingDetails.billingBindings[0].disabled_at);
    await db.query("UPDATE applications SET enabled=false WHERE id=$1",[billingClient]);
    assert.equal((await post(renewal)).status,401);
    console.log("Billing: live machine and product-bound contract, replay/renewal/expiry, independent ACL, paid denial passed");

    }
    const keyDenied = await apiKeyCheck(key.key, "client-a", "orders.write");
    assert.equal((await keyDenied.json()).allowed, false);
    assert.equal(
      (await apiKeyCheck(key.key, "client-b", "orders.read")).status,
      403,
    );
    const [, usedKeys] = await developerBrowser.json(
      devRoot + "/api-keys",
      undefined,
      devToken,
    );
    assert.equal(usedKeys[0].use_count, "2");
    const [rotateKey, replacementKey] = await developerBrowser.json(
      devRoot + "/api-keys/" + key.id + "/rotate",
      { days: 30 },
      devToken,
    );
    assert.equal(rotateKey.status, 201);
    assert.notEqual(replacementKey.key, key.key);
    assert.equal(
      (await apiKeyCheck(key.key, "client-a", "orders.read")).status,
      401,
    );
    const [keyRevoked] = await developerBrowser.json(
      devRoot + "/api-keys/" + replacementKey.id + "/revoke",
      {},
      devToken,
    );
    assert.equal(keyRevoked.status, 201);
    assert.equal(
      (await apiKeyCheck(replacementKey.key, "client-a", "orders.read")).status,
      401,
    );
    const [clientCreated, devClient] = await developerBrowser.json(
      devRoot + "/applications",
      {
        id: "developer-client",
        name: "Developer client",
        authType: "confidential",
        redirectUris: [config.origin + "/developer-client/callback"],
      },
      devToken,
    );
    assert.equal(clientCreated.status, 201);
    assert.ok(devClient.clientSecret);
    // Groups and explicit deny override evaluated on every permission request.
    const oauthToken = (await login(new Browser(), "client-a")).tokens
      .access_token;
    const [newRole, newRoleData] = await consoleBrowser.json(
      "/api/v1/organizations/" + org + "/applications/client-a/roles",
      { name: "Group writer", permissions: ["orders.write"] },
      management.tokens.access_token,
    );
    assert.equal(newRole.status, 201);
    const [groupResult, group] = await consoleBrowser.json(
      "/api/v1/organizations/" + org + "/groups",
      { name: "Operations" },
      management.tokens.access_token,
    );
    assert.equal(groupResult.status, 201);
    assert.ok((await tenantSdk.groups.list(org)).some(x=>x.id===group.id));
    await assert.rejects(tenantSdk.groups.list(org2),e=>e.status===403);
    const groupPath = "/api/v1/organizations/" + org + "/groups/" + group.id;
    assert.equal(
      (
        await consoleBrowser.json(
          groupPath + "/members",
          { identityId: member, enabled: true },
          management.tokens.access_token,
        )
      )[0].status,
      201,
    );
    assert.equal(
      (
        await consoleBrowser.json(
          groupPath + "/roles",
          { roleId: newRoleData.id, enabled: true },
          management.tokens.access_token,
        )
      )[0].status,
      201,
    );
    const [, effective] = await browser.json(
      "/api/v1/access/me",
      undefined,
      oauthToken,
    );
    assert.deepEqual(effective.permissions, ["orders.read", "orders.write"]);
    assert.deepEqual(
      effective.roles.map((r) => r.name),
      ["Group writer", "reader"],
    );
    const overrides =
      "/api/v1/organizations/" +
      org +
      "/applications/client-a/permission-overrides";
    assert.equal(
      (
        await consoleBrowser.json(
          overrides,
          { identityId: member, code: "orders.write", decision: false },
          management.tokens.access_token,
        )
      )[0].status,
      201,
    );
    const [, deniedOverride] = await browser.json(
      "/api/v1/access/me",
      undefined,
      oauthToken,
    );
    assert.deepEqual(deniedOverride.permissions, ["orders.read"]);
    assert.deepEqual(
      deniedOverride.roles.map((r) => r.name),
      ["Group writer", "reader"],
    );
    assert.equal(
      (
        await consoleBrowser.json(
          overrides,
          { identityId: member, code: "orders.write", decision: null },
          management.tokens.access_token,
        )
      )[0].status,
      201,
    );
    const [, restored] = await browser.json(
      "/api/v1/access/me",
      undefined,
      oauthToken,
    );
    assert.ok(restored.permissions.includes("orders.write"));
    assert.equal(
      (
        await consoleBrowser.json(
          groupPath + "/roles",
          { roleId: newRoleData.id, enabled: false },
          management.tokens.access_token,
        )
      )[0].status,
      201,
    );
    const [, removed] = await browser.json(
      "/api/v1/access/me",
      undefined,
      oauthToken,
    );
    assert.deepEqual(removed.permissions, ["orders.read"]);
    assert.deepEqual(removed.roles, [{ id: role, name: "reader" }]);

    // OAuth confidential client and machine-to-machine flow. Secrets are returned
    // only on creation/rotation; resource and scopes cannot be widened by callers.
    const appPath = "/api/v1/organizations/" + org + "/applications";
    const [confidentialResult, confidential] = await adminBrowser.json(
      appPath,
      {
        id: "api-target",
        name: "API Target",
        authType: "confidential",
        redirectUris: [config.origin + "/api-target/callback"],
        logoutUris: [config.origin + "/api-target"],
      },
      administrator.tokens.access_token,
    );
    assert.equal(confidentialResult.status, 201);
    assert.match(confidential.clientSecret, /^[A-Za-z0-9_-]{43}$/);
    const [otherResult, otherClient] = await adminBrowser.json(
      appPath,
      {
        id: "api-unrelated",
        name: "Unrelated",
        authType: "confidential",
        redirectUris: [config.origin + "/api-unrelated/callback"],
      },
      administrator.tokens.access_token,
    );
    assert.equal(otherResult.status, 201);
    const [roleCreated] = await adminBrowser.json(
      appPath + "/api-target/roles",
      { name: "API reader", permissions: ["orders.read", "orders.write"] },
      administrator.tokens.access_token,
    );
    assert.equal(roleCreated.status, 201);
    const [machineResponse, machine] = await adminBrowser.json(
      "/api/v1/organizations/" + org + "/machine-clients",
      {
        id: "machine-job",
        name: "Integration Job",
        targetId: "api-target",
        scopes: ["orders.read"],
      },
      administrator.tokens.access_token,
    );
    assert.equal(machineResponse.status, 201);
    assert.equal(machine.audience, "urn:imbria:api:api-target");
    const [, listedApps] = await adminBrowser.json(
      appPath,
      undefined,
      administrator.tokens.access_token,
    );
    assert.equal(
      listedApps.some(
        (a) =>
          a.client_secret_ciphertext !== undefined ||
          a.clientSecret !== undefined,
      ),
      false,
    );
    const secretHeaders = (id, secret) => ({
      "content-type": "application/x-www-form-urlencoded",
      Authorization:
        "Basic " + Buffer.from(id + ":" + secret).toString("base64"),
    });
    const machineRequest = (scope, resource, secret = machine.clientSecret) =>
      fetch(config.origin + "/oidc/token", {
        method: "POST",
        headers: secretHeaders(machine.id, secret),
        body: new URLSearchParams({
          grant_type: "client_credentials",
          scope,
          ...(resource ? { resource } : {}),
        }),
      });
    assert.notEqual(
      (await machineRequest("orders.read", "urn:imbria:api:api-unrelated"))
        .status,
      200,
    );
    assert.notEqual(
      (await machineRequest("orders.write", machine.audience)).status,
      200,
    );
    assert.notEqual(
      (await machineRequest("orders.read", undefined)).status,
      200,
    );
    const machineTokenResponse = await machineRequest(
      "orders.read",
      machine.audience,
    );
    const machineToken = await machineTokenResponse.json();
    assert.equal(
      machineTokenResponse.status,
      200,
      JSON.stringify(machineToken),
    );
    assert.ok(machineToken.access_token);
    assert.ok(machineToken.expires_in <= 180);
    const introspect = (id, secret, token) =>
      fetch(config.origin + "/oidc/token/introspection", {
        method: "POST",
        headers: secretHeaders(id, secret),
        body: new URLSearchParams({ token }),
      }).then((r) => r.json());
    const introspected = await introspect(
      confidential.id,
      confidential.clientSecret,
      machineToken.access_token,
    );
    assert.equal(introspected.active, true, JSON.stringify(introspected));
    assert.equal(introspected.aud, machine.audience);
    const unrelated = await introspect(
      otherClient.id,
      otherClient.clientSecret,
      machineToken.access_token,
    );
    assert.equal(unrelated.active, false);
    const sdkMachine = new ImbriaClient({
      issuer: config.origin + "/oidc",
      clientId: machine.id,
      clientSecret: machine.clientSecret,
    });
    const sdkTarget = new ImbriaClient({
      issuer: config.origin + "/oidc",
      clientId: confidential.id,
      clientSecret: confidential.clientSecret,
    });
    const sdkToken = await sdkMachine.clientCredentials(machine.audience, [
      "orders.read",
    ]);
    assert.equal(
      (await sdkTarget.introspect(sdkToken.access_token, machine.audience))
        .active,
      true,
    );
    assert.equal(
      (
        await sdkTarget.introspect(
          sdkToken.access_token,
          "urn:imbria:api:api-unrelated",
        )
      ).active,
      false,
    );
    await sdkMachine.revoke(sdkToken.access_token);
    assert.equal(
      (await sdkTarget.introspect(sdkToken.access_token, machine.audience))
        .active,
      false,
    );

    const [machineCheck, checked] = await browser.json(
      "/api/v1/service/check",
      { resource: "api-target", permission: "orders.read" },
      machineToken.access_token,
    );
    assert.equal(machineCheck.status, 201);
    assert.equal(checked.allowed, true);
    const [wrongScope, wrongDecision] = await browser.json(
      "/api/v1/service/check",
      { resource: "api-target", permission: "orders.write" },
      machineToken.access_token,
    );
    assert.equal(wrongScope.status, 201);
    assert.equal(wrongDecision.allowed, false);
    const [wrongResource] = await browser.json(
      "/api/v1/service/check",
      { resource: "api-unrelated", permission: "orders.read" },
      machineToken.access_token,
    );
    assert.equal(wrongResource.status, 403);
    const [humanDenied] = await browser.json(
      "/api/v1/access/me",
      undefined,
      machineToken.access_token,
    );
    assert.equal(humanDenied.status, 401);
    assert.equal(
      (
        await browser.json(
          "/api/v1/profile",
          undefined,
          machineToken.access_token,
        )
      )[0].status,
      401,
    );
    const confidentialLogin = await login(
      new Browser(),
      "api-target",
      "member",
      pass,
      undefined,
      confidential.clientSecret,
    );
    assert.ok(confidentialLogin.tokens.access_token);
    const userIntrospected = await introspect(
      confidential.id,
      confidential.clientSecret,
      confidentialLogin.tokens.access_token,
    );
    assert.equal(userIntrospected.active, true);
    const [rotate, rotated] = await adminBrowser.json(
      appPath + "/machine-job/rotate-secret",
      {},
      administrator.tokens.access_token,
    );
    assert.equal(rotate.status, 201);
    assert.notEqual(rotated.clientSecret, machine.clientSecret);
    assert.notEqual(
      (await machineRequest("orders.read", machine.audience)).status,
      200,
    );
    const expired = await introspect(
      confidential.id,
      confidential.clientSecret,
      machineToken.access_token,
    );
    assert.equal(expired.active, false);
    assert.equal(
      (
        await machineRequest(
          "orders.read",
          machine.audience,
          rotated.clientSecret,
        )
      ).status,
      200,
    );

    const [providerDenied] = await consoleBrowser.json(
      "/api/v1/providers/status",
      undefined,
      management.tokens.access_token,
    );
    assert.equal(providerDenied.status, 403);
    const [providerResult, providerState] = await adminBrowser.json(
      "/api/v1/providers/status",
      undefined,
      administrator.tokens.access_token,
    );
    assert.equal(providerResult.status, 200);
    assert.equal(providerState.email.mode, "sandbox");
    assert.equal(providerState.google.liveVerified, false);
    const { AccountEmailWorker, SmtpAccountTransport, smtpOptions } =
      await import("../dist/notification/email.js");
    const previousMode = config.emailMode;
    config.emailMode = "smtp";
    const fakeMail = "delivery@example.test";
    try {
      const [enqueue] = await adminBrowser.json(
        "/api/v1/organizations/" + org + "/invitations",
        { email: fakeMail },
        administrator.tokens.access_token,
      );
      assert.equal(enqueue.status, 201);
      let smtpCalls = 0;
      const emailWorker = new AccountEmailWorker(db, {
        send: async (recipient, kind, link, id) => {
          smtpCalls++;
          assert.equal(recipient, fakeMail);
          assert.equal(kind, "invite");
          assert.equal(new URL(link).origin, config.origin);
          assert.match(new URL(link).hash, /^#[A-Za-z0-9_-]{43}$/);
          return "unknown";
        },
      });
      await Promise.all([
        emailWorker.processOne(),
        emailWorker.processOne(),
        emailWorker.processOne(),
      ]);
      assert.equal(smtpCalls, 1);
      const [row] = await db.query(
        "SELECT state,ciphertext FROM account_notices WHERE recipient=$1",
        [fakeMail],
      );
      assert.equal(row.state, "unknown");
      assert.equal(row.ciphertext, null);
      assert.equal(await emailWorker.processOne(), false);
      const [secondEnqueue] = await adminBrowser.json(
        "/api/v1/organizations/" + org + "/invitations",
        { email: "definitive-reject@example.test" },
        administrator.tokens.access_token,
      );
      assert.equal(secondEnqueue.status, 201);
      const failedWorker = new AccountEmailWorker(db, {
        send: async () => "failed",
      });
      assert.equal(await failedWorker.processOne(), true);
      const [failed] = await db.query(
        "SELECT n.state,n.ciphertext,a.used_at FROM account_notices n JOIN account_actions a ON a.id=n.action_id WHERE n.recipient=$1",
        ["definitive-reject@example.test"],
      );
      assert.equal(failed.state, "failed");
      assert.equal(failed.ciphertext, null);
      assert.ok(failed.used_at);
      // No network SMTP operation. Verify generated options and MIME message using an injected mailer.
      const env = {
        SMTP_HOST: "smtp.example.test",
        SMTP_PORT: "587",
        SMTP_USER: "test",
        SMTP_PASSWORD: "synthetic",
        SMTP_FROM: "iam@example.test",
      };
      Object.assign(process.env, env);
      assert.equal(smtpOptions().requireTLS, true);
      assert.equal(smtpOptions().tls.rejectUnauthorized, true);
      process.env.SMTP_PORT = "465";
      assert.equal(smtpOptions().secure, true);
      let sent;
      const transport = new SmtpAccountTransport({
        sendMail: async (opts) => {
          sent = opts;
          return { accepted: [fakeMail], rejected: [] };
        },
      });
      const syntheticLink = config.origin + "/account/invite#synthetic";
      assert.equal(
        await transport.send(fakeMail, "invite", syntheticLink, randomUUID()),
        "sent",
      );
      assert.equal(sent.to, fakeMail);
      assert.ok(sent.text.includes(syntheticLink));
      assert.equal(sent.disableFileAccess, true);
      assert.equal(sent.disableUrlAccess, true);
      assert.equal(
        await transport.send(
          fakeMail,
          "invite",
          "https://evil.example/account/invite#bad",
          randomUUID(),
        ),
        "failed",
      );
      for (const key of Object.keys(env)) delete process.env[key];
    } finally {
      config.emailMode = previousMode;
    }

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

    // Lifecycle: only approved organization administrators may invite; raw links
    // are confined to the isolated platform administrator email inbox.
    const inviteEmail = "invited@example.test",
      newPass = randomBytes(20).toString("base64url");
    const [noInvite] = await consoleBrowser.json(
      "/api/v1/organizations/" + org2 + "/invitations",
      { email: inviteEmail },
      management.tokens.access_token,
    );
    assert.equal(noInvite.status, 403);
    const [invite, inv] = await consoleBrowser.json(
      "/api/v1/organizations/" + org + "/invitations",
      { email: inviteEmail },
      management.tokens.access_token,
    );
    assert.equal(invite.status, 201);
    assert.equal(inv.token, undefined);
    const [mailDenied] = await consoleBrowser.json(
      "/api/v1/sandbox/account-messages",
      undefined,
      management.tokens.access_token,
    );
    assert.equal(mailDenied.status, 403);
    const [mailResponse, mails] = await adminBrowser.json(
      "/api/v1/sandbox/account-messages",
      undefined,
      administrator.tokens.access_token,
    );
    assert.equal(mailResponse.status, 200);
    const link = mails.find(
      (m) => m.recipient === inviteEmail && m.kind === "invite",
    ).link;
    const invitationToken = new URL(link).hash.slice(1);
    const invitedBrowser = new Browser();
    const [accepted] = await invitedBrowser.json(
      "/api/v1/account/invite/accept",
      { token: invitationToken, name: "Invited User", password: newPass },
    );
    assert.equal(accepted.status, 201);
    const [replayInvite] = await invitedBrowser.json(
      "/api/v1/account/invite/accept",
      { token: invitationToken, name: "Replay", password: newPass },
    );
    assert.equal(replayInvite.status, 400);
    const invited = await login(
      invitedBrowser,
      "imbria-account",
      inviteEmail,
      newPass,
    );
    const accountToken = invited.tokens.access_token;
    const [enroll, enrollment] = await invitedBrowser.json(
      "/api/v1/account/mfa/enroll",
      { password: newPass },
      accountToken,
    );
    assert.equal(enroll.status, 201);
    const totp = new OTPAuth.TOTP({
      secret: OTPAuth.Secret.fromBase32(enrollment.secret),
      period: 30,
      digits: 6,
      algorithm: "SHA1",
    });
    const [confirm, confirmed] = await invitedBrowser.json(
      "/api/v1/account/mfa/confirm",
      { code: totp.generate() },
      accountToken,
    );
    assert.equal(confirm.status, 201);
    assert.equal(confirmed.recoveryCodes.length, 10);
    const [revokedEnrollment] = await invitedBrowser.json(
      "/api/v1/account/mfa",
      undefined,
      accountToken,
    );
    assert.equal(revokedEnrollment.status, 401);
    const mfaBrowser = new Browser();
    const mfaLogin = await login(
      mfaBrowser,
      "imbria-account",
      inviteEmail,
      newPass,
      confirmed.recoveryCodes[0],
    );
    const [mfaStatus, mfaBody] = await mfaBrowser.json(
      "/api/v1/account/mfa",
      undefined,
      mfaLogin.tokens.access_token,
    );
    assert.equal(mfaStatus.status, 200);
    assert.equal(mfaBody.enabled, true);
    assert.equal(mfaBody.recoveryCodesRemaining, 9);
    // Password reset is generic for existing and unknown email; MFA survives reset.
    const [unknown, unknownBody] = await mfaBrowser.json(
      "/api/v1/account/password/reset/request",
      { email: "missing@example.test" },
    );
    const [known, knownBody] = await mfaBrowser.json(
      "/api/v1/account/password/reset/request",
      { email: inviteEmail },
    );
    assert.equal(unknown.status, 201);
    assert.deepEqual(unknownBody, knownBody);
    const [, resetMails] = await adminBrowser.json(
      "/api/v1/sandbox/account-messages",
      undefined,
      administrator.tokens.access_token,
    );
    const resetToken = new URL(
      resetMails.find((m) => m.recipient === inviteEmail && m.kind === "reset")
        .link,
    ).hash.slice(1);
    const replacement = randomBytes(20).toString("base64url");
    const [reset] = await mfaBrowser.json(
      "/api/v1/account/password/reset/complete",
      { token: resetToken, password: replacement },
    );
    assert.equal(reset.status, 201);
    const [resetReplay] = await mfaBrowser.json(
      "/api/v1/account/password/reset/complete",
      { token: resetToken, password: newPass },
    );
    assert.equal(resetReplay.status, 400);
    const [invalidated] = await mfaBrowser.json(
      "/api/v1/account/mfa",
      undefined,
      mfaLogin.tokens.access_token,
    );
    assert.equal(invalidated.status, 401);
    const relogin = await login(
      new Browser(),
      "imbria-account",
      inviteEmail,
      replacement,
      confirmed.recoveryCodes[1],
    );
    const [afterReset, afterMfa] = await mfaBrowser.json(
      "/api/v1/account/mfa",
      undefined,
      relogin.tokens.access_token,
    );
    assert.equal(afterReset.status, 200);
    assert.equal(afterMfa.enabled, true);
    const [recoveryReplay] = await mfaBrowser.json(
      "/api/v1/account/mfa/disable",
      { password: replacement, code: confirmed.recoveryCodes[1] },
      relogin.tokens.access_token,
    );
    assert.equal(recoveryReplay.status, 401);
    const [disable] = await mfaBrowser.json(
      "/api/v1/account/mfa/disable",
      { password: replacement, code: confirmed.recoveryCodes[2] },
      relogin.tokens.access_token,
    );
    assert.equal(disable.status, 201);
    const plainLogin = await login(
      new Browser(),
      "imbria-account",
      inviteEmail,
      replacement,
    );
    assert.ok(plainLogin.tokens.access_token);
    // Provider validation is mocked, never a real CAPTCHA or network transaction.
    const { CaptchaService } = await import("../dist/security/captcha.js");
    const captcha = app.get(CaptchaService);
    config.captchaMode = "turnstile";
    process.env.TURNSTILE_SECRET_KEY = "test-only";
    try {
      const fake = async () =>
        new Response(
          JSON.stringify({
            success: true,
            hostname: "127.0.0.1",
            action: "iam_login",
          }),
          { status: 200 },
        );
      const wrong = async () =>
        new Response(
          JSON.stringify({
            success: true,
            hostname: "evil.example",
            action: "iam_login",
          }),
          { status: 200 },
        );
      await assert.rejects(
        captcha.verify(undefined, config.origin, "iam_login", fake),
      );
      await assert.rejects(
        captcha.verify("wrong-host", config.origin, "iam_login", wrong),
      );
      await captcha.verify(
        "synthetic-one-use",
        config.origin,
        "iam_login",
        fake,
      );
      await assert.rejects(
        captcha.verify("synthetic-one-use", config.origin, "iam_login", fake),
      );
      await assert.rejects(
        captcha.verify("wrong-action", config.origin, "iam_recover", fake),
      );
    } finally {
      config.captchaMode = "disabled";
      delete process.env.TURNSTILE_SECRET_KEY;
    }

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
    // Dedicated inbox client is independent from platform and tenant sessions.
    const inboxBrowser = new Browser();
    const inbox = await login(inboxBrowser, "imbria-sandbox-inbox", "admin", pass, undefined, undefined, "openid");
    assert.equal(inbox.tokens.refresh_token, undefined);
    const inboxPath = "/api/v1/sandbox/inbox/messages";
    assert.equal((await inboxBrowser.json(inboxPath, undefined, administrator.tokens.access_token))[0].status, 403);
    for (const token of [management.tokens.access_token, a.tokens.access_token]) {
      assert.ok([401,403].includes((await inboxBrowser.json(inboxPath, undefined, token))[0].status));
    }
    const [inboxList, inboxRows] = await inboxBrowser.json(inboxPath, undefined, inbox.tokens.access_token);
    assert.equal(inboxList.status, 200);
    assert.equal(inboxRows.length, 1);
    assert.equal(inboxRows[0].id, msgs[0].id);
    assert.equal(inboxRows[0].code, undefined);
    assert.equal(inboxRows[0].ciphertext, undefined);
    assert.equal((await inboxBrowser.json("/api/v1/sessions", undefined, inbox.tokens.access_token))[0].status, 403);
    const revealPath = inboxPath + "/" + inboxRows[0].id + "/reveal";
    const [revealed, revealedBody] = await inboxBrowser.json(revealPath, {}, inbox.tokens.access_token);
    assert.equal(revealed.status, 200);
    assert.equal(revealedBody.code, msgs[0].code);
    await assert.rejects(identity.requestOtp(randomUUID(), mobile, "imbria-sandbox-inbox", "test-ip"));

    assert.equal(
      (await identity.verifyOtp(uid, msgs[0].code, "client-a", "test-ip")).id,
      member,
    );
    await assert.rejects(
      identity.verifyOtp(uid, msgs[0].code, "client-a", "test-ip"),
    );
    assert.equal((await inboxBrowser.json(revealPath, {}, inbox.tokens.access_token))[0].status,404);
    assert.deepEqual((await inboxBrowser.json(inboxPath, undefined, inbox.tokens.access_token))[1], []);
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

    // Imbria self-service signup verifies email before creating any organization.
    const founderEmail = "founder@example.test";
    const founderPass = randomBytes(22).toString("base64url");
    const [signup] = await new Browser().json("/api/v1/saas/signup", {
      slug: "founder-org",
      name: "Founder Organization",
      email: founderEmail,
    });
    assert.equal(signup.status, 201);
    assert.equal(
      (await db.query("SELECT id FROM organizations WHERE slug='founder-org'"))
        .length,
      0,
    );
    const [, signupMail] = await adminBrowser.json(
      "/api/v1/sandbox/account-messages",
      undefined,
      administrator.tokens.access_token,
    );
    const signupLink = signupMail.find(
      (m) => m.kind === "onboard" && m.recipient === founderEmail,
    ).link;
    const signupToken = new URL(signupLink).hash.slice(1);
    const founderBrowser = new Browser();
    const [onboard, createdOrg] = await founderBrowser.json(
      "/api/v1/saas/signup/accept",
      { token: signupToken, name: "Founder Person", password: founderPass },
    );
    assert.equal(onboard.status, 201);
    assert.equal(
      (
        await founderBrowser.json("/api/v1/saas/signup/accept", {
          token: signupToken,
          name: "Replay",
          password: founderPass,
        })
      )[0].status,
      400,
    );
    const founder = await login(
      founderBrowser,
      "imbria-developer",
      founderEmail,
      founderPass,
    );
    const founderToken = founder.tokens.access_token;
    const saasRoot = "/api/v1/saas/organizations/" + createdOrg.organizationId;
    const [overview, details] = await founderBrowser.json(
      saasRoot,
      undefined,
      founderToken,
    );
    assert.equal(overview.status, 200);
    assert.equal(details.plan_id, "starter");
    assert.equal(details.members, 1);
    assert.equal(
      (
        await founderBrowser.json(
          "/api/v1/saas/organizations/" + org,
          undefined,
          founderToken,
        )
      )[0].status,
      403,
    );
    const catalogBefore = await (
      await fetch(config.origin + "/api/v1/saas/plans")
    ).json();
    assert.ok(catalogBefore.some((p) => p.id === "starter"));
    if (realCache) {
      const { createClient } = await import("redis");
      const { publicCatalogCacheKey } =
        await import("../dist/operations/cache.js");
      const cache = createClient({ url: process.env.IMBRIA_REDIS_URL });
      await cache.connect();
      try {
        const cached = await cache.get(publicCatalogCacheKey);
        assert.ok(JSON.parse(cached).some((p) => p.id === "starter"));
        const ttl = await cache.ttl(publicCatalogCacheKey);
        assert.ok(ttl > 0 && ttl <= 30);
      } finally {
        await cache.quit();
      }
    }

    const [planCreated] = await adminBrowser.json(
      "/api/v1/saas/plans",
      {
        id: "ci-limited",
        name: "CI Limited",
        members: 2,
        apps: 1,
        keys: 1,
        checks: 1,
      },
      administrator.tokens.access_token,
    );
    assert.equal(planCreated.status, 201);
    const catalogAfter = await (
      await fetch(config.origin + "/api/v1/saas/plans")
    ).json();
    assert.ok(catalogAfter.some((p) => p.id === "ci-limited"));

    const patch = async (path, body, token) =>
      fetch(config.origin + path, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(body),
      });
    assert.equal(
      (await patch(saasRoot + "/plan", { planId: "ci-limited" }, founderToken))
        .status,
      403,
    );
    assert.equal(
      (
        await patch(
          saasRoot + "/plan",
          { planId: "ci-limited" },
          administrator.tokens.access_token,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await patch(
          saasRoot + "/branding",
          { name: "Founder Brand", color: "#123456" },
          founderToken,
        )
      ).status,
      200,
    );
    const droot =
      "/api/v1/developer/organizations/" + createdOrg.organizationId;
    const createFounderApp = (id) =>
      founderBrowser.json(
        droot + "/applications",
        {
          id,
          name: id,
          authType: "public",
          redirectUris: [config.origin + "/" + id + "/callback"],
        },
        founderToken,
      );
    assert.equal((await createFounderApp("founder-app"))[0].status, 201);
    assert.equal((await createFounderApp("founder-app-two"))[0].status, 429);
    await db.query(
      "INSERT INTO permissions(application_id,code) VALUES('founder-app','orders.read')",
    );
    const createFounderKey = () =>
      founderBrowser.json(
        droot + "/api-keys",
        {
          label: "Quota key",
          applicationId: "founder-app",
          scopes: ["orders.read"],
          days: 30,
        },
        founderToken,
      );
    const [createdKey, founderKey] = await createFounderKey();
    assert.equal(createdKey.status, 201);
    assert.equal((await createFounderKey())[0].status, 429);
    const quotaResults = await Promise.all(
      Array.from({ length: 8 }, () =>
        apiKeyCheck(founderKey.key, "founder-app", "orders.read"),
      ),
    );
    assert.equal(quotaResults.filter((r) => r.status === 201).length, 1);
    assert.equal(quotaResults.filter((r) => r.status === 429).length, 7);
    const [domainResponse, domain] = await founderBrowser.json(
      saasRoot + "/domains",
      { hostname: "login.example.com" },
      founderToken,
    );
    assert.equal(domainResponse.status, 201);
    const { SaasService } = await import("../dist/saas/service.js");
    const founderIdentity = await identity.lookup(founderEmail);
    const principal = {
      id: founderIdentity.id,
      client: "imbria-developer",
      grantId: "fixture",
    };
    await assert.rejects(
      app
        .get(SaasService)
        .domainVerify(
          principal,
          createdOrg.organizationId,
          domain.hostname,
          async () => [["wrong"]],
        ),
    );
    assert.equal(
      (
        await app
          .get(SaasService)
          .domainVerify(
            principal,
            createdOrg.organizationId,
            domain.hostname,
            async () => [[domain.value]],
          )
      ).verified,
      true,
    );
    const [, updatedDetails] = await founderBrowser.json(
      saasRoot,
      undefined,
      founderToken,
    );
    assert.equal(updatedDetails.brand_name, "Founder Brand");
    assert.equal(updatedDetails.monthly_checks, "1");
    assert.ok(updatedDetails.domains[0].verified_at);
    assert.equal(
      await identity.allowed(founderIdentity.id, "iam-developer"),
      false,
    );

    // Durable audit projection: three concurrent workers share pending rows.
    const { AuditWorker } = await import("../dist/operations/audit-worker.js");
    const auditWorkers = Array.from({ length: 3 }, () => new AuditWorker(db));
    const [pending] = await db.query(
      "SELECT count(*)::int AS n FROM audit_outbox WHERE processed_at IS NULL",
    );
    assert.ok(pending.n > 10);
    await Promise.all(
      auditWorkers.map(async (w) => {
        while (await w.processBatch(10)) {}
      }),
    );
    const [projected] = await db.query(
      "SELECT (SELECT count(*)::int FROM audit_events) AS source,(SELECT count(*)::int FROM audit_projection) AS destination,(SELECT count(*)::int FROM audit_outbox WHERE processed_at IS NULL) AS pending",
    );
    assert.equal(projected.source, projected.destination);
    assert.equal(projected.pending, 0);
    assert.equal(await new AuditWorker(db).processBatch(), 0);
    // Verify atomic rollback of audit and outbox together.
    const { audit } = await import("../dist/identity/service.js");
    await assert.rejects(
      db.tx(async (q) => {
        await audit(q, "test.rollback", null, null, null);
        throw new Error("rollback");
      }),
    );
    assert.equal(
      (
        await db.query(
          "SELECT id FROM audit_events WHERE action='test.rollback'",
        )
      ).length,
      0,
    );
    // Small local concurrent smoke, not a production benchmark.
    const load = await Promise.all(
      Array.from({ length: 50 }, () => fetch(config.origin + "/health/live")),
    );
    assert.ok(load.every((r) => r.status === 200));
    assert.equal((await fetch(config.origin + "/health/ready")).status, 200);
    assert.equal((await fetch(config.origin + "/metrics")).status, 404);
    assert.equal(
      (
        await fetch(config.origin + "/metrics", {
          headers: { authorization: "Bearer wrong" },
        })
      ).status,
      404,
    );
    const metrics = await (
      await fetch(config.origin + "/metrics", {
        headers: {
          authorization: "Bearer " + process.env.IMBRIA_METRICS_TOKEN,
        },
      })
    ).text();
    assert.match(
      metrics,
      /imbria_http_requests_total\{group="health",status="2xx"\} [0-9]+/,
    );
    assert.match(metrics, /imbria_queue_pending\{queue="audit"\} 0/);
    assert.ok(
      !metrics.includes(founderEmail) &&
        !metrics.includes(founderKey.key) &&
        !metrics.includes(org),
    );

    {
    // Abuse controls: a single account's email, mobile variants and username
    // share one quota even when attempted from different source IPs.
    const aliasUser = randomUUID(), aliasHash = await hashPassword(pass);
    await db.query("INSERT INTO identities(id,email,username,mobile,name,password_hash) VALUES($1,$2,$3,$4,$5,$6)",
      [aliasUser,"alias-security@example.test","alias-security","+989000000099","Synthetic security fixture",aliasHash]);
    await db.query("INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2)",[org,aliasUser]);
    const aliases = ["alias-security","alias-security@example.test","09000000099","۰۹۰۰۰۰۰۰۰۹۹","+989000000099"];
    for(let i=0;i<8;i++) await assert.rejects(
      identity.password(aliases[i%aliases.length],"incorrect-password","client-a","alias-test-"+i),
      e=>e.getStatus()===401);
    await assert.rejects(identity.password(aliases[4],pass,"client-a","alias-test-new-ip"),e=>e.getStatus()===429);

    // Independent refresh-token rotation and replay under a synthetic account.
    const refreshUser = randomUUID();
    await db.query("INSERT INTO identities(id,email,username,name,password_hash) VALUES($1,$2,$3,$4,$5)",
      [refreshUser,"refresh-security@example.test","refresh-security","Synthetic refresh fixture",aliasHash]);
    await db.query("INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2)",[org,refreshUser]);
    const freshBrowser = new Browser();
    const refresh = await login(freshBrowser,"client-a","refresh-security",pass,undefined,undefined,"openid profile offline_access",true);
    assert.ok(refresh.tokens.refresh_token);
    assert.equal((await freshBrowser.json("/api/v1/profile",undefined,refresh.tokens.refresh_token))[0].status,401);
    const exchange = (clientId,token) => fetch(config.origin+"/oidc/token",{
      method:"POST", headers:{"content-type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({grant_type:"refresh_token",client_id:clientId,refresh_token:token})
    });
    const foreign = await exchange("client-b",refresh.tokens.refresh_token);
    assert.equal(foreign.status,400);
    const rotated = await exchange("client-a",refresh.tokens.refresh_token);
    assert.equal(rotated.status,200,await rotated.clone().text());
    const next = await rotated.json();
    assert.notEqual(next.refresh_token,refresh.tokens.refresh_token);
    const replayRefresh = await exchange("client-a",refresh.tokens.refresh_token);
    assert.equal(replayRefresh.status,400);
    const invalidated = await exchange("client-a",next.refresh_token);
    assert.equal(invalidated.status,400);
    }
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
