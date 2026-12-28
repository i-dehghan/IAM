import { Module } from "@nestjs/common";
import { PersistenceModule } from "../platform/module.js";
import { config } from "../platform/config.js";
import { AccessService, IssuerPort } from "./application/access-service.js";
import { AccessSnapshotPort } from "./application/ports.js";
import { PostgresAccessSnapshot } from "./infrastructure/postgres-access-snapshot.js";

@Module({
  imports: [PersistenceModule],
  providers: [
    { provide: AccessSnapshotPort, useClass: PostgresAccessSnapshot },
    { provide: IssuerPort, useValue: { value: config.origin + "/oidc" } },
    AccessService,
  ],
  exports: [AccessService],
})
export class AccessModule {}
