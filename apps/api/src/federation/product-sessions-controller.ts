import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { OidcService } from "../protocol/service.js";
import { parse, slug } from "../platform/validation.js";
import { ProductSessionPort } from "./application/product-session-port.js";
import {
  bindBody,
  sessionAck,
  sessionPull,
} from "./domain/product-sessions.js";
@Controller("api/v1/enterprise/:provider/products/:product/sessions")
export class ProductSessionsController {
  constructor(
    private readonly oidc: OidcService,
    private readonly sessions: ProductSessionPort,
  ) {}
  private raw(req: Request) {
    const raw = req
      .get("authorization")
      ?.match(/^Bearer ([A-Za-z0-9._~-]+)$/i)?.[1];
    if (!raw) throw new UnauthorizedException();
    return raw;
  }
  private async machine(req: Request) {
    const raw = this.raw(req),
      m = await this.oidc.machinePrincipal(raw);
    if (!m) throw new UnauthorizedException();
    if (
      req.get("x-imbria-resource") &&
      req.get("x-imbria-resource") !== m.resource
    )
      throw new ForbiddenException();
    return { ...m, credential: raw };
  }
  @Post("bind")
  @HttpCode(200)
  async bind(
    @Param("provider") provider: string,
    @Param("product") product: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader("Cache-Control", "no-store");
    parse(bindBody, body ?? {});
    const raw = this.raw(req),
      p = await this.oidc.principal(raw);
    if (!p || !p.scopes.includes("openid")) throw new UnauthorizedException();
    return this.sessions.bind(parse(slug, provider), parse(slug, product), {
      id: p.id,
      client: p.client,
      credential: raw,
    });
  }
  @Get("revocations")
  async pending(
    @Param("provider") provider: string,
    @Param("product") product: string,
    @Query() query: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader("Cache-Control", "no-store");
    return {
      events: await this.sessions.pending(
        parse(slug, provider),
        parse(slug, product),
        await this.machine(req),
        parse(sessionPull, query).limit,
      ),
    };
  }
  @Post("revocations/ack")
  @HttpCode(204)
  async ack(
    @Param("provider") provider: string,
    @Param("product") product: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader("Cache-Control", "no-store");
    await this.sessions.acknowledge(
      parse(slug, provider),
      parse(slug, product),
      await this.machine(req),
      parse(sessionAck, body).ids,
    );
  }
}
