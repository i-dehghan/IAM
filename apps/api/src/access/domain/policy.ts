import { planContext, planAllowsPermission, planAllowsModule, effectivePermissions, type PlanPolicy, type ActiveSubscription } from "../../entitlements/domain/policy.js";

/** Only data from the authoritative membership/ACL/contract snapshot is accepted. */
export type AuthorizationMode = "centralized" | "identity_only";
export type AccessSnapshot = {
  organization_id: string;
  authorization_mode: AuthorizationMode;
  name: string;
  username: string | null;
  email: string | null;
  email_verified_at: string | null;
  mobile: string | null;
  roles: { id: string; name: string }[];
  acl_permissions: string[];
  plan_policy: PlanPolicy | null;
  active_subscriptions: ActiveSubscription[];
};

export type ProductPrincipal = {
  id: string; client: string; scopes: string[]; expiresAt: number;
};

export function accessPolicy(snapshot: AccessSnapshot) {
  const plan = planContext(snapshot.plan_policy, snapshot.active_subscriptions);
  const mapping = snapshot.plan_policy?.permission_modules ?? [];
  const mode = snapshot.authorization_mode;
  const acl = mode === "centralized" ? snapshot.acl_permissions : [];
  return { ...snapshot, roles: mode === "centralized" ? snapshot.roles : [],
    plan, mapping, acl, mode, permissions: effectivePermissions(mode, acl, plan, mapping) };
}

export function permissionDecision(context: ReturnType<typeof accessPolicy>, permission: string) {
  const aclAllowed = context.mode === "centralized" ? context.acl.includes(permission) : null;
  const planAllowed = planAllowsPermission(context.plan, context.mapping, permission);
  return { aclAllowed, planAllowed, allowed: aclAllowed === true && planAllowed };
}
export function moduleDecision(context: ReturnType<typeof accessPolicy>, module: string) {
  return planAllowsModule(context.plan, module);
}
