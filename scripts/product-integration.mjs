import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { decodeJwt } from "jose";
const tmp = mkdtempSync(join(tmpdir(), "imbria-products-"));
const central = "http://127.0.0.1:18085";
const a = "http://127.0.0.1:18086",
  b = "http://127.0.0.1:18087";
Object.assign(process.env, {
  PUBLIC_ORIGIN: central,
  IAM_TEST_DB: "memory",
  IAM_SECRETS_FILE: join(tmp, "secrets.json"),
  OTP_MODE: "sandbox",
  EMAIL_MODE: "sandbox",
  CAPTCHA_MODE: "disabled",
  NODE_ENV: "test",
});
delete process.env.DATABASE_URL;
delete process.env.IMBRIA_REDIS_URL;
const { provisionSecrets } =
  await import("../apps/api/dist/platform/config.js");
provisionSecrets();
const { createApp } = await import("../apps/api/dist/main.js");
const { Database } = await import("../apps/api/dist/platform/db.js");
const { hashPassword } = await import("../apps/api/dist/identity/service.js");
const { createClientSecret } =
  await import("../apps/api/dist/protocol/client-policy.js");
const app = await createApp();
const children = [];
class Browser {
  cookies = new Map();
  async fetch(url, options = {}) {
    const headers = { ...(options.headers ?? {}) };
    if (!headers.cookie)
      headers.cookie = [...this.cookies]
        .map(([k, v]) => k + "=" + v)
        .join("; ");
    const r = await fetch(url, {
      ...options,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    for (const c of r.headers.getSetCookie()) {
      const pair = c.split(";")[0],
        i = pair.indexOf("=");
      if (pair.slice(i + 1) === "") this.cookies.delete(pair.slice(0, i));
      else this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return r;
  }
  async json(url, body) {
    return await this.fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: new URL(url).origin,
      },
      body: JSON.stringify(body),
    });
  }
}
try {
  await app.listen(18085, "127.0.0.1");
  const db = app.get(Database),
    org = randomUUID(),
    subject = randomUUID(),
    pass = randomBytes(24).toString("base64url");
  await db.query(
    "INSERT INTO organizations(id,slug,name) VALUES($1,'external-products','External products')",
    [org],
  );
  await db.query(
    "INSERT INTO identities(id,email,username,name,mobile,password_hash) VALUES($1,'external@example.test','external','Example User','+989000000001',$2)",
    [subject, await hashPassword(pass)],
  );
  await db.query(
    "INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2)",
    [org, subject],
  );
  const products = [
    {
      id: "product-orders",
      origin: a,
      port: "18086",
      permission: "orders.read",
      scope: "openid profile email phone",
      file: join(tmp, "orders.sqlite"),
    },
    {
      id: "product-support",
      origin: b,
      port: "18087",
      permission: "tickets.read",
      scope: "openid profile email",
      file: join(tmp, "support.sqlite"),
    },
  ];
  for (const p of products) {
    const credential = createClientSecret(p.id);
    await db.query(
      "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext) VALUES($1,$2,$3,$4,$5,'confidential',$6)",
      [
        p.id,
        org,
        p.id,
        JSON.stringify([p.origin + "/callback"]),
        JSON.stringify([p.origin]),
        credential.ciphertext,
      ],
    );
    const role = randomUUID();
    await db.query(
      "INSERT INTO roles(id,application_id,name) VALUES($1,$2,$3)",
      [role, p.id, p.id + "-reader"],
    );
    await db.query(
      "INSERT INTO permissions(application_id,code) VALUES($1,$2)",
      [p.id, p.permission],
    );
    await db.query(
      "INSERT INTO role_permissions(role_id,application_id,code) VALUES($1,$2,$3)",
      [role, p.id, p.permission],
    );
    await db.query(
      "INSERT INTO assignments(identity_id,role_id) VALUES($1,$2)",
      [subject, role],
    );
    const child = spawn(
      process.execPath,
      [resolve("examples/nest-product/dist/main.js")],
      {
        env: {
          ...process.env,
          PRODUCT_ORIGIN: p.origin,
          PORT: p.port,
          IMBRIA_ISSUER: central + "/oidc",
          IMBRIA_ORGANIZATION_ID: org,
          IMBRIA_CLIENT_ID: p.id,
          IMBRIA_CLIENT_SECRET: credential.secret,
          PRODUCT_SIGNING_KEY: randomBytes(32).toString("base64url"),
          PRODUCT_SCOPE: p.scope,
          PRODUCT_PERMISSION: p.permission,
          PRODUCT_DB_PATH: p.file,
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    children.push(child);
    let diagnostics = "";
    child.stderr.on("data", (x) => (diagnostics += x.toString()));
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null)
        throw new Error("Product failed to start " + diagnostics);
      try {
        if (
          (
            await fetch(p.origin + "/health", {
              signal: AbortSignal.timeout(500),
            })
          ).ok
        ) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(ready, "product startup timeout");
  }
  const browser = new Browser();
  const login = async (origin) => {
    let response = await browser.fetch(origin + "/login"),
      prompted = false,
      callback;
    for (let i = 0; i < 18; i++) {
      const loc = response.headers.get("location");
      assert.ok(
        loc,
        "expected redirect " + response.status + " " + (await response.text()),
      );
      const u = new URL(loc, central);
      if (u.origin === origin && u.pathname === "/callback") callback = u.href;
      if (u.origin === origin && u.pathname === "/api/me") {
        const profile = await browser.fetch(u.href);
        assert.equal(profile.status, 200, await profile.clone().text());
        return { prompted, profile: await profile.json(), callback };
      }
      if (u.origin === central && u.pathname.startsWith("/interaction/")) {
        const detail = await browser.fetch(u.href + "/api/v1/details");
        assert.equal(detail.status, 200);
        const d = await detail.json();
        if (d.prompt === "login") prompted = true;
        const r = await browser.json(
          u.href + "/api/v1/" + (d.prompt === "login" ? "password" : "consent"),
          d.prompt === "login"
            ? { identifier: "external", password: pass }
            : { accept: true },
        );
        assert.equal(r.status, 201, await r.clone().text());
        const x = await r.json();
        response = await browser.fetch(new URL(x.redirect, central).href);
      } else response = await browser.fetch(u.href);
    }
    throw Error("Too many redirects");
  };
  // Callback transaction must be tied to the initiating browser, one-time, and state-bound.
  await browser.fetch(a + "/login");
  assert.equal(
    (await browser.fetch(a + "/callback?state=wrong&code=fake")).status,
    400,
  );
  const aFirst = await login(a);
  assert.equal(aFirst.prompted, true);
  assert.equal(aFirst.profile.identity.subject, subject);
  assert.equal(aFirst.profile.identity.mobile, "+989000000001");
  assert.deepEqual(aFirst.profile.identity.permissions, ["orders.read"]);
  assert.equal((await browser.fetch(aFirst.callback)).status, 400);
  const jwtA = browser.cookies.get("product-orders-session");
  const payA = decodeJwt(jwtA);
  assert.equal(payA.iss, a);
  assert.equal(payA.aud, "urn:product:product-orders");
  assert.equal(payA.sub, aFirst.profile.localUserId);
  assert.ok(payA.exp <= aFirst.profile.identity.tokenExpiresAt);
  assert.ok(!JSON.stringify(aFirst.profile).includes("access_token"));
  assert.equal((await browser.fetch(a + "/api/protected")).status, 200);
  const chunks = jwtA.split(".");
  chunks[2] = (chunks[2][0] === "A" ? "B" : "A") + chunks[2].slice(1);
  assert.equal(
    (
      await browser.fetch(a + "/api/me", {
        headers: { cookie: "product-orders-session=" + chunks.join(".") },
      })
    ).status,
    401,
  );

  const bFirst = await login(b);
  assert.equal(
    bFirst.prompted,
    false,
    "central SSO should skip second credential prompt",
  );
  assert.equal(bFirst.profile.identity.subject, subject);
  assert.notEqual(bFirst.profile.localUserId, aFirst.profile.localUserId);
  assert.ok(!("mobile" in bFirst.profile.identity));
  assert.deepEqual(bFirst.profile.identity.permissions, ["tickets.read"]);
  assert.equal((await browser.fetch(b + "/api/protected")).status, 200);
  assert.equal(
    (
      await browser.fetch(b + "/api/me", {
        headers: { cookie: "product-support-session=" + jwtA },
      })
    ).status,
    401,
  );

  // Local logout does not end second product's session; re-login keeps the mapped ID.
  assert.equal((await browser.json(a + "/logout", {})).status, 201);
  assert.equal(
    (
      await browser.fetch(a + "/api/me", {
        headers: { cookie: "product-orders-session=" + jwtA },
      })
    ).status,
    401,
  );
  assert.equal((await browser.fetch(b + "/api/me")).status, 200);
  // Mutable central attributes must update the existing local row, never create a new identity.
  await db.query(
    "UPDATE identities SET username='external-updated',mobile='+989000000002' WHERE id=$1",
    [subject],
  );
  const aSecond = await login(a);
  assert.equal(aSecond.prompted, false);
  assert.equal(aSecond.profile.localUserId, aFirst.profile.localUserId);
  assert.equal(aSecond.profile.identity.username, "external-updated");
  assert.equal(aSecond.profile.identity.mobile, "+989000000002");
  for (const p of products) {
    assert.ok(existsSync(p.file));
    const local = new DatabaseSync(p.file, { readOnly: true });
    const rows = local.prepare("SELECT * FROM users").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].identity_subject, subject);
    assert.equal(rows[0].organization_id, org);
    assert.ok(!("password" in rows[0]) && !("access_token" in rows[0]));
    assert.equal(
      rows[0].mobile,
      p.id === "product-orders" ? "+989000000002" : null,
    );
    assert.equal(
      rows[0].username,
      p.id === "product-orders" ? "external-updated" : "external",
    );
    local.close();
  }
  // Existing local sessions evaluate current deny policy, not stale JWT roles.
  await db.query(
    "INSERT INTO access_overrides(identity_id,application_id,code,allowed) VALUES($1,'product-orders','orders.read',false)",
    [subject],
  );
  assert.equal((await browser.fetch(a + "/api/protected")).status, 403);
  assert.equal((await browser.fetch(b + "/api/protected")).status, 200);
  // Revoked membership is authoritative irrespective of signed local session expiry.
  await db.query(
    "UPDATE memberships SET enabled=false WHERE identity_id=$1 AND organization_id=$2",
    [subject, org],
  );
  assert.equal((await browser.fetch(a + "/api/me")).status, 401);
  assert.equal((await browser.fetch(b + "/api/me")).status, 401);
  console.log(
    "Independent NestJS products: separate processes, confidential OIDC + PKCE, SSO, scoped profile & permissions, separate local SQLite rows/JWTs, wrong-product rejection, local logout/re-login, state replay rejection and live denial/revocation passed.",
  );
} finally {
  for (const child of children) {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        once(child, "exit"),
        new Promise((r) => setTimeout(r, 3000)),
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  }
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
