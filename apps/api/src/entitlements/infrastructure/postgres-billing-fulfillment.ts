import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database } from "../../platform/db.js";
import { machinePolicy } from "../../protocol/client-policy.js";
import { audit } from "../../identity/service.js";
import { fulfillmentDigest, fulfillmentPeriod, type FulfillmentInput } from "../domain/billing-fulfillment.js";

import { BillingFulfillmentPort, type BillingMachine } from "../application/billing-port.js";

@Injectable()
export class PostgresBillingFulfillment extends BillingFulfillmentPort {
  constructor(private readonly db: Database) { super(); }
  async accept(machine: BillingMachine, input: FulfillmentInput, org: string, app: string) {
    const digest = fulfillmentDigest(input);
    return this.db.tx(async q => {
      // The IAM token has been validated online; check live machine policy again in the command transaction.
      // Scope and resource authorization are distinct from the explicit commercial binding below.
      const p=await machinePolicy(q,machine.clientId);
      if(!p||!p.row.platform_managed||p.row.organization_id!==machine.organizationId||p.target.id!==machine.resource||!p.scopes.includes("entitlement.fulfill")) throw new ForbiddenException();
      // Same target serialization as manual operator issue/revoke. Never permit overlap through a second actor.
      const [target]=await q.query(`SELECT a.id FROM applications a JOIN organizations o ON o.id=a.organization_id
        WHERE a.id=$1 AND o.id=$2 AND a.enabled AND a.auth_type<>'machine' AND o.enabled FOR UPDATE OF a,o`,[app,org]);
      if(!target)throw new NotFoundException("Billing binding unavailable");
      const [binding]=await q.query(`SELECT * FROM billing_entitlement_bindings WHERE organization_id=$1 AND application_id=$2
        AND billing_organization_id=$3 AND billing_resource=$4 AND billing_client_id=$5 AND billing_plan_id=$6 AND customer_ref=$7 FOR UPDATE`,
        [org,app,machine.organizationId,machine.resource,machine.clientId,input.billingPlanId,input.customerRef]);
      if(!binding)throw new NotFoundException("Billing binding unavailable");
      const [receipt]=await q.query(`SELECT binding_id,request_digest,entitlement_id FROM billing_entitlement_receipts
        WHERE billing_organization_id=$1 AND billing_subscription_id=$2`,[machine.organizationId,input.subscriptionId]);
      if(receipt){
        if(receipt.binding_id!==binding.id||receipt.request_digest!==digest)throw new ConflictException("Billing subscription replay differs");
        return {id:receipt.entitlement_id}; // ACK is historical; never re-grant an expired/revoked contract.
      }
      if(binding.disabled_at)throw new ConflictException("Billing binding disabled");
      if(input.currency!==binding.currency||!fulfillmentPeriod(input,binding.period_days))throw new ConflictException("Billing period or currency differs from binding");
      // Pin the catalog revision, reject a stale or paid offer. No caller-supplied payment status is accepted.
      const [offer]=await q.query(`SELECT p.id FROM application_plan_policies pol
        JOIN product_plans p ON p.application_id=pol.catalog_application_id
        JOIN product_plan_versions v ON v.plan_id=p.id AND v.version=p.latest_version
        JOIN applications source ON source.id=p.application_id JOIN organizations seller ON seller.id=source.organization_id
        WHERE pol.organization_id=$1 AND pol.application_id=$2 AND p.id=$3 AND v.version=$4 AND p.application_id=$5
        AND seller.id=$6 AND source.enabled AND seller.enabled AND v.enabled AND v.price_minor=0 AND v.currency=$7 FOR SHARE OF p`,
        [org,app,binding.plan_id,binding.plan_version,binding.catalog_application_id,machine.organizationId,binding.currency]);
      if(!offer)throw new ConflictException("Bound zero-charge plan revision unavailable");
      const [overlap]=await q.query(`SELECT id FROM business_plan_subscriptions WHERE organization_id=$1 AND application_id=$2
        AND revoked_at IS NULL AND starts_at<$4::timestamptz AND ends_at>$3::timestamptz LIMIT 1`,[org,app,input.startsAt,input.endsAt]);
      if(overlap)throw new ConflictException("Subscription periods overlap");
      const id=randomUUID();
      await q.query(`INSERT INTO business_plan_subscriptions(id,organization_id,application_id,catalog_application_id,plan_id,plan_version,starts_at,ends_at,contract_reference,issued_by)
        VALUES($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::timestamptz,$9,$10)`,[id,org,app,binding.catalog_application_id,binding.plan_id,binding.plan_version,input.startsAt,input.endsAt,"billing:"+input.subscriptionId,binding.created_by]);
      const [saved]=await q.query(`INSERT INTO billing_entitlement_receipts(billing_organization_id,billing_subscription_id,binding_id,request_digest,entitlement_id)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING entitlement_id`,[machine.organizationId,input.subscriptionId,binding.id,digest,id]);
      if(!saved)throw new ConflictException("Billing subscription replay differs"); // rolls back the contract as well
      await audit(q,"entitlement.billing_fulfilled",null,org,id);
      return {id};
    });
  }
}
