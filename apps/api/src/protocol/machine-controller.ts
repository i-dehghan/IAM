import {
  Controller,
  Post,
  Body,
  Req,
  UnauthorizedException,
  ForbiddenException,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { parse, slug } from "../platform/validation.js";
import { OidcService } from "./service.js";
@Controller("api/v1/service")
export class MachineController {
  constructor(private oidc: OidcService) {}
  @Post("check")
  async check(@Req() req: Request, @Body() body: unknown) {
    const raw = req
      .get("authorization")
      ?.match(/^Bearer ([A-Za-z0-9._~-]+)$/i)?.[1];
    const p = raw ? await this.oidc.machinePrincipal(raw) : undefined;
    if (!p) throw new UnauthorizedException();
    const x = parse(
      z
        .object({ resource: slug, permission: z.string().min(1).max(80) })
        .strict(),
      body,
    );
    if (p.resource !== x.resource)
      throw new ForbiddenException("Wrong resource audience");
    return {
      clientId: p.clientId,
      organizationId: p.organizationId,
      audience: p.audience,
      allowed: p.scopes.includes(x.permission),
    };
  }
}
