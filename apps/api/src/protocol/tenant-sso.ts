import { errors, interactionPolicy } from "oidc-provider";
import type { Database } from "../platform/db.js";
import { INBOX_CLIENT } from "../sandbox-inbox/policy.js";
import { bindEnterpriseSession } from "../federation/enterprise-session-fence.js";
import { activeClient } from "./client-policy.js";

export const SESSION_TTL_SECONDS = 28800;
export const TENANT_SESSION_MODEL = "ImbriaTenantSession";
const platformClients = new Set([
  "imbria-console",
  "imbria-account",
  "imbria-developer",
  INBOX_CLIENT,
]);

/**
 * A browser authentication session is valid for one realm, not a global login.
 * Keep the binding in the existing expiring OIDC record store, keyed by the
 * actual session cookie identifier, never a user-supplied tenant id.
 * Scope belongs to a verified login, not to the account's memberships.
 */
export function tenantInteractionPolicy(db: Database) {
  const policy = interactionPolicy.base();
  policy.get("login")!.checks.add(
    new interactionPolicy.Check(
      "tenant_reauthentication",
      "Authentication is required for this tenant",
      "login_required",
      async ({ oidc }) => {
        const session = oidc.session;
        const clientId = oidc.client?.clientId;
        if (!session?.accountId || !oidc.account || !clientId)
          return interactionPolicy.Check.REQUEST_PROMPT;

        // Special management portals form a separate, non-product trust realm.
        const application = platformClients.has(clientId)
          ? undefined
          : await activeClient(db, clientId);
        if (!platformClients.has(clientId) && !application)
          throw new errors.AccessDenied("Application not available");
        const realm = clientId === INBOX_CLIENT ? "sandbox-inbox" : platformClients.has(clientId)
          ? "platform"
          : "tenant:" + application!.organization_id;

        // Only a completed *login* interaction is evidence of fresh
        // authentication. Consent may merge previous login results; it is not
        // an authentication event. oidc-provider owns and validates the
        // interaction/session and rotates the actual session identifier.
        const freshLogin =
          oidc.entities.Interaction?.prompt.name === "login" &&
          oidc.result?.login?.accountId === session.accountId;

        if (!freshLogin) {
          // The signed cookie is the source session even after oidc-provider
          // rotates the in-memory jti on resume. Never trust a stale
          // interaction's origin cookie (e.g. simultaneous tenant tabs).
          const source = oidc.cookies.get(oidc.provider.cookieName("session"), {
            signed: true,
          });
          if (!source) return interactionPolicy.Check.REQUEST_PROMPT;
          const [binding] = await db.query(
            "SELECT payload->>'realm' AS realm FROM oidc_records WHERE model=$1 AND id=$2 AND expires_at>now() AND payload->>'sessionUid'=$3 AND payload->>'accountId'=$4",
            [TENANT_SESSION_MODEL, source, session.uid, session.accountId],
          );
          if (!binding || binding.realm !== realm)
            return interactionPolicy.Check.REQUEST_PROMPT;
        }

        if(!(await bindEnterpriseSession(db,session.accountId,session.uid,session.loginTs)))
          return interactionPolicy.Check.REQUEST_PROMPT;

        // Bind the new (possibly rotated) cookie id to the authenticated
        // realm. An existing id can only retain its original account/realm.
        // Old browser records without a binding require re-authentication.
        const binding = {
          realm,
          sessionUid: session.uid,
          accountId: session.accountId,
        };
        const written = await db.query(
          "INSERT INTO oidc_records(model,id,payload,expires_at) VALUES($1,$2,$3,now()+$4::integer*interval '1 second') ON CONFLICT(model,id) DO UPDATE SET expires_at=excluded.expires_at WHERE oidc_records.payload=excluded.payload RETURNING id",
          [
            TENANT_SESSION_MODEL,
            session.jti,
            JSON.stringify(binding),
            SESSION_TTL_SECONDS,
          ],
        );
        if (written.length !== 1)
          throw new errors.AccessDenied("Invalid authentication realm");
        return interactionPolicy.Check.NO_NEED_TO_PROMPT;
      },
    ),
    0,
  );
  return policy;
}
