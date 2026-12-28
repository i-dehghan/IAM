import { createHash } from "node:crypto";
// The account reference is product-scoped, not a person or a bare tenant.
export const billingCustomerRef = (org: string, app: string) => `buyer:${org}:${app}`;
export interface FulfillmentInput {
  subscriptionId: string; billingPlanId: string; customerRef: string;
  startsAt: string; endsAt: string; amount: "0"; currency: "IRR" | "USD" | "EUR";
}
export function fulfillmentPeriod(input: FulfillmentInput, days: number) {
  const start = Date.parse(input.startsAt), end = Date.parse(input.endsAt);
  return Number.isFinite(start) && Number.isFinite(end) && start >= Date.UTC(2020, 0, 1) &&
    start < Date.UTC(2100, 0, 1) && end - start === days * 86_400_000;
}
export function fulfillmentDigest(input: FulfillmentInput) {
  return createHash("sha256").update(JSON.stringify([
    input.subscriptionId, input.billingPlanId, input.customerRef,
    new Date(input.startsAt).toISOString(), new Date(input.endsAt).toISOString(), input.amount, input.currency,
  ])).digest("hex");
}
