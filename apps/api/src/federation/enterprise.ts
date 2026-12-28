import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as oidc from "openid-client";
import { z } from "zod";
import { config } from "../platform/config.js";
import { Database } from "../platform/db.js";
import { parse } from "../platform/validation.js";
import { OidcService } from "../protocol/service.js";
import { IdentityService, hashPassword, audit } from "../identity/service.js";
import { CaptchaService } from "../security/captcha.js";
import { MfaService } from "../identity/mfa.js";
import { LoginUiPolicy } from "../protocol/login-ui.js";
import { assertCapacity } from "../saas/quota.js";
import {
  enterpriseSubjectDigest,
  enterpriseConfigFingerprint,
  syntheticEnterprise,
  type EnterpriseDefinition,
} from "./enterprise-config.js";

import { providerForClient } from "./enterprise-policy.js";
import { subjectRevocation } from "./enterprise-session-fence.js";

const callbackPath = "/federation/enterprise/callback";
const callback = config.origin + callbackPath;
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const stateFormat = /^[A-Za-z0-9_-]{43,128}$/;
const cookie = (req: Request, name: string) =>
  req.headers.cookie
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + "="))
    ?.slice(name.length + 1);
const safeError = () =>
  new ForbiddenException("Enterprise authentication failed or is unavailable");

@Injectable()
export class EnterpriseFederation {
  constructor(private readonly db: Database) {}
  private async client(p: EnterpriseDefinition) {
    // Limit credential-bearing HTTP, not merely discovery. Disallow redirects
    // even if the redirect target was separately listed in trusted metadata.
    const routes = new Map([
      [p.discoveryUrl, "GET"],
      [p.tokenEndpoint, "POST"],
      [p.jwksUri, "GET"],
    ]);
    const trustedFetch: oidc.CustomFetch = async (url, opts) => {
      if (routes.get(url) !== opts.method) throw safeError();
      const body = opts.body;
      if (
        body != null &&
        typeof body !== "string" &&
        !(body instanceof URLSearchParams)
      )
        throw safeError();
      const r = await fetch(url, {
        method: opts.method,
        headers: opts.headers,
        body,
        signal: opts.signal,
        redirect: "error",
      });
      if (r.redirected || r.url !== url) throw safeError();
      return r;
    };
    const c = await oidc.discovery(
      new URL(p.issuer),
      p.clientId,
      { client_secret: p.clientSecret, id_token_signed_response_alg: "RS256" },
      oidc.ClientSecretBasic(p.clientSecret),
      {
        [oidc.customFetch]: trustedFetch,
        execute: [
          ...(syntheticEnterprise ? [oidc.allowInsecureRequests] : []),
          oidc.enableNonRepudiationChecks,
        ],
        timeout: 8,
      },
    );
    const m = c.serverMetadata();
    if (
      m.issuer !== p.issuer ||
      m.authorization_endpoint !== p.authorizationEndpoint ||
      m.token_endpoint !== p.tokenEndpoint ||
      m.jwks_uri !== p.jwksUri ||
      !m.supportsPKCE("S256") ||
      !m.id_token_signing_alg_values_supported?.includes("RS256")
    )
      throw safeError();
    return c;
  }
  async begin(uid: string, clientId: string) {
    const p = await providerForClient(this.db, clientId);
    if (!p) throw new NotFoundException();
    const c = await this.client(p).catch(() => {
      throw safeError();
    });
    const state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier();
    await this.db.tx(async (q) => {
      await q.query(
        "DELETE FROM enterprise_federation_transactions WHERE expires_at<=now()",
      );
      await q.query(
        "DELETE FROM enterprise_federation_finishes WHERE expires_at<=now()",
      );
      await q.query(
        "INSERT INTO enterprise_federation_transactions(state_digest,interaction_id,application_id,organization_id,provider_id,config_fingerprint,verifier,nonce,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '5 minutes')",
        [
          digest(state),
          uid,
          clientId,
          p.organizationId,
          p.id,
          enterpriseConfigFingerprint(p),
          verifier,
          nonce,
        ],
      );
    });
    const redirect = oidc.buildAuthorizationUrl(c, {
      redirect_uri: callback,
      scope: "openid",
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      // Cross-tenant reauthentication cannot inherit an upstream SSO cookie.
      prompt: "login",
      max_age: "0",
    });
    return { state, redirect: redirect.href };
  }
  async verifyCallback(url: URL, state: string) {
    // Consume state atomically *before* any external call. No retry/replay on a
    // failed exchange, and no raw upstream token or attribute is persisted.
    const [tx] = await this.db.query(
      "DELETE FROM enterprise_federation_transactions WHERE state_digest=$1 AND expires_at>now() RETURNING *",
      [digest(state)],
    );
    if (!tx) throw safeError();
    const p = await providerForClient(this.db, tx.application_id);
    if (
      !p ||
      p.organizationId !== tx.organization_id ||
      p.id !== tx.provider_id ||
      enterpriseConfigFingerprint(p) !== tx.config_fingerprint
    )
      throw safeError();

    let subject: string, authenticatedAt: number;
    try {
      const c = await this.client(p);
      const tokens = await oidc.authorizationCodeGrant(c, url, {
        expectedState: state,
        expectedNonce: tx.nonce,
        pkceCodeVerifier: tx.verifier,
        idTokenExpected: true,
        maxAge: 0,
      });
      const claims = tokens.claims();
      const aud = claims?.aud;
      if (
        !claims ||
        claims.iss !== p.issuer ||
        !(
          aud === p.clientId ||
          (Array.isArray(aud) && aud.length === 1 && aud[0] === p.clientId)
        ) ||
        (claims.azp !== undefined && claims.azp !== p.clientId) ||
        claims.nonce !== tx.nonce ||
        typeof claims.sub !== "string" ||
        !claims.sub.length ||
        claims.sub.length > 255 ||
        !/^[\x21-\x7e]+$/.test(claims.sub) ||
        typeof claims.iat !== "number" ||
        typeof claims.exp !== "number" ||
        !Number.isSafeInteger(claims.auth_time) || Number(claims.auth_time)<=0
      )
        throw safeError();
      subject = claims.sub;
      authenticatedAt = Number(claims.auth_time);
    } catch {
      throw safeError();
    }

    const finish = randomBytes(32).toString("base64url");
    await this.db.tx(async (q) => {
      // Serialize new membership issuance per tenant under the same lock used
      // by SaaS quota enforcement. Existing subject never gets reactivated or
      // new roles when its membership was revoked.
      await q.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [
        p.organizationId,
      ]);
      const current = await providerForClient(q, tx.application_id);
      if (
        !current ||
        enterpriseConfigFingerprint(current) !== tx.config_fingerprint
      )
        throw safeError();
      const subjectHash = enterpriseSubjectDigest(p, subject);
      const revoked = await subjectRevocation(q,p,subjectHash);
      const cutoff=Number(revoked?.logout_before??0);
      if(revoked?.deprovisioned_at || authenticatedAt<=cutoff ||
        (cutoff>0 && Math.floor(new Date(tx.started_at).getTime()/1000)<=cutoff))throw safeError();
      const [existing] = await q.query(
        "SELECT identity_id FROM enterprise_subjects WHERE organization_id=$1 AND provider_id=$2 AND authority=$3 AND subject_digest=$4",
        [p.organizationId, p.id, p.authority, subjectHash],
      );
      let identityId: string = existing?.identity_id;
      if (!identityId) {
        if (!p.allowJitProvisioning) throw safeError();
        await assertCapacity(q, p.organizationId, "members");
        identityId = randomUUID();
        // Keep only a synthetic non-routable placeholder (required by the
        // legacy schema), random unusable password, and tenant-local subject.
        // Never look up or link a pre-existing account via upstream email.
        await q.query(
          "INSERT INTO identities(id,email,name,password_hash) VALUES($1,$2,$3,$4)",
          [
            identityId,
            identityId + "@enterprise.invalid",
            "Enterprise member",
            await hashPassword(randomBytes(48).toString("base64url")),
          ],
        );
        await q.query(
          "INSERT INTO enterprise_subjects(organization_id,provider_id,authority,subject_digest,identity_id) VALUES($1,$2,$3,$4,$5)",
          [p.organizationId, p.id, p.authority, subjectHash, identityId],
        );
        await q.query(
          "INSERT INTO memberships(organization_id,identity_id,org_admin) VALUES($1,$2,false)",
          [p.organizationId, identityId],
        );
        await audit(
          q,
          "enterprise.subject_provisioned",
          identityId,
          p.organizationId,
          identityId,
        );
      }
      const [active] = await q.query(
        "SELECT 1 FROM identities i JOIN memberships m ON m.identity_id=i.id WHERE i.id=$1 AND i.enabled AND NOT i.platform_admin AND m.organization_id=$2 AND m.enabled AND NOT m.org_admin",
        [identityId, p.organizationId],
      );
      if (!active) throw safeError();
      await q.query(
        "INSERT INTO enterprise_federation_finishes(finish_digest,interaction_id,application_id,organization_id,provider_id,config_fingerprint,identity_id,expires_at,authenticated_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 minute',$8)",
        [
          digest(finish),
          tx.interaction_id,
          tx.application_id,
          p.organizationId,
          p.id,
          tx.config_fingerprint,
          identityId,
          authenticatedAt,
        ],
      );
    });
    return { uid: String(tx.interaction_id), finish };
  }
  async consume(uid: string, clientId: string, finish: string) {
    const [r] = await this.db.query(
      "DELETE FROM enterprise_federation_finishes WHERE finish_digest=$1 AND interaction_id=$2 AND application_id=$3 AND expires_at>now() RETURNING *",
      [digest(finish), uid, clientId],
    );
    const current = r && (await providerForClient(this.db, clientId));
    if (
      !r ||
      !current ||
      current.organizationId !== r.organization_id ||
      current.id !== r.provider_id ||
      enterpriseConfigFingerprint(current) !== r.config_fingerprint
    )
      throw safeError();
    const authTime=Number(r.authenticated_at);
    if(!Number.isSafeInteger(authTime)||authTime<=0)throw safeError();
    const [external]=await this.db.query(
      "SELECT s.subject_digest FROM enterprise_subjects s WHERE s.identity_id=$1 AND s.organization_id=$2 AND s.provider_id=$3 AND s.authority=$4",
      [r.identity_id,current.organizationId,current.id,current.authority]
    );
    if(!external)throw safeError();
    const revoked=await subjectRevocation(this.db,current,external.subject_digest);
    if(revoked?.deprovisioned_at||authTime<=Number(revoked?.logout_before??0))throw safeError();
    return { id: String(r.identity_id), org: String(r.organization_id), authTime };
  }
}
@Controller()
export class EnterpriseController {
  constructor(
    private readonly federation: EnterpriseFederation,
    private readonly oidcService: OidcService,
    private readonly identities: IdentityService,
    private readonly db: Database,
    private readonly loginUi: LoginUiPolicy,
    private readonly mfa: MfaService,
    private readonly captcha: CaptchaService,
  ) {}
  private async interaction(uid: string, req: Request, res: Response) {
    try {
      const i = await this.oidcService.provider.interactionDetails(req, res);
      if (i.uid !== uid || i.prompt.name !== "login") throw Error();
      return String(i.params.client_id);
    } catch {
      throw new BadRequestException("Invalid login interaction");
    }
  }
  @Post("interaction/:uid/api/v1/enterprise")
  async begin(
    @Param("uid") uid: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const clientId = await this.interaction(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, clientId);
    const input = parse(
      z.object({ captchaToken: z.string().max(2048).optional() }).strict(),
      body,
    );
    await this.captcha.verify(
      input.captchaToken,
      req.get("origin") ?? config.origin,
      "iam_login",
    );
    await this.identities.throttle(
      "enterprise-ip:" + (req.ip ?? "unknown"),
      30,
      300,
    );
    const x = await this.federation.begin(uid, clientId);
    res.cookie("iam_enterprise_state", x.state, {
      httpOnly: true,
      secure: config.secureTransport,
      sameSite: "lax",
      path: callbackPath,
      maxAge: 300000,
    });
    return { redirect: x.redirect };
  }
  @Get("federation/enterprise/callback")
  async callback(@Req() req: Request, @Res() res: Response) {
    const state = req.query.state;
    const c = cookie(req, "iam_enterprise_state");
    res.clearCookie("iam_enterprise_state", {
      path: callbackPath,
      httpOnly: true,
      secure: config.secureTransport,
      sameSite: "lax",
    });
    if (typeof state !== "string" || !stateFormat.test(state) || state !== c)
      throw safeError();
    const result = await this.federation.verifyCallback(
      new URL(req.originalUrl, config.origin),
      state,
    );
    const path = "/interaction/" + result.uid + "/enterprise/finish";
    res.cookie("iam_enterprise_finish", result.finish, {
      httpOnly: true,
      secure: config.secureTransport,
      sameSite: "lax",
      path,
      maxAge: 60000,
    });
    res.redirect(303, path);
  }
  @Get("interaction/:uid/enterprise/finish")
  async finish(
    @Param("uid") uid: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const clientId = await this.interaction(uid, req, res);
    const path = "/interaction/" + uid + "/enterprise/finish";
    const value = cookie(req, "iam_enterprise_finish");
    res.clearCookie("iam_enterprise_finish", {
      path,
      httpOnly: true,
      secure: config.secureTransport,
      sameSite: "lax",
    });
    if (!value || !stateFormat.test(value)) throw safeError();
    const { id, org, authTime } = await this.federation.consume(uid, clientId, value);
    if (!(await this.identities.allowed(id, clientId))) throw safeError();
    await audit(this.db, "login.enterprise", id, org, clientId);
    if (await this.mfa.prepare(uid, id, clientId, "federated", authTime)) {
      res.redirect(
        303,
        (await this.loginUi.originForClient(clientId)) + "/interaction/" + uid,
      );
      return;
    }
    await this.oidcService.provider.interactionFinished(
      req,
      res,
      { login: { accountId: id, amr: ["federated"], ts: authTime } },
      { mergeWithLastSubmission: false },
    );
  }
}
