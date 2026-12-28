import "reflect-metadata";
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Module,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import express from "express";
import type { Response } from "express";
import { auditConfig } from "./infrastructure/config.js";
import { PostgresAuditRepository } from "./infrastructure/postgres.js";
import { AuditApplication } from "./application/audit.js";
import { AuditHttp, APPLICATION, CONFIG } from "./interfaces/http.js";

@Catch()
class SafeErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (response.headersSent) return;
    const status = error instanceof HttpException ? error.getStatus() : 500;
    // Do not disclose driver errors, body, request headers, or credentials.
    response
      .status(status)
      .json({
        message:
          status === 500 ? "Audit service error" : "Audit request rejected",
      });
  }
}
export async function startAudit() {
  const config = auditConfig();
  const repository = new PostgresAuditRepository(config);
  try {
    await repository.migrate();
  } catch (error) {
    await repository.onModuleDestroy();
    throw error;
  }
  @Module({
    controllers: [AuditHttp],
    providers: [
      { provide: CONFIG, useValue: config },
      { provide: APPLICATION, useValue: new AuditApplication(repository) },
      { provide: PostgresAuditRepository, useValue: repository },
    ],
  })
  class AuditModule {}
  const app = await NestFactory.create(AuditModule, {
    bodyParser: false,
    logger: false,
    httpsOptions: config.httpsOptions,
  });
  const server = app.getHttpAdapter().getInstance();
  server.disable("x-powered-by");
  server.use(
    (
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      res
        .set("Cache-Control", "no-store")
        .set("X-Content-Type-Options", "nosniff")
        .set("Referrer-Policy", "no-referrer");
      if (config.httpsOptions)
        res.set("Strict-Transport-Security", "max-age=31536000");
      next();
    },
  );
  server.use(express.json({ limit: "8kb", strict: true }));
  server.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const status = (error as { status?: number })?.status === 413 ? 413 : 400;
      res.status(status).json({ message: "Audit request rejected" });
    },
  );
  app.useGlobalFilters(new SafeErrors());
  app.enableShutdownHooks();
  try {
    await app.listen(config.port, config.bindHost);
  } catch (error) {
    await app.close();
    throw error;
  }
  return app;
}
if (
  process.argv[1] &&
  import.meta.url === new URL("file://" + process.argv[1]).href
) {
  // Startup deliberately emits no connection strings or configuration values.
  try {
    await startAudit();
    console.log("Audit service ready");
  } catch {
    console.error(
      "Audit service startup failed; check dedicated store, source binding and credentials",
    );
    process.exitCode = 1;
  }
}
