const mongoose = require('mongoose');

/**
 * WebLead - one lead delivered by an ad team to a user's Web Leads endpoint.
 * Separate from the main Lead collection on purpose: these are raw, un-triaged leads that only
 * their owner sees. `data` holds exactly the configured fields, with the values as they were
 * sent (no format rules - letters, digits, symbols, anything).
 */
const webLeadSchema = new mongoose.Schema({
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  // { name, phone, email, debtAmount, debtType, address, creditScore, createdAt } - only the configured ones
  data: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  // Best-effort numeric reads of the free-form values, so debt / score can be range-filtered
  debtAmountNum: { type: Number, default: null },
  creditScoreNum: { type: Number, default: null },
  // The "created at" the ad team sent, when it could be read as a date
  adCreatedAt: { type: Date, default: null },
  // Lower-cased text of every value, for the search box
  searchText: { type: String, default: '' }
}, {
  timestamps: true // createdAt = when WE received it
});

webLeadSchema.index({ owner: 1, createdAt: -1 });

module.exports = mongoose.model('WebLead', webLeadSchema);
