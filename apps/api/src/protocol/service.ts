import { fencedCredentialWrite,validEnterpriseRecord } from "../federation/enterprise-session-fence.js";
import { enterpriseIdentity } from "../federation/enterprise-policy.js";
import { Injectable } from "@nestjs/common";
import Provider, {
  errors,
  type AdapterPayload,
  type Configuration,
} from "oidc-provider";
import { Database } from "../platform/db.js";
import { IdentityService } from "../identity/service.js";
import { config, readSecrets } from "../platform/config.js";
import {
  activeClient,
  machinePolicy,
  decryptClientSecret,
} from "./client-policy.js";
import { INBOX_CLIENT, inboxEnabled } from "../sandbox-inbox/policy.js";
import { LoginUiPolicy } from "./login-ui.js";
import {
  tenantInteractionPolicy,
  SESSION_TTL_SECONDS,
  TENANT_SESSION_MODEL,
} from "./tenant-sso.js";
const consoleClient: import("oidc-provider").ClientMetadata = {
  client_id: "imbria-console",
  client_name: "Imbria Console",
  redirect_uris: [config.origin + "/console/callback"],
  post_logout_redirect_uris: [config.origin + "/console"],
  response_types: ["code"],
  grant_types: ["authorization_code", "refresh_token"],
  token_endpoint_auth_method: "none",
};
@Injectable()
export class OidcService {
  readonly provider: Provider;
  constructor(
    private db: Database,
    identities: IdentityService,
    loginUi: LoginUiPolicy,
  ) {
    const adapter = (model: string) => ({
      upsert: async (
        id: string,
        payload: AdapterPayload,
        expiresIn?: number,
      ) => {
        if (model === "Client")
          throw new Error("Client registration belongs to IAM administration");
        await fencedCredentialWrite(db,model,payload, q=>q.query(
          "INSERT INTO oidc_records(model,id,payload,expires_at) VALUES($1,$2,$3,CASE WHEN $4::integer IS NULL THEN NULL ELSE now()+$4*interval '1 second' END) ON CONFLICT(model,id) DO UPDATE SET payload=excluded.payload,expires_at=excluded.expires_at",
          [model, id, JSON.stringify(payload), expiresIn ?? null],
        ));
      },
      find: async (id: string) => {
        if (model === "Client") {
          if (id === INBOX_CLIENT) return undefined;
          const a = await activeClient(db, id);
          if (!a) return undefined;
          const machine = a.auth_type === "machine";
          if (machine && !(await machinePolicy(db, id))) return undefined;
          const confidential = a.auth_type !== "public";
          if (confidential && !a.client_secret_ciphertext) return undefined;
          return {
            client_id: a.id,
            client_name: a.name,
            redirect_uris: machine ? [] : a.redirect_uris,
            post_logout_redirect_uris: machine ? [] : a.logout_uris,
            response_types: machine ? [] : ["code"],
            grant_types: machine
              ? ["client_credentials"]
              : ["authorization_code", "refresh_token"],
            token_endpoint_auth_method: confidential
              ? "client_secret_basic"
              : "none",
            ...(confidential
              ? {
                  client_secret: decryptClientSecret(
                    id,
                    a.client_secret_ciphertext,
                  ),
                }
              : {}),
          };
        }
        const payload=(await db.query(
            "SELECT payload FROM oidc_records WHERE model=$1 AND id=$2 AND (expires_at IS NULL OR expires_at>now())",
            [model, id],
          ))[0]?.payload;
        return payload&&await validEnterpriseRecord(db,model,payload)?payload:undefined;
      },
      findByUid: async (uid: string) => {
        const payload=(await db.query(
          "SELECT payload FROM oidc_records WHERE model=$1 AND payload->>'uid'=$2 AND (expires_at IS NULL OR expires_at>now())",
          [model, uid],
        ))[0]?.payload;
        return payload&&await validEnterpriseRecord(db,model,payload)?payload:undefined;
      },
      findByUserCode: async (code: string) =>
        (
          await db.query(
            "SELECT payload FROM oidc_records WHERE model=$1 AND payload->>'userCode'=$2 AND (expires_at IS NULL OR expires_at>now())",
            [model, code],
          )
        )[0]?.payload,
      consume: async (id: string) => {
        const rows = await db.query(
          "UPDATE oidc_records SET payload=jsonb_set(payload,'{consumed}',to_jsonb(floor(extract(epoch FROM now()))::integer)) WHERE model=$1 AND id=$2 AND NOT(payload ? 'consumed') AND (expires_at IS NULL OR expires_at>now()) RETURNING id",
          [model, id],
        );
        if (!rows.length)
          throw new errors.InvalidGrant("Grant source already consumed");
      },
      destroy: async (id: string) => {
        await db.query(
          "DELETE FROM oidc_records WHERE id=$2 AND (model=$1 OR ($1='Session' AND model=$3))",
          [model, id, TENANT_SESSION_MODEL],
        );
      },
      revokeByGrantId: async (grantId: string) => {
        await db.query(
          "DELETE FROM oidc_records WHERE model=$1 AND payload->>'grantId'=$2",
          [model, grantId],
        );
      },
    });
    const s = readSecrets();
    const options: Configuration = {
      adapter,
      clients: [
        consoleClient,
        {
          ...consoleClient,
          client_id: "imbria-account",
          client_name: "Imbria Account",
          redirect_uris: [config.origin + "/account/callback"],
          post_logout_redirect_uris: [config.origin + "/account"],
        },
        {
          ...consoleClient,
          client_id: "imbria-developer",
          client_name: "Imbria Developer Portal",
          redirect_uris: [config.origin + "/developer/callback"],
          post_logout_redirect_uris: [config.origin + "/developer"],
        },
        ...(inboxEnabled() ? [{
          ...consoleClient,
          client_id: INBOX_CLIENT,
          client_name: "Imbria Sandbox SMS Inbox",
          redirect_uris: [config.origin + "/sandbox-inbox/callback"],
          post_logout_redirect_uris: [config.origin + "/sandbox-inbox"],
          grant_types: ["authorization_code"],
        }] : []),
      ],
      jwks: s.jwks as any,
      cookies: {
        keys: s.cookies,
        short: { httpOnly: true, sameSite: "lax", secure: config.secureTransport },
        long: { httpOnly: true, sameSite: "lax", secure: config.secureTransport },
      },
      features: {
        devInteractions: { enabled: false },
        revocation: {
          enabled: true,
          allowedPolicy: async (_ctx, client, token) =>
            client.clientId === token.clientId,
        },
        clientCredentials: { enabled: true },
        introspection: {
          enabled: true,
          allowedPolicy: async (_ctx, client, token) => {
            if (
              client.clientAuthMethod === "none" ||
              token.kind === "RefreshToken"
            )
              return false;
            if (token.kind === "ClientCredentials") {
              const p = await machinePolicy(db, token.clientId ?? "");
              if (
                !p ||
                token.aud !== p.audience ||
                !token.scope ||
                token.scope.split(" ").some((s) => !p.scopes.includes(s))
              )
                return false;
              return (
                client.clientId === token.clientId ||
                client.clientId === p.target.id
              );
            }
            return (
              token.kind === "AccessToken" &&
              client.clientId === token.clientId &&
              !!token.accountId &&
              (await identities.allowed(token.accountId, client.clientId))
            );
          },
        },
        resourceIndicators: {
          enabled: true,
          defaultResource: async (ctx, client) => {
            if (ctx.oidc.params?.grant_type === "client_credentials")
              throw new errors.InvalidTarget("Explicit resource required");
            return undefined;
          },
          getResourceServerInfo: async (ctx, resource, client) => {
            const p = await machinePolicy(db, client.clientId);
            if (
              !p ||
              ctx.oidc.params?.grant_type !== "client_credentials" ||
              resource !== p.audience
            )
              throw new errors.InvalidTarget("Resource not authorized");
            const raw = ctx.oidc.params?.scope;
            const requested =
              typeof raw === "string" ? raw.split(" ").filter(Boolean) : [];
            if (
              !requested.length ||
              requested.some((s) => !p.scopes.includes(s))
            )
              throw new errors.InvalidScope(
                "Machine scope not authorized",
                requested.join(" "),
              );
            return {
              scope: p.scopes.join(" "),
              audience: p.audience,
              accessTokenFormat: "opaque",
              accessTokenTTL: 180,
            };
          },
        },
        rpInitiatedLogout: { enabled: true },
      },
      pkce: { required: () => true },
      responseTypes: ["code"],
      clientBasedCORS: (_ctx, origin, client) =>
        (client.redirectUris ?? []).some(
          (uri) => new URL(uri).origin === origin,
        ),
      scopes: ["openid", "profile", "email", "phone", "offline_access"],
      claims: {
        openid: ["sub"],
        profile: ["name", "preferred_username"],
        email: ["email", "email_verified"],
        phone: ["phone_number", "phone_number_verified"],
      },
      ttl: {
        AccessToken: 300,
        ClientCredentials: 180,
        AuthorizationCode: 60,
        IdToken: 300,
        RefreshToken: 3600,
        Session: SESSION_TTL_SECONDS,
        Interaction: 600,
        Grant: 28800,
      },
      rotateRefreshToken: true,
      issueRefreshToken: async (_ctx, client, code) =>
        client.grantTypeAllowed("refresh_token") &&
        code.scopes.has("offline_access"),
      interactions: {
        policy: tenantInteractionPolicy(db),
        url: async (ctx, interaction) => {
          const origin = await loginUi.originForClient(
            String(ctx.oidc.client?.clientId ?? ""),
          );
          return origin + "/interaction/" + interaction.uid;
        },
      },
      findAccount: async (ctx, id) => {
        const client = ctx.oidc.client?.clientId;
        if (client && !(await identities.allowed(id, client))) return undefined;
        const user = await identities.user(id);
        if (!user) return undefined;
        const federated=await enterpriseIdentity(db,id);
        return {
          accountId: id,
          claims: async () => federated?({sub:id,name:"Enterprise member"}):({
            sub: id,
            name: user.name,
            ...(user.username ? { preferred_username: user.username } : {}),
            ...(user.mobile
              ? { phone_number: user.mobile, phone_number_verified: false }
              : {}),
            email: user.email,
            email_verified: !!user.email_verified_at,
          }),
        };
      },
    };
    this.provider = new Provider(config.origin + "/oidc", options);
    // Trust only a correctly configured TLS reverse proxy in production.
    this.provider.proxy = config.secureTransport;
  }
  async principal(token: string) {
    const value = await this.provider.AccessToken.find(token);
    if (
      !value ||
      value.isExpired ||
      !value.accountId ||
      !value.clientId ||
      !value.exp
    )
      return;
    return {
      id: value.accountId,
      client: value.clientId,
      grantId: value.grantId,
      sessionUid: value.sessionUid,
      scopes: [...value.scopes],
      expiresAt: value.exp,
    };
  }

  async machinePrincipal(raw: string) {
    const token = await this.provider.ClientCredentials.find(raw);
    if (!token?.isValid || !token.clientId) return;
    const p = await machinePolicy(this.db, token.clientId);
    if (!p || token.aud !== p.audience || !token.scope) return;
    const requested = [...token.scopes];
    if (!requested.length || requested.some((s) => !p.scopes.includes(s)))
      return;
    return {
      clientId: token.clientId,
      organizationId: p.row.organization_id,
      resource: p.target.id,
      audience: p.audience,
      scopes: requested,
    };
  }
}
