import { SecurityModule } from "../security/module.js";
import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { OidcService } from "./service.js";
import { LoginUiPolicy } from "./login-ui.js";
import { AuthDiscoveryController } from "./discovery.js";
import { InteractionController } from "./interaction.js";
@Module({
  imports: [SecurityModule, PersistenceModule, IdentityModule],
  providers: [OidcService, LoginUiPolicy],
  controllers: [InteractionController, AuthDiscoveryController],
  exports: [OidcService, LoginUiPolicy],
})
export class ProtocolModule {}
