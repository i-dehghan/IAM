import "reflect-metadata";
import {
  Module,
  Controller,
  Get,
  Res,
  Req,
  HttpException,
  NotFoundException,
  Catch,
  ExceptionFilter,
  ArgumentsHost,
  ServiceUnavailableException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import express from "express";
import helmet from "helmet";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import { Database } from "./platform/db.js";
import { LoginUiPolicy } from "./protocol/login-ui.js";
import { OidcService } from "./protocol/service.js";
import { PersistenceModule } from "./platform/module.js";
import { ProtocolModule } from "./protocol/module.js";
import { DirectoryModule } from "./directory/module.js";
import { ProductPlanModule } from "./product-plans/module.js";
import { EntitlementsModule } from "./entitlements/module.js";
import { SaasModule } from "./saas/module.js";
import { DeveloperModule } from "./developer/module.js";
import { LifecycleModule } from "./lifecycle/module.js";
import { FederationModule } from "./federation/module.js";
import { bindEnterpriseOnlyApplications } from "./federation/enterprise-policy.js";
import { OperationsMetrics, MetricsController } from "./operations/metrics.js";
import { SandboxInboxModule } from "./sandbox-inbox/module.js";
import { inboxEnabled } from "./sandbox-inbox/policy.js";
import { config, root } from "./platform/config.js";
const consoleDir = resolve(root, "apps/console/dist");
@Controller()
class ShellController {
  constructor(private db: Database) {}
  @Get("health/live") live() {
    return { status: "ok" };
  }
  @Get("health/ready") async ready() {
    try {
      await this.db.query("SELECT 1");
    } catch {
      throw new ServiceUnavailableException("Database unavailable");
    }
    return { status: "ready" };
  }
  @Get(["sandbox-inbox", "sandbox-inbox/callback", "sandbox-inbox.html"])
  inbox(@Res() res: Response) {
    if (!inboxEnabled()) throw new NotFoundException();
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(resolve(consoleDir, "sandbox-inbox.html"));
  }
  @Get([
    "",
    "console",
    "console/callback",
    "account",
    "account/callback",
    "developer",
    "developer/callback",
    "account/invite",
    "account/reset",
    "account/recover",
    "account/onboard",
    "account/onboard/accept",
    "interaction/:uid",
    "client-a",
    "client-a/callback",
    "client-b",
    "client-b/callback",
  ])
  shell(@Req() req: Request, @Res() res: Response) {
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(resolve(consoleDir, "index.html"));
  }
}
@Module({
  imports: [
    PersistenceModule,
    ProtocolModule,
    DirectoryModule,
    FederationModule,
    LifecycleModule,
    DeveloperModule,
    SaasModule,
    ProductPlanModule,
    EntitlementsModule,
    SandboxInboxModule,
  ],
  providers: [OperationsMetrics],
  controllers: [ShellController, MetricsController],
})
export class AppModule {}
@Catch()
class SafeErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const r = host.switchToHttp().getResponse<Response>();
    if (r.headersSent) return;
    if (error instanceof HttpException) {
      r.status(error.getStatus()).json(error.getResponse());
      return;
    }
    const code = (error as any)?.code;
    if (code === "23505" || code === "23503") {
      r.status(409).json({ message: "Duplicate or invalid reference" });
      return;
    }
    r.status(500).json({ message: "Internal service error" });
  }
}
export async function createApp() {
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: ["error", "warn"],
  });
  const db = app.get(Database);
  await db.migrate();
  await bindEnterpriseOnlyApplications(db);
  const server = app.getHttpAdapter().getInstance() as express.Express;
  server.disable("x-powered-by");
  server.use(app.get(OperationsMetrics).middleware());
  if (config.production) server.set("trust proxy", 1);
  if (config.sandboxTls) {
    // The Sandbox listener is loopback-only; the trusted local ingress must
    // overwrite forwarded headers, never append values received from clients.
    server.set("trust proxy", "loopback");
    server.use((req, res, next) => {
      if (req.path === "/health/ready" || req.path === "/health/live") return next();
      if (
        req.get("host") !== new URL(config.origin).host ||
        req.get("x-forwarded-host") !== new URL(config.origin).host ||
        req.get("x-forwarded-proto") !== "https" ||
        !req.secure ||
        req.get("forwarded")
      ) {
        res.status(400).json({ message: "Invalid Sandbox ingress" });
        return;
      }
      next();
    });
  }
  // Apply the protocol-safe headers before the OIDC callback intercepts the
  // request; the provider still controls its protocol-specific CSP and caching.
  server.use((_req, res, next) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (config.secureTransport)
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });
  // OIDC handles its own URL-encoded bodies, redirects and protocol responses.
  server.use("/oidc", app.get(OidcService).provider.callback());
  server.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: [
            "'self'",
            ...(config.captchaMode === "turnstile"
              ? ["https://challenges.cloudflare.com"]
              : []),
          ],
          frameSrc:
            config.captchaMode === "turnstile"
              ? ["https://challenges.cloudflare.com"]
              : ["'none'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      strictTransportSecurity: config.secureTransport,
    }),
  );
  server.use(app.get(LoginUiPolicy).cors());
  server.use("/federation/enterprise/:provider/backchannel-logout",express.urlencoded({extended:false,limit:"12kb",parameterLimit:2}));
  server.use("/scim/v2",express.json({type:["application/scim+json","application/json"],limit:"32kb"}));
  server.use(express.json({ limit: "32kb" }));
  server.use(
    "/assets",
    express.static(resolve(consoleDir, "assets"), {
      immutable: true,
      maxAge: "1y",
    }),
  );
  server.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.useGlobalFilters(new SafeErrors());
  app.enableShutdownHooks();
  await app.init();
  return app;
}
if (
  process.argv[1] &&
  import.meta.url === new URL("file://" + process.argv[1]).href
) {
  const app = await createApp();
  const bind =
    process.env.IMBRIA_BIND_HOST ??
    (config.production ? "0.0.0.0" : "127.0.0.1");
  if (!["0.0.0.0", "127.0.0.1", "::1", "::"].includes(bind) ||
      (config.sandboxTls && !["127.0.0.1", "::1"].includes(bind)))
    throw new Error("Invalid bind host");
  await app.listen(config.port, bind);
  console.log("IAM ready: " + config.origin);
}
