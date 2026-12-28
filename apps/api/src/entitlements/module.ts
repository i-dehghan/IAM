import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { DirectoryModule } from "../directory/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { IdentityModule } from "../identity/module.js";
import { EntitlementsAdmin } from "./service.js";
import { BillingFulfillment, BILLING_SANDBOX } from "./application/billing-service.js";
import { BillingFulfillmentPort } from "./application/billing-port.js";
import { PostgresBillingFulfillment } from "./infrastructure/postgres-billing-fulfillment.js";
import { config } from "../platform/config.js";
import { BillingFulfillmentController } from "./billing-controller.js";
import { EntitlementAdminController } from "./controller.js";

@Module({
  imports:[PersistenceModule,DirectoryModule,ProtocolModule,IdentityModule],
  providers:[EntitlementsAdmin,BillingFulfillment,{provide:BillingFulfillmentPort,useClass:PostgresBillingFulfillment},{provide:BILLING_SANDBOX,useValue:!config.production}],
  controllers:[EntitlementAdminController,BillingFulfillmentController],
})
export class EntitlementsModule {}
