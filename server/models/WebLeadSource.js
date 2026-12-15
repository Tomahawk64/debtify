const mongoose = require('mongoose');

/**
 * WebLeadSource - the "Web Leads" setup of ONE user (see routes/webLeads.js).
 *
 * An ad team posts leads to a secret endpoint that belongs to exactly one user; the leads land
 * in that user's own Web Leads list. The user, which fields are accepted and the endpoint key
 * are chosen by the superadmin / main org admin in User Management.
 */
const webLeadSourceSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  // Which of the 8 fixed fields (utils/webLeads.js FIELD_CATALOG) this endpoint accepts
  fields: {
    type: [String],
    default: []
  },
  enabled: {
    type: Boolean,
    default: false
  },
  // Secret part of the endpoint URL. Kept here (not on the User) so it never travels with the
  // user's own profile. Can be regenerated; the old key stops working immediately.
  apiKey: {
    type: String,
    required: true,
    unique: true
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('WebLeadSource', webLeadSourceSchema);
