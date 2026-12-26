import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Req,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import {
  parse,
  uuid,
  slug,
  name,
  email,
  password,
} from "../platform/validation.js";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { config } from "../platform/config.js";
import { CaptchaService } from "../security/captcha.js";
import { SaasService, signupToken } from "./service.js";
const hostname = z.string().min(4).max(253);
@Controller("api/v1/saas")
export class SaasController {
  constructor(
    private service: SaasService,
    private captcha: CaptchaService,
  ) {}
  private origin(r: Request) {
    if (r.get("origin") !== config.origin) throw new ForbiddenException();
  }
  @Get("plans") plans() {
    return this.service.plans();
  }
  @Post("signup")
  async signup(@Req() r: Request, @Body() b: unknown) {
    this.origin(r);
    const x = parse(
      z
        .object({
          slug,
          name,
          email,
          captchaToken: z.string().max(2048).optional(),
        })
        .strict(),
      b,
    );
    await this.captcha.verify(x.captchaToken, config.origin, "iam_invite");
    return this.service.request(x, r.ip ?? "unknown");
  }
  @Post("signup/accept")
  accept(@Req() r: Request, @Body() b: unknown) {
    this.origin(r);
    return this.service.accept(
      parse(
        z
          .object({ token: z.string().regex(signupToken), name, password })
          .strict(),
        b,
      ),
      r.ip ?? "unknown",
    );
  }
  @Get("organizations/:org")
  @UseGuards(TokenGuard)
  overview(@Req() r: ApiRequest, @Param("org") org: string) {
    return this.service.overview(r.principal, parse(uuid, org));
  }
  @Patch("organizations/:org/plan")
  @UseGuards(TokenGuard)
  plan(@Req() r: ApiRequest, @Param("org") org: string, @Body() b: unknown) {
    return this.service.assignPlan(
      r.principal,
      parse(uuid, org),
      parse(z.object({ planId: slug }).strict(), b).planId,
    );
  }
  @Post("plans")
  @UseGuards(TokenGuard)
  updatePlan(@Req() r: ApiRequest, @Body() b: unknown) {
    const cap = z.number().int().min(1).max(10000000);
    return this.service.updatePlan(
      r.principal,
      parse(
        z
          .object({
            id: slug,
            name,
            members: cap,
            apps: cap,
            keys: cap,
            checks: cap,
          })
          .strict(),
        b,
      ),
    );
  }
  @Patch("organizations/:org/branding")
  @UseGuards(TokenGuard)
  branding(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({ name, color: z.string().regex(/^#[0-9a-fA-F]{6}$/) }).strict(),
      b,
    );
    return this.service.branding(
      r.principal,
      parse(uuid, org),
      x.name,
      x.color,
    );
  }
  @Post("organizations/:org/domains")
  @UseGuards(TokenGuard)
  domain(@Req() r: ApiRequest, @Param("org") org: string, @Body() b: unknown) {
    return this.service.domainRequest(
      r.principal,
      parse(uuid, org),
      parse(z.object({ hostname }).strict(), b).hostname,
    );
  }
  @Post("organizations/:org/domains/verify")
  @UseGuards(TokenGuard)
  verify(@Req() r: ApiRequest, @Param("org") org: string, @Body() b: unknown) {
    return this.service.domainVerify(
      r.principal,
      parse(uuid, org),
      parse(z.object({ hostname }).strict(), b).hostname,
    );
  }
}
