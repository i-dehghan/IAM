export type ProductPlanSnapshot = {
  name: string;
  currency: "IRR" | "USD" | "EUR";
  priceMinor: number;
  billingInterval: "one_time" | "monthly" | "yearly";
  modules: { code: string; name: string }[];
  enabled: boolean;
};

export const MAX_PRODUCT_PLANS = 100;
export const MAX_PLAN_REVISIONS = 100;
export const MAX_PLAN_MODULES = 50;
export const validModuleCode = (code: string) => /^[a-z][a-z0-9._-]{0,62}$/.test(code);
/** Plan revisions are immutable snapshots. Validate at the use-case boundary
 * as well as HTTP validation, including calls from future internal adapters. */
export function validPlanSnapshot(plan: ProductPlanSnapshot): boolean {
  return typeof plan.name === "string" && plan.name.trim().length > 0 &&
    ["IRR", "USD", "EUR"].includes(plan.currency) &&
    Number.isSafeInteger(plan.priceMinor) && plan.priceMinor >= 0 &&
    ["one_time", "monthly", "yearly"].includes(plan.billingInterval) &&
    typeof plan.enabled === "boolean" &&
    Array.isArray(plan.modules) && plan.modules.length >= 1 && plan.modules.length <= MAX_PLAN_MODULES &&
    plan.modules.every(m => validModuleCode(m.code) && typeof m.name === "string" && m.name.trim().length > 0) &&
    new Set(plan.modules.map(m => m.code)).size === plan.modules.length;
}
export function nextRevision(current: number, expected: number): number | null {
  return Number.isInteger(current) && current === expected && current > 0 && current < MAX_PLAN_REVISIONS
    ? current + 1 : null;
}
