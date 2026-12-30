import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { accessPolicy, permissionDecision, moduleDecision } from "../dist/access/domain/policy.js";
import { AccessService } from "../dist/access/application/access-service.js";
import { validPlanSnapshot, nextRevision } from "../dist/product-plans/domain/plan.js";
import { validContractPeriod } from "../dist/entitlements/domain/period.js";
import { normalizeMobile } from "../dist/identity/domain/mobile.js";

const raw = {
  organization_id:"tenant-a",authorization_mode:"centralized",name:"Synthetic",
  username:"synthetic",email:"synthetic@example.invalid",email_verified_at:null,mobile:"+989000000001",
  roles:[{id:"role-a",name:"Editor"}],acl_permissions:["accounting.edit","warehouse.read"],
  plan_policy:{catalog_application_id:"vendor",permission_modules:[
    {permission:"accounting.edit",module:"accounting"},
    {permission:"warehouse.read",module:"warehouse"},
  ]},
  active_subscriptions:[{id:"contract",plan_id:"plan",plan_version:1,name:"Standard",
    modules:[{code:"accounting",name:"Accounting"}],
    starts_at:"2030-01-01T00:00:00Z",ends_at:"2030-02-01T00:00:00Z"}]
};

test("pure domain: ACL and plan are independent, deny unless intersection",()=>{
  const context=accessPolicy(raw);
  assert.deepEqual(context.permissions,["accounting.edit"]);
  assert.deepEqual(permissionDecision(context,"warehouse.read"),{aclAllowed:true,planAllowed:false,allowed:false});
  assert.deepEqual(permissionDecision(accessPolicy({...raw,acl_permissions:[]}),"accounting.edit"),{aclAllowed:false,planAllowed:true,allowed:false});
  assert.deepEqual(permissionDecision(accessPolicy({...raw,authorization_mode:"identity_only"}),"accounting.edit"),{aclAllowed:null,planAllowed:true,allowed:false});
  for(const subs of [[],[...raw.active_subscriptions,...raw.active_subscriptions]])
    assert.equal(moduleDecision(accessPolicy({...raw,active_subscriptions:subs}),"accounting"),false);
  assert.equal(permissionDecision(accessPolicy({...raw,plan_policy:null,active_subscriptions:[]}),"warehouse.read").allowed,true);
});
test("application uses authoritative port every call and refuses non-product principal",async()=>{
  let snapshot=raw; const calls=[];
  const service=new AccessService({load:async (subject,app)=>{calls.push([subject,app]);return snapshot;}},{value:"https://identity.example.invalid/oidc"});
  const p={id:"user",client:"product",scopes:["openid","profile"],expiresAt:1000};
  const profile=await service.profile(p); assert.equal(profile.organizationId,"tenant-a");assert.equal(profile.username,"synthetic");assert.equal(profile.email,undefined);
  assert.equal((await service.accessDecision(p,"accounting.edit")).allowed,true);
  snapshot={...raw,active_subscriptions:[]};
  assert.equal((await service.accessDecision(p,"accounting.edit")).allowed,false);
  snapshot=null; await assert.rejects(service.profile(p),/Forbidden/);
  const n=calls.length;
  for(const client of ["imbria-console","imbria-account","imbria-developer","imbria-sandbox-inbox"]) await assert.rejects(service.profile({...p,client}),/Application user token required/);
  await assert.rejects(service.profile({...p,scopes:[]}),/Application user token required/);
  assert.equal(calls.length,n);assert.ok(calls.every(c=>c[0]==="user"&&c[1]==="product"));
});
test("domain snapshot, period and mobile invariants",()=>{
  const plan={name:"Standard",currency:"IRR",billingInterval:"monthly",priceMinor:100,enabled:true,modules:[{code:"accounting",name:"Accounting"}]};
  assert.equal(validPlanSnapshot(plan),true);
  assert.equal(validPlanSnapshot({...plan,priceMinor:-1}),false);
  assert.equal(validPlanSnapshot({...plan,priceMinor:0.1}),false);
  assert.equal(validPlanSnapshot({...plan,modules:[...plan.modules,...plan.modules]}),false);
  assert.equal(validPlanSnapshot({...plan,modules:[]}),false);
  assert.equal(nextRevision(1,1),2);assert.equal(nextRevision(2,1),null);assert.equal(nextRevision(100,100),null);
  assert.equal(validContractPeriod("2030-01-01T00:00:00Z","2030-02-01T00:00:00Z"),true);
  assert.equal(validContractPeriod("2030-01-01T00:00:00Z","2030-01-01T00:00:00Z"),false);
  assert.equal(validContractPeriod("invalid","2030-01-01T00:00:00Z"),false);
  assert.equal(normalizeMobile("۰۹۰۰۰۰۰۰۰۰۱"),"+989000000001");
  assert.equal(normalizeMobile("123"),undefined);
});
test("bounded contexts keep pure domain and app ports free of persistence and HTTP imports",()=>{
  for(const dir of ["access/domain","entitlements/domain","product-plans/domain","identity/domain"]) {
    for(const file of readdirSync(new URL("../src/"+dir+"/",import.meta.url))) {
      const code=readFileSync(new URL("../src/"+dir+"/"+file,import.meta.url),"utf8");
      assert.doesNotMatch(code,/from\s+["'](?:@nestjs|express|pg|.*platform\/|.*infrastructure\/)/);
    }
  }
  for(const file of ["access-service.ts","ports.ts"]) {
    const code=readFileSync(new URL("../src/access/application/"+file,import.meta.url),"utf8");
    assert.doesNotMatch(code,/from\s+["'](?:pg|express|.*platform\/db|.*infrastructure\/)/);
    assert.doesNotMatch(code,/\bSELECT\b|\bINSERT INTO\b|\bUPDATE .* SET\b/);
  }
  const route=readFileSync(new URL("../src/directory/management.ts",import.meta.url),"utf8");
  assert.match(route,/this\.access\.accessDecision/);
  assert.doesNotMatch(route,/WITH target AS \(/);
});

test("SCIM directory query bounds and pure metadata projection", async()=>{
  const {directoryQuery,scimUser,scimList}=await import("../dist/federation/domain/scim-directory.js");
  const user="4d58f6ac-86cf-427b-893d-54323e29ab0e";
  assert.deepEqual(directoryQuery({count:"0",startIndex:"2",filter:'id eq "'+user+'"'}),{count:0,startIndex:2,id:user,active:null});
  assert.equal(directoryQuery({filter:"active eq false"}).active,false);
  for(const x of [{count:"101"},{startIndex:"0"},{count:["1","2"]},{filter:"emails.value pr"},{sortBy:"email"},{filter:'id eq "bad"'}])assert.throws(()=>directoryQuery(x),/Unsupported SCIM query/);
  const projected=scimUser({id:user,active:false},"https://example.invalid/scim/v2/provider");
  assert.deepEqual(Object.keys(projected).sort(),["active","id","meta","schemas","userName"]);
  assert.deepEqual(scimList([projected],2,1).itemsPerPage,1);
  for(const file of ["domain/scim-directory.ts","application/scim-directory-port.ts","application/scim-directory.ts"]){
    const source=readFileSync(new URL("../src/federation/"+file,import.meta.url),"utf8");
    assert.doesNotMatch(source,/from\s+["'](?:express|pg|.*platform\/db|.*infrastructure\/)/);
    assert.doesNotMatch(source,/\bSELECT\b|\bINSERT INTO\b|\bUPDATE .* SET\b/);
  }
});
