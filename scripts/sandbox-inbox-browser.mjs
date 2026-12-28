import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "imbria-inbox-browser-"));
const port = 18086;
process.env.PUBLIC_ORIGIN = "http://127.0.0.1:" + port;
process.env.IAM_SECRETS_FILE = join(temp, "secrets.json");
process.env.IAM_TEST_DB = "memory";
process.env.OTP_MODE = "sandbox";
process.env.EMAIL_MODE = "sandbox";
process.env.CAPTCHA_MODE = "disabled";
delete process.env.DATABASE_URL;
const { provisionSecrets, config } =
  await import("../apps/api/dist/platform/config.js");
provisionSecrets();
const { createApp } = await import("../apps/api/dist/main.js");
const { Database } = await import("../apps/api/dist/platform/db.js");
const { hashPassword } = await import("../apps/api/dist/identity/service.js");
const { OidcService } = await import("../apps/api/dist/protocol/service.js");
const app = await createApp();
await app.listen(port, "127.0.0.1");
const db = app.get(Database),
  oidc = app.get(OidcService),
  pass = randomBytes(20).toString("base64url"),
  admin = randomUUID(),
  member = randomUUID(),
  org = randomUUID(),
  hash = await hashPassword(pass),
  base = config.origin;
await db.query(
  "INSERT INTO organizations(id,slug,name) VALUES($1,'inbox-test','شرکت آزمایشی')",
  [org],
);
await db.query(
  "INSERT INTO identities(id,email,username,name,password_hash,platform_admin) VALUES($1,'admin@example.test','admin','مدیر آزمایشی',$3,true),($2,'member@example.test','member','کاربر آزمایشی',$3,false)",
  [admin, member, hash],
);
await db.query("UPDATE identities SET mobile='+989000000001' WHERE id=$1", [
  member,
]);
await db.query(
  "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,true),($1,$3,true)",
  [org, member, admin],
);
await db.query(
  "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES('client-a',$1,'Product A',$2,$3)",
  [
    org,
    JSON.stringify([base + "/client-a/callback"]),
    JSON.stringify([base + "/client-a"]),
  ],
);
const out = resolve(process.env.IAM_BROWSER_ARTIFACTS ?? "browser-artifacts");
mkdirSync(out, { recursive: true });
let browser;
try {
  assert.equal(
    (await fetch(base + "/api/v1/sandbox/inbox/messages")).status,
    401,
  );
  const c = await oidc.provider.Client.find("imbria-sandbox-inbox");
  assert.ok(c);
  assert.deepEqual(c.grantTypes, ["authorization_code"]);
  browser = await chromium.launch({
    executablePath: process.env.IAM_BROWSER_EXECUTABLE || undefined,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  const operatorContext = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const operator = await operatorContext.newPage();
  let operatorBearer;
  operator.on("request", (r) => {
    if (
      r.url() === base + "/api/v1/sandbox/inbox/messages" &&
      r.headers().authorization
    )
      operatorBearer = r.headers().authorization;
  });
  await operator.goto(base + "/sandbox-inbox");
  await operator.screenshot({
    path: join(out, "sandbox-inbox-login.png"),
    fullPage: true,
  });
  await operator.getByRole("button", { name: "ورود امن مدیر" }).click();
  await operator.getByLabel("نام کاربری، ایمیل یا شماره موبایل").fill("admin");
  assert.equal(
    await operator.getByRole("button", { name: "ورود با پیامک" }).count(),
    0,
  );
  await operator.getByLabel("رمز عبور", { exact: true }).fill(pass);
  await operator.getByRole("button", { name: "ورود", exact: true }).click();
  await operator.getByRole("button", { name: "تأیید و ادامه" }).click();
  await operator
    .getByRole("heading", { name: "صندوق پیامک", exact: true })
    .waitFor();
  await operator.getByText("هنوز پیامی دریافت نشده", { exact: true }).waitFor();
  assert.ok(operatorBearer);
  assert.equal(
    (
      await fetch(base + "/api/v1/sessions", {
        headers: { authorization: operatorBearer },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(base + "/api/v1/sandbox/messages", {
        headers: { authorization: operatorBearer },
      })
    ).status,
    403,
  );
  const productContext = await browser.newContext();
  const product = await productContext.newPage();
  let productBearer;
  product.on("request", (r) => {
    if (r.url() === base + "/api/v1/profile" && r.headers().authorization)
      productBearer = r.headers().authorization;
  });
  await product.goto(base + "/client-a");
  await product.getByRole("button", { name: "ورود یکپارچه" }).click();
  await product.getByRole("button", { name: "ورود با پیامک" }).click();
  await product.getByLabel("شماره موبایل").fill("09000000001");
  const otpPromise = product.waitForResponse((r) =>
    r.url().endsWith("/otp/request"),
  );
  await product.getByRole("button", { name: "ارسال کد" }).click();
  const otpResponse = await otpPromise;
  assert.deepEqual(await otpResponse.json(), { accepted: true });
  await product.getByLabel("کد تأیید شش‌رقمی").waitFor();
  assert.equal(await product.getByLabel("کد تأیید شش‌رقمی").inputValue(), "");
  await operator.getByRole("button", { name: "به‌روزرسانی" }).click();
  await operator.getByRole("button", { name: /\+989000000001/ }).click();
  await operator.getByRole("button", { name: "نمایش کد" }).waitFor();
  assert.equal(await operator.locator(".code").textContent(), "••••••");
  const list = await fetch(base + "/api/v1/sandbox/inbox/messages", {
    headers: { authorization: operatorBearer },
  });
  const messages = await list.json();
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "no-store");
  assert.equal(messages.length, 1);
  assert.equal("code" in messages[0], false);
  assert.equal("ciphertext" in messages[0], false);
  assert.equal(
    (
      await db.query("SELECT count(*) AS count FROM otp_delivery")
    )[0].count.toString(),
    "0",
  );
  assert.equal(
    (
      await fetch(
        base + "/api/v1/sandbox/inbox/messages/" + messages[0].id + "/reveal",
        {
          method: "POST",
          headers: {
            authorization: operatorBearer,
            origin: "http://untrusted.invalid",
          },
        },
      )
    ).status,
    403,
  );
  // Only inspect screenshot with hidden code and synthetic recipient.
  await operator.screenshot({
    path: join(out, "sandbox-inbox-desktop.png"),
    fullPage: true,
  });
  await operator.getByRole("button",{name:"تغییر پوسته"}).click();
  assert.equal(await operator.locator("html").getAttribute("data-imbria-theme"),"dark");
  await operator.screenshot({path:join(out,"sandbox-inbox-dark.png"),fullPage:true});
  await operator.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await operator.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await operator.screenshot({
    path: join(out, "sandbox-inbox-mobile.png"),
    fullPage: true,
  });
  await operator.getByRole("button", { name: "نمایش کد" }).click();
  await operator.getByRole("button", { name: "پنهان کردن کد" }).waitFor();
  const code = await operator.locator(".code").textContent();
  assert.match(code, /^\d{6}$/);
  await operator.getByRole("button", { name: "پنهان کردن کد" }).click();
  assert.equal(
    (
      await db.query(
        "SELECT count(*) AS count FROM audit_events WHERE action='sandbox.sms.revealed' AND actor_id=$1 AND subject=$2",
        [admin, messages[0].id],
      )
    )[0].count.toString(),
    "1",
  );
  await product.getByLabel("کد تأیید شش‌رقمی").fill(code);
  await product.getByRole("button", { name: "ورود", exact: true }).click();
  await product.getByRole("button", { name: "تأیید و ادامه" }).click();
  await product
    .getByRole("heading", { name: "ورود یکپارچه موفق بود" })
    .waitFor();
  assert.ok(productBearer);
  assert.equal(
    (
      await fetch(base + "/api/v1/sandbox/inbox/messages", {
        headers: { authorization: productBearer },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(
        base + "/api/v1/sandbox/inbox/messages/" + messages[0].id + "/reveal",
        {
          method: "POST",
          headers: { authorization: operatorBearer, origin: base },
        },
      )
    ).status,
    404,
  );
  await operator.getByRole("button", { name: "به‌روزرسانی" }).click();
  await operator.getByText("هنوز پیامی دریافت نشده", { exact: true }).waitFor();
  const forbidden = await productContext.newPage();
  await forbidden.goto(base + "/sandbox-inbox");
  await forbidden.getByRole("button", { name: "ورود امن مدیر" }).click();
  await forbidden
    .getByLabel("نام کاربری، ایمیل یا شماره موبایل")
    .fill("member");
  await forbidden.getByLabel("رمز عبور", { exact: true }).fill(pass);
  await forbidden.getByRole("button", { name: "ورود", exact: true }).click();
  await forbidden.getByRole("alert").waitFor();
  assert.equal(
    await forbidden
      .getByRole("heading", { name: "صندوق پیامک", exact: true })
      .count(),
    0,
  );
  await db.query("UPDATE identities SET platform_admin=false WHERE id=$1", [
    admin,
  ]);
  assert.equal(
    (
      await fetch(base + "/api/v1/sandbox/inbox/messages", {
        headers: { authorization: operatorBearer },
      })
    ).status,
    401,
  );
  await db.query("UPDATE identities SET platform_admin=true WHERE id=$1", [
    admin,
  ]);
  config.production = true;
  assert.equal((await fetch(base + "/sandbox-inbox")).status, 404);
  assert.equal((await fetch(base + "/sandbox-inbox.html")).status, 404);
  assert.equal(
    (
      await fetch(base + "/api/v1/sandbox/inbox/messages", {
        headers: { authorization: operatorBearer },
      })
    ).status,
    401,
  );
  config.production = false;
  config.otpMode = "disabled";
  assert.equal((await fetch(base + "/sandbox-inbox")).status, 404);
  config.otpMode = "sandbox";
  const issuedBearer = operatorBearer;
  await operator.getByRole("button", { name: "خروج", exact: true }).click();
  await operator.getByRole("button", { name: "ورود امن مدیر" }).waitFor();
  assert.equal(
    (
      await fetch(base + "/api/v1/sandbox/inbox/messages", {
        headers: { authorization: issuedBearer },
      })
    ).status,
    401,
  );
  console.log(
    "Sandbox SMS inbox acceptance passed: independent PKCE, password-only admin, no OTP in response, no real delivery, reveal audit, consumption, origin, role and production guard; desktop/mobile screenshots without codes.",
  );
} finally {
  if (browser) await browser.close();
  await app.close();
  rmSync(temp, { recursive: true, force: true });
}
