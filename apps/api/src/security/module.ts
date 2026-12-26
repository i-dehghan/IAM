import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { CaptchaService } from "./captcha.js";
@Module({
  imports: [PersistenceModule],
  providers: [CaptchaService],
  exports: [CaptchaService],
})
export class SecurityModule {}
