import assert from "node:assert/strict";
import { randomUUID,randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { once } from "node:events";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Pool } from "pg";
const source=new URL(process.env.DATABASE_URL??"");
if(!["127.0.0.1","localhost","[::1]"].includes(source.hostname)||!source.pathname.endsWith("_ci"))
  throw new Error("Requires disposable loopback PostgreSQL _ci database");
const suffix=randomBytes(5).toString("hex"), coreName="imbria_sms_core_"+suffix+"_ci",notifyName="imbria_sms_delivery_"+suffix+"_ci";
const roles={ [coreName]:{name:"sms_core_"+suffix,password:randomBytes(20).toString("hex")},[notifyName]:{name:"sms_receiver_"+suffix,password:randomBytes(20).toString("hex")} };
const dbUrl=(name,role=roles[name])=>{const u=new URL(source);u.pathname="/"+name;u.username=role.name;u.password=role.password;return u.toString();};
const control=new Pool({connectionString:source.toString()});
const created=[],createdRoles=[],tmp=mkdtempSync(join(tmpdir(),"imbria-remote-notification-"));
const token=randomBytes(32).toString("base64url"),key=randomBytes(32).toString("hex"),instance=randomUUID();
const endpoint="http://127.0.0.1:18097/internal/v1/sms/dispatch";
let service,db,notificationDb;
const env={...process.env,NODE_ENV:"development",IMBRIA_NOTIFICATION_DATABASE_URL:dbUrl(notifyName),IMBRIA_NOTIFICATION_SERVICE_TOKEN:token,IMBRIA_NOTIFICATION_FINGERPRINT_KEY:key,IMBRIA_NOTIFICATION_MODE:"synthetic",IMBRIA_NOTIFICATION_INSTANCE_ID:instance,PORT:"18097"};
delete env.KAVENEGAR_API_KEY; delete env.KAVENEGAR_TEMPLATE;
async function stop() {if(service&&service.exitCode===null){service.kill("SIGTERM");await once(service,"exit");}service=undefined;}
async function start(overrides={},expectSuccess=true,https=false) {
  service=spawn(process.execPath,["services/notification/dist/main.js"],{env:{...env,...overrides},stdio:["ignore","ignore","ignore"]});
  if(!expectSuccess){const [code]=await once(service,"exit");assert.notEqual(code,0);service=undefined;return;}
  for(let n=0;n<100;n++){if(service.exitCode!==null)throw Error("Notification service startup failed");try{if((await fetch((https?"https":"http")+"://127.0.0.1:18097/health/ready")).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}
  throw Error("Notification service readiness timeout");
}
function dispatch(body,auth=token){return fetch(endpoint,{method:"POST",headers:{authorization:"Bearer "+auth,"content-type":"application/json"},body:JSON.stringify(body)});}
try {
  for(const name of [coreName,notifyName]){
    const role=roles[name];
    await control.query("CREATE ROLE "+role.name+" LOGIN PASSWORD '"+role.password+"'");createdRoles.push(role.name);
    await control.query("CREATE DATABASE "+name+" OWNER "+role.name);created.push(name);
    await control.query("REVOKE CONNECT ON DATABASE "+name+" FROM PUBLIC");
    await control.query("GRANT CONNECT ON DATABASE "+name+" TO "+role.name);
  }
  for(const [name,foreign] of [[coreName,notifyName],[notifyName,coreName]]){
    const denied=new Pool({connectionString:dbUrl(name,roles[foreign])});
    try{await assert.rejects(denied.query("SELECT 1"),/permission denied/);}finally{await denied.end();}
  }
  await start({NODE_ENV:"production"},false);
  await start({IMBRIA_NOTIFICATION_BIND_HOST:"0.0.0.0"},false);
  await start();
  notificationDb=new Pool({connectionString:dbUrl(notifyName)});
  process.env.DATABASE_URL=dbUrl(coreName);process.env.IAM_SECRETS_FILE=join(tmp,"secrets.json");process.env.NODE_ENV="development";
  process.env.PUBLIC_ORIGIN="http://127.0.0.1:18098";process.env.OTP_MODE="kavenegar";process.env.IMBRIA_SMS_DISPATCH_URL=endpoint;
  process.env.IMBRIA_SMS_DISPATCH_TOKEN=token;process.env.IMBRIA_SMS_DISPATCH_TEST="1";process.env.IAM_TEST_EXTERNAL_POSTGRES="1";
  delete process.env.KAVENEGAR_API_KEY;delete process.env.KAVENEGAR_TEMPLATE;
  const {provisionSecrets,remoteSms}=await import("../apps/api/dist/platform/config.js");provisionSecrets();
  const {Database}=await import("../apps/api/dist/platform/db.js");db=new Database();await db.migrate();
  const {DeliveryWorker,encryptCode}=await import("../apps/api/dist/notification/service.js");
  const {RemoteSmsTransport}=await import("../apps/api/dist/notification/remote-transport.js");
  const identity=randomUUID(),id=randomUUID(),uid=randomUUID(),code="012345",recipient="+989000000001",digest=randomBytes(32).toString("hex");
  await db.query("INSERT INTO identities(id,email,name,password_hash) VALUES($1,$2,$3,$4)",[identity,"synthetic@example.invalid","Synthetic","not-a-live-credential"]);
  await db.query("INSERT INTO otp_challenges(interaction_id,identity_id,digest,expires_at) VALUES($1,$2,$3,now()+interval '3 minutes')",[uid,identity,digest]);
  await db.query("INSERT INTO otp_delivery(id,interaction_id,challenge_digest,recipient,ciphertext,expires_at,state) VALUES($1,$2,$3,$4,$5,now()+interval '3 minutes','pending')",[id,uid,digest,recipient,encryptCode(uid,code)]);
  const [{expires_at}]=await db.query("SELECT expires_at FROM otp_delivery WHERE id=$1",[id]);
  const body={version:1,deliveryMode:"synthetic",deliveryId:id,recipient,code,expiresAt:new Date(expires_at).toISOString()};
  assert.equal((await dispatch(body,"invalid")).status,404);
  assert.equal((await dispatch({...body,deliveryMode:"kavenegar"})).status,400);
  const w=new DeliveryWorker(db,new RemoteSmsTransport(remoteSms));
  assert.equal(await w.processOne(),true);
  assert.equal(await w.processOne(),false);
  const [delivery]=await db.query("SELECT state,ciphertext FROM otp_delivery WHERE id=$1",[id]);
  assert.deepEqual(delivery,{state:"sent",ciphertext:null});
  const replay=await Promise.all([dispatch(body),dispatch(body)]);
  for(const r of replay){assert.ok(r.ok);assert.equal((await r.json()).outcome,"sent");}
  assert.equal((await dispatch({...body,code:"999999"})).status,409);
  const ledger=await notificationDb.query("SELECT * FROM sms_dispatch");
  assert.equal(ledger.rows.length,1);assert.equal(ledger.rows[0].state,"sent");
  const cols=Object.keys(ledger.rows[0]);assert.deepEqual(cols,["id","fingerprint","state","created_at","finished_at"]);
  const isolated=await notificationDb.query("SELECT to_regclass('identities') AS identities,to_regclass('otp_challenges') AS otp");
  assert.deepEqual(isolated.rows[0],{identities:null,otp:null});
  await stop();
  await start({IMBRIA_NOTIFICATION_INSTANCE_ID:randomUUID()},false);
  await start({IMBRIA_NOTIFICATION_DATABASE_URL:dbUrl(coreName)},false);
  await start();
  assert.equal((await (await dispatch(body)).json()).outcome,"sent");
  await stop();
  const certificate=join(tmp,"notification-cert.pem"),tlsKey=join(tmp,"notification-key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1","-keyout",tlsKey,"-out",certificate],{stdio:"ignore"});
  setDefaultCACertificates([...getCACertificates("default"),readFileSync(certificate,"utf8")]);
  await start({IMBRIA_NOTIFICATION_TLS_CERT_FILE:certificate,IMBRIA_NOTIFICATION_TLS_KEY_FILE:tlsKey},true,true);
  const secureTransport=new RemoteSmsTransport({...remoteSms,endpoint:endpoint.replace("http:","https:")});
  assert.equal(await secureTransport.send(recipient,code,{id,expiresAt:body.expiresAt}),"sent");
  console.log("Notification microservice: separate process/database, IAM worker dispatch, synthetic-only mode, authorization, idempotency, no OTP storage, restart, instance binding and certificate-verified HTTPS passed.");
} finally {
  await stop();
  if(db)await db.onModuleDestroy();
  if(notificationDb)await notificationDb.end();
  for(const name of created.reverse())await control.query("DROP DATABASE "+name);
  for(const role of createdRoles.reverse())await control.query("DROP ROLE "+role);
  await control.end();rmSync(tmp,{recursive:true,force:true});
}
