import "reflect-metadata";
import {
  BadRequestException,
  Body,
  HttpException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  OnModuleDestroy,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { Request, Response } from "express";
import * as oidc from "openid-client";
import { SignJWT, jwtVerify } from "jose";
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { ImbriaClient, type ProductContext } from "@imbria/client";
import { createServerClient, ImbriaError } from "@imbria/client/server";
import {RevocationInbox,validBinding} from "./revocation-inbox.js";

function required(key: string) {
  const value = process.env[key];
  if (!value) throw new Error("Missing required setting: " + key);
  return value;
}
function trustedUrl(value: string) {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.protocol !== "https:" &&
    !(
      local &&
      url.protocol === "http:" &&
      process.env.NODE_ENV !== "production"
    )
  )
    throw new Error("HTTPS required outside development loopback");
  if (url.username || url.password || url.search || url.hash)
    throw new Error("Invalid URL");
  return url;
}
const productOrigin = trustedUrl(required("PRODUCT_ORIGIN"));
if (productOrigin.pathname !== "/")
  throw new Error("PRODUCT_ORIGIN must be an origin");
const issuer = trustedUrl(required("IMBRIA_ISSUER"));
const clientId = required("IMBRIA_CLIENT_ID");
if (!/^[a-z][a-z0-9-]{2,63}$/.test(clientId))
  throw new Error("Invalid client ID");
const clientSecret = required("IMBRIA_CLIENT_SECRET");
const organizationId = required("IMBRIA_ORGANIZATION_ID");
if (
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    organizationId,
  )
)
  throw new Error("Invalid organization ID");
const signingKey = Buffer.from(required("PRODUCT_SIGNING_KEY"), "base64url");
if (signingKey.length < 32)
  throw new Error("Product signing key must be at least 32 random bytes");
const scope = process.env.PRODUCT_SCOPE ?? "openid profile email";
if (!scope.split(" ").includes("openid"))
  throw new Error("OIDC openid scope required");
const permission = required("PRODUCT_PERMISSION");
const dbPath = resolve(required("PRODUCT_DB_PATH"));
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const downstreamFields=["IMBRIA_DOWNSTREAM_PROVIDER","IMBRIA_DOWNSTREAM_CLIENT_ID","IMBRIA_DOWNSTREAM_CLIENT_SECRET","IMBRIA_DOWNSTREAM_RESOURCE"];
const downstream=downstreamFields.some(key=>process.env[key])
  ? {provider:required(downstreamFields[0]),clientId:required(downstreamFields[1]),secret:required(downstreamFields[2]),resource:required(downstreamFields[3])}
  : undefined;
if(downstream&&[downstream.provider,downstream.clientId,downstream.resource].some(v=>!/^[a-z][a-z0-9-]{2,62}$/.test(v)))throw new Error("Invalid downstream scope");
const secure = productOrigin.protocol === "https:";
const cookiePrefix = (secure ? "__Host-" : "") + clientId;
const sessionCookie = cookiePrefix + "-session";
const stateCookie = cookiePrefix + "-state";
const cookieOptions = {
  httpOnly: true,
  secure,
  sameSite: "lax" as const,
  path: "/",
};
const callback = productOrigin.origin + "/callback";
const issuerId = productOrigin.origin;
const audience = "urn:product:" + clientId;
const MAX_PENDING = 1000,
  MAX_SESSIONS = 1000;
const now = () => Math.floor(Date.now() / 1000);
function cookie(req: Request, name: string) {
  const matches = (req.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(name + "="));
  if (matches.length !== 1) return undefined;
  const value = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9._~-]+$/.test(value) ? value : undefined;
}

@Injectable()
class LocalUsers implements OnModuleDestroy {
  private db = new DatabaseSync(dbPath);
  constructor() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, identity_issuer TEXT NOT NULL,
      identity_subject TEXT NOT NULL, name TEXT, username TEXT, email TEXT, mobile TEXT,
      UNIQUE(organization_id, identity_issuer, identity_subject)
    )`);
  }
  upsert(p: ProductContext) {
    // Product-owned local identity; password, OTP and upstream tokens never enter this database.
    const result = this.db
      .prepare(
        `INSERT INTO users (id, organization_id, identity_issuer, identity_subject, name, username, email, mobile)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(organization_id,identity_issuer,identity_subject) DO UPDATE SET
      name=excluded.name,username=excluded.username,email=excluded.email,mobile=excluded.mobile RETURNING id`,
      )
      .get(
        randomUUID(),
        p.organizationId,
        p.issuer,
        p.subject,
        p.name ?? null,
        p.username ?? null,
        p.email ?? null,
        p.mobile ?? null,
      );
    if (!result || typeof result.id !== "string")
      throw new Error("Local identity mapping failed");
    return result.id;
  }
  onModuleDestroy() {
    this.db.close();
  }
}

type LoginState = {
  verifier: string;
  nonce: string;
  state: string;
  expiresAt: number;
};
type Session = {
  localId: string;
  subject: string;
  accessToken: string;
  bindingId?:string;
  expiresAt: number;
};
@Injectable()
class ProductAuth implements OnModuleDestroy {
  private config?: Promise<oidc.Configuration>;
  private pending = new Map<string, LoginState>();
  private sessions = new Map<string, Session>();
  private sdk = new ImbriaClient({
    issuer: issuer.href.replace(/\/$/, ""),
    clientId,
    clientSecret,
  });
  private inbox?:RevocationInbox;
  private pump?:ReturnType<typeof setInterval>;
  private pumping?:Promise<void>;
  constructor(private users: LocalUsers) {
    if(downstream){
      this.inbox=new RevocationInbox(dbPath,JSON.stringify([issuer.href,organizationId,clientId,downstream.provider]));
      this.pump=setInterval(()=>{if(!this.pumping)this.pumping=this.pollRevocations().catch(()=>{}).finally(()=>{this.pumping=undefined;});},10000);
      this.pump.unref();
    }
  }
  private async pollRevocations(){
    if(!this.inbox||!downstream)return;
    const machine=new ImbriaClient({issuer:issuer.href.replace(/\/$/,""),clientId:downstream.clientId,clientSecret:downstream.secret});
    const {access_token}=await machine.clientCredentials("urn:imbria:api:"+downstream.resource,["enterprise.sessions.consume"]);
    const consumer=createServerClient({origin:issuer.origin,token:()=>access_token}).federation;
    // At most ten bounded pages per cycle. Never acknowledge before durable local commit.
    for(let i=0;i<10;i++){
      const {events}=await consumer.pullSessionRevocations(downstream.provider,clientId);
      if(!events.length)return;
      const ids=this.inbox.apply(events),revoked=new Set(ids);
      for(const [id,session] of this.sessions)if(session.bindingId&&revoked.has(session.bindingId))this.sessions.delete(id);
      await consumer.acknowledgeSessionRevocations(downstream.provider,clientId,ids);
    }
  }
  async onModuleDestroy(){
    if(this.pump)clearInterval(this.pump);
    await this.pumping;
    this.inbox?.close();
  }
  private async discovery() {
    return (this.config ??= oidc
      .discovery(
        issuer,
        clientId,
        {
          client_secret: clientSecret,
          token_endpoint_auth_method: "client_secret_basic",
        },
        oidc.ClientSecretBasic(clientSecret),
        {
          execute: [
            oidc.enableNonRepudiationChecks,
            ...(issuer.protocol === "http:"
              ? [oidc.allowInsecureRequests]
              : []),
          ],
        },
      )
      .then((c) => {
        c.timeout = 8;
        return c;
      })
      .catch((e) => {
        this.config = undefined;
        throw e;
      }));
  }
  private prune<T extends { expiresAt: number }>(map: Map<string, T>) {
    for (const [k, v] of map) if (v.expiresAt <= now()) map.delete(k);
  }
  async start(req: Request, res: Response) {
    this.prune(this.pending);
    const old = cookie(req, stateCookie);
    if (old) this.pending.delete(old);
    if (this.pending.size >= MAX_PENDING)
      throw new ForbiddenException("Too many pending requests");
    const c = await this.discovery();
    this.prune(this.pending);
    if (this.pending.size >= MAX_PENDING)
      throw new ForbiddenException("Too many pending requests");
    const browserKey = oidc.randomState(),
      state = oidc.randomState(),
      verifier = oidc.randomPKCECodeVerifier(),
      nonce = oidc.randomNonce();
    this.pending.set(browserKey, {
      state,
      verifier,
      nonce,
      expiresAt: now() + 300,
    });
    res.cookie(stateCookie, browserKey, { ...cookieOptions, maxAge: 300000 });
    const url = oidc.buildAuthorizationUrl(c, {
      redirect_uri: callback,
      scope,
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
    });
    res.redirect(302, url.href);
  }
  async complete(req: Request, res: Response) {
    const browserKey = cookie(req, stateCookie);
    const pending = browserKey ? this.pending.get(browserKey) : undefined;
    if (browserKey) this.pending.delete(browserKey);
    res.clearCookie(stateCookie, cookieOptions);
    if (
      !pending ||
      pending.expiresAt <= now() ||
      req.query.state !== pending.state
    )
      throw new BadRequestException("Invalid login transaction");
    try {
      const current = new URL(callback);
      // Request host is not trusted. Only callback query is obtained from the incoming request.
      current.search = new URL(req.originalUrl, productOrigin.origin).search;
      const t = await oidc.authorizationCodeGrant(
        await this.discovery(),
        current,
        {
          expectedState: pending.state,
          expectedNonce: pending.nonce,
          pkceCodeVerifier: pending.verifier,
          idTokenExpected: true,
        },
      );
      const claims = t.claims();
      if (!claims?.sub || !claims.exp || !t.access_token)
        throw new Error("Incomplete login");
      const profile = await this.sdk.productContext(t.access_token, {
        subject: claims.sub,
        organizationId,
      });
      const expiresAt = Math.min(
        claims.exp,
        profile.tokenExpiresAt,
        now() + 180,
      );
      if (expiresAt <= now()) throw new Error("Expired session");
      this.prune(this.sessions);
      if (this.sessions.size >= MAX_SESSIONS)
        throw new Error("Too many sessions");
      const localId = this.users.upsert(profile),
        jti = randomUUID();
      const token = await new SignJWT({})
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setIssuer(issuerId)
        .setAudience(audience)
        .setSubject(localId)
        .setJti(jti)
        .setIssuedAt()
        .setExpirationTime(expiresAt)
        .sign(signingKey);
      // Clear any previous local session; old JWTs cannot be replayed after replacement/logout.
      await this.end(req, res);
      this.prune(this.sessions);
      if (this.sessions.size >= MAX_SESSIONS || expiresAt <= now())
        throw new Error("Cannot issue local session");
      const binding=downstream?await createServerClient({origin:issuer.origin,token:()=>t.access_token}).federation.bindProductSession(downstream.provider,clientId):undefined;
      if(downstream&&(!binding||!validBinding(binding)||!this.inbox?.bind(jti,binding,expiresAt)))throw new Error("Session binding unavailable");
      this.sessions.set(jti, {
        localId,
        subject: claims.sub,
        accessToken: t.access_token,
        bindingId:binding?.bindingId,
        expiresAt,
      });
      res.cookie(sessionCookie, token, {
        ...cookieOptions,
        maxAge: (expiresAt - now()) * 1000,
      });
      res.redirect(303, productOrigin.origin + "/api/me");
    } catch {
      throw new UnauthorizedException("Login could not be verified");
    }
  }
  private async session(req: Request) {
    const token = cookie(req, sessionCookie);
    if (!token) throw new UnauthorizedException();
    try {
      const { payload } = await jwtVerify(token, signingKey, {
        issuer: issuerId,
        audience,
        algorithms: ["HS256"],
        typ: "JWT",
        requiredClaims: ["sub", "jti", "exp", "iat"],
      });
      const session = this.sessions.get(payload.jti!);
      if (
        !session ||
        session.expiresAt <= now() ||
        session.localId !== payload.sub ||
        session.expiresAt !== payload.exp ||
        (this.inbox&&(!session.bindingId||!this.inbox.active(payload.jti!,session.bindingId)))
      )
        throw new Error("Invalid local session");
      return { id: payload.jti!, session };
    } catch {
      throw new UnauthorizedException();
    }
  }
  async end(req: Request, res: Response) {
    try {
      const current = await this.session(req);
      this.sessions.delete(current.id);
      this.inbox?.end(current.id);
    } catch {}
    res.clearCookie(sessionCookie, cookieOptions);
  }
  async bff(req: Request, operation: "profile" | "access" | "check" | "module" | "plans" | "csrf", body?: unknown) {
    const {id,session}=await this.session(req);
    const context=await this.context(req);
    const csrf=createHmac("sha256",signingKey).update("imbria-bff:"+id).digest("base64url");
    if(operation==="csrf")return {csrfToken:csrf};
    if(operation==="profile")return context.identity;
    if(req.method!=="GET") {
      const provided=req.get("x-csrf-token");
      if(req.get("origin")!==productOrigin.origin || !provided || !/^[A-Za-z0-9_-]{43}$/.test(provided) || provided.length!==csrf.length ||
        !timingSafeEqual(Buffer.from(provided),Buffer.from(csrf)))throw new ForbiddenException("CSRF denied");
    }
    const sdk=createServerClient({origin:issuer.origin,token:()=>session.accessToken});
    const bound=(x:{subject:string;application:string;organizationId:string})=>{
      if(x.subject!==session.subject||x.application!==clientId||x.organizationId!==organizationId)
        throw new ForbiddenException("Identity context mismatch");
      return x;
    };
    try {
      if(operation==="access")return bound(await sdk.acl.permissions());
      if(operation==="plans")return await sdk.entitlements.activePlans();
      const key=operation==="check"?"permission":"module";
      if(!body || typeof body!=="object" || Object.keys(body).length!==1 ||
          typeof (body as Record<string,unknown>)[key]!=="string" ||
          String((body as Record<string,unknown>)[key]).length>80)
        throw new BadRequestException("Invalid decision input");
      const code=String((body as Record<string,unknown>)[key]);
      return operation==="check"?bound(await sdk.acl.check(code)):bound(await sdk.entitlements.checkModule(code));
    } catch(e) {if(e instanceof ImbriaError)throw new HttpException(e.code,e.status>=400?e.status:503);throw e;}
  }
  async context(req: Request) {
    const { id, session } = await this.session(req);
    try {
      // Upstream membership, revocation and permissions are re-evaluated online.
      const current = await this.sdk.productContext(session.accessToken, {
        subject: session.subject,
        organizationId,
      });
      if (session.expiresAt <= now() || this.sessions.get(id) !== session || (this.inbox&&(!session.bindingId||!this.inbox.active(id,session.bindingId))))
        throw new Error("Session ended");
      return {
        localUserId: session.localId,
        localExpiresAt: session.expiresAt,
        identity: current,
      };
    } catch {
      this.sessions.delete(id);
      this.inbox?.end(id);
      throw new UnauthorizedException("Central identity no longer valid");
    }
  }
}

@Controller()
class ProductController {
  constructor(private auth: ProductAuth) {}
  @Get("health") health() {
    return { ok: true };
  }
  @Get("login") login(@Req() req: Request, @Res() res: Response) {
    return this.auth.start(req, res);
  }
  @Get("callback") callback(@Req() req: Request, @Res() res: Response) {
    return this.auth.complete(req, res);
  }
  @Get("api/me") me(@Req() req: Request) {
    return this.auth.context(req);
  }
  @Get("api/protected") async protected(@Req() req: Request) {
    const c = await this.auth.context(req);
    if (!c.identity.permissions.includes(permission))
      throw new ForbiddenException();
    return { allowed: true, localUserId: c.localUserId };
  }
  // Explicit product BFF allowlist, not a generic reverse proxy. No admin,
  // credentials, API keys, token issuance or caller-selected tenant forwarding.
  @Get("imbria-bff/csrf") csrf(@Req() req:Request){return this.auth.bff(req,"csrf");}
  @Get("imbria-bff/api/v1/profile") profile(@Req() req:Request){return this.auth.bff(req,"profile");}
  @Get("imbria-bff/api/v1/access/me") access(@Req() req:Request){return this.auth.bff(req,"access");}
  @Get("imbria-bff/api/v1/product-plans") plans(@Req() req:Request){return this.auth.bff(req,"plans");}
  @Post("imbria-bff/api/v1/access/check") check(@Req() req:Request,@Body() body:unknown){return this.auth.bff(req,"check",body);}
  @Post("imbria-bff/api/v1/access/plan/check") module(@Req() req:Request,@Body() body:unknown){return this.auth.bff(req,"module",body);}
  @Post("logout") async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (req.get("origin") !== productOrigin.origin)
      throw new ForbiddenException("Invalid origin");
    await this.auth.end(req, res);
    return { ok: true };
  }
}
@Module({
  controllers: [ProductController],
  providers: [ProductAuth, LocalUsers],
})
class ProductModule {}
const app = await NestFactory.create(ProductModule, { logger: false });
app.use((req: Request, res: Response, next: () => void) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
app.enableShutdownHooks();
const port = Number(
  process.env.PORT ?? (productOrigin.port || (secure ? "443" : "80")),
);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid port");
await app.listen(port, process.env.BIND_HOST ?? "127.0.0.1");
