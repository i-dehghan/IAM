import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const dir = new URL("./", import.meta.url);
export function createRenderer(issuerOrigin = "http://localhost:8080") {
  const origin = new URL(issuerOrigin).origin;
  return http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'self'; connect-src 'self' ${origin}; frame-ancestors 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; base-uri 'none'; form-action 'none'`,
    );
    const path = new URL(req.url, "http://localhost").pathname;
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    if (path === "/config.json") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ issuerOrigin: origin }));
      return;
    }
    const entry = /^\/interaction\/[A-Za-z0-9_-]+$/.test(path)
      ? ["index.html", "text/html; charset=utf-8"]
      : path === "/login.js"
        ? ["login.js", "text/javascript; charset=utf-8"]
        : path === "/style.css"
          ? ["style.css", "text/css; charset=utf-8"]
          : null;
    if (!entry) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Type", entry[1]);
    res.end(await readFile(new URL(entry[0], dir)));
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.UI_PORT ?? 5173);
  createRenderer(process.env.IAM_ORIGIN).listen(port, "127.0.0.1", () =>
    console.log("Custom renderer listening on port " + port),
  );
}
