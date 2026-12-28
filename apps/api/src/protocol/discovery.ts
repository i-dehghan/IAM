import { CaptchaService } from "../security/captcha.js";
import { Controller, Get } from "@nestjs/common";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { config, root } from "../platform/config.js";
@Controller("api/v1/auth")
export class AuthDiscoveryController {
  constructor(private captcha: CaptchaService) {}
  @Get("config")
  config() {
    return {
      apiVersion: "1",
      captcha: this.captcha.metadata(),
      issuer: config.origin + "/oidc",
      discovery: config.origin + "/oidc/.well-known/openid-configuration",
      interactionApi: config.origin + "/interaction/{uid}/api/v1",
      openapi: config.origin + "/api/v1/auth/openapi.json",
      productProfile: config.origin + "/api/v1/profile",
      productOpenapi: config.origin + "/api/v1/auth/product-openapi.json",
      authorizationFlow: "authorization_code",
      pkce: "S256",
      // Enterprise availability is determined per real signed interaction.
      enterpriseFederation: "interaction-scoped",
      loginMethods: [
        "password",
        ...(config.otpMode === "disabled" ? [] : ["otp"]),
        ...(config.googleEnabled ? ["google"] : []),
      ],
    };
  }
  @Get("product-openapi.json")
  async productOpenapi() {
    return JSON.parse(
      await readFile(resolve(root, "docs/api/product-v1.openapi.json"), "utf8"),
    );
  }
  @Get("openapi.json")
  async openapi() {
    return JSON.parse(
      await readFile(resolve(root, "docs/api/login-v1.openapi.json"), "utf8"),
    );
  }
}
