import { Module } from "@nestjs/common";
import { NotificationService } from "./service.js";
@Module({ providers: [NotificationService], exports: [NotificationService] })
export class NotificationModule {}
