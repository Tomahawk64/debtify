const LeadVendorOption = require('../models/LeadVendorOption');
const Lead = require('../models/Lead');
const User = require('../models/User');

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

/**
 * Renaming a lead vendor used to leave the OLD name behind in Multi Vendor accounts'
 * scopes (subLeadVendors), so an account could list a vendor twice ("JD CPA, JD") - one
 * name that no vendor option has any more. Renames now carry accounts and leads over
 * (routes/leadVendorOptions.js); this removes such dead names that were left earlier.
 *
 * A name is only removed when it has NO vendor option AND no lead is tagged with it, so
 * it cannot be giving anyone access to anything. A dead name that leads still carry is
 * left alone (and logged) - which vendor those leads belong to is a human decision.
 * Repeatable: once cleaned there is nothing left to match.
 */
async function cleanDeadVendorScopeNames() {
  const scoped = await User.distinct('subLeadVendors', { role: 'multivendor_admin' });
  if (scoped.length === 0) return { removed: [], kept: [] };
  const existing = new Set((await LeadVendorOption.find({ name: { $in: scoped } }).select('name').lean()).map((o) => o.name));
  const dead = scoped.filter((n) => n && !existing.has(n));
  const removed = [];
  const kept = [];
  for (const name of dead) {
    if (await Lead.exists({ leadVendor: name })) {
      kept.push(name);
      continue;
    }
    // never empty an account's scope: it only loses the dead name when it still has another vendor
    const res = await User.updateMany({ subLeadVendors: name, 'subLeadVendors.1': { $exists: true } }, { $pull: { subLeadVendors: name } }, { timestamps: false });
    if (res.modifiedCount > 0) removed.push(name); // else it is the only name some account has: left alone
  }
  if (removed.length) console.log(`[Migration] Removed dead lead vendor names from Multi Vendor accounts: ${removed.join(', ')}`);
  if (kept.length) console.warn(`[Migration] Lead vendor names with no vendor option but still used by leads (left as is): ${kept.join(', ')}`);
  return { removed, kept };
}

// Runs every startup data migration. Called once the database is connected and
// before the server starts accepting requests.
async function runStartupMigrations() {
  await migrateVendorPayoutModels();
  await cleanDeadVendorScopeNames();
}

module.exports = { runStartupMigrations, migrateVendorPayoutModels, cleanDeadVendorScopeNames };
