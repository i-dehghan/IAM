import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { parse, uuid, slug } from "../platform/validation.js";
import { billingBindingInput } from "./billing-contract.js";
import { EntitlementsAdmin } from "./service.js";

const moduleCode=z.string().regex(/^[a-z][a-z0-9._-]{0,62}$/);
const mappings=z.array(z.object({permission:z.string().min(1).max(80),module:moduleCode}).strict()).max(1000)
  .refine(items=>new Set(items.map(x=>x.permission)).size===items.length,"Duplicate permission mapping");
const policy=z.object({catalogApplicationId:slug,expectedVersion:z.number().int().min(0),mappings}).strict();
const subscription=z.object({
  planId:uuid,planVersion:z.number().int().min(1).max(100),
  startsAt:z.iso.datetime(),endsAt:z.iso.datetime(),contractReference:z.string().trim().min(3).max(120),
}).strict();

@Controller("api/v1/entitlement-admin")
@UseGuards(TokenGuard)
export class EntitlementAdminController {
  constructor(private readonly admin:EntitlementsAdmin){}
  @Get("catalog")
  catalog(@Req() r:ApiRequest){return this.admin.catalogs(r.principal);}
  @Get("organizations/:org/applications/:app")
  detail(@Req() r:ApiRequest,@Param("org") org:string,@Param("app") app:string){
    return this.admin.details(r.principal,parse(uuid,org),parse(slug,app));
  }
  @Post("organizations/:org/applications/:app/policy")
  configure(@Req() r:ApiRequest,@Param("org") org:string,@Param("app") app:string,@Body() b:unknown){
    return this.admin.configure(r.principal,parse(uuid,org),parse(slug,app),parse(policy,b));
  }
  @Post("organizations/:org/applications/:app/billing-bindings")
  bindBilling(@Req() r:ApiRequest,@Param("org") org:string,@Param("app") app:string,@Body() b:unknown){
    return this.admin.bindBilling(r.principal,parse(uuid,org),parse(slug,app),parse(billingBindingInput,b));
  }
  @Post("organizations/:org/applications/:app/billing-bindings/:id/disable")
  disableBilling(@Req() r:ApiRequest,@Param("org") org:string,@Param("app") app:string,@Param("id") id:string){
    return this.admin.disableBilling(r.principal,parse(uuid,org),parse(slug,app),parse(uuid,id));
  }
  @Post("organizations/:org/applications/:app/subscriptions")
  grant(@Req() r:ApiRequest,@Param("org") org:string,@Param("app") app:string,@Body() b:unknown){
    return this.admin.grant(r.principal,parse(uuid,org),parse(slug,app),parse(subscription,b));
  }
  @Post("organizations/:org/applications/:app/subscriptions/:id/revoke")
  revoke(@Req() r:ApiRequest,@Param("org") org:string,@Param("app") app:string,@Param("id") id:string){
    return this.admin.revoke(r.principal,parse(uuid,org),parse(slug,app),parse(uuid,id));
  }
}
