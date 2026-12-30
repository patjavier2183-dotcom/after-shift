// LOCAL TEST HARNESS ONLY: never import from a production route or submit real identities.
// The fixture uses in-memory records and a synthetic provider response, not live Didit.
// No provider credentials, no database, no billing and no network listener required.
import { randomUUID } from "node:crypto";
import { makeSandbox } from "./didit-sandbox.mjs";

export function makeTestStore(clock=()=>Date.now()){
  const reservations=new Map(), latest=new Map(), sessions=new Map(), seen=new Set();
  const key=(id,role)=>id+":"+role;
  return {
    async reserve(id,role,scenario){
      const k=key(id,role), prev=latest.get(k), t=clock();
      // Reserve atomically in the single JS process before sending the synthetic request.
      if(prev?.pending && prev.expiresAt>t) throw new Error("duplicate reservation");
      const requestId=randomUUID();
      const r={requestId,id,role,scenario,expiresAt:t+15000,pending:true,status:"sandbox_pending"};
      reservations.set(requestId,r); latest.set(k,r);
      return {requestId};
    },
    async bind(data){
      const r=reservations.get(data.requestId), k=key(data.userId,data.role);
      if(!r || !r.pending || r.expiresAt<=clock() || latest.get(k)!==r || r.id!==data.userId || r.role!==data.role)
        throw new Error("invalid reservation");
      if(sessions.has(data.sessionId)) throw new Error("session ID reuse");
      r.pending=false;
      const item={...data,createdAt:0};
      // Drop hosted URL, token, PII; the tested interface never receives them.
      sessions.set(item.sessionId,item); latest.set(k,item);
      reservations.delete(data.requestId);
    },
    async getSession(id){return sessions.get(id)??null;},
    async applyOnce(e){
      if(seen.has(e.eventId)) return;
      const row=sessions.get(e.sessionId);
      if(!row) throw new Error("session binding missing");
      seen.add(e.eventId);
      if(e.createdAt<row.createdAt) return;
      if(e.createdAt===row.createdAt && e.status!==row.status){
        row.status="sandbox_blocked"; return;
      }
      row.createdAt=e.createdAt; row.status=e.status;
    },
    async getLatest(id,role){return latest.get(key(id,role))??null;},
    audit(){return {seen:seen.size,sessions:sessions.size};}
  };
}
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'","X-Content-Type-Options":"nosniff"}});
async function readLimited(req,limit){
  const stream=req.body?.getReader(); if(!stream) throw new Error("body missing");
  const chunks=[]; let n=0;
  try{for(;;){const x=await stream.read(); if(x.done)break; n+=x.value.byteLength;
    if(n>limit){await stream.cancel();throw new Error("body too large");} chunks.push(Buffer.from(x.value));}}
  finally{stream.releaseLock();}
  return Buffer.concat(chunks,n);
}
export function makeLocalRoute(config){
  const sandbox=makeSandbox(config);
  return async function route(req){
    const path=new URL(req.url).pathname;
    try{
      if(path==="/api/sandbox/start" && req.method==="POST"){
        const body=await readLimited(req,2048);
        const safe=new Request(req.url,{method:"POST",headers:req.headers,body:body.toString("utf8")});
        return json(await sandbox.start(safe),201);
      }
      if(path==="/api/sandbox/webhook" && req.method==="POST"){
        const raw=await readLimited(req,1024*1024);
        return json(await sandbox.webhook(raw,req.headers));
      }
      if(path==="/api/sandbox/status" && req.method==="GET"){
        // Query parameters and browser callback never affect the decision.
        return json(await sandbox.status(req));
      }
      if(path==="/api/sandbox/probe" && req.method==="GET"){
        // Only a harmless synthetic success message is gated; no real uploads/content/payment.
        const result=await sandbox.status(req);
        if(result.status!=="sandbox_passed") return json({reason:"NOT_VERIFIED",productionAccess:false},403);
        return json({syntheticProbe:"OK",productionAccess:false});
      }
      return json({reason:"NOT_FOUND",productionAccess:false},404);
    }catch(err){
      const known=String(err?.message??"");
      const code=known==="test actor required"?401:
        known.includes("signature")||known.includes("invalid event")||known.includes("unknown session")?403:
        known.includes("reservation")?409:
        known.includes("body too large")?413:
        known.includes("synthetic scenario")||known.includes("invalid JSON")||err instanceof SyntaxError?400:503;
      // No raw exception/PII/keys/URLs in responses or logs. Always deny on failure.
      return json({reason:"SANDBOX_REQUEST_REJECTED",productionAccess:false},code);
    }
  };
}
