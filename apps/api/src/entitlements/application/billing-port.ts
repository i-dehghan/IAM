import type { FulfillmentInput } from "../domain/billing-fulfillment.js";
export type BillingMachine = { organizationId:string; clientId:string; resource:string; scopes:string[] };
/** Atomic command persistence, including current machine policy and idempotent receipt. */
export abstract class BillingFulfillmentPort {
  abstract accept(machine:BillingMachine,input:FulfillmentInput,org:string,app:string):Promise<{id:string}>;
}
