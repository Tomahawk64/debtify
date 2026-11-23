const LeadVendorOption = require('../models/LeadVendorOption');

/**
 * Lead vendor payout models were first stored as 'CPL' (revenue = % of enrolled
 * debt) and 'CPA' (a flat rate per sale whose call ran past the limit), with the
 * flat rate in `cpaRate`. The two names were the wrong way round, so the stored
 * values are now neutral - 'PERCENT' and 'FLAT' - and the rate is `flatRate`.
 * The display names live in MODEL_LABELS (utils/vendorRevenue.js).
 *
 * No vendor changes behaviour: every vendor that was % based stays % based (it is
 * simply shown as "CPA" now) and every flat-rate vendor stays flat-rate (shown as
 * "CPL"). Documents with no paymentModel are PERCENT by default and need nothing.
 *
 * Each step only matches documents that still hold the legacy value, so it is safe
 * to run on every start, to re-run after a crash, and from several cluster workers
 * at the same time. The raw collection is used so the legacy values don't have to
 * pass the schema enum and no timestamps are touched.
 */
async function migrateVendorPayoutModels() {
  const coll = LeadVendorOption.collection;
  const percent = await coll.updateMany({ paymentModel: 'CPL' }, { $set: { paymentModel: 'PERCENT' } });
  const flat = await coll.updateMany({ paymentModel: 'CPA' }, { $set: { paymentModel: 'FLAT' } });
  const rate = await coll.updateMany({ cpaRate: { $exists: true } }, { $rename: { cpaRate: 'flatRate' } });
  const changed = percent.modifiedCount + flat.modifiedCount + rate.modifiedCount;
  if (changed > 0) {
    console.log(`[Migration] Lead vendor payout models: ${percent.modifiedCount} CPL->PERCENT, ${flat.modifiedCount} CPA->FLAT, ${rate.modifiedCount} cpaRate->flatRate`);
  }
  return { percent: percent.modifiedCount, flat: flat.modifiedCount, rate: rate.modifiedCount };
}

// Runs every startup data migration. Called once the database is connected and
// before the server starts accepting requests.
async function runStartupMigrations() {
  await migrateVendorPayoutModels();
}

module.exports = { runStartupMigrations, migrateVendorPayoutModels };
