import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { DirectoryModule } from "../directory/module.js";
import { DeveloperService } from "./service.js";
import { DeveloperController, ApiKeyCheckController } from "./controller.js";
import { GroupService, GroupController } from "./groups.js";
@Module({
  imports: [PersistenceModule, IdentityModule, ProtocolModule, DirectoryModule],
  providers: [DeveloperService, GroupService],
  controllers: [DeveloperController, ApiKeyCheckController, GroupController],
})
export class DeveloperModule {}
