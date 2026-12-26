import {
  Injectable,
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { Database } from "../platform/db.js";
import { config } from "../platform/config.js";
type Verification = { success: boolean; hostname?: string; action?: string };
export function validTurnstileResponse(
  response: Verification,
  hostname: string,
  action: string,
) {
  return (
    response.success === true &&
    response.hostname === hostname &&
    response.action === action
  );
}
@Injectable()
export class CaptchaService {
  constructor(private db: Database) {}
  metadata() {
    return config.captchaMode === "turnstile"
      ? {
          required: true,
          siteKey: process.env.TURNSTILE_SITE_KEY,
          provider: "turnstile",
        }
      : { required: false };
  }
  async verify(
    token: string | undefined,
    origin: string,
    action: "iam_login" | "iam_recover" | "iam_invite",
    transport: typeof fetch = fetch,
  ) {
    if (config.captchaMode !== "turnstile") return;
    if (!token || token.length > 2048)
      throw new BadRequestException("CAPTCHA required");
    const hostname = new URL(origin).hostname;
    try {
      const response = await transport(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          body: new URLSearchParams({
            secret: process.env.TURNSTILE_SECRET_KEY!,
            response: token,
          }),
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!response.ok)
        throw new ServiceUnavailableException("CAPTCHA provider unavailable");
      const result = (await response.json()) as Verification;
      if (!validTurnstileResponse(result, hostname, action))
        throw new BadRequestException("Invalid CAPTCHA");
      const digest = createHash("sha256").update(token).digest("hex");
      const inserted = await this.db.query(
        "INSERT INTO captcha_consumptions(digest,expires_at) VALUES($1,now()+interval '10 minutes') ON CONFLICT DO NOTHING RETURNING digest",
        [digest],
      );
      if (!inserted.length)
        throw new BadRequestException("CAPTCHA already used");
      await this.db.query(
        "DELETE FROM captcha_consumptions WHERE expires_at<=now()",
      );
    } catch (e) {
      if (
        e instanceof BadRequestException ||
        e instanceof ServiceUnavailableException
      )
        throw e;
      throw new ServiceUnavailableException("CAPTCHA provider unavailable");
    }
  }
}
