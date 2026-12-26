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
async function login(
  browser,
  client,
  identifier = "member",
  password = pass,
  mfaCode,
) {
  const callback =
    config.origin +
    (client === "iam-console"
      ? "/console"
      : client === "iam-account"
        ? "/account"
        : "/" + client) +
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
      "iam-account",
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
      "iam-account",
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
      "iam-account",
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
      "iam-account",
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
