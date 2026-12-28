import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  Param,
  Query,
  Inject,
  BadRequestException,
  UnauthorizedException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditApplication } from "../application/audit.js";
import {
  DuplicateEventConflict,
  serviceEvent,
  uuid,
} from "../domain/audit-event.js";
import type { AuditConfig } from "../infrastructure/config.js";

export const CONFIG = Symbol("audit.config");
export const APPLICATION = Symbol("audit.application");
const cursorSchema = z
  .object({ occurredAt: z.string().datetime({ precision: 3 }), eventId: uuid })
  .strict();
function authenticate(request: Request, token: string) {
  const actual = Buffer.from(request.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + token);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new UnauthorizedException();
}
@Controller()
export class AuditHttp {
  constructor(
    @Inject(CONFIG) private config: AuditConfig,
    @Inject(APPLICATION) private service: AuditApplication,
  ) {}
  @Get("health/live") live() {
    return { status: "ok" };
  }
  @Get("health/ready") async ready() {
    try {
      await this.service.ready();
    } catch {
      throw new ServiceUnavailableException();
    }
    return { status: "ready" };
  }
  @Post("internal/v1/events") async ingest(
    @Req() req: Request,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    authenticate(req, this.config.writeToken);
    const parsed = serviceEvent.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException("Invalid audit envelope v1");
    const event = parsed.data;
    if (
      event.sourceIssuer !== this.config.sourceIssuer ||
      event.sourceInstanceId !== this.config.sourceInstanceId ||
      event.destinationId !== this.config.destinationId
    )
      throw new ForbiddenException("Wrong audit source or destination");
    try {
      await this.service.ingest(event);
    } catch (error) {
      if (error instanceof DuplicateEventConflict)
        throw new ConflictException("Immutable event conflict");
      throw new ServiceUnavailableException();
    }
    // Ack binds the event and destination, after durable commit, not before.
    res
      .set("X-Imbria-Audit-Event", event.eventId)
      .set("X-Imbria-Audit-Sink", event.destinationId)
      .status(204)
      .end();
  }
  @Get("internal/v1/organizations/:organization/events") async list(
    @Req() req: Request,
    @Param("organization") organization: string,
    @Query("limit") rawLimit?: string,
    @Query("before") rawBefore?: string,
  ) {
    authenticate(req, this.config.readToken);
    const parsed = uuid.safeParse(organization);
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (
      !parsed.success ||
      (rawLimit !== undefined &&
        (typeof rawLimit !== "string" || !/^\d{1,3}$/.test(rawLimit))) ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new BadRequestException("Invalid audit query");
    let before: z.infer<typeof cursorSchema> | undefined;
    if (rawBefore !== undefined) {
      try {
        if (
          typeof rawBefore !== "string" ||
          !/^[A-Za-z0-9_-]{1,256}$/.test(rawBefore)
        )
          throw new Error();
        before = cursorSchema.parse(
          JSON.parse(Buffer.from(rawBefore, "base64url").toString("utf8")),
        );
      } catch {
        throw new BadRequestException("Invalid audit cursor");
      }
    }
    try {
      return await this.service.history(parsed.data, limit, before);
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}
