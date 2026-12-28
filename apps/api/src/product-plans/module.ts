import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { DirectoryModule } from "../directory/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { IdentityModule } from "../identity/module.js";
import { ProductPlanController, ProductCatalogController } from "./controller.js";
import { ProductPlanService } from "./service.js";

@Module({
  imports: [PersistenceModule, DirectoryModule, ProtocolModule, IdentityModule],
  controllers: [ProductPlanController, ProductCatalogController],
  providers: [ProductPlanService],
})
export class ProductPlanModule {}
