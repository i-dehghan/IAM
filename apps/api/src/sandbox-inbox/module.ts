import {
  Module,
  Controller,
  Get,
  Post,
  HttpCode,
  Param,
  Req,
  UseGuards,
} from "@nestjs/common";
import { DirectoryModule } from "../directory/module.js";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { LoginUiPolicy } from "../protocol/login-ui.js";
import { parse, uuid } from "../platform/validation.js";
import { SandboxInboxService } from "./service.js";

@Controller("api/v1/sandbox/inbox")
@UseGuards(TokenGuard)
class SandboxInboxController {
  constructor(
    private service: SandboxInboxService,
    private loginUi: LoginUiPolicy,
  ) {}
  @Get("messages")
  list(@Req() req: ApiRequest) {
    return this.service.list(req.principal);
  }
  @Post("messages/:id/reveal")
  @HttpCode(200)
  async reveal(@Req() req: ApiRequest, @Param("id") id: string) {
    await this.loginUi.assertRequestOrigin(req, req.principal.client);
    return this.service.reveal(req.principal, parse(uuid, id));
  }
}

@Module({
  imports: [PersistenceModule, DirectoryModule, ProtocolModule, IdentityModule],
  providers: [SandboxInboxService],
  controllers: [SandboxInboxController],
})
export class SandboxInboxModule {}
