import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DispatchSms } from "../dist/application/dispatch.js";
const command=()=>({version:1,deliveryId:randomUUID(),recipient:"+989000000001",code:"012345",expiresAt:new Date(Date.now()+60_000).toISOString()});
test("duplicate dispatch never repeats side effects, unknown outcome is not replayed",async()=>{
  let send=0; const ledger=new Map();
  const store={claim:async(id,fp)=>{
    if(!ledger.has(id)){ledger.set(id,{fp,state:"unknown"});return "claimed";}
    const old=ledger.get(id);return old.fp===fp?old.state:"conflict";
  },finish:async(id,state)=>{ledger.get(id).state=state;}};
  const svc=new DispatchSms(store,{deliver:async()=>{send++;await new Promise(r=>setTimeout(r,20));throw Error("synthetic transport loss");}},{digest:c=>c.code});
  const c=command();
  assert.deepEqual(await Promise.all([svc.execute(c),svc.execute(c)]),["unknown","unknown"]);
  assert.equal(await svc.execute(c),"unknown");assert.equal(send,1);
  assert.equal(await svc.execute({...c,code:"999999"}),"conflict");
  assert.equal(await svc.execute({...command(),expiresAt:new Date(Date.now()-1000).toISOString()}),"failed");assert.equal(send,1);
});
