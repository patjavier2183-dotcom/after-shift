import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import {CONSENT_VERSION,createCrypto,makeSyntheticStore,createWaitlistLab} from "./waitlist-lab.mjs";
const NOW=Date.UTC(2026,11,31,12);
const STAFF={authenticated:true,staffRole:"marketing_aggregate",aal:"aal2"};
const claim=(id)=>({authenticated:true,waitlistId:id});
function fixture(){
 const db=makeSyntheticStore(),crypt=createCrypto(randomBytes(32),randomBytes(32));
 let now=NOW;
 const dispatch=createWaitlistLab(db,crypt,()=>now);
 const req=(operation,body={},actor=null)=>dispatch({operation,body},actor);
 const signup=(email,extra={})=>req("signup",{email,adultIntent:true,consent:true,consentVersion:CONSENT_VERSION,...extra});
 const row=(email)=>db.rows.get(db.emailIndex.get(crypt.lookup(email.toLowerCase().trim())));
 const confirm=(email)=>req("confirm",{token:db.outbox.get(row(email).id).token});
 const referral=(email)=>req("my_referral",{},claim(row(email).id)).body.referralCode;
 return {db,crypt,req,signup,row,confirm,referral,expire:()=>{now+=86400001;}};
}
const cases=[
 ["denies missing adult-only declaration and consent, no records",()=>{const f=fixture();
   for(const extra of [{adultIntent:undefined},{adultIntent:false},{adultIntent:"true"},{consent:undefined},{consent:false},{consent:"true"},{consentVersion:"old"}])
     assert.equal(f.signup("alice@example.test",extra).status,400);
   assert.equal(f.db.rows.size,0);assert.equal(f.db.outbox.size,0);}],
 ["refuses real addresses, only synthetic @example.test",()=>{const f=fixture();
   for(const email of ["person@example.com","name@gmail.com","x@other.test","a@example.test.evil.com","not-an-email"])assert.equal(f.signup(email).status,400);
   assert.equal(f.db.rows.size,0);}],
 ["one signup, one confirmation token, no response identity",()=>{const f=fixture();
   const r=f.signup(" Alice@Example.Test ");assert.equal(r.status,202);assert.equal(f.db.rows.size,1);assert.equal(f.db.outbox.size,1);
   const serialized=JSON.stringify(r);assert(!serialized.includes("alice"));assert(!serialized.includes(f.row("alice@example.test").id));assert(!serialized.includes(f.db.outbox.values().next().value.token));
   assert(!JSON.stringify(f.row("alice@example.test")).includes("alice@example.test"));assert.equal(f.row("alice@example.test").adultIntent,true);
   assert.match(f.row("alice@example.test").sealedEmail,/^[a-f0-9]{24}\.[a-f0-9]{32}\.[a-f0-9]+$/);}],
 ["duplicate normalized emails idempotent, no extra token or mail",()=>{const f=fixture();
   const a=f.signup("alice@example.test");const token=f.db.outbox.values().next().value.token;
   const b=f.signup(" ALICE@EXAMPLE.TEST ");assert.deepEqual(a,b);assert.equal(f.db.rows.size,1);assert.equal(f.db.outbox.size,1);assert.equal(f.db.outbox.values().next().value.token,token);}],
 ["lookup uses keyed fingerprint and encrypted email non-deterministic",()=>{const a=fixture(),b=fixture();const email="alice@example.test";
   a.signup(email);b.signup(email);assert.notEqual(a.row(email).lookup,b.row(email).lookup);
   assert.notEqual(a.crypt.seal(email),a.crypt.seal(email));assert(!a.row(email).lookup.includes(email));}],
 ["unconfirmed address cannot issue referral code or count conversion",()=>{const f=fixture();f.signup("alice@example.test");
   assert.equal(f.req("my_referral",{},claim(f.row("alice@example.test").id)).status,404);
   assert.equal(f.req("metrics",{},STAFF).body.confirmed,0);}],
 ["confirmation token consumed once, expired or fake tokens denied",()=>{const f=fixture();f.signup("alice@example.test");
   const token=f.db.outbox.values().next().value.token;assert.equal(f.req("confirm",{token:"f".repeat(64)}).status,400);
   assert.equal(f.confirm("alice@example.test").status,200);assert.equal(f.req("confirm",{token}).status,400);assert.equal(f.db.outbox.size,0);assert.equal(f.db.tokenIndex.size,0);
   const g=fixture();g.signup("alice@example.test");g.expire();assert.equal(g.confirm("alice@example.test").status,400);}],
 ["confirmed referrer codes cryptographically opaque and distinct",()=>{const f=fixture();
   for(const name of ["alice","bob"]){f.signup(name+"@example.test");f.confirm(name+"@example.test");}
   const a=f.referral("alice@example.test"),b=f.referral("bob@example.test");
   assert.match(a,/^[a-f0-9]{32}$/);assert.match(b,/^[a-f0-9]{32}$/);assert.notEqual(a,b);assert.notEqual(a,f.row("alice@example.test").id);
   assert(!a.includes("alice"));assert.equal(f.req("metrics",{},STAFF).body.confirmed,2);}],
 ["referral code unavailable to visitor, body-forged session ignored",()=>{const f=fixture();
   f.signup("alice@example.test");f.confirm("alice@example.test");const id=f.row("alice@example.test").id;
   assert.equal(f.req("my_referral",{waitlistId:id,actor:claim(id)},null).status,404);assert.equal(f.req("my_referral",{}, {waitlistId:id}).status,404);}],
 ["valid referral attributed only on confirmation",()=>{const f=fixture();
   f.signup("alice@example.test");f.confirm("alice@example.test");
   assert.equal(f.signup("bob@example.test",{referralCode:f.referral("alice@example.test")}).status,202);
   assert.equal(f.req("metrics",{},STAFF).body.confirmedReferral,0);
   f.confirm("bob@example.test");assert.equal(f.req("metrics",{},STAFF).body.confirmedReferral,1);assert.equal(f.req("metrics",{},STAFF).body.confirmedOrganic,1);}],
 ["rejects nonexistent malformed referral and raw identity spoofing",()=>{const f=fixture();
   for(const referralCode of ["f".repeat(32),"alice@example.test","<script>","",42]){
      if(referralCode==="")continue;
      assert.equal(f.signup("bob@example.test",{referralCode}).status,400);
   }
   assert.equal(f.db.rows.size,0);
   assert.equal(f.signup("alice@example.test",{referrerId:"forged-person",source:"referral",confirmed:true,reward:999}).status,202);
   assert.equal(f.row("alice@example.test").source,"organic");assert.equal(f.row("alice@example.test").status,"pending");assert.equal(f.row("alice@example.test").referrerId,null);}],
 ["rejects self-referral",()=>{const f=fixture();f.signup("alice@example.test");f.confirm("alice@example.test");
   assert.equal(f.signup("alice@example.test",{referralCode:f.referral("alice@example.test")}).status,400);assert.equal(f.db.rows.size,1);}],
 ["first attribution immutable even if duplicate changes referral or campaign",()=>{const f=fixture();
   for(const name of ["alice","bob"]){f.signup(name+"@example.test");f.confirm(name+"@example.test");}
   f.signup("new@example.test",{referralCode:f.referral("alice@example.test"),campaign:"launch-instagram"});
   f.signup("new@example.test",{referralCode:f.referral("bob@example.test"),campaign:"launch-facebook"});
   assert.equal(f.row("new@example.test").referrerId,f.row("alice@example.test").id);assert.equal(f.row("new@example.test").campaign,"launch-instagram");
   assert.equal(f.db.rows.size,3);}],
 ["campaign is enumerated; arbitrary identifiers not stored",()=>{const f=fixture();assert.equal(f.signup("alice@example.test",{campaign:"person@example.test"}).status,400);assert.equal(f.db.rows.size,0);}],
 ["opt-out removes contact, disables code and prevents reenrollment by duplicate signup",()=>{const f=fixture();f.signup("alice@example.test");f.confirm("alice@example.test");
   const id=f.row("alice@example.test").id,code=f.referral("alice@example.test");
   assert.equal(f.req("opt_out",{},claim(id)).status,200);assert.equal(f.row("alice@example.test").sealedEmail,null);assert.equal(f.row("alice@example.test").status,"opted_out");
   assert.equal(f.db.referralIndex.has(code),false);assert.equal(f.req("my_referral",{},claim(id)).status,404);
   assert.equal(f.signup("bob@example.test",{referralCode:code}).status,400);
   assert.equal(f.signup("alice@example.test").status,202);assert.equal(f.row("alice@example.test").status,"opted_out");assert.equal(f.db.outbox.size,0);}],
 ["pending opt-out removes token and prevents confirmation",()=>{const f=fixture();f.signup("alice@example.test");const row=f.row("alice@example.test"),token=f.db.outbox.get(row.id).token;
   assert.equal(f.req("opt_out",{},claim(row.id)).status,200);assert.equal(f.req("confirm",{token}).status,400);assert.equal(f.db.tokenIndex.size,0);assert.equal(f.db.outbox.size,0);}],
 ["deletion removes row, lookup, referral and personal reference in attributed rows",()=>{const f=fixture();
   f.signup("alice@example.test");f.confirm("alice@example.test");
   const code=f.referral("alice@example.test"),id=f.row("alice@example.test").id;
   f.signup("bob@example.test",{referralCode:code});f.confirm("bob@example.test");
   assert.equal(f.req("delete",{actor:claim(id)},null).status,404);
   assert.equal(f.req("delete",{},claim(id)).status,200);
   assert.equal(f.row("alice@example.test"),undefined);assert.equal(f.db.rows.has(id),false);assert.equal(f.db.referralIndex.has(code),false);assert.equal(f.row("bob@example.test").referrerId,null);
   assert.equal(f.req("memory",{},claim(id)).status,404);assert.equal(f.req("my_referral",{},claim(id)).status,404);}],
 ["delete pending removes all token/outbox and lookup records",()=>{const f=fixture();f.signup("alice@example.test");const row=f.row("alice@example.test");
   assert.equal(f.req("delete",{},claim(row.id)).status,200);assert.equal(f.db.rows.size,0);assert.equal(f.db.emailIndex.size,0);assert.equal(f.db.tokenIndex.size,0);assert.equal(f.db.outbox.size,0);}],
 ["metrics restricted to MFA aggregate role, no body-forged staff access",()=>{const f=fixture();
   for(const actor of [null,{...STAFF,aal:"aal1"},{...STAFF,staffRole:"member"},{...STAFF,authenticated:false}])
     assert.equal(f.req("metrics",{staffRole:"marketing_aggregate",aal:"aal2"},actor).status,404);}],
 ["metrics show aggregate confirmed counts and suppress small campaigns without PII",()=>{const f=fixture();
   for(let i=0;i<5;i++){const email="demo"+i+"@example.test";f.signup(email,{campaign:"launch-instagram"});f.confirm(email);}
   f.signup("pending@example.test",{campaign:"launch-facebook"});
   const r=f.req("metrics",{},STAFF);assert.equal(r.status,200);assert.equal(r.body.confirmed,5);assert.equal(r.body.pending,1);
   assert.equal(r.body.campaigns["launch-instagram"],5);assert.equal(r.body.campaigns["launch-facebook"],null);
   const serialized=JSON.stringify(r);assert(!serialized.includes("@"));assert(!serialized.includes("email"));assert(!serialized.includes("referralCode"));assert(!serialized.includes("waitlistId"));}],
 ["opt-out and deletion exclude rows from current counts",()=>{const f=fixture();for(const e of ["alice","bob"]){f.signup(e+"@example.test");f.confirm(e+"@example.test");}
   f.req("opt_out",{},claim(f.row("alice@example.test").id));f.req("delete",{},claim(f.row("bob@example.test").id));
   const metrics=f.req("metrics",{},STAFF).body;assert.equal(metrics.confirmed,0);assert.equal(metrics.pending,0);}],
 ["no rewards, money, launch promise, real content or payment endpoints",()=>{const f=fixture();
   f.signup("alice@example.test");f.confirm("alice@example.test");
   assert.deepEqual(Object.keys(f.req("my_referral",{},claim(f.row("alice@example.test").id)).body),["referralCode"]);
   for(const op of ["pay","reward","payout","restricted_content"])assert.equal(f.req(op,{},claim(f.row("alice@example.test").id)).status,404);}],
 ["cryptographic adapters reject short or shared keys",()=>{assert.throws(()=>createCrypto(Buffer.alloc(1),randomBytes(32)));const k=randomBytes(32);assert.throws(()=>createCrypto(k,k));}],
];
const results=[];
for(const [name,run] of cases){try{run();results.push({name,passed:true});}catch(e){results.push({name,passed:false,error:e.message});}}
console.log(JSON.stringify({passed:results.filter(r=>r.passed).length,total:results.length,results},null,2));
if(results.some(r=>!r.passed))process.exitCode=1;
