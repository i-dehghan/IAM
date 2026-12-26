import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { GoogleController, GoogleFederation } from "./google.js";
@Module({
  imports: [PersistenceModule, IdentityModule, ProtocolModule],
  providers: [GoogleFederation],
  controllers: [GoogleController],
})
export class FederationModule {}
