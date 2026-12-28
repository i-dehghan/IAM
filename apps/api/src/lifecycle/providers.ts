import {
  Controller,
  Get,
  Req,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { IdentityService } from "../identity/service.js";
import { Database } from "../platform/db.js";
import { config, remoteSms } from "../platform/config.js";
@Controller("api/v1/providers")
@UseGuards(TokenGuard)
export class ProviderStatusController {
  constructor(
    private identities: IdentityService,
    private db: Database,
  ) {}
  @Get("status")
  async status(@Req() r: ApiRequest) {
    const u = await this.identities.user(r.principal.id);
    if (r.principal.client !== "imbria-console" || !u?.platform_admin)
      throw new ForbiddenException();
    const [sms, email] = await Promise.all([
      this.db.query(
        "SELECT state,count(*)::int AS count FROM otp_delivery GROUP BY state",
      ),
      this.db.query(
        "SELECT state,count(*)::int AS count FROM account_notices GROUP BY state",
      ),
    ]);
    return {
      google: {
        configured: config.googleEnabled,
        callback: config.origin + "/federation/google/callback",
        liveVerified: false,
      },
      sms: {
        mode: config.otpMode,
        configured:
          config.otpMode === "kavenegar" &&
          !!(remoteSms || (process.env.KAVENEGAR_API_KEY && process.env.KAVENEGAR_TEMPLATE)),
        transport: remoteSms ? "remote" : "local",
        queue: sms,
        liveVerified: false,
      },
      email: {
        mode: config.emailMode,
        configured: config.emailMode === "smtp",
        queue: email,
        liveVerified: false,
      },
      captcha: {
        mode: config.captchaMode,
        configured: config.captchaMode === "turnstile",
        liveVerified: false,
      },
    };
  }
}
