import { SecurityModule } from "../security/module.js";
import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { DirectoryModule } from "../directory/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { AccountLifecycleService } from "./service.js";
import { LifecycleController } from "./controller.js";
import { ProviderStatusController } from "./providers.js";
@Module({
  imports: [
    SecurityModule,
    PersistenceModule,
    IdentityModule,
    DirectoryModule,
    ProtocolModule,
  ],
  providers: [AccountLifecycleService],
  controllers: [LifecycleController, ProviderStatusController],
})
export class LifecycleModule {}
