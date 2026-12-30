// Quote intake template. Completion of a quote never enables live processing.
// All rates are null until entered from a written, verified offer. This module
// does not name or contact any real provider.
export const EMPTY_CANDIDATE = Object.freeze({
  approvalStatus:"unapproved", liveEnabled:false, merchantEligibilityConfirmed:false,
  creatorMarketConfirmed:false, currencies:Object.freeze([]), methods:Object.freeze([]),
  recurring:null, creatorPayouts:null, merchantOfRecord:null,
  saleCurrency:null, feeCurrency:null, reserveCurrency:null,
  settlementCurrency:null, settlementBusinessDays:null, reserveBasis:null,
  reserveBps:null, reserveReleaseDays:null, processingBps:null, feeTaxBps:null,
  fixedFeeMinor:null, annualFeeMinor:null, annualFeeCurrency:null,
  quoteDate:null, quoteExpiry:null
});

const isAmount=x=>Number.isSafeInteger(x) && x>=0;
const roundBps=(amount,bps)=>Number((BigInt(amount)*BigInt(bps)+5000n)/10000n);

export function estimateQuote(grossMinor, quote) {
  // Illustrative only: assumes fixed fee and processing percentage in same
  // settlement currency as the sale, fee tax levied on their sum, and reserve
  // computed on gross. Do not assume these if a provider hasn't confirmed them.
  if(!isAmount(grossMinor)||grossMinor===0||!quote
     || ![quote.processingBps,quote.feeTaxBps,quote.reserveBps].every(x=>isAmount(x)&&x<=10000)
     || !isAmount(quote.fixedFeeMinor)||quote.reserveBasis!=="gross")
    throw Object.assign(new Error("QUOTE_DETAILS_REQUIRED"),{code:"QUOTE_DETAILS_REQUIRED"});
  if(!["CLP","USD","EUR"].includes(quote.saleCurrency)
    || quote.saleCurrency!==quote.feeCurrency || quote.saleCurrency!==quote.reserveCurrency
    || quote.saleCurrency!==quote.settlementCurrency)
    throw Object.assign(new Error("QUOTE_CURRENCY_MISMATCH_OR_UNKNOWN"),{code:"QUOTE_CURRENCY_MISMATCH_OR_UNKNOWN"});
  const netFee=roundBps(grossMinor,quote.processingBps)+quote.fixedFeeMinor;
  if(!isAmount(netFee))throw new Error("FEE_OUT_OF_RANGE");
  const feeTax=roundBps(netFee,quote.feeTaxBps);
  const feeMinor=netFee+feeTax;
  const reserveMinor=roundBps(grossMinor,quote.reserveBps);
  if(!isAmount(feeMinor)||feeMinor>grossMinor||reserveMinor>grossMinor-feeMinor)
    throw new Error("FEE_OR_RESERVE_OUT_OF_RANGE");
  const creatorMinor=roundBps(grossMinor,8000);
  // Annual fees, tax on platform activity, FX, disputes and operational costs
  // remain separate; margin here is not profit. The reserve is NOT a fee.
  return {currency:quote.saleCurrency,grossMinor,creatorMinor,platformGrossMinor:grossMinor-creatorMinor,
    feeMinor,feeTaxMinor:feeTax,reserveMinor,platformMarginMinor:grossMinor-creatorMinor-feeMinor,
    estimatedInitialCashMinor:grossMinor-feeMinor-reserveMinor,
    annualFeeMinor:quote.annualFeeMinor??null,annualFeeCurrency:quote.annualFeeCurrency??null,
    liveEnabled:false};
}
