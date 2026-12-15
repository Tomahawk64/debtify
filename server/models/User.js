const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true,
    maxlength: [50, 'Name cannot exceed 50 characters']
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    trim: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please enter a valid email']
  },
  password: {
    type: String,
    required: [true, 'Password is required'],
    minlength: [6, 'Password must be at least 6 characters'],
    select: false
  },
  role: {
    type: String,
    enum: ['agent1', 'agent2', 'admin', 'superadmin', 'restricted_admin', 'affiliate_admin', 'data_vendor', 'multivendor_admin'],
    default: 'agent1'
  },
  // Only meaningful for role === 'multivendor_admin': the set of Lead Vendor
  // option names (see LeadVendorOption) this account is scoped to see leads
  // for. Stored as the option's `name` string, not an ObjectId ref, so it
  // keeps working even if an option is later renamed/retired.
  subLeadVendors: {
    type: [{ type: String, trim: true }],
    default: undefined
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastLogin: {
    type: Date
  },
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: function() {
      // Organization is required for admin and agents, but not for superadmin/affiliate_admin/data_vendor
      return this.role !== 'superadmin' && this.role !== 'affiliate_admin' && this.role !== 'data_vendor';
    }
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  // Vicidial integration - maps this LMS user to a Vicidial agent ID
  vicidialAgentId: {
    type: String,
    trim: true,
    sparse: true,
    index: true,
  },
  // Permission: whether this admin can export/download leads as CSV.
  // Only relevant for role === 'admin'. Defaults to false (no download access).
  canDownloadLeads: {
    type: Boolean,
    default: false,
  },
  // Only relevant for role === 'multivendor_admin'. When true this login gets the "Paid to You"
  // column in its Payment Status (whether we have paid the vendor out for each Cleared sale), and
  // the main org admin can mark those sales as paid. Chosen per login, in bulk, by the main org
  // admin (Payment Status -> Vendor Paid setup). Off by default.
  vendorPaidTracking: {
    type: Boolean,
    default: false,
  },
  // "Web Leads": when true the user sees a Web Leads button on their dashboard (leads an ad team
  // posts to this user's own endpoint). Turned on/off, with the accepted fields and the endpoint,
  // by the superadmin / main org admin in User Management (see routes/webLeads.js).
  webLeadsEnabled: {
    type: Boolean,
    default: false,
  },
  // Permission: whether this account can export/download leads as CSV from
  // the Multi Vendor Dashboard. Only relevant for role === 'multivendor_admin'.
  // Defaults to false — export is opt-in, granted explicitly per account.
  canExportLeads: {
    type: Boolean,
    default: false,
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

// Index for faster queries
userSchema.index({ email: 1 });
userSchema.index({ role: 1 });
userSchema.index({ organization: 1 });
userSchema.index({ organization: 1, role: 1 });

// Hash password before saving
userSchema.pre('save', async function(next) {
  // Only hash the password if it has been modified (or is new)
  if (!this.isModified('password')) return next();

  try {
    // Hash password with cost of 12
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Instance method to check password
userSchema.methods.comparePassword = async function(candidatePassword) {
  try {
    return await bcrypt.compare(candidatePassword, this.password);
  } catch (error) {
    throw new Error('Password comparison failed');
  }
};

// Static method to find user by email
userSchema.statics.findByEmail = function(email) {
  return this.findOne({ email: email.toLowerCase() });
};

// Remove password from JSON output
userSchema.methods.toJSON = function() {
  const userObject = this.toObject();
  delete userObject.password;
  return userObject;
};

module.exports = mongoose.model('User', userSchema);
