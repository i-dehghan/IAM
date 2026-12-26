import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { NotificationModule } from "../notification/module.js";
import { IdentityService } from "./service.js";
import { MfaService } from "./mfa.js";
@Module({
  imports: [PersistenceModule, NotificationModule],
  providers: [IdentityService, MfaService],
  exports: [IdentityService, MfaService],
})
export class IdentityModule {}
