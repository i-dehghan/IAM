import { Module } from "@nestjs/common";
import { Database } from "./db.js";
@Module({ providers: [Database], exports: [Database] })
export class PersistenceModule {}
