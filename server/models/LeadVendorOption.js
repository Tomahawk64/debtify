const mongoose = require('mongoose');

// Managed list of "Lead Vendor" names Agent2 can tag a manually-created lead
// with (e.g. "Jake 1", "Jake 2"). Only the main organization admin / superadmin
// may add or retire entries — see routes/leadVendorOptions.js.
const leadVendorOptionSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Lead vendor name is required'],
    trim: true,
    maxlength: [100, 'Lead vendor name cannot exceed 100 characters'],
    unique: true
  },
  // Retired entries are kept (not deleted) so historical leads that already
  // reference this name still resolve correctly — just hidden from new picks.
  isActive: {
    type: Boolean,
    default: true
  },
  // Revenue % (of enrolled debt) shown for this vendor's SALE leads in Multi
  // Vendor Payment Status. Set by the main org admin; when unset the default in
  // utils/vendorRevenue.js applies. Deliberately NOT returned to non-admin users.
  revenuePercentage: {
    type: Number,
    min: [0, 'Revenue percentage cannot be negative'],
    max: [100, 'Revenue percentage cannot exceed 100']
  },
  // How this vendor is paid in Payment Status:
  // The stored values are deliberately neutral so the display names
  // (MODEL_LABELS in utils/vendorRevenue.js) can change without touching data:
  //   PERCENT - revenue = revenuePercentage % of enrolled debt (shown as "CPA").
  //   FLAT    - a fixed flatRate ($) per SALE lead whose call lasted more than
  //             FLAT_MIN_CALL_SECONDS, see utils/vendorRevenue.js (shown as "CPL").
  // Entries with no value behave as PERCENT.
  // Like revenuePercentage, never returned to non-admin users.
  paymentModel: {
    type: String,
    enum: ['PERCENT', 'FLAT'],
    default: 'PERCENT'
  },
  flatRate: {
    type: Number,
    min: [0, 'Rate cannot be negative'],
    max: [1000000, 'Rate is too large']
  },
  // When true, the Multi Vendor dashboard's Payment Status hides this vendor's
  // revenue (per-lead revenue and the revenue totals). Enforced server-side in
  // routes/multiVendorLeads.js; the main org admin always sees revenue.
  hideRevenue: {
    type: Boolean,
    default: false
  },
  // "Vendor Paid" tracking (Multi Vendor Payment Status, CPA / % view). When true, the main
  // org admin can mark each CLEARED sale of this vendor as paid out to the vendor, and the
  // vendor's own Payment Status shows that marker. Chosen in bulk by the main org admin.
  trackVendorPayment: {
    type: Boolean,
    default: false
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  }
}, {
  timestamps: true
});

leadVendorOptionSchema.index({ isActive: 1, name: 1 });

module.exports = mongoose.model('LeadVendorOption', leadVendorOptionSchema);
