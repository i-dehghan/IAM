import "reflect-metadata";
import { Controller, Get, Post, Req, Body, Module, NotFoundException, BadRequestException, ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Request } from "express";
import express from "express";
import { z } from "zod";
import { DispatchSms } from "./application/dispatch.js";
import { PostgresLedger } from "./infrastructure/postgres-ledger.js";
import { KavenegarProvider, SyntheticProvider } from "./infrastructure/provider.js";

const token=process.env.IMBRIA_NOTIFICATION_SERVICE_TOKEN ?? "";
const fingerprintKey=process.env.IMBRIA_NOTIFICATION_FINGERPRINT_KEY ?? "";
const instance=process.env.IMBRIA_NOTIFICATION_INSTANCE_ID ?? "";
const url=process.env.IMBRIA_NOTIFICATION_DATABASE_URL ?? "";
const mode=process.env.IMBRIA_NOTIFICATION_MODE ?? "";
const production=process.env.NODE_ENV==="production";
const port=Number(process.env.PORT ?? 8092);
const host=process.env.IMBRIA_NOTIFICATION_BIND_HOST ?? "127.0.0.1";
const cert=process.env.IMBRIA_NOTIFICATION_TLS_CERT_FILE,keyFile=process.env.IMBRIA_NOTIFICATION_TLS_KEY_FILE;
const tlsConfigured=!!(cert&&keyFile);
const loopback=["127.0.0.1","::1"].includes(host);
// Independent private HTTPS listener across hosts; local HTTP is permitted
// only in development. Never expose the internal API at public ingress.
if(!/^[A-Za-z0-9_-]{43,256}$/.test(token)||!(/^[a-f0-9]{64}$/.test(fingerprintKey))||
   !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(instance)||
   !url||!["postgres:","postgresql:"].includes(new URL(url).protocol)||
   !["synthetic","kavenegar"].includes(mode)||
   (production&&mode!=="kavenegar")||
   !["127.0.0.1","::1","0.0.0.0","::"].includes(host)||
   (!!cert!==!!keyFile)||((production||!loopback)&&!tlsConfigured)||
   (mode==="kavenegar"&&(!process.env.KAVENEGAR_API_KEY||!process.env.KAVENEGAR_TEMPLATE))||
   (mode==="synthetic"&&(process.env.KAVENEGAR_API_KEY||process.env.KAVENEGAR_TEMPLATE))||
   !Number.isInteger(port)||port<1||port>65535) throw new Error("Invalid isolated notification service configuration");

const ledger=new PostgresLedger(url);
const dispatcher=new DispatchSms(ledger,
  mode==="synthetic"?new SyntheticProvider():new KavenegarProvider(process.env.KAVENEGAR_API_KEY!,process.env.KAVENEGAR_TEMPLATE!),
  {digest(command){return createHmac("sha256",fingerprintKey).update(JSON.stringify([command.version,command.deliveryId,command.recipient,command.code,command.expiresAt])).digest("hex");}}
);
const commandSchema=z.object({
  version:z.literal(1),deliveryMode:z.enum(["synthetic","kavenegar"]),deliveryId:z.uuid(),recipient:z.string().regex(/^\+989\d{9}$/),code:z.string().regex(/^\d{6}$/),expiresAt:z.iso.datetime()
}).strict();
@Controller()
class NotificationController {
  @Get("health/live") live(){return{status:"ok"};}
  @Get("health/ready") async ready(){try{await ledger.ready();return{status:"ready"};}catch{throw new ServiceUnavailableException();}}
  @Post("internal/v1/sms/dispatch")
  async dispatch(@Req() req:Request,@Body() body:unknown){
    const value=req.get("authorization")??"";
    const a=Buffer.from(value),b=Buffer.from("Bearer "+token);
    if(a.length!==b.length||!timingSafeEqual(a,b))throw new NotFoundException();
    const parsed=commandSchema.safeParse(body);
    if(!parsed.success)throw new BadRequestException("Invalid notification command");
    if(parsed.data.deliveryMode!==mode)throw new BadRequestException("Notification transport mode mismatch");
    const result=await dispatcher.execute(parsed.data);
    if(result==="conflict")throw new ConflictException("Notification command conflict");
    return{version:1,deliveryId:parsed.data.deliveryId,deliveryMode:mode,outcome:result};
  }
}
@Module({controllers:[NotificationController]}) class NotificationModule {}
await ledger.migrate(instance);
const httpsOptions=tlsConfigured?{key:readFileSync(keyFile!),cert:readFileSync(cert!),minVersion:"TLSv1.2" as const}:undefined;
const app=await NestFactory.create(NotificationModule,{bodyParser:false,logger:false,httpsOptions});
const server=app.getHttpAdapter().getInstance() as express.Express;
server.disable("x-powered-by");
server.use((_req,res,next)=>{res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");next();});
server.use(express.json({limit:"4kb",strict:true}));
await app.listen(port,host);
for(const signal of ["SIGTERM","SIGINT"] as const) process.once(signal,async()=>{await app.close();await ledger.close();});
console.log("Notification service ready");
