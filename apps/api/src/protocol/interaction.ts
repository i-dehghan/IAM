import {
  Body,
  Controller,
  Get,
  Post,
  Param,
  Req,
  Res,
  BadRequestException,
  ForbiddenException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { INBOX_CLIENT } from "../sandbox-inbox/policy.js";
import { config } from "../platform/config.js";
import { OidcService } from "../protocol/service.js";
import { CaptchaService } from "../security/captcha.js";
import { MfaService, validMfaCode } from "../identity/mfa.js";
import { IdentityService } from "../identity/service.js";
import { LoginUiPolicy } from "./login-ui.js";
import { parse } from "../platform/validation.js";
import { Database } from "../platform/db.js";
import { enterpriseLoginMethod } from "../federation/enterprise-policy.js";
@Controller("interaction")
export class InteractionController {
  constructor(
    private oidc: OidcService,
    private identity: IdentityService,
    private loginUi: LoginUiPolicy,
    private mfa: MfaService,
    private captcha: CaptchaService,
    private db: Database,
  ) {}
  private async details(uid: string, req: Request, res: Response) {
    try {
      const item = await this.oidc.provider.interactionDetails(req, res);
      if (item.uid !== uid) throw new Error();
      return item;
    } catch {
      throw new BadRequestException("Login request expired");
    }
  }
  @Get([":uid/details", ":uid/api/v1/details"])
  async get(
    @Param("uid") uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    await this.loginUi.assertRequestOrigin(
      req,
      String(i.params.client_id),
      false,
    );
    const client = await this.oidc.provider.Client.find(
      String(i.params.client_id),
    );
    const enterprise = await enterpriseLoginMethod(this.db, String(i.params.client_id));
    return {
      uid,
      ...enterprise,
      apiVersion: "1",
      branding: await this.loginUi.branding(String(i.params.client_id)),
      captcha: this.captcha.metadata(),
      mfaRequired: await this.mfa.pending(uid, String(i.params.client_id)),
      clientId: String(i.params.client_id),
      prompt: i.prompt.name,
      client: client?.clientName ?? String(i.params.client_id),
      scopes: String(i.params.scope ?? "").split(" "),
      otpEnabled: !enterprise.enterpriseOnly && i.params.client_id !== INBOX_CLIENT && config.otpMode !== "disabled",
      googleEnabled: !enterprise.enterpriseOnly && i.params.client_id !== INBOX_CLIENT && config.googleEnabled,
    };
  }
  @Post([":uid/password", ":uid/api/v1/password"])
  async password(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, String(i.params.client_id));
    if (i.prompt.name !== "login")
      throw new BadRequestException("Wrong interaction");
    const input = parse(
      z
        .object({
          identifier: z.string().min(1).max(254),
          password: z.string().min(1).max(256),
          captchaToken: z.string().max(2048).optional(),
        })
        .strict(),
      body,
    );
    await this.captcha.verify(
      input.captchaToken,
      req.get("origin") ?? config.origin,
      "iam_login",
    );
    const u = await this.identity.password(
      input.identifier,
      input.password,
      String(i.params.client_id),
      req.ip ?? "unknown",
    );
    if (await this.mfa.prepare(uid, u.id, String(i.params.client_id), "pwd"))
      return { mfaRequired: true };
    return {
      redirect: await this.oidc.provider.interactionResult(
        req,
        res,
        { login: { accountId: u.id, amr: ["pwd"] } },
        { mergeWithLastSubmission: false },
      ),
    };
  }
  @Post([":uid/otp/request", ":uid/api/v1/otp/request"])
  async requestOtp(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, String(i.params.client_id));
    if (i.prompt.name !== "login")
      throw new BadRequestException("Wrong interaction");
    const { mobile, captchaToken } = parse(
      z
        .object({
          mobile: z.string().min(10).max(25),
          captchaToken: z.string().max(2048).optional(),
        })
        .strict(),
      body,
    );
    // Never send the code back to the browser. The isolated test transport is invoked directly in tests.
    await this.captcha.verify(
      captchaToken,
      req.get("origin") ?? config.origin,
      "iam_login",
    );
    await this.identity.requestOtp(
      uid,
      mobile,
      String(i.params.client_id),
      req.ip ?? "unknown",
    );
    return { accepted: true };
  }
  @Post([":uid/otp/verify", ":uid/api/v1/otp/verify"])
  async verify(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, String(i.params.client_id));
    if (i.prompt.name !== "login")
      throw new BadRequestException("Wrong interaction");
    const { code } = parse(
      z.object({ code: z.string().regex(/^\d{6}$/) }).strict(),
      body,
    );
    const u = await this.identity.verifyOtp(
      uid,
      code,
      String(i.params.client_id),
      req.ip ?? "unknown",
    );
    if (await this.mfa.prepare(uid, u.id, String(i.params.client_id), "otp"))
      return { mfaRequired: true };
    return {
      redirect: await this.oidc.provider.interactionResult(
        req,
        res,
        { login: { accountId: u.id, amr: ["otp"] } },
        { mergeWithLastSubmission: false },
      ),
    };
  }
  @Post([":uid/consent", ":uid/api/v1/consent"])
  async consent(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, String(i.params.client_id));
    if (i.prompt.name !== "consent")
      throw new BadRequestException("Wrong interaction");
    const { accept } = parse(z.object({ accept: z.boolean() }).strict(), body);
    if (!accept)
      return {
        redirect: await this.oidc.provider.interactionResult(
          req,
          res,
          { error: "access_denied", error_description: "Consent declined" },
          { mergeWithLastSubmission: false },
        ),
      };
    const id = i.session?.accountId,
      client = String(i.params.client_id);
    if (!id || !(await this.identity.allowed(id, client)))
      throw new ForbiddenException();
    const grant = i.grantId
      ? await this.oidc.provider.Grant.find(i.grantId)
      : new this.oidc.provider.Grant({ accountId: id, clientId: client });
    if (!grant || grant.accountId !== id || grant.clientId !== client)
      throw new BadRequestException("Invalid grant");
    const details = i.prompt.details as any;
    if (details.missingOIDCScope)
      grant.addOIDCScope(details.missingOIDCScope.join(" "));
    if (details.missingOIDCClaims)
      grant.addOIDCClaims(details.missingOIDCClaims);
    const grantId = await grant.save();
    return {
      redirect: await this.oidc.provider.interactionResult(
        req,
        res,
        { consent: { grantId } },
        { mergeWithLastSubmission: true },
      ),
    };
  }

  @Post(":uid/api/v1/cancel")
  async cancel(
    @Param("uid") uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, String(i.params.client_id));
    return {
      redirect: await this.oidc.provider.interactionResult(
        req,
        res,
        { error: "access_denied", error_description: "Login cancelled" },
        { mergeWithLastSubmission: false },
      ),
    };
  }

  @Post(":uid/api/v1/mfa/verify")
  async verifyMfa(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, String(i.params.client_id));
    if (i.prompt.name !== "login")
      throw new BadRequestException("Wrong interaction");
    const { code } = parse(
      z.object({ code: z.string().regex(validMfaCode) }).strict(),
      body,
    );
    const result = await this.mfa.verifyLogin(
      uid,
      String(i.params.client_id),
      code,
      req.ip ?? "unknown",
    );
    return {
      redirect: await this.oidc.provider.interactionResult(
        req,
        res,
        { login: { accountId: result.id, amr: result.amr, ...(result.authTime!==undefined?{ts:result.authTime}:{}) } },
        { mergeWithLastSubmission: false },
      ),
    };
  }
}
