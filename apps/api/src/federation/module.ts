import { SecurityModule } from "../security/module.js";
import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { IdentityModule } from "../identity/module.js";
import { ProtocolModule } from "../protocol/module.js";
import { GoogleController, GoogleFederation } from "./google.js";
import { EnterpriseController, EnterpriseFederation } from "./enterprise.js";
import { EnterpriseRevocationController } from "./revocation-controller.js";
import { EnterpriseRevocations } from "./application/revocation-service.js";
import { EnterpriseDirectory } from "./application/scim-directory.js";
import { EnterpriseDirectoryPort } from "./application/scim-directory-port.js";
import { PostgresEnterpriseDirectory } from "./infrastructure/postgres-scim-directory.js";
import { ScimDirectoryController } from "./scim-directory-controller.js";
import { ProductSessionsController } from "./product-sessions-controller.js";
import { ProductSessionPort } from "./application/product-session-port.js";
import { PostgresProductSessions } from "./infrastructure/postgres-product-sessions.js";
@Module({
  imports: [SecurityModule, PersistenceModule, IdentityModule, ProtocolModule],
  providers: [
    GoogleFederation,
    EnterpriseFederation,
    EnterpriseRevocations,
    EnterpriseDirectory,
    {provide:ProductSessionPort,useClass:PostgresProductSessions},
    { provide: EnterpriseDirectoryPort, useClass: PostgresEnterpriseDirectory },
  ],
  controllers: [
    GoogleController,
    EnterpriseController,
    EnterpriseRevocationController,
    ScimDirectoryController,
    ProductSessionsController,
  ],
})
export class FederationModule {}
