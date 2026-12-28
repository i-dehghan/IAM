import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { DirectoryModule } from "../directory/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { IdentityModule } from "../identity/module.js";
import { EntitlementsAdmin } from "./service.js";
import { EntitlementAdminController } from "./controller.js";

@Module({
  imports:[PersistenceModule,DirectoryModule,ProtocolModule,IdentityModule],
  providers:[EntitlementsAdmin],
  controllers:[EntitlementAdminController],
})
export class EntitlementsModule {}
