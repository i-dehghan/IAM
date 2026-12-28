import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { billingCustomerRef, type FulfillmentInput } from "../domain/billing-fulfillment.js";
import { BillingFulfillmentPort, type BillingMachine } from "./billing-port.js";
export const BILLING_SANDBOX = Symbol("BILLING_SANDBOX");
@Injectable()
export class BillingFulfillment {
  constructor(private readonly port: BillingFulfillmentPort,@Inject(BILLING_SANDBOX) private readonly sandbox:boolean) {}
  async fulfill(machine:BillingMachine,input:FulfillmentInput){
    // First vertical slice is Dev/Sandbox only. Financial verification is not implemented.
    if(!this.sandbox||!machine.scopes.includes("entitlement.fulfill"))throw new ForbiddenException();
    const [,org,app]=input.customerRef.split(":");
    if(!org||!app||input.customerRef!==billingCustomerRef(org,app)||input.amount!=="0")throw new BadRequestException("Invalid zero-charge product-scoped account");
    return this.port.accept(machine,input,org,app);
  }
}
