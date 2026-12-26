import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { DirectoryModule } from "../directory/module.js";
import { SecurityModule } from "../security/module.js";
import { PublicCatalogCache } from "../operations/cache.js";
import { SaasService } from "./service.js";
import { SaasController } from "./controller.js";
@Module({
  imports: [
    PersistenceModule,
    IdentityModule,
    ProtocolModule,
    DirectoryModule,
    SecurityModule,
  ],
  providers: [SaasService, PublicCatalogCache],
  controllers: [SaasController],
})
export class SaasModule {}
