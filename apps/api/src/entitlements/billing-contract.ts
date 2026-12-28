import { z } from "zod";
import { slug, uuid } from "../platform/validation.js";
export const billingBindingInput = z.object({
  billingOrganizationId: uuid, billingResource: slug, billingClientId: slug,
  billingPlanId: uuid, planId: uuid, planVersion: z.number().int().min(1).max(100),
  periodDays: z.number().int().min(1).max(366),
}).strict();
const reference = z.string().regex(/^buyer:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[a-z][a-z0-9-]{2,62}$/);
export const billingFulfillmentInput = z.object({
  subscriptionId: uuid, billingPlanId: uuid, customerRef: reference,
  startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), amount: z.literal("0"),
  currency: z.enum(["IRR", "USD", "EUR"]),
}).strict();
export type BillingBindingInput = z.infer<typeof billingBindingInput>;
export type FulfillmentInput = z.infer<typeof billingFulfillmentInput>;
