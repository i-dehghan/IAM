import { Body, Controller, Post, Req, UnauthorizedException, ForbiddenException } from "@nestjs/common";
import type { Request } from "express";
import { OidcService } from "../protocol/service.js";
import { parse } from "../platform/validation.js";
import { billingFulfillmentInput } from "./billing-contract.js";
import { BillingFulfillment } from "./application/billing-service.js";

@Controller("api/v1/billing-fulfillment")
export class BillingFulfillmentController {
  constructor(private readonly oidc: OidcService, private readonly fulfillment: BillingFulfillment) {}
  @Post()
  async receive(@Req() req:Request,@Body() body:unknown){
    const raw=req.get("authorization")?.match(/^Bearer ([A-Za-z0-9._~-]+)$/i)?.[1];
    const p=raw?await this.oidc.machinePrincipal(raw):undefined;
    if(!p)throw new UnauthorizedException();
    const resource=req.get("x-imbria-resource");
    if(resource&&resource!==p.resource)throw new ForbiddenException();
    return this.fulfillment.fulfill(p,parse(billingFulfillmentInput,body));
  }
}
