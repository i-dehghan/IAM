import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:https";
import { request } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { Client } from "pg";
import { createLocalJWKSet, jwtVerify } from "jose";

const source = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
assert.equal(process.env.IAM_TEST_EXTERNAL_POSTGRES, "1");
assert.ok(["localhost", "127.0.0.1"].includes(source.hostname) &&
  /^\w+_ci$/.test(source.pathname.slice(1)), "Disposable loopback database required");
const temp = mkdtempSync(join(tmpdir(), "imbria-private-"));
const cert = readFileSync(process.env.IMBRIA_TEST_TLS_CERT);
const key = readFileSync(process.env.IMBRIA_TEST_TLS_KEY);
const admin = new Client({ connectionString: source.href });
const createdRoles = [], createdDatabases = [], services = [];
const salt = randomBytes(6).toString("hex");
const org = randomUUID(), subject = randomUUID(), clientId = "private-product";
const requestBound = (url, options={}) => fetch(url,{
  ...options,redirect:"manual",signal:AbortSignal.timeout(10000)
});
const randomPassword = () => randomBytes(24).toString("base64url");
const envBase = {
  ...process.env, NODE_ENV:"development", IMBRIA_SANDBOX_TLS:"1",
  IMBRIA_BIND_HOST:"127.0.0.1", OTP_MODE:"sandbox", EMAIL_MODE:"sandbox", CAPTCHA_MODE:"disabled",
};
for(const name of ["GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","KAVENEGAR_API_KEY","SMTP_PASSWORD","IMBRIA_REDIS_URL","IAM_TEST_DB","IAM_TRUSTED_LOGIN_UI_ORIGINS"])
  delete envBase[name];

async function newDatabase(index) {
  const name="imbria_private_"+salt+"_"+index+"_ci", role="imbria_private_"+salt+"_"+index;
  const password=randomBytes(24).toString("hex");
  await admin.query('CREATE ROLE "'+role+'" LOGIN PASSWORD \''+password+"'");
  createdRoles.push(role);
  await admin.query('CREATE DATABASE "'+name+'" OWNER "'+role+'"');
  createdDatabases.push(name);
  await admin.query('REVOKE CONNECT ON DATABASE "'+name+'" FROM PUBLIC');
  const db=new URL(source);db.pathname="/"+name;db.username=role;db.password=password;
  return {db,role,name};
}

function setup(env, expected=true) {
  const result=spawnSync(process.execPath,["apps/api/dist/setup.js"],{env,encoding:"utf8",timeout:30000});
  if(expected) assert.equal(result.status,0,"Setup failed: "+result.stderr.slice(-800));
  else assert.notEqual(result.status,0,"Mismatched data plane unexpectedly accepted");
  assert.ok(!result.stdout.includes(env.IAM_BOOTSTRAP_PASSWORD),"Bootstrap password must not be printed");
  return result;
}

async function provision(index, privateMode=true) {
  const item=await newDatabase(index);
  const externalPort=18093+index*2, apiPort=externalPort+1;
  const origin="https://127.0.0.1:"+externalPort;
  const instanceId=randomUUID(), pass=randomPassword();
  const env={...envBase,IMBRIA_DATA_PLANE:privateMode?"private":"shared",
    DATABASE_URL:item.db.href, IAM_SECRETS_FILE:join(temp,"keys-"+index+".json"),
    PUBLIC_ORIGIN:origin,PORT:String(apiPort),IAM_BOOTSTRAP_EMAIL:"admin-"+index+"@example.test",IAM_BOOTSTRAP_PASSWORD:pass};
  if(privateMode)env.IMBRIA_INSTANCE_ID=instanceId;else delete env.IMBRIA_INSTANCE_ID;
  setup(env);
  const db=new Client({connectionString:item.db.href});
  await db.connect();
  try{
    if(privateMode){
      // Identical local subject/tenant/client IDs are deliberate. The issuer
      // and the independent databases/keys must still isolate the identities.
      const hash=await import("../apps/api/dist/identity/service.js").then(m=>m.hashPassword(pass));
      await db.query("INSERT INTO organizations(id,slug,name) VALUES($1,'private','Private customer')",[org]);
      await db.query("INSERT INTO identities(id,email,username,name,password_hash) VALUES($1,$2,'local-user',$3,$4)",[subject,"user-"+index+"@example.test","Private user "+index,hash]);
      await db.query("INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2)",[org,subject]);
      await db.query("INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES($1,$2,'Private product',$3,$4)",[clientId,org,JSON.stringify([origin+"/callback"]),JSON.stringify([origin])]);
      const {rows:[binding]}=await db.query("SELECT instance_id::text,issuer FROM imbria_deployment_binding WHERE singleton");
      assert.deepEqual(binding,{instance_id:instanceId,issuer:origin+"/oidc"});
    }
  }finally{await db.end();}
  return {...item,origin,apiPort,externalPort,env,instanceId,pass};
}

async function start(item){
  const childEnv={...item.env};
  delete childEnv.IAM_BOOTSTRAP_EMAIL;delete childEnv.IAM_BOOTSTRAP_PASSWORD;
  const child=spawn(process.execPath,["apps/api/dist/main.js"],{env:childEnv,stdio:["ignore","pipe","pipe"]});
  let diagnostic="";
  for(const s of [child.stdout,child.stderr])s.on("data",b=>diagnostic=(diagnostic+String(b)).slice(-1000));
  const edge=createServer({key,cert},(req,res)=>{
    if(req.headers.host!==new URL(item.origin).host){res.writeHead(400).end();return;}
    const headers={...req.headers};
    for(const k of Object.keys(headers))if(k==="forwarded"||k.startsWith("x-forwarded-"))delete headers[k];
    Object.assign(headers,{"x-forwarded-host":new URL(item.origin).host,"x-forwarded-proto":"https","x-forwarded-for":req.socket.remoteAddress});
    const upstream=request({hostname:"127.0.0.1",port:item.apiPort,path:req.url,method:req.method,headers,timeout:10000},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});
    upstream.on("timeout",()=>upstream.destroy());
    upstream.on("error",()=>{if(!res.headersSent)res.writeHead(503);res.end();});
    req.pipe(upstream);
  });
  services.push({child,edge});
  await new Promise((resolve,reject)=>{edge.once("error",reject);edge.listen(item.externalPort,"127.0.0.1",resolve);});
  for(let n=0;n<200;n++){
    if(child.exitCode!==null)throw new Error("Private API exited: "+diagnostic);
    try{if((await requestBound("http://127.0.0.1:"+item.apiPort+"/health/ready")).status===200)return;}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  throw new Error("Private API not ready");
}

class Browser {
  cookies=new Map();
  constructor(origin){this.origin=origin;}
  async fetch(path,options={}){
    const headers={...options.headers,cookie:[...this.cookies].map(([k,v])=>k+"="+v).join("; ")};
    const r=await requestBound(new URL(path,this.origin),{...options,headers});
    for(const cookie of r.headers.getSetCookie()){
      assert.match(cookie,/; *secure(?:;|$)/i);
      const pair=cookie.split(";")[0], i=pair.indexOf("=");
      if(pair.slice(i+1)==="")this.cookies.delete(pair.slice(0,i));else this.cookies.set(pair.slice(0,i),pair.slice(i+1));
    }
    return r;
  }
}
async function signIn(item,browser){
  const verifier=randomBytes(32).toString("base64url"),state=randomUUID(),nonce=randomUUID();
  const redirect=item.origin+"/callback";
  let r=await browser.fetch("/oidc/auth?"+new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:"code",scope:"openid profile email",code_challenge:createHash("sha256").update(verifier).digest("base64url"),code_challenge_method:"S256",state,nonce}));
  for(let i=0;i<20;i++){
    const location=r.headers.get("location");
    assert.ok(location,"Expected OIDC redirect, status "+r.status);
    const url=new URL(location,item.origin);
    if(url.href.startsWith(redirect)){
      assert.equal(url.searchParams.get("state"),state);
      const response=await browser.fetch("/oidc/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",code:url.searchParams.get("code"),client_id:clientId,redirect_uri:redirect,code_verifier:verifier})});
      assert.equal(response.status,200);
      return {...await response.json(),nonce};
    }
    if(url.pathname.startsWith("/interaction/")){
      const detail=await browser.fetch(url.href+"/details");assert.equal(detail.status,200);
      const info=await detail.json();
      const answer=await browser.fetch(url.href+(info.prompt==="login"?"/password":"/consent"),{method:"POST",headers:{"content-type":"application/json",origin:item.origin},body:JSON.stringify(info.prompt==="login"?{identifier:"local-user",password:item.pass}:{accept:true})});
      assert.equal(answer.status,201);
      r=await browser.fetch((await answer.json()).redirect);
    }else r=await browser.fetch(url.href);
  }
  throw new Error("OIDC redirect loop");
}
const bearer=(value)=>({headers:{authorization:"Bearer "+value}});

try{
  await admin.connect();
  const a=await provision(0), b=await provision(1);
  // Re-running setup with exactly the same instance is safe. Wrong instance,
  // issuer or shared mode fails before changing data.
  setup(a.env);
  setup({...a.env,IMBRIA_INSTANCE_ID:b.instanceId},false);
  setup({...a.env,PUBLIC_ORIGIN:b.origin},false);
  const sharedAttempt={...a.env,IMBRIA_DATA_PLANE:"shared"};delete sharedAttempt.IMBRIA_INSTANCE_ID;
  setup(sharedAttempt,false);
  const unbound=await provision(2,false);
  setup({...unbound.env,IMBRIA_DATA_PLANE:"private",IMBRIA_INSTANCE_ID:randomUUID()},false);
  // Even a connection with the first customer's DATABASE_URL credential
  // cannot open the other customer's restricted database.
  const cross=new URL(a.db);cross.pathname=b.db.pathname;
  const foreign=new Client({connectionString:cross.href});
  try{await assert.rejects(foreign.connect());}finally{await foreign.end().catch(()=>{});}
  await Promise.all([start(a),start(b)]);
  const ba=new Browser(a.origin), bb=new Browser(b.origin);
  const ta=await signIn(a,ba), tb=await signIn(b,bb);
  const keyset=async item=>{
    const d=await requestBound(item.origin+"/oidc/.well-known/openid-configuration");
    assert.equal(d.status,200);const metadata=await d.json();
    assert.equal(metadata.issuer,item.origin+"/oidc");
    const keys=await requestBound(metadata.jwks_uri);assert.equal(keys.status,200);
    return await keys.json();
  };
  const ja=await keyset(a),jb=await keyset(b);assert.notDeepEqual(ja,jb);
  for(const [item,token,jwks] of [[a,ta,ja],[b,tb,jb]]){
    const verified=await jwtVerify(token.id_token,createLocalJWKSet(jwks),{issuer:item.origin+"/oidc",audience:clientId,algorithms:["RS256"]});
    assert.equal(verified.payload.sub,subject);assert.equal(verified.payload.nonce,token.nonce);
    const response=await requestBound(item.origin+"/api/v1/profile",bearer(token.access_token));
    assert.equal(response.status,200);const profile=await response.json();
    assert.equal(profile.issuer,item.origin+"/oidc");assert.equal(profile.organizationId,org);assert.equal(profile.subject,subject);
  }
  await assert.rejects(jwtVerify(ta.id_token,createLocalJWKSet(jb),{issuer:b.origin+"/oidc",audience:clientId,algorithms:["RS256"]}));
  assert.equal((await requestBound(b.origin+"/api/v1/profile",bearer(ta.access_token))).status,401);
  assert.equal((await requestBound(a.origin+"/api/v1/profile",bearer(tb.access_token))).status,401);
  const adb=new Client({connectionString:a.db.href}), bdb=new Client({connectionString:b.db.href}), sharedDb=new Client({connectionString:unbound.db.href});
  await adb.connect();await bdb.connect();await sharedDb.connect();
  try{
    assert.equal((await adb.query("SELECT count(*)::int AS n FROM identities WHERE email='user-1@example.test'")).rows[0].n,0);
    assert.equal((await bdb.query("SELECT count(*)::int AS n FROM identities WHERE email='user-0@example.test'")).rows[0].n,0);
    assert.equal((await sharedDb.query("SELECT count(*)::int AS n FROM identities WHERE id=$1 OR email IN ('user-0@example.test','user-1@example.test')",[subject])).rows[0].n,0);
  }finally{await adb.end();await bdb.end();await sharedDb.end();}
  console.log("Private data planes: two HTTPS issuers, independent PostgreSQL roles/databases, separate keys, same-ID isolation, cross-issuer token rejection and database-binding mismatch denial passed.");
} finally {
  for(const {child,edge} of services){
    if(child.exitCode===null){child.kill("SIGTERM");await Promise.race([once(child,"exit"),new Promise(r=>setTimeout(r,3000))]);if(child.exitCode===null)child.kill("SIGKILL");}
    edge.closeAllConnections();edge.close();
  }
  for(const name of createdDatabases)await admin.query('DROP DATABASE "'+name+'"');
  for(const role of createdRoles)await admin.query('DROP ROLE "'+role+'"');
  await admin.end();
  rmSync(temp,{recursive:true,force:true});
}
