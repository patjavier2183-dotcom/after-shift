import { randomUUID,createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { makeTestStore, makeLocalRoute } from "./didit-local-harness.mjs";

const USER_A=randomUUID(), USER_B=randomUUID(), USER_C=randomUUID(), CREATOR=randomUUID(), SUBSCRIBER=randomUUID();
const APP="75267f18-99cb-4923-b316-c559b4833ba0";
const KEY="sk_test_"+"x".repeat(43), SECRET="fixture-no-real-secret";
const ORIGIN="https://local-sandbox.invalid";
let now=Date.parse("2026-12-30T12:00:00Z"), calls=0, rejectNext=false;
const store=makeTestStore(()=>now), issued=new Map();
const actors={"creator-fixture":{sandboxTester:true,userId:USER_A,role:"creator"},
  "subscriber-fixture":{sandboxTester:true,userId:USER_B,role:"subscriber"},
  "other-fixture":{sandboxTester:true,userId:USER_C,role:"subscriber"}};
const config={apiKey:KEY,webhookSecret:SECRET,workflows:{creator:CREATOR,subscriber:SUBSCRIBER},
  callback:ORIGIN+"/didit-return",store,authenticateTester:async req=>actors[req.headers.get("authorization")]??null,now:()=>now,
  fetcher:async(url,opts)=>{
    calls++;
    assert.equal(url,"https://verification.didit.me/v3/session/");
    assert.equal(opts.headers["x-api-key"],KEY);
    if(rejectNext){rejectNext=false;return new Response("",{status:503});}
    const p=JSON.parse(opts.body),sessionId=randomUUID();
    assert.equal(p.language,"es");assert.match(p.vendor_data,/^sandbox:/);assert.equal(p.callback,ORIGIN+"/didit-return");
    issued.set(sessionId,p);
    return Response.json({session_id:sessionId,workflow_id:p.workflow_id,vendor_data:p.vendor_data,url:"https://verify.didit.me/test-fixture"});
}};
const route=makeLocalRoute(config);
const req=(path,method="GET",actor="creator-fixture",body=null,headers={})=>route(new Request(ORIGIN+path,{
  method,headers:{"authorization":actor,"content-type":"application/json",...headers},...(body===null?{}:{body:JSON.stringify(body)})}));
const status=async(actor="creator-fixture",query="")=>{
  const r=await req("/api/sandbox/status"+query,"GET",actor); assert.equal(r.status,200);
  const b=await r.json();assert.equal(b.environment,"sandbox");assert.equal(b.productionAccess,false);return b.status;
};
const probe=async(actor="creator-fixture")=>{
  const r=await req("/api/sandbox/probe","GET",actor), b=await r.json();
  assert.equal(b.productionAccess,false);return r.status;
};
const start=async(actor="creator-fixture",scenario="approve")=>{
  const r=await req("/api/sandbox/start","POST",actor,{scenario});assert.equal(r.status,201);const b=await r.json();
  assert.equal(b.productionAccess,false);assert.equal(b.environment,"sandbox");return b.sessionId;
};
const e=(id,overrides={})=>({event_id:randomUUID(),session_id:id,workflow_id:issued.get(id).workflow_id,application_id:APP,
  environment:"sandbox",timestamp:Math.floor(now/1000),created_at:Math.floor(now/1000)-1,status:"Approved",
  webhook_type:"status.updated",vendor_data:issued.get(id).vendor_data,decision:
  {id_verifications:[{status:"Approved",date_of_birth:"2000-01-01"}],
   liveness_checks:[{status:"Approved"}],face_matches:[{status:"Approved"}],aml_screenings:[{status:"Approved"}]},...overrides});
const hook=async(event,{tamper=false,stale=false,sign=true}={})=>{
  const raw=JSON.stringify(event), signature=createHmac("sha256",SECRET).update(raw).digest("hex");
  return route(new Request(ORIGIN+"/api/sandbox/webhook",{method:"POST",headers:{"content-type":"application/json",
    "x-timestamp":String(stale?event.timestamp-301:event.timestamp),...(sign?{"x-signature":signature}:{})},
    body:tamper?raw.replace('"Approved"','"Declined"'):raw}));
};
let checks=0,result=[];
async function check(name,fn){await fn();checks++;result.push("PASS "+name);}
await check("no auth: denied before provider call",async()=>{
 const r=await req("/api/sandbox/start","POST","not-authenticated",{scenario:"approve"});assert.equal(r.status,401);assert.equal(calls,0);});
await check("forged actor or role rejected",async()=>{
 const r=await req("/api/sandbox/start","POST","creator-fixture",{scenario:"approve",role:"admin",userId:USER_B});assert.equal(r.status,400);assert.equal(calls,0);});
await check("pending status and callback spoof blocked",async()=>{
 assert.equal(await status("creator-fixture","?status=Approved"),"sandbox_pending");
 assert.equal(await probe(),403);
});
const id=await start();
await check("new session binds server-side, no grant until webhook",async()=>{
 assert.equal(await status(),"sandbox_pending");assert.equal(await probe(),403);
 assert.equal(issued.get(id).vendor_data,"sandbox:"+USER_A+":creator");
});
await check("tampered webhook cannot approve",async()=>{
 assert.equal((await hook(e(id),{tamper:true})).status,403);assert.equal(await probe(),403);
});
await check("missing signature blocked",async()=>{
 assert.equal((await hook(e(id),{sign:false})).status,403);assert.equal(await probe(),403);
});
await check("stale signature blocked",async()=>{
 assert.equal((await hook(e(id),{stale:true})).status,403);assert.equal(await probe(),403);
});
await check("wrong sandbox application blocked",async()=>{
 assert.equal((await hook(e(id,{application_id:randomUUID()}))).status,403);assert.equal(await probe(),403);
});
await check("live event blocked",async()=>{
 assert.equal((await hook(e(id,{environment:"live"}))).status,403);assert.equal(await probe(),403);
});
await check("wrong owner binding blocked",async()=>{
 assert.equal((await hook(e(id,{vendor_data:"sandbox:"+USER_B+":creator"}))).status,403);assert.equal(await probe(),403);
});
await check("wrong workflow blocked",async()=>{
 assert.equal((await hook(e(id,{workflow_id:SUBSCRIBER}))).status,403);assert.equal(await probe(),403);
});
const good=e(id);
await check("all identity checks and adult confirmed (synthetic probe only)",async()=>{
 assert.equal((await hook(good)).status,200);assert.equal(await status(),"sandbox_passed");assert.equal(await probe(),200);
});
await check("duplicate signed event idempotent",async()=>{
 const n=store.audit().seen;assert.equal((await hook(good)).status,200);assert.equal(store.audit().seen,n);assert.equal(await probe(),200);
});
await check("different identity cannot read approved status",async()=>{
 assert.equal(await status("other-fixture","?sessionId="+id),"sandbox_pending");assert.equal(await probe("other-fixture"),403);
});
await check("later declined/revoked event closes previously passed probe",async()=>{
 now+=2000;
 assert.equal((await hook(e(id,{status:"Declined"}))).status,200);assert.equal(await probe(),403);
});
await check("out of order approval cannot reopen revoked probe",async()=>{
 const older=e(id,{created_at:good.created_at});
 assert.equal((await hook(older)).status,200);assert.equal(await probe(),403);
});
await check("conflicting same-time approval also fails closed",async()=>{
 assert.equal((await hook(e(id))).status,200);assert.equal(await probe(),403);
});
const independent=await start("subscriber-fixture");
await check("subscriber stays independent of creator",async()=>{
 assert.equal(await probe("subscriber-fixture"),403);
 assert.equal((await hook(e(independent))).status,200);
 assert.equal(await probe("subscriber-fixture"),200);assert.equal(await probe(),403);
});
const next=await start("subscriber-fixture","decline_minimum_age");
await check("restart clears old pass and prior session cannot reopen",async()=>{
 assert.equal(await probe("subscriber-fixture"),403);
 now+=2000;await hook(e(independent));assert.equal(await probe("subscriber-fixture"),403);
});
await check("under 18 rejected even with provider approval",async()=>{
 const d=e(next).decision; d.id_verifications[0].date_of_birth="2009-12-31";
 await hook(e(next,{decision:d}));assert.equal(await probe("subscriber-fixture"),403);
});
await check("exactly 18 accepted with document-backed identity checks",async()=>{
 now+=2000;const d=e(next).decision;d.id_verifications[0].date_of_birth="2008-12-30";
 await hook(e(next,{decision:d}));assert.equal(await probe("subscriber-fixture"),200);
});
await check("age estimation alone/inconclusive cannot pass",async()=>{
 now+=2000;await hook(e(next,{decision:{age_estimation:{age:36}}}));assert.equal(await probe("subscriber-fixture"),403);
 now+=2000;await hook(e(next,{status:"In Review"}));assert.equal(await probe("subscriber-fixture"),403);
});
await check("expired document, failed face match, missing liveness denied",async()=>{
 for(const key of ["id_verifications","face_matches","liveness_checks"]){now+=2000;const d=e(next).decision;d[key][0].status="Declined";
 await hook(e(next,{decision:d}));assert.equal(await probe("subscriber-fixture"),403);}
});
const last=await start("creator-fixture","decline_aml_hit");
await check("creator AML failure denied",async()=>{
 const d=e(last).decision;d.aml_screenings[0].status="Declined";await hook(e(last,{decision:d}));assert.equal(await probe(),403);
});
await check("upstream provider failure cannot approve",async()=>{
 rejectNext=true;const r=await req("/api/sandbox/start","POST","other-fixture",{scenario:"approve"});
 assert.equal(r.status,503);assert.equal(await probe("other-fixture"),403);
});
await check("oversize input rejected",async()=>{
 const r=await req("/api/sandbox/start","POST","other-fixture",{scenario:"approve",junk:"x".repeat(3000)});assert.equal(r.status,413);
});
await check("no production routes or access",async()=>{
 const r=await req("/api/content","GET");assert.equal(r.status,404);assert.equal((await r.json()).productionAccess,false);
});
console.log(result.join("\n"));console.log(checks+" scenario groups passed; simulated provider requests: "+calls+"; actual external network requests: 0; no production access.");
