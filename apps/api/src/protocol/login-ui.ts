import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import type { Request, Response, NextFunction } from "express";
import { getDomain } from "tldts";
import { Database } from "../platform/db.js";
import { config } from "../platform/config.js";

// An external login renderer sees credentials typed into its own page. Only
// operator-vetted, same-site origins may host such a trusted renderer.
function canonicalOrigin(raw: string): URL | undefined {
  try {
    const url = new URL(raw);
    if (url.origin !== raw || url.username || url.password) return;
    if (url.protocol === "https:") return url;
    if (
      !config.secureTransport &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      return url;
  } catch {
    /* malformed origin */
  }
}
export function trustedRendererOrigin(raw: string): boolean {
  const renderer = canonicalOrigin(raw),
    central = canonicalOrigin(config.origin);
  if (!renderer || !central || renderer.protocol !== central.protocol)
    return false;
  const site = (url: URL) =>
    getDomain(url.hostname, { allowPrivateDomains: true }) ?? url.hostname;
  return (
    site(renderer) === site(central) &&
    (process.env.IAM_TRUSTED_LOGIN_UI_ORIGINS ?? "")
      .split(",")
      .map((x) => x.trim())
      .includes(raw)
  );
}
@Injectable()
export class LoginUiPolicy {
  constructor(private db: Database) {}
  validateConfiguredOrigin(origin: string | null) {
    if (origin !== null && !trustedRendererOrigin(origin))
      throw new BadRequestException(
        "Login UI must be an operator-approved, same-site origin",
      );
  }
  async branding(clientId: string) {
    const [row] = await this.db.query(
      "SELECT o.brand_name,o.brand_color FROM applications a JOIN organizations o ON o.id=a.organization_id WHERE a.id=$1 AND a.enabled AND o.enabled",
      [clientId],
    );
    return row?.brand_name
      ? {
          name: row.brand_name,
          color: /^#[0-9a-fA-F]{6}$/.test(row.brand_color ?? "")
            ? row.brand_color
            : null,
        }
      : null;
  }
  async originForClient(clientId: string): Promise<string> {
    if (
      [
        "imbria-console",
        "imbria-account",
        "imbria-developer",
        "imbria-sandbox-inbox",
        "iam-console",
        "iam-account",
        "iam-developer",
      ].includes(clientId)
    )
      return config.origin;
    const [row] = await this.db.query(
      "SELECT a.login_ui_origin FROM applications a JOIN organizations o ON o.id=a.organization_id WHERE a.id=$1 AND a.enabled AND o.enabled",
      [clientId],
    );
    const approved = row?.login_ui_origin;
    return typeof approved === "string" && trustedRendererOrigin(approved)
      ? approved
      : config.origin;
  }
  async assertRequestOrigin(req: Request, clientId: string, required = true) {
    const origin = req.get("origin");
    if (!origin && !required) return;
    const expected = await this.originForClient(clientId);
    if (
      origin !== config.origin &&
      (origin !== expected || !trustedRendererOrigin(origin))
    )
      throw new ForbiddenException("Invalid login UI origin");
  }
  // Preflight has no cookies, so derive the client only from the persisted
  // interaction, never a body/header/query-supplied client id. An actual request
  // must still pass oidc-provider's signed interaction cookie check.
  cors() {
    return async (req: Request, res: Response, next: NextFunction) => {
      const m = req.path.match(
        /^\/interaction\/([A-Za-z0-9_-]+)\/api\/v1\/(details|password|otp\/request|otp\/verify|google|enterprise|consent|cancel|mfa\/verify)$/,
      );
      if (!m) return next();
      const origin = req.get("origin");
      if (!origin || origin === config.origin) return next();
      res.vary("Origin");
      try {
        const [record] = await this.db.query(
          "SELECT payload FROM oidc_records WHERE model='Interaction' AND id=$1 AND expires_at>now()",
          [m[1]],
        );
        if (
          !record ||
          (await this.originForClient(
            String(record.payload?.params?.client_id),
          )) !== origin ||
          !trustedRendererOrigin(origin)
        ) {
          res.status(403).json({ message: "Invalid login UI origin" });
          return;
        }
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        if (req.method === "OPTIONS") {
          const method = req.get("access-control-request-method");
          const headers = (req.get("access-control-request-headers") ?? "")
            .split(",")
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean);
          if (
            !["GET", "POST"].includes(method ?? "") ||
            headers.some((h) => h !== "content-type")
          ) {
            res.sendStatus(403);
            return;
          }
          res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
          res.setHeader("Access-Control-Allow-Headers", "Content-Type");
          res.setHeader("Access-Control-Max-Age", "60");
          res.status(204).end();
          return;
        }
        next();
      } catch {
        res.status(503).json({ message: "Login policy unavailable" });
      }
    };
  }
}
