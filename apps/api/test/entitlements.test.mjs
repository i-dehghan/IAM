import { test } from "node:test";
import assert from "node:assert/strict";
import { planContext, planAllowsPermission, planAllowsModule, effectivePermissions } from "../dist/entitlements/policy.js";
import { ImbriaClient } from "../../../packages/sdk-node/index.mjs";
const policy={catalog_application_id:"vendor",permission_modules:[{permission:"accounting.read",module:"accounting"},{permission:"warehouse.read",module:"warehouse"}]};
const active={id:"subscription",plan_id:"basic",plan_version:1,name:"Basic",modules:[{code:"accounting",name:"Accounting"}],
  starts_at:new Date(Date.now()-10000).toISOString(),ends_at:new Date(Date.now()+3600000).toISOString()};
test("entitlement is an independent deny-by-default filter, not an ACL grant",()=>{
  const plan=planContext(policy,[active]), inactive=planContext(policy,[]), unmanaged=planContext(null,[]);
  for(const [p,mode,acl,expected] of [
    [plan,"centralized",["accounting.read","warehouse.read","unmapped"],["accounting.read"]],
    [plan,"centralized",[],[]],[plan,"identity_only",["accounting.read"],[]],
    [inactive,"centralized",["accounting.read"],[]],[unmanaged,"centralized",["warehouse.read"],["warehouse.read"]],
    [planContext(policy,[active,active]),"centralized",["accounting.read"],[]],
  ]) assert.deepEqual(effectivePermissions(mode,acl,p,policy.permission_modules),expected);
  assert.equal(planAllowsModule(plan,"accounting"),true);
  assert.equal(planAllowsModule(plan,"warehouse"),false);
  assert.equal(planAllowsPermission(plan,policy.permission_modules,"unmapped"),false);
  assert.equal(planAllowsModule(inactive,"accounting"),false);
});
test("SDK rejects corrupt or expired entitlement contexts rather than trusting positive permissions",async()=>{
  const base={issuer:"https://identity.example.test/oidc",application:"erp",organizationId:"tenant",subject:"user",
    tokenExpiresAt:Math.floor(Date.now()/1000)+300,authorizationMode:"centralized",roles:[],permissions:["accounting.read"]};
  const get=payload=>new ImbriaClient({issuer:base.issuer,clientId:base.application,transport:async()=>new Response(JSON.stringify(payload),{status:200})}).productContext("synthetic",{organizationId:base.organizationId,subject:base.subject});
  const valid={...base,planEntitlements:planContext(policy,[active])};
  assert.deepEqual((await get(valid)).permissions,["accounting.read"]);
  await assert.rejects(get({...base,planEntitlements:planContext(policy,[])}),/context mismatch/);
  await assert.rejects(get({...base,planEntitlements:undefined}),/context mismatch/);
  await assert.rejects(get({...valid,planEntitlements:{...valid.planEntitlements,subscription:{...valid.planEntitlements.subscription,endsAt:new Date(Date.now()-1000).toISOString()}}}),/context mismatch/);
  await assert.rejects(get({...valid,planEntitlements:{...valid.planEntitlements,subscription:{...valid.planEntitlements.subscription,startsAt:new Date(Date.now()+10000).toISOString()}}}),/context mismatch/);
});

test("Billing command has no positive-price or Production path; it uses a product-bound port",async()=>{
  const { BillingFulfillment }=await import("../dist/entitlements/application/billing-service.js");
  const { billingCustomerRef, fulfillmentDigest, fulfillmentPeriod }=await import("../dist/entitlements/domain/billing-fulfillment.js");
  const issuer={organizationId:"seller",clientId:"worker",resource:"billing",scopes:["entitlement.fulfill"]};
  const input={subscriptionId:"sub",billingPlanId:"plan",customerRef:billingCustomerRef("buyer","erp"),startsAt:"2026-01-01T00:00:00.000Z",endsAt:"2026-01-31T00:00:00.000Z",amount:"0",currency:"IRR"};
  const calls=[];const port={accept:async (...args)=>{calls.push(args);return {id:"test-contract"};}};
  await assert.rejects(new BillingFulfillment(port,false).fulfill(issuer,input),/Forbidden/);
  const service=new BillingFulfillment(port,true);
  await assert.rejects(service.fulfill({...issuer,scopes:[]},input),/Forbidden/);
  await assert.rejects(service.fulfill(issuer,{...input,amount:"100"}),/Invalid zero-charge/);
  await assert.rejects(service.fulfill(issuer,{...input,customerRef:"buyer"}),/Invalid zero-charge/);
  assert.deepEqual(await service.fulfill(issuer,input),{id:"test-contract"});assert.equal(calls.length,1);assert.deepEqual(calls[0].slice(2),["buyer","erp"]);
  assert.equal(fulfillmentPeriod(input,30),true);assert.equal(fulfillmentPeriod(input,31),false);
  assert.notEqual(fulfillmentDigest(input),fulfillmentDigest({...input,currency:"USD"}));
});
