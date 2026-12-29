// Five30 / Didit Sandbox EXCLUSIVAMENTE. No instalar como ruta pública sin adaptadores revisados.
// Keeps real identities, live keys and production entitlements outside this module.
import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
const API = "https://verification.didit.me/v3";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SCENARIOS = new Set(["approve","decline_minimum_age","decline_document_expired","decline_aml_hit"]);
const APP_ID = "75267f18-99cb-4923-b316-c559b4833ba0";
const die = message => { throw new Error(message); };
const digest = (secret, text) => createHmac("sha256", secret).update(text).digest();
const matching = (expected, hex) => typeof hex === "string" && /^[a-f0-9]{64}$/i.test(hex) &&
  timingSafeEqual(expected, Buffer.from(hex, "hex"));
const canon = x => Array.isArray(x) ? x.map(canon) :
  x !== null && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])) : x;
export function verifyEvent(raw, headers, secret, now=Math.floor(Date.now()/1000)) {
  if (!secret || !Buffer.isBuffer(raw) || raw.length > 1024*1024) die("invalid payload");
  const timestamp = headers.get("x-timestamp");
  if (!/^\d{10}$/.test(timestamp ?? "") || Math.abs(now-Number(timestamp))>300) die("stale signature");
  let e;
  try { e=JSON.parse(raw.toString("utf8")); } catch { die("invalid JSON"); }
  const v2=matching(digest(secret,JSON.stringify(canon(e))),headers.get("x-signature-v2"));
  const exact=matching(digest(secret,raw),headers.get("x-signature"));
  if (!v2 && !exact) die("invalid signature");
  // 'X-Signature-Simple' is deliberately not accepted: it does not sign the whole decision.
  if (e.timestamp!==Number(timestamp) || e.environment!=="sandbox" || e.application_id!==APP_ID ||
      !UUID.test(e.event_id) || !UUID.test(e.session_id) || !UUID.test(e.workflow_id) ||
      !Number.isSafeInteger(e.created_at) || e.created_at>now+300 ||
      e.session_kind==="business" || e.business_session_id
      || !["status.updated","data.updated"].includes(e.webhook_type)) die("invalid event");
  return e;
}
function adult(dob, now=new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob??"")) return false;
  const date=new Date(dob+"T00:00:00Z");
  if (!Number.isFinite(+date)||date.toISOString().slice(0,10)!==dob||date>now) return false;
  const age=now.getUTCFullYear()-date.getUTCFullYear()-
   (now.getUTCMonth()<date.getUTCMonth()||(now.getUTCMonth()===date.getUTCMonth()&&now.getUTCDate()<date.getUTCDate())?1:0);
  return age>=18;
}
const ok = xs => Array.isArray(xs) && xs.length>0 && xs.every(x=>x?.status==="Approved");
export function sandboxDecision(event, role, now=new Date()) {
  if (event.environment!=="sandbox"||event.application_id!==APP_ID||
      event.status!=="Approved"||!event.decision||!["creator","subscriber"].includes(role)) return "sandbox_blocked";
  const d=event.decision;
  // Until the age-estimation-only model is validated, require document-backed age for both roles.
  if (!ok(d.id_verifications)||!d.id_verifications.every(x=>adult(x.date_of_birth,now))
      ||!ok(d.liveness_checks)||!ok(d.face_matches)) return "sandbox_blocked";
  if (role==="creator"&&!ok(d.aml_screenings)) return "sandbox_blocked";
  return "sandbox_passed";
}
export function makeSandbox({apiKey, webhookSecret, workflows, callback, store, authenticateTester,
                             fetcher=fetch, now=()=>Date.now()}) {
  // Strict prefix for newly created keys; old unprefixed keys intentionally unsupported here.
  if (!/^sk_test_[A-Za-z0-9_-]{43}$/.test(apiKey??"")||!webhookSecret) die("sandbox secrets only");
  if (!UUID.test(workflows?.creator)||!UUID.test(workflows?.subscriber)||workflows.creator===workflows.subscriber) die("sandbox workflow IDs required");
  const cb=new URL(callback);
  if (cb.protocol!=="https:"||cb.username||cb.password) die("fixed HTTPS callback required");
  async function authenticate(req) {
    // Adapter must verify token on server, check a synthetic test-account allowlist and server-side role.
    const actor=await authenticateTester(req);
    if (actor?.sandboxTester!==true||!UUID.test(actor.userId)||!["creator","subscriber"].includes(actor.role)) die("test actor required");
    return actor;
  }
  async function start(req) {
    const actor=await authenticate(req);
    const payload=await req.json();
    if (Object.keys(payload).some(k=>k!=="scenario")||!SCENARIOS.has(payload.scenario)) die("allowed synthetic scenario required");
    const workflow=workflows[actor.role], vendorData="sandbox:"+actor.userId+":"+actor.role;
    // Store must implement per test-account atomic creation reservation / rate limit.
    const reservation=await store.reserve(actor.userId, actor.role, payload.scenario);
    if (!reservation || !UUID.test(reservation.requestId)) die("reservation required");
    const res=await fetcher(API+"/session/",{
      method:"POST", redirect:"error", signal:AbortSignal.timeout(10000),
      headers:{"x-api-key":apiKey,"Content-Type":"application/json","Idempotency-Key":reservation.requestId},
      body:JSON.stringify({workflow_id:workflow,vendor_data:vendorData,callback:cb.href,language:"es",sandbox_scenario:payload.scenario})
    });
    if (!res.ok) die("sandbox session unavailable");
    const s=await res.json();
    const url=new URL(s.url);
    if (!UUID.test(s.session_id)||s.workflow_id!==workflow||s.vendor_data!==vendorData||
       url.origin!=="https://verify.didit.me"||url.username||url.password) die("invalid provider session");
    // Store only identifiers/status. Hosted URL token never logged or persisted.
    await store.bind({requestId:reservation.requestId,userId:actor.userId,role:actor.role,sessionId:s.session_id,
      workflowId:workflow,vendorData,environment:"sandbox",status:"sandbox_pending"});
    return {sessionId:s.session_id,url:url.href,environment:"sandbox",productionAccess:false};
  }
  async function webhook(raw,headers) {
    const e=verifyEvent(raw,headers,webhookSecret,Math.floor(now()/1000));
    // Look up records created by our backend, don't use vendor_data as user authorization.
    const record=await store.getSession(e.session_id);
    if (!record||record.environment!=="sandbox"||record.workflowId!==e.workflow_id||
        record.vendorData!==e.vendor_data||workflows[record.role]!==e.workflow_id) die("unknown session binding");
    const result=sandboxDecision(e,record.role,new Date(now()));
    // Adapter must atomically deduplicate event ID, reject older created_at and fail closed on conflicting equal-times.
    await store.applyOnce({eventId:e.event_id,sessionId:e.session_id,createdAt:e.created_at,status:result});
    return {ok:true};
  }
  async function status(req) {
    const actor=await authenticate(req);
    const result=await store.getLatest(actor.userId,actor.role);
    return {environment:"sandbox",status:result?.status??"sandbox_pending",productionAccess:false};
  }
  return {start,webhook,status};
}
