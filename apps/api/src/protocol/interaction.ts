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
import { config } from "../platform/config.js";
import { OidcService } from "../protocol/service.js";
import { IdentityService } from "../identity/service.js";
import { parse } from "../platform/validation.js";
@Controller("interaction")
export class InteractionController {
  constructor(
    private oidc: OidcService,
    private identity: IdentityService,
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
  private sameOrigin(req: Request) {
    if (req.get("origin") !== config.origin)
      throw new ForbiddenException("Invalid origin");
  }
  @Get(":uid/details")
  async get(
    @Param("uid") uid: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.details(uid, req, res);
    const client = await this.oidc.provider.Client.find(
      String(i.params.client_id),
    );
    return {
      uid,
      prompt: i.prompt.name,
      client: client?.clientName ?? String(i.params.client_id),
      scopes: String(i.params.scope ?? "").split(" "),
      otpEnabled: config.otpMode !== "disabled",
      googleEnabled: config.googleEnabled,
    };
  }
  @Post(":uid/password")
  async password(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.sameOrigin(req);
    const i = await this.details(uid, req, res);
    if (i.prompt.name !== "login")
      throw new BadRequestException("Wrong interaction");
    const input = parse(
      z
        .object({
          identifier: z.string().min(1).max(254),
          password: z.string().min(1).max(256),
        })
        .strict(),
      body,
    );
    const u = await this.identity.password(
      input.identifier,
      input.password,
      String(i.params.client_id),
      req.ip ?? "unknown",
    );
    return {
      redirect: await this.oidc.provider.interactionResult(
        req,
        res,
        { login: { accountId: u.id, amr: ["pwd"] } },
        { mergeWithLastSubmission: false },
      ),
    };
  }
  @Post(":uid/otp/request")
  async requestOtp(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.sameOrigin(req);
    const i = await this.details(uid, req, res);
    if (i.prompt.name !== "login")
      throw new BadRequestException("Wrong interaction");
    const { mobile } = parse(
      z.object({ mobile: z.string().min(10).max(25) }).strict(),
      body,
    );
    // Never send the code back to the browser. The isolated test transport is invoked directly in tests.
    await this.identity.requestOtp(
      uid,
      mobile,
      String(i.params.client_id),
      req.ip ?? "unknown",
    );
    return { accepted: true };
  }
  @Post(":uid/otp/verify")
  async verify(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.sameOrigin(req);
    const i = await this.details(uid, req, res);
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
    return {
      redirect: await this.oidc.provider.interactionResult(
        req,
        res,
        { login: { accountId: u.id, amr: ["otp"] } },
        { mergeWithLastSubmission: false },
      ),
    };
  }
  @Post(":uid/consent")
  async consent(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.sameOrigin(req);
    const i = await this.details(uid, req, res);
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
}
