import {createModerationLab, isAdult} from "./moderation-lab.mjs";
const NOW=Date.UTC(2026,11,30,12);
const actor=id=>({id, authenticated:true});
const staff={...actor("reviewer"),staffRole:"moderator",aal:"aal2"};
const itemId="synthetic-article";
function fixture(){
  const item={id:itemId, version:1, creatorId:"creator", participantIds:["creator","second"], status:"pending_review", assetRef:"private-synthetic-asset",assetDigest:"digest-synthetic-v1"};
  const proof=id=>({personId:id,provider:"didit-synthetic",mode:"sandbox",status:"verified",ageDocumentVerified:true,faceMatched:true,livenessPassed:true,eventId:"evidence-"+id,verifiedAt:NOW-1000,expiresAt:NOW+60000,birthDate:"1990-01-01"});
  const consent=id=>({personId:id,contentId:item.id,contentVersion:item.version,assetDigest:item.assetDigest,scope:"publish-restricted",status:"granted",receiptRef:"consent-"+id,signedAt:NOW-1000,expiresAt:NOW+60000});
  const db={items:new Map([[itemId,item]]),identities:new Map(["creator","second","viewer","another"].map(id=>[id,proof(id)])),
    consents:new Map(["creator","second"].map(id=>[itemId+":1:"+id,consent(id)])),
    entitlements:new Map([["viewer:"+itemId,{userId:"viewer",contentId:itemId,status:"active",expiresAt:NOW+60000}]]),
    assets:new Map([[item.assetRef,{digest:item.assetDigest,syntheticText:"Synthetic test article, no media."}]]),reports:[],audit:[]};
  let time=NOW;
  const dispatch=createModerationLab(db,()=>time);
  const req=(operation,user=null,body={},contentId=itemId)=>dispatch({operation,contentId,body},user);
  const approve=(user=staff,body={allPersonsMatched:true,version:1,assetDigest:item.assetDigest})=>req("approve",user,body);
  return {db,item,req,approve,expire:()=>{time=NOW+60001;}};
}
function check(value,expected,message){if(value!==expected)throw new Error(message+": expected "+expected+", got "+value);}
const cases=[
  ["pending content stays private, even for owner and subscriber",()=>{const f=fixture();check(f.req("view",actor("viewer")).status,404,"subscriber");check(f.req("view",actor("creator")).status,404,"owner");}],
  ["visitor denied after valid approval, no object path/URL",()=>{const f=fixture();check(f.approve().status,200,"approve");const r=f.req("view");check(r.status,404,"guest");check(JSON.stringify(r).includes("private-synthetic-asset"),false,"path leak");}],
  ["approved viewer with adult verification and entitlement can access synthetic content, no-store",()=>{const f=fixture();check(f.approve().status,200,"approve");const r=f.req("view",actor("viewer"));check(r.status,200,"authorized");check(r.body.content,"Synthetic test article, no media.","content");check(r.headers["Cache-Control"],"private, no-store","no cache");}],
  ["ordinary authenticated user without entitlement denied",()=>{const f=fixture();f.approve();check(f.req("view",actor("another")).status,404,"other");}],
  ["forged request actor, age and entitlement ignored",()=>{const f=fixture();f.approve();check(f.req("view",null,{actor:actor("viewer"),age:35,entitlement:true}).status,404,"body actor");check(f.req("view",actor("another"),{entitlement:true}).status,404,"forged entitlement");}],
  ["self-declared or expired viewer age denied",()=>{const f=fixture();f.approve();f.db.identities.delete("viewer");check(f.req("view",actor("viewer"),{adult_declared:true}).status,404,"declaration");}],
  ["unverified creator cannot be approved",()=>{const f=fixture();f.db.identities.delete("creator");check(f.approve().status,409,"creator");}],
  ["participant without identity evidence blocks approval",()=>{const f=fixture();f.db.identities.delete("second");check(f.approve().status,409,"second");}],
  ["minor participant blocks approval",()=>{const f=fixture();f.db.identities.get("second").birthDate="2012-01-01";check(f.approve().status,409,"underage");}],
  ["document, live face and match are all required",()=>{for(const field of ["ageDocumentVerified","faceMatched","livenessPassed"]){const f=fixture();f.db.identities.get("second")[field]=false;check(f.approve().status,409,field);}}],
  ["consent missing, stale or digest mismatch blocks approval",()=>{for(const mode of ["missing","stale","wrong digest"]){const f=fixture(),key=itemId+":1:second";if(mode==="missing")f.db.consents.delete(key);else if(mode==="stale")f.db.consents.get(key).contentVersion=0;else f.db.consents.get(key).assetDigest="different";check(f.approve().status,409,mode);}}],
  ["all depicted people must be manually reconciled",()=>{const f=fixture();check(f.approve(staff,{allPersonsMatched:false,version:1,assetDigest:f.item.assetDigest}).status,409,"not reconciled");}],
  ["empty or duplicate manifest is rejected",()=>{for(const ids of [[],["creator","creator"]]){const f=fixture();f.item.participantIds=ids;check(f.approve().status,409,"manifest");}}],
  ["creator and participant cannot approve their own content",()=>{const f=fixture();for(const id of ["creator","second"])check(f.approve({...staff,id}).status,404,"conflict");}],
  ["review without MFA or nonmoderator denied, forged reviewer role ignored",()=>{const f=fixture();check(f.approve({...staff,aal:"aal1"}).status,404,"MFA");check(f.approve(actor("another"),{staffRole:"moderator",allPersonsMatched:true,version:1,assetDigest:f.item.assetDigest}).status,404,"forged role");}],
  ["consent revocation immediately denies owner and viewer; audit retained",()=>{const f=fixture();f.approve();check(f.req("withdraw_consent",actor("second")).status,200,"withdraw");check(f.req("view",actor("viewer")).status,404,"viewer");check(f.req("view",actor("creator")).status,404,"owner");check(f.db.audit.at(-1).action,"consent_revoked_and_content_withdrawn","audit");check(f.approve().status,404,"reapprove forbidden");}],
  ["unauthorized consent withdrawal denied",()=>{const f=fixture();f.approve();check(f.req("withdraw_consent",actor("another"),{personId:"second"}).status,404,"other");check(f.req("view",actor("viewer")).status,200,"still available");}],
  ["high-risk anonymous report quarantines media and hides existence",()=>{const f=fixture();f.approve();const r=f.req("report",null,{category:"nonconsensual"});const absent=f.req("report",null,{category:"nonconsensual"},"missing");check(r.status,202,"report");check(JSON.stringify(r),JSON.stringify(absent),"generic response");check(f.req("view",actor("viewer")).status,404,"quarantine");check(f.db.audit.at(-1).action,"quarantined_by_safety_report","audit");}],
  ["ordinary report is auditable without automatic publication change",()=>{const f=fixture();f.approve();check(f.req("report",actor("another"),{category:"other"}).status,202,"report");check(f.db.audit.at(-1).action,"report_received","audit");check(f.item.status,"approved","status");}],
  ["owner withdrawal immediately disables access, repeat idempotent",()=>{const f=fixture();f.approve();check(f.req("withdraw_content",actor("another")).status,404,"outsider");check(f.req("withdraw_content",actor("creator")).status,200,"owner");const n=f.db.audit.length;check(f.req("withdraw_content",actor("creator")).status,200,"repeat");check(f.db.audit.length,n,"one audit");check(f.req("view",actor("viewer")).status,404,"no access");}],
  ["moderator withdrawal succeeds with MFA; no MFA denied",()=>{const f=fixture();f.approve();check(f.req("withdraw_content",{...staff,aal:"aal1"}).status,404,"MFA");check(f.req("withdraw_content",staff).status,200,"withdraw");check(f.req("view",actor("viewer")).status,404,"no access");}],
  ["expired verification or revoked identity closes previously approved content",()=>{const f=fixture();f.approve();f.db.identities.get("second").revokedAt=NOW;check(f.req("view",actor("viewer")).status,404,"identity revoked");const g=fixture();g.approve();g.expire();check(g.req("view",actor("viewer")).status,404,"expired");}],
  ["entitlement expiry denies access despite valid identity and review",()=>{const f=fixture();f.approve();f.db.entitlements.get("viewer:"+itemId).expiresAt=NOW;check(f.req("view",actor("viewer")).status,404,"expired grant");}],
  ["changed content version or asset digest is not carried over from approved review",()=>{const f=fixture();f.approve();f.item.version=2;check(f.req("view",actor("viewer")).status,404,"version");const g=fixture();g.approve();g.db.assets.get(g.item.assetRef).digest="different";check(g.req("view",actor("viewer")).status,404,"bytes changed");}],
  ["calendar age cutoff valid and malformed dates fail closed",()=>{check(isAdult("2008-12-30",NOW),true,"18 today");check(isAdult("2008-12-31",NOW),false,"under 18");check(isAdult("2000-02-30",NOW),false,"invalid date");}],
  ["production evidence and sandbox evidence cannot be mixed",()=>{const f=fixture();f.db.identities.get("second").mode="live";check(f.approve().status,409,"live must not enter lab");}],
];
const output=[];
for (const [name,test] of cases) {try{test();output.push({name,passed:true});}catch(error){output.push({name,passed:false,error:error.message});}}
if (output.some(t=>!t.passed)) throw new Error(JSON.stringify(output));
console.log(JSON.stringify({passed: output.length,total:cases.length,cases:output},null,2));
