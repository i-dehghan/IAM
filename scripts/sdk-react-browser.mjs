import { build } from "vite";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";
const out = await mkdtemp(join(tmpdir(), "imbria-react-sdk-"));
let server,
  browser,
  profileCalls = 0,
  mutations = 0,
  profileDenied = false;
const requests = [];
try {
  await build({
    root: resolve("examples/react-sdk"),
    build: { outDir: out, emptyOutDir: true },
    logLevel: "warn",
  });
  server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/imbria-bff/")) {
      requests.push({
        path,
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
      });
      const json = (status, value) => {
        res.writeHead(status, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify(value));
      };
      if (path === "/imbria-bff/csrf")
        return json(200, { csrfToken: "fixture-csrf" });
      if (path.endsWith("/profile")) {
        const call = ++profileCalls;
        const deny = profileDenied;
        await new Promise((r) => setTimeout(r, call === 2 ? 700 : 60));
        return deny
          ? json(401, { secret: "must not surface" })
          : json(200, {
              name: "Fixture " + call,
              organizationId: "fixture-tenant",
              permissions: [],
              application: "fixture-product",
            });
      }
      if (path.endsWith("/access/me"))
        return json(200, { permissions: ["orders.read"] });
      if (path.endsWith("/access/check")) {
        if (req.headers["x-csrf-token"] !== "fixture-csrf")
          return json(403, {});
        ++mutations;
        await new Promise((r) => setTimeout(r, 200));
        return json(200, { allowed: true });
      }
      return json(404, {});
    }
    const file = path === "/" ? join(out, "index.html") : join(out, path);
    try {
      const data = await readFile(file);
      res.writeHead(200, {
        "content-type": path.endsWith(".js")
          ? "text/javascript"
          : path.endsWith(".css")
            ? "text/css"
            : "text/html",
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({
    executablePath: process.env.IAM_BROWSER_EXECUTABLE || undefined,
    headless: true,
    args: ["--no-sandbox"],
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByText("Fixture 1", { exact: true }).waitFor();
  await page.getByRole("button", { name: "دسترسی‌ها" }).click();
  await page.getByText("orders.read", { exact: true }).waitFor();
  await page.getByRole("button", { name: "بررسی", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "مجاز" }).waitFor();
  assert.equal(mutations, 1);
  await Promise.all([
    page.waitForRequest((r) => r.url().endsWith("/profile")),
    page.getByRole("button", { name: "بروزرسانی" }).click(),
  ]);
  await page.getByRole("button", { name: "نشست جدید" }).click();
  await page.getByText("Fixture 3", { exact: true }).waitFor();
  assert.equal(await page.getByText("Fixture 2", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "تغییر رنگ" }).click();
  assert.equal(
    await page
      .locator("main")
      .evaluate((e) => e.style.getPropertyValue("--accent")),
    "#12866e",
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.screenshot({
    path: join(tmpdir(), "imbria-react-sdk-mobile.png"),
    fullPage: true,
  });
  profileDenied = true;
  await page.getByRole("button", { name: "بروزرسانی" }).click();
  await page.getByRole("alert").waitFor();
  assert.equal(await page.getByText("Fixture 3", { exact: true }).count(), 0);
  assert.equal(
    requests.some((r) => r.authorization !== undefined),
    false,
  );
  assert.equal(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
    0,
  );
  console.log(
    "React SDK Chromium mobile: query, scope-change abort/stale suppression, mutation, CSRF header, theme, unauthorized, no browser token/storage; PASS",
  );
} finally {
  await browser?.close();
  if (server) {
    server.closeAllConnections();
    server.close();
  }
  await rm(out, { recursive: true, force: true });
}
