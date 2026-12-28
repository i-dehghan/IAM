import * as OTPAuth from "otpauth";
import { createRenderer } from "../examples/custom-login/server.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const temp = mkdtempSync(join(tmpdir(), "iam-browser-"));
process.env.IAM_SECRETS_FILE = join(temp, "secrets.json");
process.env.IAM_TEST_DB = "memory";
delete process.env.DATABASE_URL;
process.env.OTP_MODE = "sandbox";
process.env.EMAIL_MODE = "sandbox";
process.env.CAPTCHA_MODE = "disabled";
process.env.PUBLIC_ORIGIN = "http://127.0.0.1:18081";
process.env.IAM_TRUSTED_LOGIN_UI_ORIGINS = "http://127.0.0.1:18082";
const { provisionSecrets, config } =
  await import("../apps/api/dist/platform/config.js");
provisionSecrets();
const { createApp } = await import("../apps/api/dist/main.js");
const { Database } = await import("../apps/api/dist/platform/db.js");
const { hashPassword } = await import("../apps/api/dist/identity/service.js");
const app = await createApp();
await app.listen(18081, "127.0.0.1");
const db = app.get(Database),
  id = randomUUID(),
  org = randomUUID(),
  pass = randomBytes(20).toString("base64url");
await db.query("INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)", [
  org,
  "acme",
  "شرکت آزمایشی",
]);
await db.query(
  "INSERT INTO identities(id,email,username,name,password_hash,platform_admin) VALUES($1,$2,$3,$4,$5,true)",
  [id, "admin@example.test", "admin", "مدیر سامانه", await hashPassword(pass)],
);
await db.query(
  "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,true)",
  [org, id],
);
const member = randomUUID();
await db.query(
  "INSERT INTO identities(id,email,username,name,mobile,password_hash) VALUES($1,$2,$3,$4,$5,$6)",
  [
    member,
    "member@example.test",
    "member",
    "کاربر آزمایشی",
    "+989000000001",
    await hashPassword(pass),
  ],
);
await db.query(
  "INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2)",
  [org, member],
);
for (const client of ["client-a", "client-b"])
  await db.query(
    "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES($1,$2,$3,$4,$5)",
    [
      client,
      org,
      client,
      JSON.stringify([config.origin + "/" + client + "/callback"]),
      JSON.stringify([config.origin + "/" + client]),
    ],
  );
await db.query("INSERT INTO permissions(application_id,code) VALUES($1,$2)", [
  "client-a",
  "orders.read",
]);
const productRole = randomUUID();
await db.query(
  "INSERT INTO roles(id,application_id,name) VALUES($1,'client-a','reader')",
  [productRole],
);
await db.query(
  "INSERT INTO role_permissions(role_id,application_id,code) VALUES($1,'client-a','orders.read')",
  [productRole],
);
await db.query("INSERT INTO assignments(identity_id,role_id) VALUES($1,$2)", [
  member,
  productRole,
]);
const otherOrg = randomUUID();
await db.query("INSERT INTO organizations(id,slug,name) VALUES($1,'other-browser','یادگار آزمایشی')", [otherOrg]);
await db.query("INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,true)", [otherOrg,id]);
await db.query("INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES($1,$2,$3,$4,$5)", [
  "tenant-other", otherOrg, "محصول سازمان دیگر",
  JSON.stringify([config.origin+"/other/callback"]), JSON.stringify([config.origin+"/other"])
]);
await db.query("INSERT INTO permissions(application_id,code) VALUES('tenant-other','accounting.read')");
const out = resolve(process.env.IAM_BROWSER_ARTIFACTS ?? "browser-artifacts");
mkdirSync(out, { recursive: true });
const renderer = createRenderer(config.origin);
await new Promise((r) => renderer.listen(18082, "127.0.0.1", r));
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.IAM_BROWSER_EXECUTABLE || undefined,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 940 },
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.error("page error:", e.message));
  await page.goto(config.origin + "/console");
  await page.getByRole("button", { name: "ورود یکپارچه" }).click();
  await page.getByLabel("نام کاربری، ایمیل یا شماره موبایل").fill("admin");
  await page.getByLabel("رمز عبور", { exact: true }).fill(pass);
  // The password visibility control changes presentation, not credential content.
  const passwordInput = page.getByLabel("رمز عبور", {exact:true});
  assert.equal(await passwordInput.getAttribute("type"),"password");
  await page.getByRole("button",{name:"نمایش رمز"}).click();
  assert.equal(await passwordInput.getAttribute("type"),"text");
  assert.equal(await passwordInput.inputValue(),pass);
  await page.getByRole("button",{name:"پنهان کردن رمز"}).click();
  assert.equal(await passwordInput.getAttribute("type"),"password");
  await page.screenshot({ path: join(out, "login.png"), fullPage: true });
  await page.getByRole("button", { name: "ورود", exact: true }).click();
  await page.getByRole("button", { name: "تأیید و ادامه" }).click();
  await page
    .getByRole("heading", { name: "مدیریت متمرکز هویت و دسترسی" })
    .waitFor();
  await page
    .getByRole("option", { name: "شرکت آزمایشی" })
    .waitFor({ state: "attached" });
  await page.getByLabel("سازمان فعال").selectOption(org);
  await page.locator(".workspace-body[aria-busy=false]").waitFor();
  await page.screenshot({ path: join(out, "dashboard.png"), fullPage: true });
  const themeToggle = page.getByRole("button",{name:"تغییر پوسته"});
  await themeToggle.click();
  assert.equal(await page.locator("html").getAttribute("data-imbria-theme"),"dark");
  assert.equal(await themeToggle.getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator(".quick-action").first().evaluate(e=>getComputedStyle(e).backgroundColor),"rgb(24, 36, 58)");
  await page.screenshot({path:join(out,"dashboard-dark.png"),fullPage:true});
  await page.getByRole("button",{name:"جمع کردن نوار کناری"}).click();
  assert.ok(await page.locator(".layout").evaluate(e=>e.classList.contains("ui-nav-collapsed")));
  await page.screenshot({path:join(out,"dashboard-compact-nav.png"),fullPage:true});
  await page.getByRole("button",{name:"باز کردن نوار کناری"}).click();
  assert.equal(await page.locator(".layout").evaluate(e=>e.classList.contains("ui-nav-collapsed")),false);
  await themeToggle.click();
  assert.equal(await page.locator("html").getAttribute("data-imbria-theme"),"light");
  await page.evaluate(()=>localStorage.removeItem("imbria-appearance"));
  await page.getByRole("button", {name:"محصولات و Clientها"}).click();
  async function raceSwitch(targetPage, label, endpoint, expected) {
    let release, started;
    const wait = new Promise(r=>release=r), arrived = new Promise(r=>started=r);
    const pattern = "**" + endpoint + otherOrg + "/applications";
    await targetPage.route(pattern, async route => {
      const response = await route.fetch();
      started();
      await wait;
      await route.fulfill({response});
    });
    try {
      await targetPage.getByLabel(label).selectOption(otherOrg);
      await Promise.race([arrived,new Promise((_,reject)=>setTimeout(()=>reject(new Error("delayed route not observed")),10000))]);
      await targetPage.getByLabel(label).selectOption(org);
      await expected.waitFor();
      const completed = targetPage.waitForResponse(r=>r.url().includes(endpoint+otherOrg+"/applications"));
      release();
      await completed;
      await targetPage.waitForTimeout(100);
      assert.equal(await targetPage.getByText("محصول سازمان دیگر",{exact:true}).count(),0);
      assert.equal(await targetPage.getByLabel(label).inputValue(),org);
    } finally { release(); await targetPage.unroute(pattern); }
  }
  await raceSwitch(page,"سازمان فعال","/api/v1/organizations/", page.getByText("client-a",{exact:true}).first());
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"باز کردن منو"}).click();
  assert.ok(await page.getByRole("dialog",{name:"منوی مدیریت"}).isVisible());
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"باز کردن منو"}).click();
  await page.getByRole("button",{name:"نمای کلی"}).click();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
  assert.equal(await page.getByRole("button",{name:"باز کردن منو"}).getAttribute("aria-expanded"),"false");
  await page.screenshot({path:join(out,"admin-mobile.png"),fullPage:true});
  await page.setViewportSize({width:1440,height:940});

  await page
    .getByRole("button", { name: "ارائه‌دهندگان هویت و اعلان" })
    .click();
  await page.getByRole("heading", { name: "وضعیت ارائه‌دهندگان" }).waitFor();
  await page.getByText("google", { exact: true }).waitFor();
  await page.screenshot({ path: join(out, "providers.png"), fullPage: true });

  await page.getByRole("button", { name: "صندوق پیامک آزمایشی" }).click();
  await page
    .getByRole("heading", { name: "صندوق پیامک محیط غیرتولیدی" })
    .waitFor();
  const memberContext = await browser.newContext({
    viewport: { width: 400, height: 850 },
  });
  const memberPage = await memberContext.newPage();
  await memberPage.goto(config.origin + "/client-a");
  await memberPage.getByRole("button", { name: "ورود یکپارچه" }).click();
  await memberPage.getByRole("button", { name: "ورود با پیامک" }).click();
  assert.ok(await memberPage.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
  await memberPage.screenshot({path:join(out,"otp-login-mobile.png"),fullPage:true});
  await memberPage
    .getByLabel("شماره موبایل", { exact: true })
    .fill("09000000001");
  await memberPage.getByRole("button", { name: "ارسال کد" }).click();
  await memberPage.getByLabel("کد تأیید شش‌رقمی").waitFor();
  assert.equal(
    await memberPage.getByLabel("کد تأیید شش‌رقمی").inputValue(),
    "",
  );
  await page.getByRole("button", { name: "به‌روزرسانی" }).click();
  await page.getByText("+989000000001", { exact: true }).waitFor();
  const testCode = await page
    .locator("tbody tr")
    .first()
    .locator("td")
    .nth(1)
    .textContent();
  assert.match(testCode, /^\d{6}$/);
  await memberPage.getByLabel("کد تأیید شش‌رقمی").fill(testCode);
  await memberPage.getByRole("button", { name: "ورود", exact: true }).click();
  await memberPage.getByRole("button", { name: "تأیید و ادامه" }).click();
  await memberPage
    .getByRole("heading", { name: "ورود یکپارچه موفق بود" })
    .waitFor();
  await memberPage
    .getByText("اطلاعات دریافتی از Imbria", { exact: true })
    .waitFor();
  await memberPage.getByText("member", { exact: true }).waitFor();
  await memberPage.getByText("+989000000001", { exact: true }).waitFor();
  await memberPage.getByText("reader", { exact: true }).waitFor();
  await memberPage.getByText("orders.read", { exact: true }).waitFor();
  await memberContext.close();
  // Do not save an active OTP to browser artifacts.

  await page.getByRole("button", { name: "محصولات و Clientها" }).click();
  await page.getByLabel("نام محصول", { exact: true }).fill("محصول سروری");
  await page
    .getByLabel("Client ID", { exact: true })
    .fill("browser-confidential");
  await page.locator("select[name=authType]").selectOption("confidential");
  await page
    .getByLabel("Redirect URI دقیق", { exact: true })
    .fill(config.origin + "/backend/callback");
  await page.getByRole("button", { name: "ثبت محصول" }).click();
  await page
    .getByRole("heading", { name: "کلید محرمانه (فقط همین‌بار)" })
    .waitFor();
  await page.getByRole("button", { name: "بستن و فراموش کردن" }).click();
  assert.equal(
    await page
      .getByRole("heading", { name: "کلید محرمانه (فقط همین‌بار)" })
      .count(),
    0,
  );
  await page.screenshot({
    path: join(out, "oauth-clients.png"),
    fullPage: true,
  });
  const portalPage = await context.newPage();
  await portalPage.goto(config.origin + "/developer");
  await portalPage.getByRole("button", { name: "ورود یکپارچه" }).click();
  await portalPage.getByRole("button", { name: "تأیید و ادامه" }).click();
  await portalPage
    .getByRole("heading", { name: "مدیریت اتصال سرویس‌ها" })
    .waitFor();
  await portalPage.getByLabel("سازمان پرتال").selectOption(org);
  await portalPage
    .getByLabel("محصول مقصد", { exact: true })
    .selectOption("client-a");
  await portalPage.getByRole("checkbox", { name: "orders.read" }).check();
  await portalPage
    .getByLabel("نام کلید", { exact: true })
    .fill("اتصال سرویس فروش");
  await portalPage.getByRole("button", { name: "ساخت API Key" }).click();
  await portalPage.getByRole("dialog").waitFor();
  const apiKey = await portalPage.getByLabel("کلید ایجاد شده").textContent();
  assert.match(apiKey, /^imbk_/);
  await portalPage.getByRole("button", { name: "بستن و فراموش کردن" }).click();
  assert.equal(await portalPage.getByRole("dialog").count(), 0);
  const apiCheck = await portalPage.request.post(
    config.origin + "/api/v1/service/api-key/check",
    {
      headers: { Authorization: "ApiKey " + apiKey },
      data: { resource: "client-a", permission: "orders.read" },
    },
  );
  assert.equal(apiCheck.status(), 201);
  assert.equal((await apiCheck.json()).allowed, true);
  await portalPage.getByRole("button", { name: "به‌روزرسانی مصرف" }).click();
  await portalPage.waitForFunction(() =>
    Array.from(document.querySelectorAll("tbody tr")).some(
      (row) =>
        row.textContent?.includes("اتصال سرویس فروش") &&
        row
          .querySelector("td:nth-child(5)")
          ?.textContent?.trim()
          .startsWith("۱"),
    ),
  );
  await portalPage.screenshot({
    path: join(out, "developer-portal.png"),
    fullPage: true,
  });
  const developerTheme = portalPage.getByRole("button",{name:"تغییر پوسته"});
  assert.equal(await portalPage.locator("html").getAttribute("data-imbria-theme"),"dark");
  await developerTheme.click();
  assert.equal(await portalPage.locator("html").getAttribute("data-imbria-theme"),"light");
  await portalPage.screenshot({path:join(out,"developer-light.png"),fullPage:true});
  await portalPage.getByRole("button",{name:"جمع کردن نوار کناری"}).click();
  assert.ok(await portalPage.locator(".developer-page").evaluate(e=>e.classList.contains("ui-nav-collapsed")));
  await portalPage.screenshot({path:join(out,"developer-compact-nav.png"),fullPage:true});
  await portalPage.getByRole("button",{name:"باز کردن نوار کناری"}).click();
  await developerTheme.click();
  await portalPage.evaluate(()=>localStorage.removeItem("imbria-appearance"));
  await portalPage.getByRole("button",{name:"OAuth Clients"}).click();
  await raceSwitch(portalPage,"سازمان پرتال","/api/v1/developer/organizations/", portalPage.getByText("client-a",{exact:true}).first());
  await portalPage.setViewportSize({width:390,height:844});
  const selectDevPage=async name=>{
    const nav=portalPage.getByRole("button",{name:"منوی پرتال"});
    if(await nav.getAttribute("aria-expanded")==="false") await nav.click();
    await portalPage.getByRole("button",{name,exact:true}).click();
    assert.equal(await nav.getAttribute("aria-expanded"),"false");
    assert.ok(await nav.evaluate(element=>element===document.activeElement));
  };
  await selectDevPage("کلیدهای API");
  assert.ok(await portalPage.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
  await portalPage.getByText("برای مشاهده ستون‌های دیگر، جدول را به صورت افقی حرکت دهید.",{exact:true}).waitFor();
  const wideTable=portalPage.getByRole("region",{name:"جدول کلیدهای API"});
  assert.ok(await wideTable.evaluate(element=>element.scrollWidth>element.clientWidth));
  await portalPage.screenshot({path:join(out,"developer-mobile.png"),fullPage:true});
  await selectDevPage("پلن‌های تجاری");
  await portalPage.getByLabel("محصول تجاری").selectOption("client-a");
  await portalPage.getByLabel("کد پلن").fill("erp-basic");
  await portalPage.getByLabel("نام پلن").fill("پلن حسابداری");
  await portalPage.getByLabel("قیمت (واحد خرد)").fill("150000");
  await portalPage.getByLabel("کد ماژول 1").fill("accounting");
  await portalPage.getByLabel("نام ماژول 1").fill("حسابداری");
  await portalPage.getByRole("button",{name:"افزودن ماژول"}).click();
  await portalPage.getByLabel("کد ماژول 2").fill("warehouse");
  await portalPage.getByLabel("نام ماژول 2").fill("انبارداری");
  await portalPage.getByRole("button",{name:"ثبت نسخه پلن"}).click();
  await portalPage.getByRole("button",{name:"ویرایش پلن پلن حسابداری"}).click();
  await portalPage.getByLabel("قیمت (واحد خرد)").fill("200000");
  await portalPage.getByRole("checkbox",{name:"فعال برای ارائه"}).uncheck();
  await portalPage.getByRole("button",{name:"ثبت نسخه پلن"}).click();
  await portalPage.getByText("پلن حسابداری · نسخه 2",{exact:true}).waitFor();
  await portalPage.getByRole("button",{name:"تاریخچه پلن پلن حسابداری"}).click();
  await portalPage.getByText("تاریخچه نسخه‌ها",{exact:true}).waitFor();
  assert.ok(await portalPage.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
  await portalPage.screenshot({path:join(out,"product-plans-mobile.png"),fullPage:true});
  await portalPage.getByLabel("محصول تجاری").selectOption("client-b");
  await portalPage.getByText("هنوز پلنی تعریف نشده است.",{exact:true}).waitFor();
  await selectDevPage("تنظیمات سازمان");
  const selectMode=portalPage.getByLabel("نوع مدیریت دسترسی");
  await selectMode.waitFor();
  assert.equal(await selectMode.inputValue(),"centralized");
  const saveMode=async value=>{
    await selectMode.selectOption(value);
    const response=portalPage.waitForResponse(r=>r.url().endsWith("/authorization-mode")&&r.request().method()==="POST");
    await portalPage.getByRole("button",{name:"ذخیره مدل دسترسی"}).click();
    assert.equal((await response).status(),201);
    await selectDevPage("کلیدهای API");
    await selectDevPage("تنظیمات سازمان");
    await selectMode.waitFor();
    assert.equal(await selectMode.inputValue(),value);
  };
  await saveMode("identity_only");
  await portalPage.screenshot({path:join(out,"authorization-mode-mobile.png"),fullPage:true});
  await saveMode("centralized");
  // Active vendor offer, separate from the previously disabled catalog test.
  await selectDevPage("پلن‌های تجاری");
  await portalPage.getByLabel("محصول تجاری").selectOption("client-a");
  await portalPage.getByLabel("کد پلن").fill("erp-license");
  await portalPage.getByLabel("نام پلن").fill("پلن ویژه قرارداد");
  await portalPage.getByLabel("قیمت (واحد خرد)").fill("100000");
  await portalPage.getByLabel("کد ماژول 1").fill("accounting");
  await portalPage.getByLabel("نام ماژول 1").fill("حسابداری");
  await portalPage.getByRole("button",{name:"ثبت نسخه پلن"}).click();
  await portalPage.getByText("پلن ویژه قرارداد · نسخه 1",{exact:true}).waitFor();
  await portalPage.getByLabel("کد پلن").fill("erp-license-free");
  await portalPage.getByLabel("نام پلن").fill("پلن رایگان Billing");
  await portalPage.getByLabel("قیمت (واحد خرد)").fill("0");
  await portalPage.getByLabel("کد ماژول 1").fill("accounting");
  await portalPage.getByLabel("نام ماژول 1").fill("حسابداری");
  await portalPage.getByRole("button",{name:"ثبت نسخه پلن"}).click();
  await portalPage.getByText("پلن رایگان Billing · نسخه 1",{exact:true}).waitFor();
  await portalPage.close();
  const {createClientSecret}=await import("../apps/api/dist/protocol/client-policy.js");
  const billingResource="browser-billing-resource",billingClient="browser-billing-job",billingPlanId=randomUUID();
  await db.query(`INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext) VALUES($1,$2,$1,'[]','[]','confidential',$3)`,[billingResource,org,createClientSecret(billingResource).ciphertext]);
  await db.query("INSERT INTO permissions(application_id,code) VALUES($1,'entitlement.fulfill')",[billingResource]);
  await db.query(`INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext,machine_target_id,machine_scopes,platform_managed) VALUES($1,$2,$1,'[]','[]','machine',$3,$4,'["entitlement.fulfill"]',true)`,[billingClient,org,createClientSecret(billingClient).ciphertext,billingResource]);
  // Platform operator assigns a vendor plan to an independent subscriber.
  await page.getByLabel("سازمان فعال").selectOption(otherOrg);
  await page.locator(".workspace-body[aria-busy=false]").waitFor();
  await page.getByRole("button",{name:"اشتراک و سیاست پلن",exact:true}).click();
  await page.getByLabel("محصول سازمان مشترک").selectOption("tenant-other");
  await page.getByLabel("کاتالوگ محصول فروشنده").selectOption("client-a");
  await page.getByLabel("ماژول accounting.read").selectOption("accounting");
  await page.getByRole("button",{name:"ثبت سیاست پلن",exact:true}).click();
  await page.getByText("اعمال پلن الزامی است",{exact:true}).waitFor();
  await page.getByLabel("پلن و نسخه").selectOption({label:"پلن ویژه قرارداد · نسخه 1 · 100000 IRR"});
  await page.getByLabel("مرجع قرارداد").fill("browser-synthetic-contract");
  await page.getByRole("button",{name:"ثبت مجوز قراردادی",exact:true}).click();
  await page.getByText("پلن ویژه قرارداد · نسخه 1",{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
  await page.screenshot({path:join(out,"entitlement-admin-mobile.png"),fullPage:true});
  await page.getByRole("button",{name:"لغو قرارداد",exact:true}).click();
  await page.getByRole("button",{name:"تأیید لغو",exact:true}).click();
  await page.getByText("لغو شده",{exact:true}).waitFor();
  await page.getByLabel("شناسه سازمان فروشنده").fill(org);
  await page.getByLabel("شناسه منبع Billing").fill(billingResource);
  await page.getByLabel("شناسه سرویس ماشین").fill(billingClient);
  await page.getByLabel("شناسه نسخه پلن Billing").fill(billingPlanId);
  await page.getByLabel("پلن رایگان Imbria").selectOption({label:"پلن رایگان Billing · نسخه 1 · IRR"});
  await page.getByRole("button",{name:"ثبت اتصال Billing",exact:true}).click();
  await page.getByText("نگاشت نسخه سرویس Billing ثبت شد.",{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
  await page.screenshot({path:join(out,"billing-binding-mobile.png"),fullPage:true});
  await page.getByRole("button",{name:"غیرفعال‌سازی اتصال",exact:true}).click();
  await page.getByRole("button",{name:"تأیید غیرفعال‌سازی",exact:true}).click();
  await page.getByText("اتصال Billing غیرفعال شد.",{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:940});
  await page.getByLabel("سازمان فعال").selectOption(org);
  await page.locator(".workspace-body[aria-busy=false]").waitFor();
  console.log("Browser: configured vendor catalog mapping, subscriber contract issuance and revocation verified.");

  console.log("Browser: both panels mobile width and delayed tenant response isolation verified.");
  console.log(
    "Browser: separate developer portal, scoped API key issuance and use verified.",
  );

  await page.getByRole("button", { name: "کاربران", exact: true }).click();
  await page.getByRole("heading", { name: "مدیریت عضویت کاربران" }).waitFor();
  const userSearch = page.getByRole("searchbox",{name:"جستجو در رکوردهای این جدول"}).last();
  await userSearch.fill("کاربر آزمایشی");
  await page.getByText("کاربر آزمایشی",{exact:true}).waitFor();
  assert.equal(await page.getByText("admin@example.test",{exact:true}).count(),0);
  await userSearch.fill("absent-test-record");
  await page.getByText("نتیجه‌ای پیدا نشد.",{exact:true}).waitFor();
  await userSearch.fill("");
  await page.screenshot({ path: join(out, "users.png"), fullPage: true });

  const inviteEmail = "invite-browser@example.test";
  await page.getByLabel("ایمیل دعوت‌شونده", { exact: true }).fill(inviteEmail);
  await page.getByRole("button", { name: "ارسال دعوت" }).click();
  await page.getByText(inviteEmail, { exact: true }).waitFor();
  await page.getByRole("button", { name: "صندوق ایمیل آزمایشی" }).click();
  await page
    .getByRole("heading", { name: "صندوق ایمیل محیط غیرتولیدی" })
    .waitFor();
  await page.getByRole("button", { name: "به‌روزرسانی" }).click();
  const link = await page
    .getByRole("link", { name: "بازکردن لینک آزمایشی" })
    .getAttribute("href");
  assert.ok(link);
  const accountContext = await browser.newContext({
    viewport: { width: 950, height: 750 },
  });
  const accountPage = await accountContext.newPage();
  await accountPage.goto(link);
  await accountPage.getByLabel("نام و نام خانوادگی").fill("کاربر دعوت‌شده");
  await accountPage
    .getByLabel("رمز عبور (برای حساب موجود، رمز فعلی)")
    .fill(pass);
  await accountPage.getByRole("button", { name: "تأیید", exact: true }).click();
  await accountPage
    .getByText("عملیات با موفقیت انجام شد.", { exact: false })
    .waitFor();
  await accountPage.getByRole("link", { name: "ورود به حساب" }).click();
  await accountPage.getByRole("button", { name: "ورود یکپارچه" }).click();
  await accountPage
    .getByLabel("نام کاربری، ایمیل یا شماره موبایل")
    .fill(inviteEmail);
  await accountPage.getByLabel("رمز عبور", { exact: true }).fill(pass);
  await accountPage.getByRole("button", { name: "ورود", exact: true }).click();
  await accountPage.getByRole("button", { name: "تأیید و ادامه" }).click();
  await accountPage.getByRole("heading", { name: "امنیت حساب من" }).waitFor();
  await accountPage.getByLabel("رمز فعلی").fill(pass);
  await accountPage
    .getByRole("button", { name: "تنظیم احراز هویت دومرحله‌ای" })
    .click();
  await accountPage.getByLabel("کد شش‌رقمی Authenticator").waitFor();
  const mfaSecret = await accountPage
    .locator(".chips span")
    .first()
    .textContent();
  const mfaGenerator = new OTPAuth.TOTP({
    secret: OTPAuth.Secret.fromBase32(mfaSecret),
    period: 30,
    digits: 6,
    algorithm: "SHA1",
  });
  await accountPage
    .getByLabel("کد شش‌رقمی Authenticator")
    .fill(mfaGenerator.generate());
  await accountPage
    .getByRole("button", { name: "فعال‌سازی", exact: true })
    .click();
  await accountPage
    .getByText("کدهای بازیابی را در محل امن نگه دارید.", { exact: false })
    .waitFor();
  const recovery = await accountPage
    .locator(".chips span")
    .first()
    .textContent();
  // Never capture the TOTP secret or recovery codes in artifacts.
  await accountPage.getByRole("button", { name: "ورود مجدد" }).click();
  await accountPage.getByRole("button", { name: "ورود یکپارچه" }).click();
  await accountPage
    .getByLabel("نام کاربری، ایمیل یا شماره موبایل")
    .fill(inviteEmail);
  await accountPage.getByLabel("رمز عبور", { exact: true }).fill(pass);
  await accountPage.getByRole("button", { name: "ورود", exact: true }).click();
  await accountPage.getByLabel("کد Authenticator یا کد بازیابی").waitFor();
  await accountPage.screenshot({
    path: join(out, "mfa-challenge.png"),
    fullPage: true,
  });
  await accountPage.getByLabel("کد Authenticator یا کد بازیابی").fill(recovery);
  await accountPage.getByRole("button", { name: "ورود", exact: true }).click();
  // Grant was revoked by enrollment, so new consent may be needed.
  await accountPage.getByRole("button", { name: "تأیید و ادامه" }).click();
  await accountPage.getByRole("heading", { name: "امنیت حساب من" }).waitFor();
  await accountPage
    .getByText("احراز هویت دومرحله‌ای فعال است.", { exact: false })
    .waitFor();
  await accountContext.close();
  console.log(
    "Browser: invitation, user-selected password, MFA enrollment and recovery-code sign-in verified.",
  );

  await page.goto(config.origin + "/client-a");
  await page.getByRole("button", { name: "ورود یکپارچه" }).click();
  // Console/Developer platform realm is not a product tenant login.
  await page.getByLabel("نام کاربری، ایمیل یا شماره موبایل").fill("admin");
  await page.getByLabel("رمز عبور", { exact: true }).fill(pass);
  await page.getByRole("button", { name: "ورود", exact: true }).click();
  await page.getByRole("button", { name: "تأیید و ادامه" }).click();
  await page.getByRole("heading", { name: "ورود یکپارچه موفق بود" }).waitFor();
  await page.goto(config.origin + "/client-b");
  await page.getByRole("button", { name: "ورود یکپارچه" }).click();
  await page.getByRole("button", { name: "تأیید و ادامه" }).click();
  await page.getByRole("heading", { name: "ورود یکپارچه موفق بود" }).waitFor();
  await page.getByText("اطلاعات دریافتی از Imbria", { exact: true }).waitFor();
  assert.equal(
    await page.getByText("شماره همراه:", { exact: false }).count(),
    0,
  );
  assert.equal(await page.getByText("reader", { exact: true }).count(), 0);
  assert.equal(await page.getByLabel("رمز عبور", { exact: true }).count(), 0);
  await page.screenshot({
    path: join(out, "client-b-sso.png"),
    fullPage: true,
  });
  // Independent UI served from a second HTTP origin, same-site and approved.
  await db.query("UPDATE applications SET login_ui_origin=$2 WHERE id=$1", [
    "client-a",
    "http://127.0.0.1:18082",
  ]);
  const customContext = await browser.newContext({
    viewport: { width: 950, height: 750 },
  });
  const customPage = await customContext.newPage();
  await customPage.goto(config.origin + "/client-a");
  await customPage.getByRole("button", { name: "ورود یکپارچه" }).click();
  await customPage
    .getByRole("heading", { name: "Sign in to your account" })
    .waitFor();
  assert.equal(new URL(customPage.url()).origin, "http://127.0.0.1:18082");
  await customPage.getByLabel("Username, email or mobile").fill("member");
  await customPage.screenshot({
    path: join(out, "custom-login.png"),
    fullPage: true,
  });
  await customPage.getByLabel("Password", { exact: true }).fill(pass);
  await customPage
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await customPage.getByRole("button", { name: "Allow", exact: true }).click();
  await customPage
    .getByRole("heading", { name: "ورود یکپارچه موفق بود" })
    .waitFor();
  await customPage.goto(config.origin + "/client-b");
  await customPage.getByRole("button", { name: "ورود یکپارچه" }).click();
  await customPage.getByRole("button", { name: "تأیید و ادامه" }).click();
  await customPage
    .getByRole("heading", { name: "ورود یکپارچه موفق بود" })
    .waitFor();
  await customContext.close();
  const founderContext = await browser.newContext({
    viewport: { width: 1250, height: 850 },
  });
  const founderPage = await founderContext.newPage();
  const founderEmail = "founder-browser@example.test";
  await founderPage.goto(config.origin + "/developer");
  await founderPage.getByRole("link", { name: "ثبت سازمان جدید" }).click();
  await founderPage
    .getByLabel("نام سازمان", { exact: true })
    .fill("شرکت ایمبریا");
  await founderPage.getByLabel("شناسه یکتا (لاتین)").fill("founder-browser");
  await founderPage.getByLabel("ایمیل مالک سازمان").fill(founderEmail);
  await founderPage.getByRole("button", { name: "ارسال لینک تأیید" }).click();
  await founderPage.getByText("در صورت امکان ثبت", { exact: false }).waitFor();
  const { decryptCode } =
    await import("../apps/api/dist/notification/service.js");
  const [signupNotice] = await db.query(
    "SELECT action_id,ciphertext FROM account_notices WHERE recipient=$1 AND kind='onboard'",
    [founderEmail],
  );
  await founderPage.goto(
    decryptCode("account:" + signupNotice.action_id, signupNotice.ciphertext),
  );
  await founderPage.getByLabel("نام و نام خانوادگی").fill("مدیر سازمان");
  await founderPage
    .getByLabel("رمز عبور (برای حساب موجود، رمز فعلی)")
    .fill(pass);
  await founderPage.getByRole("button", { name: "ایجاد سازمان" }).click();
  await founderPage
    .getByRole("link", { name: "ورود به پرتال توسعه‌دهندگان" })
    .click();
  await founderPage.getByRole("button", { name: "ورود یکپارچه" }).click();
  await founderPage
    .getByLabel("نام کاربری، ایمیل یا شماره موبایل")
    .fill(founderEmail);
  await founderPage.getByLabel("رمز عبور", { exact: true }).fill(pass);
  await founderPage.getByRole("button", { name: "ورود", exact: true }).click();
  await founderPage.getByRole("button", { name: "تأیید و ادامه" }).click();
  await founderPage.getByRole("button", { name: "تنظیمات سازمان" }).click();
  await founderPage
    .getByText("پلن و سهمیه: starter", { exact: true })
    .waitFor();
  await founderPage.getByLabel("نام نمایشی").fill("شرکت ایمبریا توسعه");
  await founderPage.getByRole("button", { name: "ذخیره برند" }).click();
  await founderPage.getByText("تغییر ثبت شد.", { exact: true }).waitFor();
  await founderPage.screenshot({
    path: join(out, "saas-organization.png"),
    fullPage: true,
  });
  await founderContext.close();
  console.log(
    "Browser: email-verified organization onboarding, founder portal, quotas and branding verified.",
  );

  console.log(
    "Independent custom renderer used versioned API and preserved SSO.",
  );
  console.log(
    "Browser acceptance passed: admin login, user navigation, sandbox inbox, SSO across two distinct clients.",
  );
} finally {
  await browser?.close();
  await new Promise((r) => renderer.close(r));
  await app.close();
  rmSync(temp, { recursive: true, force: true });
}
