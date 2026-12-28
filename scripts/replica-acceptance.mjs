import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, randomInt } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, request } from "node:http";
import net from "node:net";
import { checkServerIdentity } from "node:tls";
import { createServer as createTlsServer, request as tlsRequest } from "node:https";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { performance } from "node:perf_hooks";

// Only a dedicated local CI database is accepted. No production or real
// external service, and no global database cleanup.
assert.equal(process.env.IAM_TEST_EXTERNAL_POSTGRES, "1");
const direct = new URL(process.env.DATABASE_URL ?? "");
assert.ok(["localhost", "127.0.0.1"].includes(direct.hostname) && direct.pathname.endsWith("_ci"));
const tmp = mkdtempSync(join(tmpdir(), "imbria-replicas-"));
const tls = process.env.IMBRIA_TEST_TLS === "1";
const origin = (tls ? "https" : "http") + "://127.0.0.1:18089", replicaPorts = [18090,18091];
Object.assign(process.env, {
  PUBLIC_ORIGIN:origin, NODE_ENV:"test", IAM_SECRETS_FILE:join(tmp,"secrets.json"),
  OTP_MODE:tls?"sandbox":"disabled", EMAIL_MODE:tls?"sandbox":"disabled", CAPTCHA_MODE:"disabled",
  IMBRIA_SANDBOX_TLS:tls?"1":"0", IMBRIA_BIND_HOST:"127.0.0.1",
});
delete process.env.IMBRIA_REDIS_URL;
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;
const {provisionSecrets} = await import("../apps/api/dist/platform/config.js");
provisionSecrets();
const {Database} = await import("../apps/api/dist/platform/db.js");
const {hashPassword} = await import("../apps/api/dist/identity/service.js");
const db = new Database();
const sockets=new Set();
let dbAvailable=true;
const dbProxy=net.createServer(socket=>{
  if(!dbAvailable){socket.destroy();return;}
  const upstream=net.connect({host:direct.hostname,port:Number(direct.port||5432)});
  sockets.add(socket); sockets.add(upstream);
  const close=()=>{socket.destroy();upstream.destroy();sockets.delete(socket);sockets.delete(upstream);};
  socket.on("error",close); upstream.on("error",close);
  socket.on("close",close); upstream.on("close",close);
  socket.pipe(upstream); upstream.pipe(socket);
});
const viaProxy=new URL(direct.href);
viaProxy.hostname="127.0.0.1"; viaProxy.port="18092";
const children=new Map(), active=new Set(), calls=[0,0], diagnostics=new Map();
let turn=0;
const proxyHandler=(req,res)=>{
  if(tls && req.headers.host !== new URL(origin).host){res.writeHead(400).end();return;}
  const choices=[...active];
  if(!choices.length){res.writeHead(503).end();return;}
  const i=choices[turn++%choices.length]; calls[i]++;
  const headers={...req.headers};
  if(tls){
    for(const k of Object.keys(headers))if(k==="forwarded"||k.startsWith("x-forwarded-"))delete headers[k];
    Object.assign(headers,{"x-forwarded-host":new URL(origin).host,"x-forwarded-proto":"https","x-forwarded-for":req.socket.remoteAddress});
  }
  const upstream=request({hostname:"127.0.0.1",port:replicaPorts[i],method:req.method,
    path:req.url,headers,timeout:15000},resp=>{
    res.writeHead(resp.statusCode,resp.headers); resp.pipe(res);
  });
  upstream.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});
  upstream.on("timeout",()=>upstream.destroy());
  req.pipe(upstream);
};
const proxy=tls?createTlsServer({key:readFileSync(process.env.IMBRIA_TEST_TLS_KEY),cert:readFileSync(process.env.IMBRIA_TEST_TLS_CERT)},proxyHandler):createServer(proxyHandler);
const listen=(server,port)=>new Promise((resolve,reject)=>{
  server.once("error",reject);server.listen(port,"127.0.0.1",resolve);
});
const fetchBound=(url,options={})=>fetch(url,{...options,redirect:"manual",signal:AbortSignal.timeout(15000)});
async function ready(index,expected=200) {
  for(let n=0;n<300;n++){
    const child=children.get(index);
    if(child?.exitCode!==null) throw Error("Replica exited unexpectedly: "+(diagnostics.get(index)??""));
    try{if((await fetchBound("http://127.0.0.1:"+replicaPorts[index]+"/health/ready")).status===expected)return;}catch{}
    await new Promise(r=>setTimeout(r,150));
  }
  throw Error("Replica failed readiness check "+expected+": "+(diagnostics.get(index)??""));
}
function start(i){
  const child=spawn(process.execPath,[resolve("apps/api/dist/main.js")],{
    env:{...process.env,DATABASE_URL:viaProxy.href,PORT:String(replicaPorts[i]),IMBRIA_BIND_HOST:"127.0.0.1"},
    stdio:["ignore","pipe","pipe"],
  });
  diagnostics.set(i,"");
  for(const stream of [child.stdout,child.stderr]) stream.on("data",chunk=>diagnostics.set(i,(diagnostics.get(i)+String(chunk)).slice(-1600)));
  children.set(i,child);
  return child;
}
async function stop(i){
  active.delete(i);
  const child=children.get(i);if(child?.exitCode===null){child.kill("SIGTERM");await Promise.race([once(child,"exit"),new Promise(r=>setTimeout(r,5000))]);if(child.exitCode===null)child.kill("SIGKILL");}
  children.delete(i);
}
class Browser{
  cookies=new Map();
  async fetch(path,options={}){
    const headers={...(options.headers??{})};
    headers.cookie=[...this.cookies].map(([k,v])=>k+"="+v).join("; ");
    const response=await fetchBound(new URL(path,origin),{...options,headers});
    for(const c of response.headers.getSetCookie()){
      if(tls)assert.match(c,/; *secure(?:;|$)/i);
      const pair=c.split(";")[0],i=pair.indexOf("=");
      if(pair.slice(i+1)==="")this.cookies.delete(pair.slice(0,i));else this.cookies.set(pair.slice(0,i),pair.slice(i+1));
    }
    return response;
  }
}
try {
  await db.migrate();
  const org=randomUUID(), otherOrg=randomUUID(), subject=randomUUID(), salt=randomBytes(6).toString("hex");
  const user="replica-"+salt, pass=randomBytes(24).toString("base64url"), apps=["replica-a-"+salt,"replica-b-"+salt,"replica-c-"+salt];
  await db.query("INSERT INTO organizations(id,slug,name) VALUES($1,$2,'Replica A'),($3,$4,'Replica B')",[org,"replica-a-"+salt,otherOrg,"replica-b-"+salt]);
  await db.query("INSERT INTO identities(id,email,username,name,password_hash) VALUES($1,$2,$3,'Synthetic replica identity',$4)",[subject,user+"@example.test",user,await hashPassword(pass)]);
  await db.query("INSERT INTO memberships(organization_id,identity_id) VALUES($1,$3),($2,$3)",[org,otherOrg,subject]);
  for(let i=0;i<apps.length;i++)await db.query("INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES($1,$2,$1,$3,$4)",[apps[i],i===2?otherOrg:org,JSON.stringify([origin+"/"+apps[i]+"/callback"]),JSON.stringify([origin])]);
  const role=randomUUID();
  await db.query("INSERT INTO permissions(application_id,code) VALUES($1,'replica.read')",[apps[0]]);
  await db.query("INSERT INTO roles(id,application_id,name) VALUES($1,$2,'Replica reader')",[role,apps[0]]);
  await db.query("INSERT INTO role_permissions(role_id,application_id,code) VALUES($1,$2,'replica.read')",[role,apps[0]]);
  await db.query("INSERT INTO assignments(identity_id,role_id) VALUES($1,$2)",[subject,role]);
  await listen(dbProxy,18092);await listen(proxy,18089);
  start(0);start(1);await Promise.all([ready(0),ready(1)]);active.add(0);active.add(1);
  if(tls){
    const discovery=await fetchBound(origin+"/oidc/.well-known/openid-configuration",{headers:{"x-forwarded-host":"forged.example.test","x-forwarded-proto":"http","forwarded":"host=forged.example.test"}});
    assert.equal(discovery.status,200);assert.equal((await discovery.json()).issuer,origin+"/oidc");
    assert.ok(discovery.headers.get("strict-transport-security"));
    assert.equal((await fetchBound("http://127.0.0.1:"+replicaPorts[0]+"/oidc/.well-known/openid-configuration")).status,400);
    const foreignHost=await new Promise((resolve,reject)=>{
      const req=tlsRequest(origin+"/console",{ca:readFileSync(process.env.IMBRIA_TEST_TLS_CERT),checkServerIdentity:(_,cert)=>checkServerIdentity("127.0.0.1",cert),headers:{host:"forged.example.test"}},res=>{res.resume();resolve(res.statusCode);});
      req.on("error",reject);req.end();
    });
    assert.equal(foreignHost,400);
  }
  const browser=new Browser();
  let adminToken;
  const mobile="+989000"+String(randomInt(100000,1000000));
  const adminUser="tls-admin-"+salt;
  if(tls){
    await db.query("UPDATE identities SET mobile=$1 WHERE id=$2",[mobile,subject]);
    await db.query("INSERT INTO identities(id,email,username,name,password_hash,platform_admin) VALUES($1,$2,$3,'Synthetic TLS admin',$4,true)",[randomUUID(),adminUser+"@example.test",adminUser,await hashPassword(pass)]);
  }
  async function login(client,silent=false,actor=browser,identifier=user,useOtp=false){
    const verifier=randomBytes(32).toString("base64url"), state=randomUUID(), redirect=origin+"/"+(client==="imbria-console"?"console":client)+"/callback";
    const auth=new URLSearchParams({client_id:client,redirect_uri:redirect,response_type:"code",scope:"openid profile",code_challenge:createHash("sha256").update(verifier).digest("base64url"),code_challenge_method:"S256",state,nonce:randomUUID(),...(silent?{prompt:"none"}:{})});
    let r=await actor.fetch("/oidc/auth?"+auth),prompted=false;
    for(let i=0;i<20;i++){
      const loc=r.headers.get("location");
      assert.ok(loc,"expected OIDC redirect, status "+r.status);
      const url=new URL(loc,origin);
      if(url.href.startsWith(redirect)){
        assert.equal(url.searchParams.get("state"),state);
        if(silent)return url.searchParams.get("error");
        assert.ok(url.searchParams.get("code"));
        const token=await actor.fetch("/oidc/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",code:url.searchParams.get("code"),client_id:client,redirect_uri:redirect,code_verifier:verifier})});
        assert.equal(token.status,200);
        return {token:(await token.json()).access_token,prompted};
      }
      if(url.pathname.startsWith("/interaction/")){
        const detail=await actor.fetch(url.href+"/details");assert.equal(detail.status,200);
        const info=await detail.json();
        if(info.prompt==="login")prompted=true;
        let body=info.prompt==="login"?{identifier,password:pass}:{accept:true}, action=info.prompt==="login"?"/password":"/consent";
        if(info.prompt==="login"&&useOtp){
          const sent=await actor.fetch(url.href+"/otp/request",{method:"POST",headers:{"content-type":"application/json",origin},body:JSON.stringify({mobile})});
          assert.equal(sent.status,201);assert.deepEqual(await sent.json(),{accepted:true});
          const denied=await actor.fetch("/api/v1/sandbox/messages");
          assert.notEqual(denied.status,200);
          const inbox=await actor.fetch("/api/v1/sandbox/messages",{headers:{authorization:"Bearer "+adminToken}});
          assert.equal(inbox.status,200);
          const item=(await inbox.json()).find(x=>x.recipient===mobile);
          assert.match(item?.code??"",/^\d{6}$/);
          action="/otp/verify";body={code:item.code};
        }
        const answer=await actor.fetch(url.href+action,{
          method:"POST",headers:{"content-type":"application/json",origin},
          body:JSON.stringify(body)
        });
        assert.equal(answer.status,201);
        r=await actor.fetch((await answer.json()).redirect);
      }else r=await actor.fetch(url.href);
    }
    throw Error("OIDC redirect loop");
  }
  if(tls){
    adminToken=(await login("imbria-console",false,new Browser(),adminUser)).token;
    const otp=await login(apps[0],false,new Browser(),user,true);
    assert.equal(otp.prompted,true);
    const noInbox=await fetchBound(origin+"/api/v1/sandbox/messages",{headers:{authorization:"Bearer "+otp.token}});
    assert.equal(noInbox.status,403);
    console.log("TLS Sandbox: actual protected inbox OTP login, response redaction and product-token denial passed.");
  }
  const a=await login(apps[0]);
  assert.equal(a.prompted,true);
  const b=await login(apps[1]);
  assert.equal(b.prompted,false);
  assert.equal(await login(apps[2],true),"login_required");
  assert.ok(calls.every(n=>n>5));
  const profile=(token=a.token)=>fetchBound(origin+"/api/v1/profile",{headers:{authorization:"Bearer "+token}});
  const first=await profile();assert.equal(first.status,200);assert.deepEqual((await first.json()).permissions,["replica.read"]);
  const second=await profile(b.token);assert.equal(second.status,200);assert.deepEqual((await second.json()).permissions,[]);
  // Replica loss and restart, keeping only the shared authoritative state.
  await stop(0);assert.equal((await profile()).status,200);
  start(0);await ready(0);active.add(0);
  // Baseline load, not a production SLA; all protected requests must succeed.
  const timings=[];const begin=performance.now();
  await Promise.all(Array.from({length:20},async (_,i)=>{
    for(let j=0;j<15;j++){
      const t=performance.now(),res=await profile((i+j)%2?a.token:b.token);
      assert.equal(res.status,200);const body=await res.json();
      assert.equal(body.organizationId,org);assert.equal(body.subject,subject);
      timings.push(performance.now()-t);
    }
  }));
  timings.sort((x,y)=>x-y);
  const p95=timings[Math.ceil(timings.length*.95)-1];
  console.log(JSON.stringify({profileRequests:timings.length,concurrency:20,requestsPerSecond:Number((timings.length*1000/(performance.now()-begin)).toFixed(1)),p50Ms:Math.round(timings[Math.floor(timings.length/2)]),p95Ms:Math.round(p95),replicaCalls:calls}));
  // Cut only this disposable proxy connection; the PostgreSQL server itself
  // is never stopped or erased. Existing idle and busy sockets are severed.
  dbAvailable=false;for(const socket of sockets)socket.destroy();assert.ok(active.size===2);
  await Promise.all([ready(0,503),ready(1,503)]);
  assert.notEqual((await profile()).status,200);
  dbAvailable=true;
  await Promise.all([ready(0),ready(1)]);
  assert.equal((await profile()).status,200);
  // Central ACL/membership change must be immediately visible to both nodes.
  await db.query("INSERT INTO access_overrides(identity_id,application_id,code,allowed) VALUES($1,$2,'replica.read',false)",[subject,apps[0]]);
  for(let i=0;i<4;i++){const r=await profile();assert.equal(r.status,200);assert.deepEqual((await r.json()).permissions,[]);}
  await db.query("UPDATE memberships SET enabled=false WHERE organization_id=$1 AND identity_id=$2",[org,subject]);
  for(let i=0;i<4;i++)assert.equal((await profile()).status,401);
  console.log((tls?"TLS Sandbox: ":"")+"Two PostgreSQL-backed replicas: cross-node OIDC/SSO, tenant separation, 300 concurrent-profile checks, node restart, DB outage/readiness/recovery and immediate central denial/revocation passed.");
} finally {
  await Promise.all([stop(0),stop(1)]);
  proxy.close();dbProxy.close();for(const s of sockets)s.destroy();
  await db.onModuleDestroy();rmSync(tmp,{recursive:true,force:true});
}
