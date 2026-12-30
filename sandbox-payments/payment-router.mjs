// Five30: isolated server-side payment routing prototype.
// No live provider implementation, secrets or browser imports. Node >= 20.
import { createHash } from "node:crypto";

const COPY = value => structuredClone(value);
const FAIL = (code) => { throw Object.assign(new Error(code), { code }); };
const requireThat = (ok, code) => { if (!ok) FAIL(code); };
const currencies = new Set(["CLP", "USD", "EUR"]);
const billingModes = new Set(["one_off", "recurring"]);
const isSafeMoney = x => Number.isSafeInteger(x) && x >= 0;
const simId = x => typeof x === "string" && /^sim_[a-zA-Z0-9_-]{1,90}$/.test(x);
const remoteId = x => typeof x === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(x);
const key = (...pieces) => JSON.stringify(pieces);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const captureFields = ["grossMinor", "creatorDueMinor", "providerFeeMinor", "platformMarginMinor"];

export function splitGross(grossMinor, providerFeeMinor, reserveMinor) {
  requireThat(isSafeMoney(grossMinor) && grossMinor > 0, "INVALID_GROSS");
  requireThat(isSafeMoney(providerFeeMinor) && providerFeeMinor <= grossMinor, "INVALID_PROVIDER_FEE");
  requireThat(isSafeMoney(reserveMinor) && reserveMinor <= grossMinor - providerFeeMinor, "INVALID_RESERVE");
  // CLP: one integer unit is one peso. USD/EUR: one unit is a cent.
  // Round half-up, 80% gross to the creator (the fee is not deducted from creator pay).
  const creatorDueMinor = Number((BigInt(grossMinor) * 8000n + 5000n) / 10000n);
  const platformGrossMinor = grossMinor - creatorDueMinor;
  return {grossMinor, creatorDueMinor, platformGrossMinor, providerFeeMinor,
    reserveHeldMinor: reserveMinor, platformMarginMinor: platformGrossMinor - providerFeeMinor,
    netBeforeReserveMinor: grossMinor - providerFeeMinor,
    expectedInitialSettlementMinor: grossMinor - providerFeeMinor - reserveMinor};
}

export class MemoryStore {
  // Test-only transaction implementation. NOT crash-safe or multi-instance safe.
  // Production store must implement equivalent serializable transactions and uniqueness.
  #state = {orders:new Map(), attempts:new Map(), events:new Map(), charges:new Map(),
    cycles:new Map(), bindings:new Map(), subscriptionOwners:new Map(), incidents:[], counter:0};
  #tail = Promise.resolve();
  transaction(operation) {
    const run = this.#tail.then(() => {
      const working = COPY(this.#state);
      const result = operation(working);
      requireThat(!(result && typeof result.then === "function"), "ASYNC_TRANSACTION_FORBIDDEN");
      this.#state = working; return COPY(result);
    });
    this.#tail = run.catch(() => {});
    return run;
  }
}

function validateOrder(record) {
  requireThat(simId(record.id) && simId(record.buyerId) && simId(record.creatorId)
    && record.buyerId !== record.creatorId, "SYNTHETIC_IDS_REQUIRED");
  requireThat(currencies.has(record.currency) && isSafeMoney(record.amountMinor)
    && record.amountMinor > 0, "INVALID_MONEY");
  requireThat(billingModes.has(record.billing), "INVALID_BILLING");
  if (record.billing === "recurring") {
    requireThat(simId(record.subscriptionId) && simId(record.cycleId), "SUBSCRIPTION_CYCLE_REQUIRED");
  } else requireThat(record.subscriptionId == null && record.cycleId == null, "ONE_OFF_HAS_CYCLE");
  return {id:record.id, buyerId:record.buyerId, creatorId:record.creatorId,
    amountMinor:record.amountMinor, currency:record.currency, billing:record.billing,
    subscriptionId:record.subscriptionId ?? null, cycleId:record.cycleId ?? null};
}

function orderOf(db, orderId) {
  const order = db.orders.get(orderId);
  requireThat(order, "ORDER_NOT_FOUND"); return order;
}
function attemptOf(db, attemptId) {
  const attempt = db.attempts.get(attemptId);
  requireThat(attempt, "ATTEMPT_NOT_FOUND"); return attempt;
}
function activeAttempt(db, order) {
  return order.activeAttemptId ? attemptOf(db, order.activeAttemptId) : null;
}
function incident(db, order, code, providerEventId) {
  order.reviewRequired = true;
  // Keep original paid state for accounting but disable all further mutations/payout.
  if(order.status !== "paid") order.status = "review";
  db.incidents.push({orderId:order.id, code, providerEventId});
  return {status:"review", reason:code};
}
function view(db, order, internal=false) {
  const a=activeAttempt(db,order);
  const summary={id:order.id, status:order.status, reviewRequired:!!order.reviewRequired,
    attempt:a?{id:a.id,providerId:a.providerId,method:a.method,status:a.status,sessionRef:a.sessionRef}:null};
  return internal?{...summary,accounting:order.accounting??null,payout:order.payout??null}:summary;
}

export class SandboxPaymentRouter {
  constructor({store = new MemoryStore(), adapters, now = () => Date.now()} = {}) {
    requireThat(Array.isArray(adapters) && adapters.length > 0, "ADAPTERS_REQUIRED");
    this.store = store; this.adapters = new Map(); this.now = now;
    for(const adapter of adapters) {
      requireThat(adapter.sandbox === true && /^mock-[a-z-]+$/.test(adapter.id)
        && !this.adapters.has(adapter.id), "ONLY_MOCK_PROVIDERS");
      requireThat(typeof adapter.createCheckout === "function" && typeof adapter.verifyWebhook === "function",
        "BAD_ADAPTER");
      this.adapters.set(adapter.id, adapter);
    }
  }
  adapter(providerId) {
    const adapter = this.adapters.get(providerId);
    requireThat(adapter, "PROVIDER_DISABLED"); return adapter;
  }
  // These are internal, trusted server entry points. Buyer/creator IDs must be
  // derived from authenticated server-side identity in any actual integration.
  async createOrder(record) {
    const expected = validateOrder(record);
    return this.store.transaction(db => {
      const prior = db.orders.get(expected.id);
      if(prior) {
        const old = Object.fromEntries(Object.keys(expected).map(k=>[k,prior[k]]));
        requireThat(equal(old,expected), "ORDER_ID_COLLISION"); return view(db,prior);
      }
      if(expected.billing === "recurring") {
        const subscriptionIdentity={buyerId:expected.buyerId,creatorId:expected.creatorId,currency:expected.currency};
        const priorIdentity=db.subscriptionOwners.get(expected.subscriptionId);
        requireThat(!priorIdentity || equal(priorIdentity,subscriptionIdentity),"SUBSCRIPTION_ID_COLLISION");
        const cycleKey=key(expected.subscriptionId,expected.cycleId);
        requireThat(!db.cycles.has(cycleKey), "SUBSCRIPTION_CYCLE_DUPLICATE");
        db.subscriptionOwners.set(expected.subscriptionId,subscriptionIdentity);db.cycles.set(cycleKey,expected.id);
      }
      const order={...expected,status:"ready",activeAttemptId:null,reviewRequired:false,accounting:null,payout:null};
      db.orders.set(order.id,order); return view(db,order);
    });
  }
  async getOrder(orderId, authenticatedBuyerId) {
    return this.store.transaction(db => {
      const order=orderOf(db,orderId);
      requireThat(authenticatedBuyerId === order.buyerId, "FORBIDDEN");
      return view(db,order);
    });
  }
  // For tests/operations only, not a customer HTTP endpoint.
  async inspectSandboxOrder(orderId) {
    requireThat(simId(orderId),"SYNTHETIC_IDS_REQUIRED");
    return this.store.transaction(db=>view(db,orderOf(db,orderId),true));
  }
  async offers(orderId, authenticatedBuyerId) {
    return this.store.transaction(db => {
      const order=orderOf(db,orderId);
      requireThat(authenticatedBuyerId===order.buyerId, "FORBIDDEN");
      const binding = order.subscriptionId ? db.bindings.get(order.subscriptionId) : null;
      if (order.reviewRequired || !["ready","no_charge_final"].includes(order.status)) return [];
      return [...this.adapters.values()].filter(a=>a.capabilities.currencies.includes(order.currency)
        && (order.billing !== "recurring" || a.capabilities.recurring===true)
        && (!binding || binding===a.id)).map(a=>({providerId:a.id,methods:[...a.capabilities.methods],
          recurring:a.capabilities.recurring===true,payout:a.capabilities.payout===true}));
    });
  }
  async checkout({orderId, authenticatedBuyerId, providerId, method}) {
    const adapter=this.adapter(providerId);
    // Reserve the single active attempt first, BEFORE making any provider request.
    const reserved=await this.store.transaction(db => {
      const order=orderOf(db,orderId);
      requireThat(authenticatedBuyerId===order.buyerId,"FORBIDDEN");
      requireThat(!order.reviewRequired,"ORDER_REVIEW_REQUIRED");
      const prior=activeAttempt(db,order);
      if (prior && order.status !== "no_charge_final") {
        requireThat(prior.providerId===providerId && prior.method===method,"ORDER_PROVIDER_LOCKED");
        return {dispatch:false,view:view(db,order)};
      }
      requireThat(["ready","no_charge_final"].includes(order.status), "ORDER_NOT_AVAILABLE");
      requireThat(adapter.capabilities.currencies.includes(order.currency), "CURRENCY_UNSUPPORTED");
      requireThat(adapter.capabilities.methods.includes(method), "METHOD_UNSUPPORTED");
      requireThat(order.billing==="one_off" || adapter.capabilities.recurring===true, "RECURRING_UNSUPPORTED");
      if(order.subscriptionId) {
        const binding=db.bindings.get(order.subscriptionId);
        requireThat(!binding || binding===providerId,"SUBSCRIPTION_PROVIDER_LOCKED");
        db.bindings.set(order.subscriptionId,providerId);
      }
      const id="sim_attempt_"+(++db.counter);
      const attempt={id,orderId,providerId,method,status:"creating",sessionRef:null,
        chargeRef:null,idempotencyKey:"five30-sandbox-"+id};
      db.attempts.set(id,attempt); order.activeAttemptId=id; order.status="creating";
      return {dispatch:true,order: COPY(order),attempt:COPY(attempt)};
    });
    if(!reserved.dispatch) return reserved.view;
    const {order,attempt}=reserved;
    let response;
    try {
      response=await adapter.createCheckout({orderId,attemptId:attempt.id,
        idempotencyKey:attempt.idempotencyKey,amountMinor:order.amountMinor,
        currency:order.currency,billing:order.billing,method,subscriptionId:order.subscriptionId,
        cycleId:order.cycleId});
      requireThat(remoteId(response?.sessionRef),"BAD_PROVIDER_SESSION");
    } catch {
      return this.store.transaction(db => {
        const current=orderOf(db,orderId); const a=attemptOf(db,attempt.id);
        if(a.status==="creating") {a.status="uncertain";if(!current.reviewRequired)current.status="uncertain";}
        return view(db,current);
      });
    }
    return this.store.transaction(db => {
      const current=orderOf(db,orderId);const a=attemptOf(db,attempt.id);
      if(a.sessionRef && a.sessionRef!==response.sessionRef) {
        incident(db,current,"SESSION_REFERENCE_MISMATCH","checkout-response");
      } else a.sessionRef=response.sessionRef;
      if(a.status==="creating") {a.status="checkout_open";if(!current.reviewRequired)current.status="checkout_open";}
      // A checkout response is not proof of payment. A webhook might have arrived already.
      return view(db,current);
    });
  }

  async ingestWebhook({providerId, rawBody, headers}) {
    const adapter=this.adapter(providerId);
    requireThat(typeof rawBody==="string" && rawBody.length<=16384, "INVALID_WEBHOOK_BODY");
    // Adapter verifies timestamp and signature over raw body *before* any JSON parsing.
    const event=await adapter.verifyWebhook({rawBody,headers,now:this.now()});
    requireThat(remoteId(event?.eventId) && simId(event?.orderId) && simId(event?.attemptId)
      && ["capture_succeeded","no_charge_final","settlement","reserve_release"].includes(event?.type),
      "INVALID_EVENT");
    requireThat(isSafeMoney(event.amountMinor) && currencies.has(event.currency),"INVALID_EVENT_MONEY");
    const fingerprint=createHash("sha256").update(rawBody).digest("hex");
    const dedupeKey=key(providerId,event.eventId);
    // Durable storage in production must make event deduplication, state and
    // immutable ledger writes one atomic database transaction.
    return this.store.transaction(db=>{
      if(db.events.has(dedupeKey)) {
        requireThat(db.events.get(dedupeKey)===fingerprint,"EVENT_ID_COLLISION");
        return {status:"duplicate"};
      }
      const order=orderOf(db,event.orderId);const attempt=attemptOf(db,event.attemptId);
      requireThat(attempt.orderId===order.id && attempt.providerId===providerId,"EVENT_REFERENCE_MISMATCH");
      requireThat(event.currency===order.currency && event.amountMinor===order.amountMinor,"EVENT_AMOUNT_MISMATCH");
      requireThat(remoteId(event.sessionRef),"SESSION_REQUIRED");
      if(attempt.sessionRef) requireThat(attempt.sessionRef===event.sessionRef,"EVENT_SESSION_MISMATCH");
      else attempt.sessionRef=event.sessionRef;
      const save=(result)=>{db.events.set(dedupeKey,fingerprint);return result;};
      const confirmIncident=(code)=>save(incident(db,order,code,event.eventId));
      if(event.type==="no_charge_final") {
        requireThat(adapter.capabilities.finalNoCharge===true && event.terminal===true,"NO_FINALITY");
        if(attempt.status==="paid") return confirmIncident("PAID_THEN_NO_CHARGE");
        if(attempt.status==="no_charge_final") return save({status:"already_final"});
        if(order.activeAttemptId!==attempt.id || order.reviewRequired) return confirmIncident("UNEXPECTED_DECLINE");
        attempt.status="no_charge_final"; order.status="no_charge_final";
        return save({status:"no_charge_final"});
      }
      requireThat(remoteId(event.chargeRef),"CHARGE_REFERENCE_REQUIRED");
      const chargeKey=key(providerId,event.chargeRef);
      if(event.type==="capture_succeeded") {
        requireThat(event.feeCurrency===order.currency && event.reserveCurrency===order.currency,"ACCOUNTING_CURRENCY_MISMATCH");
        const split=splitGross(order.amountMinor,event.providerFeeMinor,event.reserveMinor);
        if(attempt.status==="paid") {
          // Same charge with a different event ID is still one capture.
          if(attempt.chargeRef!==event.chargeRef) return confirmIncident("SECOND_CAPTURE");
          // Compare immutable original amounts, not the outstanding reserve.
          if(!captureFields.every(k=>order.accounting[k]===split[k])
            || order.accounting.initialReserveMinor!==split.reserveHeldMinor) return confirmIncident("CAPTURE_TERMS_CHANGED");
          return save({status:"already_paid"});
        }
        if(attempt.status==="no_charge_final" || order.activeAttemptId!==attempt.id || order.status==="paid"
          || order.reviewRequired) return confirmIncident("CONTRADICTORY_OR_LATE_CAPTURE");
        if(db.charges.has(chargeKey)) return confirmIncident("CHARGE_REFERENCE_REUSED");
        db.charges.set(chargeKey,attempt.id);attempt.chargeRef=event.chargeRef; attempt.status="paid";
        order.status="paid"; order.accounting={...split,initialReserveMinor:split.reserveHeldMinor,
          settled:false,settledMinor:0,reserveReleasedMinor:0,availableMinor:0,
          creatorPaidMinor:0,releaseRefs:[]};
        return save({status:"paid",grossMinor:split.grossMinor});
      }
      requireThat(order.status==="paid" && attempt.status==="paid" && attempt.chargeRef===event.chargeRef
        && order.activeAttemptId===attempt.id, "PAYMENT_NOT_CONFIRMED");
      requireThat(!order.reviewRequired,"ORDER_REVIEW_REQUIRED");
      const ledger=order.accounting;
      requireThat(event.settlementCurrency===order.currency,"SETTLEMENT_CURRENCY_MISMATCH");
      if(event.type==="settlement") {
        requireThat(isSafeMoney(event.settlementMinor) &&
          event.settlementMinor===ledger.expectedInitialSettlementMinor,"SETTLEMENT_AMOUNT_MISMATCH");
        if(ledger.settled) return save({status:"already_settled"});
        ledger.settled=true;ledger.settledMinor=event.settlementMinor;ledger.availableMinor+=event.settlementMinor;
        return save({status:"settled"});
      }
      requireThat(ledger.settled,"SETTLEMENT_MISSING");
      requireThat(remoteId(event.releaseRef) && isSafeMoney(event.releaseMinor) && event.releaseMinor>0,"INVALID_RELEASE");
      const old=ledger.releaseRefs.find(x=>x.ref===event.releaseRef);
      if(old) {
        requireThat(old.amount===event.releaseMinor,"RELEASE_REFERENCE_COLLISION");
        return save({status:"already_released"});
      }
      requireThat(event.releaseMinor<=ledger.reserveHeldMinor,"RESERVE_EXCEEDED");
      ledger.releaseRefs.push({ref:event.releaseRef,amount:event.releaseMinor});
      ledger.reserveHeldMinor-=event.releaseMinor;ledger.reserveReleasedMinor+=event.releaseMinor;
      ledger.availableMinor+=event.releaseMinor;
      return save({status:"reserve_released"});
    });
  }
  async requestMockPayout({orderId, authenticatedCreatorId}) {
    // Mock disbursement only. No actual transfer and no payout from browser.
    const job=await this.store.transaction(db=>{
      const order=orderOf(db,orderId);
      requireThat(authenticatedCreatorId===order.creatorId,"FORBIDDEN");
      requireThat(order.status==="paid" && !order.reviewRequired,"PAYMENT_NOT_CONFIRMED");
      if(order.payout) return {dispatch:false,payout:COPY(order.payout)};
      const attempt=activeAttempt(db,order);const adapter=this.adapter(attempt.providerId);
      requireThat(adapter.capabilities.payout===true && typeof adapter.createPayout==="function","PAYOUT_UNSUPPORTED");
      const ledger=order.accounting;
      requireThat(ledger.settled && ledger.availableMinor>=ledger.creatorDueMinor,"PAYOUT_FUNDS_UNAVAILABLE");
      // A payout in flight reserves funds immediately; no double distribution.
      const amountMinor=ledger.creatorDueMinor;
      if(amountMinor===0) return {dispatch:false,payout:{status:"zero",amountMinor:0}};
      ledger.availableMinor-=amountMinor;
      order.payout={status:"creating",amountMinor,providerId:adapter.id,
        idempotencyKey:"five30-sandbox-payout-"+order.id, payoutRef:null};
      return {dispatch:true,job:{...order.payout,orderId,creatorId:order.creatorId,currency:order.currency}};
    });
    if(!job.dispatch) return job.payout;
    const payout=job.job;let response;
    try {
      response=await this.adapter(payout.providerId).createPayout(payout);
      requireThat(response?.status==="paid" && remoteId(response?.payoutRef),"PAYOUT_RESULT_UNCERTAIN");
    } catch {
      return this.store.transaction(db=>{
        const order=orderOf(db,orderId); order.payout.status="uncertain";return order.payout;
      });
    }
    return this.store.transaction(db=>{
      const order=orderOf(db,orderId);order.payout.status="paid";
      order.payout.payoutRef=response.payoutRef;order.accounting.creatorPaidMinor+=payout.amountMinor;
      return order.payout;
    });
  }
}
