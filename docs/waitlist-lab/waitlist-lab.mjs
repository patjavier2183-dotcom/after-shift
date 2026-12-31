/* Five30 pre-launch waitlist/referral LAB. Not connected to Five30, Didit or email.
 * Synthetic addresses ending @example.test only. No HTTP server, DB, payment or deployment.
 * The request actor must come from a verified server session, never the request body.
 */
import { randomBytes, createHmac, createCipheriv } from "node:crypto";
const CONSENT_VERSION="waitlist-lab-v1";
const TOKEN_TTL_MS=24*60*60*1000;
const CAMPAIGNS=new Set(["launch-instagram","launch-facebook","launch-organic"]);
const CODE=/^[a-f0-9]{32}$/;
const TOKEN=/^[a-f0-9]{64}$/;
const GENERIC={message:"If eligible, confirmation will be available in the simulated outbox."};

function createCrypto(lookupKey, encryptionKey){
  if(!Buffer.isBuffer(lookupKey)||lookupKey.length<32||!Buffer.isBuffer(encryptionKey)||encryptionKey.length!==32||
      lookupKey.equals(encryptionKey)) throw new Error("Distinct server-side keys required");
  const hmac=(scope,value)=>createHmac("sha256",lookupKey).update(scope+"\0"+value).digest("hex");
  return Object.freeze({
    lookup:email=>hmac("waitlist-email",email),
    tokenHash:token=>hmac("waitlist-token",token),
    id:()=>randomBytes(16).toString("hex"),
    code:()=>randomBytes(16).toString("hex"),
    token:()=>randomBytes(32).toString("hex"),
    seal:email=>{
      const nonce=randomBytes(12);
      const cipher=createCipheriv("aes-256-gcm",encryptionKey,nonce);
      const encrypted=Buffer.concat([cipher.update(email,"utf8"),cipher.final()]);
      return [nonce,cipher.getAuthTag(),encrypted].map(v=>v.toString("hex")).join(".");
    }
  });
}
function makeSyntheticStore(){
  return {rows:new Map(),emailIndex:new Map(),tokenIndex:new Map(),referralIndex:new Map(),outbox:new Map()};
}
function normalizeEmail(value){
  if(typeof value!=="string") return null;
  const email=value.trim().toLowerCase();
  // Strict synthetic-only boundary: never accept an actual email domain in this lab.
  return /^[a-z0-9][a-z0-9._+-]{0,63}@example\.test$/.test(email) ? email : null;
}
function response(status,body){
  return {status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"},body};
}
const denied=()=>response(404,{error:"Not found"});
function createWaitlistLab(db,crypt,clock=()=>Date.now()){
  function currentRow(actor){
    return actor?.authenticated===true&&typeof actor.waitlistId==="string" ? db.rows.get(actor.waitlistId):undefined;
  }
  function unique(generate,index,pattern){
    for(let n=0;n<8;n++){
      const value=generate();
      if(typeof value==="string"&&pattern.test(value)&&!index.has(value))return value;
    }
    throw new Error("Unable to generate unique opaque value");
  }
  function dropToken(row){
    if(row.tokenHash) db.tokenIndex.delete(row.tokenHash);
    db.outbox.delete(row.id);
    row.tokenHash=null;row.tokenExpiresAt=null;
  }
  function dropReferral(row){
    if(row.referralCode)db.referralIndex.delete(row.referralCode);
    row.referralCode=null;
    for(const target of db.rows.values())if(target.referrerId===row.id)target.referrerId=null;
  }
  function erase(row){
    dropToken(row);dropReferral(row);
    db.emailIndex.delete(row.lookup);db.rows.delete(row.id);
  }
  return function dispatch(request,actor=null){
    const now=clock(),body=request.body||{};
    switch(request.operation){
      case "signup":{
        if(body.adultIntent!==true||body.consent!==true||body.consentVersion!==CONSENT_VERSION)
          return response(400,{error:"Adult-only intent and explicit current consent required"});
        const email=normalizeEmail(body.email);
        if(!email)return response(400,{error:"Synthetic test email required"});
        const lookup=crypt.lookup(email);
        const campaign=body.campaign==null?"launch-organic":body.campaign;
        if(!CAMPAIGNS.has(campaign))return response(400,{error:"Invalid campaign"});
        let referrer=null;
        if(body.referralCode!=null&&body.referralCode!==""){
          if(typeof body.referralCode!=="string"||!CODE.test(body.referralCode))
            return response(400,{error:"Invalid referral"});
          referrer=db.rows.get(db.referralIndex.get(body.referralCode));
          if(!referrer||referrer.status!=="confirmed"||referrer.referralCode!==body.referralCode||referrer.lookup===lookup)
            return response(400,{error:"Invalid referral"});
        }
        const existing=db.rows.get(db.emailIndex.get(lookup));
        if(existing){
          // Do not send extra mail, replace the original attribution, reveal account
          // existence or resurrect an opt-out. New signups are idempotent.
          return response(202,GENERIC);
        }
        const id=unique(crypt.id,db.rows,CODE);
        let token, tokenHash;
        for(let attempt=0;attempt<8;attempt++){
          token=crypt.token();tokenHash=TOKEN.test(token)?crypt.tokenHash(token):null;
          if(tokenHash&&!db.tokenIndex.has(tokenHash))break;
          token=null;
        }
        if(!token)throw new Error("Unable to generate unique confirmation token");
        const row={id,lookup,sealedEmail:crypt.seal(email),status:"pending",
          adultIntent:true,consentVersion:CONSENT_VERSION,consentAt:now,
          tokenHash,tokenExpiresAt:now+TOKEN_TTL_MS,confirmedAt:null,
          referralCode:null,referrerId:referrer?.id??null,
          source:referrer?"referral":"organic",campaign};
        // All writes must run inside a serializable DB transaction in production.
        db.rows.set(id,row);db.emailIndex.set(lookup,id);
        db.tokenIndex.set(tokenHash,id);
        // Synthetic outbox; no SMTP/API or real message is sent.
        db.outbox.set(id,{id,token,expiresAt:row.tokenExpiresAt});
        return response(202,GENERIC);
      }
      case "confirm":{
        if(typeof body.token!=="string"||!TOKEN.test(body.token))return response(400,{error:"Invalid or expired confirmation"});
        const hash=crypt.tokenHash(body.token),row=db.rows.get(db.tokenIndex.get(hash));
        if(!row||row.status!=="pending"||row.tokenHash!==hash||row.tokenExpiresAt<=now)
          return response(400,{error:"Invalid or expired confirmation"});
        const code=unique(crypt.code,db.referralIndex,CODE);
        dropToken(row);row.status="confirmed";row.confirmedAt=now;row.referralCode=code;
        db.referralIndex.set(code,row.id);
        // No session, email, ID or token returned. Server session adapter not implemented.
        return response(200,{status:"confirmed"});
      }
      case "my_referral":{
        const row=currentRow(actor);
        if(!row||row.status!=="confirmed")return denied();
        // Nonidentifying opaque code only, no referred persons, no rewards.
        return response(200,{referralCode:row.referralCode});
      }
      case "opt_out":{
        const row=currentRow(actor);
        if(!row)return denied();
        if(row.status!=="opted_out"){
          dropToken(row);dropReferral(row);
          row.status="opted_out";row.optedOutAt=now;
          // Keep keyed suppression value only; no contactable encrypted address.
          row.sealedEmail=null;row.referrerId=null;row.source=null;row.campaign=null;
        }
        return response(200,{status:"opted_out"});
      }
      case "delete":{
        const row=currentRow(actor);
        if(!row)return denied();
        erase(row);
        return response(200,{status:"deleted"});
      }
      case "metrics":{
        if(actor?.authenticated!==true||actor.staffRole!=="marketing_aggregate"||actor.aal!=="aal2")
          return denied();
        const rows=[...db.rows.values()].filter(r=>r.status!=="opted_out");
        const confirmed=rows.filter(r=>r.status==="confirmed");
        // Conversions are confirmed waitlist signups, not purchasers, users or revenue.
        // No email, identity, code, attribution ID, individual event or timestamps returned.
        const campaigns={};
        for(const campaign of CAMPAIGNS){
          const n=confirmed.filter(r=>r.campaign===campaign).length;
          campaigns[campaign]=n>=5?n:null; // suppress small segment counts
        }
        return response(200,{pending:rows.length-confirmed.length,confirmed:confirmed.length,
          confirmedOrganic:confirmed.filter(r=>r.source==="organic").length,
          confirmedReferral:confirmed.filter(r=>r.source==="referral").length,campaigns});
      }
      default:return denied();
    }
  };
}
export {CONSENT_VERSION,createCrypto,makeSyntheticStore,createWaitlistLab};
