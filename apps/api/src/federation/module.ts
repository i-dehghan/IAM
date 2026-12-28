import { SecurityModule } from "../security/module.js";
import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { GoogleController, GoogleFederation } from "./google.js";
import { EnterpriseController, EnterpriseFederation } from "./enterprise.js";
@Module({
  imports: [SecurityModule, PersistenceModule, IdentityModule, ProtocolModule],
  providers: [GoogleFederation, EnterpriseFederation],
  controllers: [GoogleController, EnterpriseController],
})
export class FederationModule {}
