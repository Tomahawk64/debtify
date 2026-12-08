const LeadVendorOption = require('../models/LeadVendorOption');

// Revenue % a Lead Vendor earns on enrolled debt when the main org admin has not
// set one for that vendor yet. (Data Vendors use their own fixed 2.5%.)
const DEFAULT_REVENUE_PERCENTAGE = 3;

const isValidPercentage = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;

// Display names for the two payout models. Data and API values stay PERCENT / FLAT;
// only these labels (and the matching ones in the client) are user-facing.
//   PERCENT - % of enrolled debt     -> "CPA"
//   FLAT    - fixed rate per qualifying call -> "CPL"
const MODEL_LABELS = { PERCENT: 'CPA', FLAT: 'CPL' };

// FLAT vendors are only paid for a call that lasted MORE than this many seconds.
const FLAT_MIN_CALL_SECONDS = 180;

const isValidFlatRate = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1000000;

// Map of lead vendor name -> revenue percentage. Vendors missing from the map
// (never configured, or tagged with a name that no longer exists) use the default.
async function getRevenuePercentages() {
  const options = await LeadVendorOption.find({}).select('name revenuePercentage').lean();
  const map = new Map();
  for (const o of options) {
    map.set(o.name, isValidPercentage(o.revenuePercentage) ? o.revenuePercentage : DEFAULT_REVENUE_PERCENTAGE);
  }
  return map;
}

// Map of lead vendor name -> { model: 'PERCENT' | 'FLAT', percentage, flatRate, hideRevenue }.
// Names missing from the map (never configured, or renamed/removed) are treated
// as PERCENT at the default percentage by callers.
async function getVendorPayoutConfigs() {
  const options = await LeadVendorOption.find({}).select('name revenuePercentage paymentModel flatRate hideRevenue trackVendorPayment').lean();
  const map = new Map();
  for (const o of options) {
    map.set(o.name, {
      model: o.paymentModel === 'FLAT' ? 'FLAT' : 'PERCENT',
      percentage: isValidPercentage(o.revenuePercentage) ? o.revenuePercentage : DEFAULT_REVENUE_PERCENTAGE,
      flatRate: isValidFlatRate(o.flatRate) ? o.flatRate : 0,
      hideRevenue: o.hideRevenue === true,
      trackVendorPayment: o.trackVendorPayment === true,
    });
  }
  return map;
}

module.exports = {
  DEFAULT_REVENUE_PERCENTAGE,
  FLAT_MIN_CALL_SECONDS,
  MODEL_LABELS,
  isValidPercentage,
  isValidFlatRate,
  getRevenuePercentages,
  getVendorPayoutConfigs,
};
