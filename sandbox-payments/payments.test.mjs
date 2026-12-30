import test from "node:test";
import assert from "node:assert/strict";
import { SandboxPaymentRouter, MemoryStore, splitGross } from "./payment-router.mjs";
import { createMockAdapter, signMockWebhook } from "./mock-adapter.mjs";
import { EMPTY_CANDIDATE, estimateQuote } from "./quote-template.mjs";

// Hard-coded synthetic signing keys for fixture only (no production values).
const CARD_KEY="synthetic-card-fixture-signing-key-2026";
const BANK_KEY="synthetic-bank-fixture-signing-key-2026";
const NOW=Date.UTC(2026,11,30,14,0,0);
const DEFAULT={id:"sim_order",buyerId:"sim_buyer",creatorId:"sim_creator",
  amountMinor:1000000,currency:"CLP",billing:"one_off"};
const setup=(opts={})=>{
  const card=createMockAdapter({id:"mock-card",signingKey:CARD_KEY,currencies:["CLP","USD"],
    methods:["card"],recurring:true,payout:true,...opts.card});
  const bank=createMockAdapter({id:"mock-bank",signingKey:BANK_KEY,currencies:["CLP"],
    methods:["bank_transfer"],recurring:false,payout:false,...opts.bank});
  const store=opts.store??new MemoryStore();
  const router=new SandboxPaymentRouter({store,adapters:[card,bank],now:()=>NOW});
  const create=overrides=>router.createOrder({...DEFAULT,...overrides});
  const checkout=(providerId="mock-card",method="card",orderId=DEFAULT.id,authenticatedBuyerId=DEFAULT.buyerId) =>
    router.checkout({providerId,method,orderId,authenticatedBuyerId});
  const emit=(provider,event,key=provider.id==="mock-card"?CARD_KEY:BANK_KEY,now=NOW)=>{
    const signed=signMockWebhook(event,key,now);
    return router.ingestWebhook({providerId:provider.id,...signed});
  };
  const capture=(provider,attempt,overrides={})=>emit(provider,provider.actualEvent(attempt.id,"capture_succeeded",
    {providerFeeMinor:155000,reserveMinor:100000,...overrides}));
  const settle=(provider,attempt,settlementMinor=745000)=>emit(provider,provider.actualEvent(attempt.id,
    "settlement",{settlementMinor}));
  const inspect=(id=DEFAULT.id)=>router.inspectSandboxOrder(id);
  const payout=()=>router.requestMockPayout({orderId:DEFAULT.id,authenticatedCreatorId:DEFAULT.creatorId});
  return {router,card,bank,create,checkout,emit,capture,settle,inspect,payout};
};
const rejects=(p,code)=>assert.rejects(p,{code});
const sample=async(opts={})=>{
  const f=setup(opts);await f.create();const state=await f.checkout();return {...f,attempt:state.attempt};
};

test("CLP gross split exact: creator 800k, fee 155k, margin 45k and cash 745k",()=>{
  assert.deepEqual(splitGross(1000000,155000,100000),{
    grossMinor:1000000,creatorDueMinor:800000,platformGrossMinor:200000,
    providerFeeMinor:155000,reserveHeldMinor:100000,platformMarginMinor:45000,
    netBeforeReserveMinor:845000,expectedInitialSettlementMinor:745000});
});
test("Generic 2.89% plus IVA example, not a provider quote: integer fee",()=>{
  const fee=34391;assert.equal(splitGross(1000000,fee,0).platformMarginMinor,165609);
});
test("minor-unit rounding exact and nonnegative; invalid fee/reserve rejected",()=>{
  for(let v=1;v<=1000;v++){
    const d=splitGross(v,0,0);assert.equal(d.creatorDueMinor+d.platformGrossMinor,v);
  }
  for(const args of [[0,0,0],[1.1,0,0],[1,2,0],[3,2,2],[1,-1,0],[Infinity,0,0]])
    assert.throws(()=>splitGross(...args));
});
test("only synthetic identifiers and mock adapter IDs are accepted",async()=>{
  const f=setup();await rejects(f.create({buyerId:"real_identity"}),"SYNTHETIC_IDS_REQUIRED");
  assert.throws(()=>new SandboxPaymentRouter({adapters:[{id:"flow",sandbox:true}]}),{code:"ONLY_MOCK_PROVIDERS"});
});
test("checkout provider capabilities: offer CLP methods, not USD bank or recurring bank",async()=>{
  const f=setup();await f.create();
  assert.deepEqual((await f.router.offers(DEFAULT.id,DEFAULT.buyerId)).map(x=>x.providerId),["mock-card","mock-bank"]);
  await rejects(f.checkout("mock-bank","card"),"METHOD_UNSUPPORTED");
  await f.create({id:"sim_usd",currency:"USD"});
  await rejects(f.checkout("mock-bank","bank_transfer","sim_usd"),"CURRENCY_UNSUPPORTED");
  await f.create({id:"sim_rec",billing:"recurring",subscriptionId:"sim_sub",cycleId:"sim_month"});
  assert.deepEqual((await f.router.offers("sim_rec",DEFAULT.buyerId)).map(x=>x.providerId),["mock-card"]);
  await rejects(f.checkout("mock-bank","bank_transfer","sim_rec"),"RECURRING_UNSUPPORTED");
  assert.equal(f.bank.calls.checkout,0);
});
test("all real provider ids are disabled",async()=>{
  const f=setup();await f.create();await rejects(f.checkout("flow"),"PROVIDER_DISABLED");
});
test("unauthenticated or different buyer cannot read/route/checkout",async()=>{
  const f=setup();await f.create();
  await rejects(f.router.getOrder(DEFAULT.id,"sim_intruder"),"FORBIDDEN");
  await rejects(f.router.offers(DEFAULT.id,null),"FORBIDDEN");
  await rejects(f.checkout("mock-card","card",DEFAULT.id,"sim_intruder"),"FORBIDDEN");
  assert.equal(f.card.calls.checkout,0);
});
test("idempotent createOrder and reject altered order amount",async()=>{
  const f=setup();assert.deepEqual(await f.create(),await f.create());
  await rejects(f.create({amountMinor:5}),"ORDER_ID_COLLISION");
});
test("recurring period duplicate and subscription identity collision rejected",async()=>{
  const f=setup();const recurring={billing:"recurring",subscriptionId:"sim_sub",cycleId:"sim_month1"};
  await f.create(recurring);await rejects(f.create({...recurring,id:"sim_next"}),"SUBSCRIPTION_CYCLE_DUPLICATE");
  await rejects(f.create({...recurring,id:"sim_next",cycleId:"sim_month2",creatorId:"sim_other"}),"SUBSCRIPTION_ID_COLLISION");
});
test("checkout open is not payment or payout and client summary hides accounting",async()=>{
  const f=await sample();const status=await f.router.getOrder(DEFAULT.id,DEFAULT.buyerId);
  assert.equal(status.status,"checkout_open");assert.equal(status.accounting,undefined);
  assert.equal((await f.inspect()).accounting,null);await rejects(f.payout(),"PAYMENT_NOT_CONFIRMED");
});
test("concurrent repeated same checkout dispatches exactly once",async()=>{
  const f=setup();await f.create();
  await Promise.all(Array.from({length:15},()=>f.checkout()));
  assert.equal(f.card.calls.checkout,1);assert.equal((await f.inspect()).status,"checkout_open");
});
test("competing providers for one order cannot both dispatch",async()=>{
  const f=setup();await f.create();
  const results=await Promise.allSettled([f.checkout(),f.checkout("mock-bank","bank_transfer")]);
  assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(f.card.calls.checkout+f.bank.calls.checkout,1);
  assert.equal(results.find(x=>x.status==="rejected").reason.code,"ORDER_PROVIDER_LOCKED");
});
test("unknown provider outcome blocks retry on that provider AND fallback",async()=>{
  const f=await sample({card:{uncertainCheckout:true}});
  assert.equal((await f.inspect()).status,"uncertain");
  await f.checkout();await rejects(f.checkout("mock-bank","bank_transfer"),"ORDER_PROVIDER_LOCKED");
  assert.equal(f.card.calls.checkout,1);assert.equal(f.bank.calls.checkout,0);
  assert.deepEqual(await f.router.offers(DEFAULT.id,DEFAULT.buyerId),[]);
});
test("unknown checkout may resolve through authentic webhook, never client redirect",async()=>{
  const f=await sample({card:{uncertainCheckout:true}});
  assert.equal((await f.inspect()).status,"uncertain");assert.equal((await f.capture(f.card,f.attempt)).status,"paid");
  assert.equal((await f.inspect()).accounting.creatorDueMinor,800000);
});
test("signature tamper, wrong secret and stale replay fail before ledger",async()=>{
  const f=await sample();const event=f.card.actualEvent(f.attempt.id,"capture_succeeded",
    {providerFeeMinor:1,reserveMinor:0});
  const signed=signMockWebhook(event,CARD_KEY,NOW);
  await rejects(f.router.ingestWebhook({providerId:f.card.id,...signed,rawBody:signed.rawBody+" "}),"WEBHOOK_SIGNATURE_INVALID");
  await rejects(f.emit(f.card,event,BANK_KEY),"WEBHOOK_SIGNATURE_INVALID");
  await rejects(f.emit(f.card,event,CARD_KEY,NOW-301000),"WEBHOOK_TIMESTAMP_STALE");
  assert.equal((await f.inspect()).accounting,null);
});
test("authentic but amount/currency/provider/order/session mismatch does not unlock",async()=>{
  const f=await sample(); 
  await rejects(f.capture(f.card,f.attempt,{amountMinor:2}),"EVENT_AMOUNT_MISMATCH");
  await rejects(f.capture(f.card,f.attempt,{currency:"USD"}),"EVENT_AMOUNT_MISMATCH");
  await rejects(f.capture(f.card,f.attempt,{sessionRef:"wrong"}),"EVENT_SESSION_MISMATCH");
  await f.create({id:"sim_other"});
  await rejects(f.capture(f.card,f.attempt,{orderId:"sim_other"}),"EVENT_REFERENCE_MISMATCH");
  await rejects(f.emit(f.bank,f.card.actualEvent(f.attempt.id,"capture_succeeded",{providerFeeMinor:1,reserveMinor:0})),"EVENT_REFERENCE_MISMATCH");
  assert.equal((await f.inspect()).accounting,null);
});
test("valid checkout captured once; exact replay and new event ID for same charge are idempotent",async()=>{
  const f=await sample();const event=f.card.actualEvent(f.attempt.id,"capture_succeeded",
    {providerFeeMinor:155000,reserveMinor:100000});
  const responses=await Promise.all([f.emit(f.card,event),f.emit(f.card,event)]);
  assert.deepEqual(responses.map(x=>x.status).sort(),["duplicate","paid"]);
  assert.equal((await f.emit(f.card,{...event,eventId:"different-event"})).status,"already_paid");
  const ledger=(await f.inspect()).accounting;
  assert.equal(ledger.creatorDueMinor,800000);assert.equal(ledger.availableMinor,0);
});
test("same event ID with different valid signed payload rejected atomically",async()=>{
  const f=await sample();await f.capture(f.card,f.attempt);
  await rejects(f.capture(f.card,f.attempt,{providerFeeMinor:10}),"EVENT_ID_COLLISION");
  assert.equal((await f.inspect()).accounting.providerFeeMinor,155000);
});
test("final no-charge cannot be inferred from terminal=false or unsupported finality",async()=>{
  const f=await sample({card:{finalNoCharge:false}});
  await rejects(f.emit(f.card,f.card.actualEvent(f.attempt.id,"no_charge_final",{terminal:true})),"NO_FINALITY");
  await rejects(f.checkout("mock-bank","bank_transfer"),"ORDER_PROVIDER_LOCKED");
});
test("signed definitive no-charge permits alternate payment rail for one-off",async()=>{
  const f=await sample();
  await rejects(f.emit(f.card,f.card.actualEvent(f.attempt.id,"no_charge_final",{terminal:false})),"NO_FINALITY");
  assert.equal((await f.emit(f.card,f.card.actualEvent(f.attempt.id,"no_charge_final",{terminal:true}))).status,"no_charge_final");
  const alt=await f.checkout("mock-bank","bank_transfer");
  assert.equal(alt.attempt.providerId,"mock-bank");assert.equal((await f.capture(f.bank,alt.attempt,{providerFeeMinor:10000,reserveMinor:0})).status,"paid");
  await rejects(f.checkout("mock-card","card"),"ORDER_PROVIDER_LOCKED");
});
test("recurring cycles remain pinned to original provider after no-charge",async()=>{
  const f=setup();const recurring={billing:"recurring",subscriptionId:"sim_sub",cycleId:"sim_month1"};
  await f.create(recurring);const original=await f.checkout();
  await f.emit(f.card,f.card.actualEvent(original.attempt.id,"no_charge_final",{terminal:true}));
  // Bank doesn't support recurring even before binding; another recurring mock would be filtered by binding.
  assert.deepEqual((await f.router.offers(DEFAULT.id,DEFAULT.buyerId)).map(x=>x.providerId),["mock-card"]);
  await f.create({...recurring,id:"sim_rec2",cycleId:"sim_month2"});
  assert.deepEqual((await f.router.offers("sim_rec2",DEFAULT.buyerId)).map(x=>x.providerId),["mock-card"]);
});
test("late success contradicting finality quarantines order and blocks payout, not a second ledger",async()=>{
  const f=await sample();
  await f.emit(f.card,f.card.actualEvent(f.attempt.id,"no_charge_final",{terminal:true}));
  const alt=await f.checkout("mock-bank","bank_transfer");
  await f.capture(f.bank,alt.attempt,{providerFeeMinor:10000,reserveMinor:0});
  assert.equal((await f.capture(f.card,f.attempt)).status,"review");
  const state=await f.inspect();
  assert.equal(state.status,"paid");assert.equal(state.reviewRequired,true);
  assert.equal(state.accounting.providerFeeMinor,10000);
  await rejects(f.payout(),"PAYMENT_NOT_CONFIRMED");
});
test("provider charge reference cannot be reused to fund another order",async()=>{
  const f=await sample();await f.capture(f.card,f.attempt);await f.create({id:"sim_other"});
  const next=await f.checkout("mock-card","card","sim_other");
  const oldCharge=f.card.actualEvent(f.attempt.id,"capture_succeeded").chargeRef;
  assert.equal((await f.capture(f.card,next.attempt,{chargeRef:oldCharge})).status,"review");
  assert.equal((await f.inspect("sim_other")).accounting,null);
});
test("out-of-order settlement is not consumed and can be retried after capture",async()=>{
  const f=await sample();await rejects(f.settle(f.card,f.attempt),"PAYMENT_NOT_CONFIRMED");
  await f.capture(f.card,f.attempt);assert.equal((await f.settle(f.card,f.attempt)).status,"settled");
});
test("settlement amount checked; duplicate settlement never increases available funds",async()=>{
  const f=await sample();await f.capture(f.card,f.attempt);
  await rejects(f.settle(f.card,f.attempt,999999),"SETTLEMENT_AMOUNT_MISMATCH");
  await f.settle(f.card,f.attempt);
  assert.equal((await f.emit(f.card,f.card.actualEvent(f.attempt.id,"settlement",
    {eventId:"settlement-second",settlementMinor:745000}))).status,"already_settled");
  assert.equal((await f.inspect()).accounting.availableMinor,745000);
});
test("reserve isn't a permanent charge, release deduplicated and never beyond original reserve",async()=>{
  const f=await sample();await f.capture(f.card,f.attempt);await f.settle(f.card,f.attempt);
  await rejects(f.payout(),"PAYOUT_FUNDS_UNAVAILABLE");
  const release=f.card.actualEvent(f.attempt.id,"reserve_release",{releaseRef:"release-1",releaseMinor:100000});
  assert.equal((await f.emit(f.card,release)).status,"reserve_released");
  assert.equal((await f.emit(f.card,release)).status,"duplicate");
  assert.equal((await f.emit(f.card,{...release,eventId:"release-repeated"})).status,"already_released");
  await rejects(f.emit(f.card,{...release,eventId:"release-new",releaseRef:"release-2",releaseMinor:1}),"RESERVE_EXCEEDED");
  const ledger=(await f.inspect()).accounting;assert.equal(ledger.reserveHeldMinor,0);
  assert.equal(ledger.platformMarginMinor,45000);assert.equal(ledger.availableMinor,845000);
  assert.equal((await f.capture(f.card,f.attempt,{eventId:"late-duplicate-capture"})).status,"already_paid");
});
test("mock payout exact 80% after settled and freed funds; duplicate payout dispatches only once",async()=>{
  const f=await sample();await f.capture(f.card,f.attempt);await f.settle(f.card,f.attempt);
  await f.emit(f.card,f.card.actualEvent(f.attempt.id,"reserve_release",{releaseRef:"r1",releaseMinor:100000}));
  await Promise.all(Array.from({length:6},()=>f.payout()));
  const paid=await f.payout();assert.equal(paid.status,"paid");assert.equal(paid.amountMinor,800000);
  const state=await f.inspect();assert.equal(state.accounting.creatorPaidMinor,800000);
  assert.equal(state.accounting.availableMinor,45000);assert.equal(f.card.calls.payout,1);
});
test("uncertain mock payout retains reservation and never dispatches again",async()=>{
  const f=await sample({card:{uncertainPayout:true}});await f.capture(f.card,f.attempt,{reserveMinor:0,providerFeeMinor:35000});
  await f.settle(f.card,f.attempt,965000);await f.payout();assert.equal((await f.payout()).status,"uncertain");
  const state=await f.inspect();assert.equal(state.accounting.availableMinor,165000);
  assert.equal(state.accounting.creatorPaidMinor,0);assert.equal(f.card.calls.payout,1);
});
test("payout cannot be requested by another user or on unsupported provider",async()=>{
  const f=setup();await f.create();const st=await f.checkout("mock-bank","bank_transfer");
  await f.capture(f.bank,st.attempt,{reserveMinor:0,providerFeeMinor:10000});
  await f.settle(f.bank,st.attempt,990000);
  await rejects(f.router.requestMockPayout({orderId:DEFAULT.id,authenticatedCreatorId:"sim_intruder"}),"FORBIDDEN");
  await rejects(f.payout(),"PAYOUT_UNSUPPORTED");assert.equal(f.bank.calls.payout,0);
});
test("webhook before createCheckout response preserves paid state",async()=>{
  let f;
  f=setup({card:{beforeCheckoutResponse:async(session)=>{
    const event=f.card.actualEvent(session.input.attemptId,"capture_succeeded",{providerFeeMinor:10000,reserveMinor:0});
    assert.equal((await f.emit(f.card,event)).status,"paid");
  }}});
  await f.create();const state=await f.checkout();
  assert.equal(state.status,"paid");assert.equal((await f.inspect()).accounting.providerFeeMinor,10000);
});
test("a paid order with altered terms or second charge is flagged, no extra creator liability",async()=>{
  const f=await sample();await f.capture(f.card,f.attempt);
  const changed=await f.capture(f.card,f.attempt,{eventId:"new-capture",providerFeeMinor:35000});
  assert.equal(changed.status,"review");assert.equal((await f.inspect()).accounting.creatorDueMinor,800000);
});
test("new router instance retaining shared store preserves event/order idempotency in-process",async()=>{
  const store=new MemoryStore();const a=setup({store});await a.create();const first=await a.checkout();
  const event=a.card.actualEvent(first.attempt.id,"capture_succeeded",{providerFeeMinor:155000,reserveMinor:100000});
  await a.emit(a.card,event);
  const b=setup({store});
  assert.equal((await b.checkout()).status,"paid");assert.equal(b.card.calls.checkout,0);
  assert.equal((await b.emit(b.card,event)).status,"duplicate");
});

test("unapproved quote template stays disabled; unknown fee can't silently become zero",()=>{
  assert.equal(EMPTY_CANDIDATE.liveEnabled,false);assert.equal(EMPTY_CANDIDATE.approvalStatus,"unapproved");
  assert.throws(()=>estimateQuote(1000000,EMPTY_CANDIDATE),{code:"QUOTE_DETAILS_REQUIRED"});
});
test("generic written quote estimate accounts fee tax and different annual currency separately",()=>{
  const result=estimateQuote(1000000,{...EMPTY_CANDIDATE,processingBps:289,feeTaxBps:1900,
    fixedFeeMinor:0,reserveBasis:"gross",reserveBps:0,annualFeeMinor:50000,annualFeeCurrency:"EUR",
    saleCurrency:"CLP",feeCurrency:"CLP",reserveCurrency:"CLP",settlementCurrency:"CLP"});
  assert.equal(result.feeMinor,34391);assert.equal(result.platformMarginMinor,165609);
  assert.equal(result.annualFeeMinor,50000);assert.equal(result.annualFeeCurrency,"EUR");
  assert.equal(result.liveEnabled,false);
});

test("capture and settlement refuse cross-currency accounting until FX explicitly implemented",async()=>{
  const f=await sample();
  await rejects(f.capture(f.card,f.attempt,{feeCurrency:"USD"}),"ACCOUNTING_CURRENCY_MISMATCH");
  await rejects(f.capture(f.card,f.attempt,{reserveCurrency:"EUR"}),"ACCOUNTING_CURRENCY_MISMATCH");
  await f.capture(f.card,f.attempt);
  await rejects(f.emit(f.card,f.card.actualEvent(f.attempt.id,"settlement",
    {settlementMinor:745000,settlementCurrency:"USD"})),"SETTLEMENT_CURRENCY_MISMATCH");
  assert.equal((await f.inspect()).accounting.availableMinor,0);await f.settle(f.card,f.attempt);
  await rejects(f.emit(f.card,f.card.actualEvent(f.attempt.id,"reserve_release",
    {releaseRef:"wrong",releaseMinor:100000,settlementCurrency:"EUR"})),"SETTLEMENT_CURRENCY_MISMATCH");
});
test("quote estimate fails closed for mismatched or unknown settlement currencies",()=>{
  const query={...EMPTY_CANDIDATE,processingBps:289,feeTaxBps:1900,fixedFeeMinor:0,reserveBasis:"gross",
    reserveBps:0,saleCurrency:"CLP",feeCurrency:"CLP",reserveCurrency:"CLP",settlementCurrency:"USD"};
  assert.throws(()=>estimateQuote(1000000,query),{code:"QUOTE_CURRENCY_MISMATCH_OR_UNKNOWN"});
  assert.throws(()=>estimateQuote(1000000,{...query,settlementCurrency:null}),{code:"QUOTE_CURRENCY_MISMATCH_OR_UNKNOWN"});
});
test("second capable recurring provider cannot silently take over an existing subscription",async()=>{
  const f=setup({bank:{recurring:true}});
  await f.create({billing:"recurring",subscriptionId:"sim_sub",cycleId:"sim_first"});
  assert.equal((await f.router.offers(DEFAULT.id,DEFAULT.buyerId)).length,2);
  await f.checkout();
  await f.create({id:"sim_second",billing:"recurring",subscriptionId:"sim_sub",cycleId:"sim_second"});
  assert.deepEqual((await f.router.offers("sim_second",DEFAULT.buyerId)).map(x=>x.providerId),["mock-card"]);
  await rejects(f.checkout("mock-bank","bank_transfer","sim_second"),"SUBSCRIPTION_PROVIDER_LOCKED");
});
