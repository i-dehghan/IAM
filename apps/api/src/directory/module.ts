import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { AccessModule } from "../access/module.js";
import { ProtocolModule } from "../protocol/module.js";
import {
  DirectoryService,
  ManagementController,
  TokenGuard,
} from "./management.js";
@Module({
  imports: [PersistenceModule, IdentityModule, ProtocolModule, AccessModule],
  providers: [DirectoryService, TokenGuard],
  exports: [TokenGuard,DirectoryService],
  controllers: [ManagementController],
})
export class DirectoryModule {}
