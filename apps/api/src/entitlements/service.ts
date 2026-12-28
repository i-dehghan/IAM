import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "../platform/db.js";
import { audit } from "../identity/service.js";
import type { Principal } from "../directory/management.js";
import type { ModuleMapping } from "./policy.js";
import { billingCustomerRef } from "./domain/billing-fulfillment.js";
import type { BillingBindingInput } from "./billing-contract.js";
import { machinePolicy } from "../protocol/client-policy.js";
import { config } from "../platform/config.js";
import { validContractPeriod } from "./domain/period.js";

@Injectable()
export class EntitlementsAdmin {
  constructor(private readonly db: Database) {}
  private async operator(q:Sql,p:Principal) {
    if(p.client!=="imbria-console"||!p.scopes.includes("openid"))throw new ForbiddenException();
    const [row]=await q.query("SELECT id FROM identities WHERE id=$1 AND enabled AND platform_admin FOR SHARE",[p.id]);
    if(!row)throw new ForbiddenException();
  }
  private async target(q:Sql,org:string,app:string) {
    const [row]=await q.query("SELECT a.id FROM applications a JOIN organizations o ON o.id=a.organization_id WHERE a.id=$1 AND o.id=$2 AND a.enabled AND a.auth_type<>'machine' AND o.enabled FOR UPDATE OF a,o",[app,org]);
    if(!row)throw new NotFoundException();
  }
  private async policy(q:Sql,org:string,app:string) {
    const [row]=await q.query("SELECT application_id,organization_id,catalog_application_id,version,permission_modules FROM application_plan_policies WHERE application_id=$1 AND organization_id=$2",[app,org]);
    return row??null;
  }
  async catalogs(p:Principal) {
    return this.db.tx(async q=>{
      await this.operator(q,p);
      return q.query(`SELECT p.id,p.code,p.application_id,o.name AS organization_name,a.name AS application_name,
        v.version,v.name,v.modules,v.price_minor::text AS price_minor,v.currency,v.billing_interval
        FROM product_plans p JOIN product_plan_versions v ON v.plan_id=p.id AND v.version=p.latest_version
        JOIN applications a ON a.id=p.application_id JOIN organizations o ON o.id=a.organization_id
        WHERE v.enabled AND a.enabled AND o.enabled AND a.auth_type<>'machine'
        ORDER BY o.name,a.name,p.code LIMIT 2000`);
    });
  }
  async details(p:Principal,org:string,app:string) {
    return this.db.tx(async q=>{
      await this.operator(q,p);
      await this.target(q,org,app);
      return {
        policy:await this.policy(q,org,app),
        billingBindings:await q.query(`SELECT id,billing_organization_id,billing_resource,billing_client_id,billing_plan_id,customer_ref,plan_id,plan_version,currency,period_days,disabled_at,
          (SELECT count(*)::int FROM billing_entitlement_receipts r WHERE r.binding_id=b.id) AS fulfilled_count
          FROM billing_entitlement_bindings b WHERE organization_id=$1 AND application_id=$2 ORDER BY created_at DESC LIMIT 100`,[org,app]),
        permissions:await q.query("SELECT code FROM permissions WHERE application_id=$1 ORDER BY code",[app]),
        subscriptions:await q.query(`SELECT s.id,s.plan_id,s.plan_version,v.name,s.starts_at,s.ends_at,s.contract_reference,s.revoked_at,v.modules,
          CASE WHEN s.revoked_at IS NOT NULL THEN 'revoked' WHEN s.ends_at<=now() THEN 'expired'
          WHEN s.starts_at>now() THEN 'scheduled' ELSE 'active' END AS status
          FROM business_plan_subscriptions s JOIN product_plan_versions v ON v.plan_id=s.plan_id AND v.version=s.plan_version
          WHERE s.application_id=$1 AND s.organization_id=$2 ORDER BY s.created_at DESC LIMIT 100`,[app,org]),
      };
    });
  }
  async configure(p:Principal,org:string,app:string,input:{catalogApplicationId:string; expectedVersion:number; mappings:ModuleMapping[]}) {
    return this.db.tx(async q=>{
      await this.operator(q,p);
      await this.target(q,org,app);
      const old=await this.policy(q,org,app);
      if((old?.version??0)!==input.expectedVersion)throw new ConflictException("Plan policy changed; reload settings");
      if(old&&old.catalog_application_id!==input.catalogApplicationId)
        throw new ConflictException("Catalog authority is immutable for a managed application");
      const [catalog]=await q.query("SELECT a.id FROM applications a JOIN organizations o ON o.id=a.organization_id WHERE a.id=$1 AND a.enabled AND a.auth_type<>'machine' AND o.enabled",[input.catalogApplicationId]);
      if(!catalog)throw new NotFoundException("Catalog unavailable");
      const allowed=new Set((await q.query("SELECT code FROM permissions WHERE application_id=$1",[app])).map(x=>x.code));
      if(input.mappings.some(x=>!allowed.has(x.permission)))throw new BadRequestException("Map only registered application permission codes");
      // A module code must exist in the source catalog. Use immutable
      // published history so adding a newer plan does not invalidate older contracts.
      const codes=new Set((await q.query(`SELECT DISTINCT m->>'code' AS code FROM product_plans p
        JOIN product_plan_versions v ON v.plan_id=p.id CROSS JOIN LATERAL jsonb_array_elements(v.modules) m
        WHERE p.application_id=$1 AND v.enabled`,[input.catalogApplicationId])).map(x=>x.code));
      if(input.mappings.some(x=>!codes.has(x.module)))throw new BadRequestException("Unknown catalog module");
      if(old)await q.query("UPDATE application_plan_policies SET permission_modules=$2,version=version+1 WHERE application_id=$1",[app,JSON.stringify(input.mappings)]);
      else await q.query("INSERT INTO application_plan_policies(application_id,organization_id,catalog_application_id,version,permission_modules) VALUES($1,$2,$3,1,$4)",[app,org,input.catalogApplicationId,JSON.stringify(input.mappings)]);
      await audit(q,"entitlement.policy_changed",p.id,org,app);
      return this.policy(q,org,app);
    });
  }
  async bindBilling(p:Principal,org:string,app:string,input:BillingBindingInput) {
    if(config.production)throw new ForbiddenException("Billing fulfillment is Sandbox-only");
    return this.db.tx(async q=>{
      await this.operator(q,p);
      await this.target(q,org,app);
      const policy=await this.policy(q,org,app);
      if(!policy)throw new ConflictException("Configure the plan policy before binding Billing");
      const billingOrg=input.billingOrganizationId.toLowerCase();
      const machine=await machinePolicy(q,input.billingClientId);
      if(!machine||!machine.row.platform_managed||machine.row.organization_id!==billingOrg||machine.target.id!==input.billingResource||!machine.scopes.includes("entitlement.fulfill"))
        throw new ConflictException("Billing machine scope and seller resource must match");
      const [offer]=await q.query(`SELECT v.currency FROM product_plans p JOIN product_plan_versions v ON v.plan_id=p.id AND v.version=p.latest_version
        JOIN applications a ON a.id=p.application_id JOIN organizations o ON o.id=a.organization_id
        WHERE p.id=$1 AND p.application_id=$2 AND v.version=$3 AND v.enabled AND v.price_minor=0 AND o.id=$4 AND a.enabled AND o.enabled FOR SHARE OF p`,
        [input.planId,policy.catalog_application_id,input.planVersion,billingOrg]);
      if(!offer)throw new ConflictException("Only active zero-charge seller plan revisions may be bound");
      const id=randomUUID();
      const [created]=await q.query(`INSERT INTO billing_entitlement_bindings(id,organization_id,application_id,billing_organization_id,billing_resource,billing_client_id,billing_plan_id,customer_ref,catalog_application_id,plan_id,plan_version,currency,period_days,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING RETURNING id`,
        [id,org,app,billingOrg,input.billingResource,input.billingClientId,input.billingPlanId,billingCustomerRef(org.toLowerCase(),app),policy.catalog_application_id,input.planId,input.planVersion,offer.currency,input.periodDays,p.id]);
      if(!created)throw new ConflictException("Billing revision binding already exists; use a new revision");
      await audit(q,"entitlement.billing_bound",p.id,org,id);
      return {id};
    });
  }
  async disableBilling(p:Principal,org:string,app:string,id:string){
    return this.db.tx(async q=>{
      await this.operator(q,p);await this.target(q,org,app);
      const [row]=await q.query("UPDATE billing_entitlement_bindings SET disabled_at=now() WHERE id=$1 AND organization_id=$2 AND application_id=$3 AND disabled_at IS NULL RETURNING id",[id,org,app]);
      if(!row)throw new NotFoundException();
      await audit(q,"entitlement.billing_disabled",p.id,org,id);
      return row;
    });
  }
  async grant(p:Principal,org:string,app:string,input:{planId:string;planVersion:number;startsAt:string;endsAt:string;contractReference:string}) {
    if(!validContractPeriod(input.startsAt,input.endsAt))throw new BadRequestException("Invalid entitlement period");
    return this.db.tx(async q=>{
      await this.operator(q,p);
      await this.target(q,org,app);
      const policy=await this.policy(q,org,app);
      if(!policy)throw new ConflictException("Configure the plan policy before issuing a subscription");
      const [plan]=await q.query(`SELECT p.id FROM product_plans p JOIN product_plan_versions v ON v.plan_id=p.id AND v.version=p.latest_version
        JOIN applications a ON a.id=p.application_id JOIN organizations o ON o.id=a.organization_id
        WHERE p.id=$1 AND p.application_id=$2 AND v.version=$3 AND v.enabled AND a.enabled AND o.enabled FOR SHARE OF p`,[input.planId,policy.catalog_application_id,input.planVersion]);
      if(!plan)throw new ConflictException("Plan revision is not currently offered for this product");
      const [overlap]=await q.query("SELECT id FROM business_plan_subscriptions WHERE application_id=$1 AND organization_id=$2 AND revoked_at IS NULL AND starts_at<$4::timestamptz AND ends_at>$3::timestamptz LIMIT 1",[app,org,input.startsAt,input.endsAt]);
      if(overlap)throw new ConflictException("Subscription periods overlap");
      const id=randomUUID();
      await q.query(`INSERT INTO business_plan_subscriptions(id,organization_id,application_id,catalog_application_id,plan_id,plan_version,starts_at,ends_at,contract_reference,issued_by)
        VALUES($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::timestamptz,$9,$10)`,
        [id,org,app,policy.catalog_application_id,input.planId,input.planVersion,input.startsAt,input.endsAt,input.contractReference,p.id]);
      await audit(q,"entitlement.subscription_issued",p.id,org,id);
      return{id};
    });
  }
  async revoke(p:Principal,org:string,app:string,id:string) {
    return this.db.tx(async q=>{
      await this.operator(q,p);
      await this.target(q,org,app);
      const [row]=await q.query("UPDATE business_plan_subscriptions SET revoked_at=now() WHERE id=$1 AND organization_id=$2 AND application_id=$3 AND revoked_at IS NULL RETURNING id",[id,org,app]);
      if(!row)throw new NotFoundException();
      await audit(q,"entitlement.subscription_revoked",p.id,org,id);
      return row;
    });
  }
}
