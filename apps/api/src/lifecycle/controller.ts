import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  Req,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { config } from "../platform/config.js";
import { parse, email, uuid, name, password } from "../platform/validation.js";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { CaptchaService } from "../security/captcha.js";
import { MfaService, validMfaCode } from "../identity/mfa.js";
import { AccountLifecycleService, validActionToken } from "./service.js";
const token = z.string().regex(validActionToken);
@Controller("api/v1")
export class LifecycleController {
  constructor(
    private service: AccountLifecycleService,
    private mfa: MfaService,
    private captcha: CaptchaService,
  ) {}
  private self(r: ApiRequest) {
    if (!["imbria-account", "imbria-console"].includes(r.principal.client))
      throw new ForbiddenException();
    return r.principal.id;
  }
  private origin(req: Request) {
    if (req.get("origin") !== config.origin)
      throw new ForbiddenException("Invalid origin");
  }
  @Post("organizations/:org/invitations")
  @UseGuards(TokenGuard)
  invite(@Req() r: ApiRequest, @Param("org") org: string, @Body() b: unknown) {
    const x = parse(z.object({ email }).strict(), b);
    return this.service.invite(r.principal, parse(uuid, org), x.email);
  }
  @Get("organizations/:org/invitations")
  @UseGuards(TokenGuard)
  invitations(@Req() r: ApiRequest, @Param("org") org: string) {
    return this.service.invites(r.principal, parse(uuid, org));
  }
  @Patch("organizations/:org/invitations/:id/revoke")
  @UseGuards(TokenGuard)
  revoke(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.service.revoke(r.principal, parse(uuid, org), parse(uuid, id));
  }
  @Get("sandbox/account-messages")
  @UseGuards(TokenGuard)
  messages(@Req() r: ApiRequest) {
    return this.service.sandbox(r.principal);
  }
  @Post("account/invite/accept")
  async accept(@Req() r: Request, @Body() b: unknown) {
    this.origin(r);
    const x = parse(
      z
        .object({
          token,
          name,
          password,
          captchaToken: z.string().max(2048).optional(),
        })
        .strict(),
      b,
    );
    await this.captcha.verify(x.captchaToken, config.origin, "iam_invite");
    return this.service.accept(x.token, x.name, x.password, r.ip ?? "unknown");
  }
  @Post("account/password/reset/request")
  async request(@Req() r: Request, @Body() b: unknown) {
    this.origin(r);
    const x = parse(
      z
        .object({ email, captchaToken: z.string().max(2048).optional() })
        .strict(),
      b,
    );
    await this.captcha.verify(x.captchaToken, config.origin, "iam_recover");
    return this.service.resetRequest(x.email, r.ip ?? "unknown");
  }
  @Post("account/password/reset/complete")
  complete(@Req() r: Request, @Body() b: unknown) {
    this.origin(r);
    const x = parse(z.object({ token, password }).strict(), b);
    return this.service.resetComplete(x.token, x.password, r.ip ?? "unknown");
  }

  @Get("account/mfa")
  @UseGuards(TokenGuard)
  mfaStatus(@Req() r: ApiRequest) {
    return this.mfa.status(this.self(r));
  }
  @Post("account/mfa/enroll")
  @UseGuards(TokenGuard)
  mfaEnroll(@Req() r: ApiRequest, @Body() b: unknown) {
    this.origin(r);
    const x = parse(
      z.object({ password: z.string().min(1).max(256) }).strict(),
      b,
    );
    return this.mfa.begin(this.self(r), x.password, r.ip ?? "unknown");
  }
  @Post("account/mfa/confirm")
  @UseGuards(TokenGuard)
  confirm(@Req() r: ApiRequest, @Body() b: unknown) {
    this.origin(r);
    const x = parse(
      z.object({ code: z.string().regex(/^\d{6}$/) }).strict(),
      b,
    );
    return this.mfa.confirm(this.self(r), x.code, r.ip ?? "unknown");
  }
  @Post("account/mfa/disable")
  @UseGuards(TokenGuard)
  disable(@Req() r: ApiRequest, @Body() b: unknown) {
    this.origin(r);
    const x = parse(
      z
        .object({
          password: z.string().min(1).max(256),
          code: z.string().regex(validMfaCode),
        })
        .strict(),
      b,
    );
    return this.mfa.disable(
      this.self(r),
      x.password,
      x.code,
      r.ip ?? "unknown",
    );
  }
}
