import { enterpriseIdentity } from "./enterprise-policy.js";
import { INBOX_CLIENT } from "../sandbox-inbox/policy.js";
import {
  Controller,
  Body,
  Post,
  Get,
  Req,
  Res,
  Param,
  ForbiddenException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import * as oidc from "openid-client";
import { config } from "../platform/config.js";
import { Database } from "../platform/db.js";
import { OidcService } from "../protocol/service.js";
import { IdentityService, audit } from "../identity/service.js";
import { CaptchaService } from "../security/captcha.js";
import { MfaService } from "../identity/mfa.js";
import { LoginUiPolicy } from "../protocol/login-ui.js";
const issuer = "https://accounts.google.com";
const callback = config.origin + "/federation/google/callback";
@Injectable()
export class GoogleFederation {
  private client?: Promise<oidc.Configuration>;
  constructor(private db: Database) {}
  private getClient() {
    if (!config.googleEnabled) throw new NotFoundException();
    return (this.client ??= oidc
      .discovery(
        new URL(issuer),
        process.env.GOOGLE_CLIENT_ID!,
        process.env.GOOGLE_CLIENT_SECRET!,
        undefined,
        { execute: [oidc.enableNonRepudiationChecks] },
      )
      .catch((e) => {
        this.client = undefined;
        throw e;
      }));
  }
  async begin(uid: string) {
    const c = await this.getClient(),
      state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier();
    await this.db.query(
      "INSERT INTO federation_transactions(state,interaction_id,verifier,nonce,expires_at) VALUES($1,$2,$3,$4,now()+interval '5 minutes')",
      [state, uid, verifier, nonce],
    );
    const redirect = oidc.buildAuthorizationUrl(c, {
      redirect_uri: callback,
      scope: "openid email profile",
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
    });
    return { state, redirect: redirect.href };
  }
  async verifyCallback(url: URL, state: string) {
    // Atomically consume the initial state before contacting upstream.
    const [tx] = await this.db.query(
      "UPDATE federation_transactions SET expires_at=now() WHERE state=$1 AND expires_at>now() AND verified=false RETURNING *",
      [state],
    );
    if (!tx) throw new BadRequestException("Invalid federation state");
    const c = await this.getClient();
    const t = await oidc.authorizationCodeGrant(c, url, {
      expectedState: state,
      expectedNonce: tx.nonce,
      pkceCodeVerifier: tx.verifier,
      idTokenExpected: true,
    });
    const claims = t.claims();
    if (!claims?.sub) throw new ForbiddenException();
    // Never auto-link by email; the upstream immutable subject must have been provisioned.
    const [linked] = await this.db.query(
      "SELECT identity_id FROM external_identities WHERE issuer=$1 AND subject=$2",
      [issuer, claims.sub],
    );
    if (!linked)
      throw new ForbiddenException("This Google account is not linked");
    await this.db.query(
      "UPDATE federation_transactions SET verified=true, linked_identity=$2, expires_at=now()+interval '1 minute',verifier='',nonce='' WHERE state=$1",
      [state, linked.identity_id],
    );
    return tx.interaction_id as string;
  }
  async consume(uid: string, state: string) {
    const [r] = await this.db.query(
      "DELETE FROM federation_transactions WHERE state=$1 AND interaction_id=$2 AND verified=true AND expires_at>now() RETURNING linked_identity",
      [state, uid],
    );
    if (!r) throw new ForbiddenException("Invalid federation state");
    return r.linked_identity as string;
  }
}
@Controller()
export class GoogleController {
  constructor(
    private google: GoogleFederation,
    private provider: OidcService,
    private identities: IdentityService,
    private db: Database,
    private loginUi: LoginUiPolicy,
    private mfa: MfaService,
    private captcha: CaptchaService,
  ) {}
  private async interaction(uid: string, req: Request, res: Response) {
    try {
      const item = await this.provider.provider.interactionDetails(req, res);
      if (item.uid !== uid || item.prompt.name !== "login" || item.params.client_id === INBOX_CLIENT) throw new Error();
      return item;
    } catch {
      throw new BadRequestException("Invalid login interaction");
    }
  }
  @Post(["interaction/:uid/google", "interaction/:uid/api/v1/google"])
  async begin(
    @Param("uid") uid: string,
    @Body() body: { captchaToken?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = await this.interaction(uid, req, res);
    await this.loginUi.assertRequestOrigin(req, String(i.params.client_id));
    await this.captcha.verify(
      typeof body?.captchaToken === "string" ? body.captchaToken : undefined,
      req.get("origin") ?? config.origin,
      "iam_login",
    );
    const x = await this.google.begin(uid);
    res.cookie("iam_google_state", x.state, {
      httpOnly: true,
      secure: config.secureTransport,
      sameSite: "lax",
      path: "/federation/google/callback",
      maxAge: 300000,
    });
    return { redirect: x.redirect };
  }
  @Get("federation/google/callback")
  async callback(@Req() req: Request, @Res() res: Response) {
    const state = String(req.query.state ?? "");
    const cookie = req.headers.cookie
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("iam_google_state="))
      ?.split("=")[1];
    res.clearCookie("iam_google_state", {
      path: "/federation/google/callback",
    });
    if (!state || state !== cookie)
      throw new ForbiddenException("Invalid federation state");
    const url = new URL(req.originalUrl, config.origin);
    const uid = await this.google.verifyCallback(url, state);
    res.cookie("iam_google_finish", state, {
      httpOnly: true,
      secure: config.secureTransport,
      sameSite: "lax",
      path: "/interaction/" + uid + "/google/finish",
      maxAge: 60000,
    });
    res.redirect(303, "/interaction/" + uid + "/google/finish");
  }
  @Get("interaction/:uid/google/finish")
  async finish(
    @Param("uid") uid: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const i = await this.interaction(uid, req, res);
    const state = req.headers.cookie
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("iam_google_finish="))
      ?.split("=")[1];
    res.clearCookie("iam_google_finish", {
      path: "/interaction/" + uid + "/google/finish",
    });
    if (!state) throw new ForbiddenException();
    const id = await this.google.consume(uid, state);
    if ((await enterpriseIdentity(this.db, id)) || !(await this.identities.allowed(id, String(i.params.client_id))))
      throw new ForbiddenException();
    await audit(this.db, "login.google", id, null, String(i.params.client_id));
    if (
      await this.mfa.prepare(uid, id, String(i.params.client_id), "federated")
    ) {
      res.redirect(
        303,
        (await this.loginUi.originForClient(String(i.params.client_id))) +
          "/interaction/" +
          uid,
      );
      return;
    }

    await this.provider.provider.interactionFinished(
      req,
      res,
      { login: { accountId: id, amr: ["federated"] } },
      { mergeWithLastSubmission: false },
    );
  }
}
