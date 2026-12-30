import {
  Controller,
  Get,
  Param,
  Req,
  Res,
  UnauthorizedException,
  ForbiddenException,
  HttpException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { parse, slug, uuid } from "../platform/validation.js";
import { config } from "../platform/config.js";
import { OidcService } from "../protocol/service.js";
import { EnterpriseDirectory } from "./application/scim-directory.js";
import {
  directoryQuery,
  scimUser,
  scimList,
  scimConfig,
  scimResourceType,
  scimSchema,
  SCIM_USER,
  ScimQueryError,
} from "./domain/scim-directory.js";
import type { EnterpriseMachine } from "./infrastructure/protected-machine.js";

@Controller("scim/v2/:provider")
export class ScimDirectoryController {
  constructor(
    private readonly oidc: OidcService,
    private readonly directory: EnterpriseDirectory,
  ) {}
  private async authorized(req: Request): Promise<EnterpriseMachine> {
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
  private async respond(
    req: Request,
    res: Response,
    provider: string,
    work: (id: string, m: EnterpriseMachine, base: string) => Promise<unknown>,
  ) {
    res.setHeader("Cache-Control", "no-store");
    try {
      const machine = await this.authorized(req),
        id = parse(slug, provider);
      const base = config.origin + "/scim/v2/" + id;
      res
        .status(200)
        .type("application/scim+json")
        .send(await work(id, machine, base));
    } catch (error) {
      const status =
        error instanceof ScimQueryError
          ? 400
          : error instanceof HttpException
            ? error.getStatus()
            : 500;
      if (status === 401) res.setHeader("WWW-Authenticate", "Bearer");
      const detail =
        status === 400
          ? "Unsupported or invalid SCIM query"
          : status === 401
            ? "Authentication required"
            : status === 403
              ? "Forbidden"
              : status === 404
                ? "User or resource not found"
                : "Service unavailable";
      res
        .status(status)
        .type("application/scim+json")
        .send({
          schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
          status: String(status),
          detail,
          ...(status === 400
            ? {
                scimType:
                  error instanceof ScimQueryError
                    ? error.scimType
                    : "invalidValue",
              }
            : {}),
        });
    }
  }
  @Get("Users")
  list(
    @Param("provider") provider: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.respond(req, res, provider, async (id, m, base) => {
      const query = directoryQuery(req.query),
        r = await this.directory.read(id, m, query);
      return scimList(
        r.rows.map((x) => scimUser(x, base)),
        r.total,
        query.startIndex,
      );
    });
  }
  @Get("Users/:id")
  user(
    @Param("provider") provider: string,
    @Param("id") user: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.respond(req, res, provider, async (id, m, base) =>
      scimUser(
        await this.directory.user(id, m, parse(uuid, user).toLowerCase()),
        base,
      ),
    );
  }
  @Get("ServiceProviderConfig")
  service(
    @Param("provider") provider: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.respond(req, res, provider, async (id, m, base) =>
      scimConfig(base, (await this.directory.read(id, m)).patchConfigured),
    );
  }
  @Get("ResourceTypes")
  resourceTypes(
    @Param("provider") provider: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.respond(req, res, provider, async (id, m, base) => {
      await this.directory.read(id, m);
      return scimList([scimResourceType(base)], 1);
    });
  }
  @Get("ResourceTypes/User")
  resourceType(
    @Param("provider") provider: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.respond(req, res, provider, async (id, m, base) => {
      await this.directory.read(id, m);
      return scimResourceType(base);
    });
  }
  @Get("Schemas")
  schemas(
    @Param("provider") provider: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.respond(req, res, provider, async (id, m, base) => {
      await this.directory.read(id, m);
      return scimList([scimSchema(base)], 1);
    });
  }
  @Get("Schemas/:schema")
  schema(
    @Param("provider") provider: string,
    @Param("schema") schema: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.respond(req, res, provider, async (id, m, base) => {
      await this.directory.read(id, m);
      if (schema !== SCIM_USER) throw new HttpException("Not found", 404);
      return scimSchema(base);
    });
  }
}
