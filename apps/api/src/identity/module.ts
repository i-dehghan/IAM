import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { NotificationModule } from "../notification/module.js";
import { IdentityService } from "./service.js";
@Module({
  imports: [PersistenceModule, NotificationModule],
  providers: [IdentityService],
  exports: [IdentityService],
})
export class IdentityModule {}
