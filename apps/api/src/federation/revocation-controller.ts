import {
  Body,
  Controller,
  Post,
  Patch,
  Param,
  Req,
  Res,
  HttpCode,
  UnauthorizedException,
  BadRequestException,
  HttpException,
  ForbiddenException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { OidcService } from "../protocol/service.js";
import { IdentityService } from "../identity/service.js";
import { parse, slug, uuid } from "../platform/validation.js";
import { EnterpriseRevocations } from "./application/revocation-service.js";
import { deprovisionInput, scimPatch } from "./domain/revocation.js";
@Controller()
export class EnterpriseRevocationController {
  constructor(
    private readonly oidc: OidcService,
    private readonly revocations: EnterpriseRevocations,
    private readonly identities: IdentityService,
  ) {}
  private async machine(req: Request) {
    const raw = req
      .get("authorization")
      ?.match(/^Bearer ([A-Za-z0-9._~-]+)$/i)?.[1];
    const m = raw ? await this.oidc.machinePrincipal(raw) : undefined;
    if (!m || !raw) throw new UnauthorizedException();
    if (
      req.get("x-imbria-resource") &&
      req.get("x-imbria-resource") !== m.resource
    )
      throw new ForbiddenException();
    return { ...m, credential: raw };
  }
  @Post("federation/enterprise/:provider/backchannel-logout")
  @HttpCode(200)
  async logout(
    @Param("provider") provider: string,
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    if (
      !req.is("application/x-www-form-urlencoded") ||
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      typeof (body as any).logout_token !== "string"
    )
      throw new BadRequestException("Invalid logout request");
    await this.identities.throttle(
      "enterprise-backchannel-ip:" + (req.ip ?? "unknown"),
      300,
      60,
    );
    await this.revocations.logout(
      parse(slug, provider),
      (body as any).logout_token,
    );
    return;
  }
  @Post("api/v1/enterprise/:provider/deprovision")
  @HttpCode(204)
  async deprovision(
    @Param("provider") provider: string,
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const m = await this.machine(req),
      x = parse(deprovisionInput, body);
    await this.revocations.bySubject(
      parse(slug, provider),
      m,
      x.subject,
      x.eventId,
    );
  }
  @Patch("scim/v2/:provider/Users/:id")
  async scim(
    @Param("provider") provider: string,
    @Param("id") id: string,
    @Req() req: Request,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    try {
      const m = await this.machine(req);
      if (
        !req.is(["application/scim+json", "application/json"]) ||
        !scimPatch.safeParse(body).success
      )
        throw new BadRequestException(
          "Only a single replace active=false operation is supported",
        );
      await this.revocations.scim(parse(slug, provider), m, parse(uuid, id));
      res.status(204).end();
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 500;
      if (status === 401) res.setHeader("WWW-Authenticate", "Bearer");
      const detail =
        status === 400
          ? "Unsupported or invalid SCIM operation"
          : status === 401
            ? "Authentication required"
            : status === 403
              ? "Forbidden"
              : status === 404
                ? "User not found"
                : status === 409
                  ? "Conflicting event"
                  : "Service unavailable";
      res
        .status(status)
        .type("application/scim+json")
        .send({
          schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
          status: String(status),
          detail,
          ...(status === 400 ? { scimType: "invalidValue" } : {}),
        });
    }
  }
}
