/** Plan entitlements and user ACL are different authorities. This helper
 * never converts a licensed module into a user grant. All inputs are read
 * from the same authoritative PostgreSQL snapshot by DirectoryService. */
export type ModuleMapping = { permission: string; module: string };
export type PlanPolicy = {
  catalog_application_id: string;
  permission_modules: ModuleMapping[];
};
export type ActiveSubscription = {
  id: string;
  plan_id: string;
  plan_version: number;
  name: string;
  modules: { code: string; name: string }[];
  starts_at: string;
  ends_at: string;
};
export type PlanEntitlements = {
  required: boolean;
  status: "not_required" | "active" | "inactive";
  subscription: null | {
    id: string;
    planId: string;
    version: number;
    name: string;
    startsAt: string;
    endsAt: string;
  };
  modules: string[];
};
export function planContext(policy: PlanPolicy | null, active: ActiveSubscription[]): PlanEntitlements {
  if (!policy) return {required:false,status:"not_required",subscription:null,modules:[]};
  // Two overlapping subscriptions should be impossible. Do not select one
  // arbitrarily if a database administrator has imported inconsistent data.
  if (active.length !== 1) return {required:true,status:"inactive",subscription:null,modules:[]};
  const s = active[0];
  return {required:true,status:"active",subscription:{
    id:s.id,planId:s.plan_id,version:s.plan_version,name:s.name,
    startsAt:s.starts_at,endsAt:s.ends_at,
  },modules:s.modules.map(m=>m.code)};
}
export function planAllowsModule(plan: PlanEntitlements, module: string) {
  return !plan.required || (plan.status === "active" && plan.modules.includes(module));
}
export function planAllowsPermission(plan: PlanEntitlements, mapping: ModuleMapping[], permission: string) {
  if (!plan.required) return true;
  const module = mapping.find(m=>m.permission === permission)?.module;
  return !!module && planAllowsModule(plan,module);
}
export function effectivePermissions(
  mode: "centralized" | "identity_only",
  acl: string[],
  plan: PlanEntitlements,
  mapping: ModuleMapping[],
) {
  return mode === "centralized" ? acl.filter(p=>planAllowsPermission(plan,mapping,p)) : [];
}
