import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { OidcService } from "./service.js";
import { InteractionController } from "./interaction.js";
@Module({
  imports: [PersistenceModule, IdentityModule],
  providers: [OidcService],
  controllers: [InteractionController],
  exports: [OidcService],
})
export class ProtocolModule {}
