import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  UseGuards,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { parse, uuid, slug, name, redirect } from "../platform/validation.js";
import { DeveloperService } from "./service.js";
const scope = z.string().regex(/^[a-z][a-z0-9._:-]{1,79}$/);
const days = z.number().int().min(1).max(90);
@Controller("api/v1/developer")
@UseGuards(TokenGuard)
export class DeveloperController {
  constructor(private service: DeveloperService) {}
  @Get("organizations") orgs(@Req() r: ApiRequest) {
    return this.service.organizations(r.principal);
  }
  @Get("organizations/:org/authorization-mode")
  authorizationMode(@Req() r: ApiRequest, @Param("org") org: string) {
    return this.service.authorizationMode(r.principal, parse(uuid, org));
  }
  @Post("organizations/:org/authorization-mode")
  changeAuthorizationMode(@Req() r: ApiRequest, @Param("org") org: string, @Body() b: unknown) {
    const mode = z.enum(["centralized", "identity_only"]);
    const x = parse(z.object({ mode, expectedMode: mode }).strict(), b);
    return this.service.setAuthorizationMode(r.principal, parse(uuid, org), x.mode, x.expectedMode);
  }
  @Get("organizations/:org/applications") apps(
    @Req() r: ApiRequest,
    @Param("org") org: string,
  ) {
    return this.service.apps(r.principal, parse(uuid, org));
  }
  @Get("organizations/:org/applications/:app/scopes") scopes(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("app") app: string,
  ) {
    return this.service.scopes(r.principal, parse(uuid, org), parse(slug, app));
  }
  @Get("organizations/:org/api-keys") keys(
    @Req() r: ApiRequest,
    @Param("org") org: string,
  ) {
    return this.service.list(r.principal, parse(uuid, org));
  }
  @Post("organizations/:org/api-keys") create(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Body() b: unknown,
  ) {
    return this.service.create(
      r.principal,
      parse(uuid, org),
      parse(
        z
          .object({
            label: name,
            applicationId: slug,
            scopes: z.array(scope).min(1).max(50),
            days: days.default(30),
          })
          .strict(),
        b,
      ),
    );
  }
  @Post("organizations/:org/api-keys/:id/revoke") revoke(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.service.revoke(r.principal, parse(uuid, org), parse(uuid, id));
  }
  @Post("organizations/:org/api-keys/:id/rotate") rotate(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() b: unknown,
  ) {
    return this.service.rotate(
      r.principal,
      parse(uuid, org),
      parse(uuid, id),
      parse(z.object({ days: days.default(30) }).strict(), b).days,
    );
  }
  @Post("organizations/:org/applications") createClient(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Body() b: unknown,
  ) {
    return this.service.createClient(
      r.principal,
      parse(uuid, org),
      parse(
        z
          .object({
            id: slug,
            name,
            authType: z.enum(["public", "confidential"]),
            redirectUris: z.array(redirect).min(1).max(10),
            logoutUris: z.array(redirect).max(10).default([]),
          })
          .strict(),
        b,
      ),
    );
  }
  @Post("organizations/:org/applications/:app/rotate-secret") rotateClient(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("app") app: string,
  ) {
    return this.service.rotateClient(
      r.principal,
      parse(uuid, org),
      parse(slug, app),
    );
  }
}
@Controller("api/v1/service")
export class ApiKeyCheckController {
  constructor(private service: DeveloperService) {}
  @Post("api-key/check")
  check(@Req() r: Request, @Body() b: unknown) {
    const raw = r.get("authorization")?.match(/^ApiKey (.+)$/i)?.[1];
    if (!raw || raw.length > 150) throw new UnauthorizedException();
    const x = parse(
      z.object({ resource: slug, permission: scope }).strict(),
      b,
    );
    return this.service.check(raw, x.resource, x.permission, r.ip ?? "unknown");
  }
}
