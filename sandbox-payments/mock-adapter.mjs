// Deterministic in-memory adapter. No network access or payment instruments.
import { createHmac, timingSafeEqual } from "node:crypto";

const COPY = x=>structuredClone(x);
const fail=code=>{throw Object.assign(new Error(code),{code});};
const assert=(ok,code)=>{if(!ok)fail(code);};
function hmac(key, timestamp, rawBody) {
  return createHmac("sha256",key).update(String(timestamp)+"."+rawBody,"utf8").digest("hex");
}
export function signMockWebhook(event, signingKey, now=Date.now()) {
  const timestamp=String(Math.floor(now/1000));
  const rawBody=JSON.stringify(event);
  return {rawBody,headers:{"x-mock-timestamp":timestamp,
    "x-mock-signature":hmac(signingKey,timestamp,rawBody)}};
}
export function createMockAdapter({id, signingKey, currencies, methods, recurring=false,
  payout=false, finalNoCharge=true, uncertainCheckout=false, uncertainPayout=false,
  beforeCheckoutResponse=async()=>{}}) {
  assert(/^mock-[a-z-]+$/.test(id) && typeof signingKey==="string" && signingKey.length>=24,"MOCK_CONFIG_INVALID");
  const sessionsByKey=new Map(),sessionsByAttempt=new Map(),payouts=new Map();
  const calls={checkout:0,payout:0};
  const adapter={id,sandbox:true,capabilities:{currencies:[...currencies],methods:[...methods],
    recurring,payout,finalNoCharge},calls,
    async createCheckout(input){
      calls.checkout++;
      assert(adapter.capabilities.currencies.includes(input.currency) && adapter.capabilities.methods.includes(input.method)
        && (input.billing!=="recurring"||recurring),"MOCK_CAPABILITY_MISMATCH");
      let session=sessionsByKey.get(input.idempotencyKey);
      if(session) {
        assert(JSON.stringify(session.input)===JSON.stringify(input),"MOCK_IDEMPOTENCY_COLLISION");
      } else {
        session={input:COPY(input),sessionRef:id+"-"+input.attemptId};
        sessionsByKey.set(input.idempotencyKey,session);sessionsByAttempt.set(input.attemptId,session);
      }
      await beforeCheckoutResponse(COPY(session));
      // Simulates provider possibly accepting request before a timeout.
      if(uncertainCheckout)fail("MOCK_TIMEOUT_AFTER_SESSION_CREATE");
      return {sessionRef:session.sessionRef};
    },
    sessionFor(attemptId){return COPY(sessionsByAttempt.get(attemptId));},
    async createPayout(input) {
      assert(payout,"MOCK_PAYOUT_UNSUPPORTED");calls.payout++;
      const old=payouts.get(input.idempotencyKey);
      if(old)assert(JSON.stringify(old.input)===JSON.stringify(input),"MOCK_PAYOUT_IDEMPOTENCY_COLLISION");
      else payouts.set(input.idempotencyKey,{input:COPY(input),payoutRef:id+"-payout-"+input.orderId});
      if(uncertainPayout)fail("MOCK_PAYOUT_TIMEOUT");
      return {status:"paid",payoutRef:payouts.get(input.idempotencyKey).payoutRef};
    },
    async verifyWebhook({rawBody,headers,now}) {
      assert(typeof headers?.["x-mock-timestamp"]==="string" && /^\d{1,12}$/.test(headers["x-mock-timestamp"]),
        "WEBHOOK_TIMESTAMP_REQUIRED");
      const timestamp=headers["x-mock-timestamp"];
      assert(Math.abs(Math.floor(now/1000)-Number(timestamp))<=300,"WEBHOOK_TIMESTAMP_STALE");
      const supplied=headers?.["x-mock-signature"];
      assert(typeof supplied==="string" && /^[a-f0-9]{64}$/.test(supplied),"WEBHOOK_SIGNATURE_INVALID");
      const expected=hmac(signingKey,timestamp,rawBody);
      assert(timingSafeEqual(Buffer.from(supplied,"hex"),Buffer.from(expected,"hex")),"WEBHOOK_SIGNATURE_INVALID");
      try {return JSON.parse(rawBody);} catch {fail("INVALID_EVENT_JSON");}
    },
    actualEvent(attemptId, type, overrides={}) {
      const session=sessionsByAttempt.get(attemptId);assert(session,"MOCK_SESSION_NOT_FOUND");
      const {input,sessionRef}=session;
      return {eventId:"event-"+type+"-"+attemptId, type, orderId:input.orderId,attemptId,
        amountMinor:input.amountMinor,currency:input.currency,sessionRef,
        feeCurrency:input.currency,reserveCurrency:input.currency,settlementCurrency:input.currency,
        chargeRef:id+"-charge-"+attemptId,...overrides};
    }
  };
  return adapter;
}
