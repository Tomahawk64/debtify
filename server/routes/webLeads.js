/**
 * Web Leads
 *
 * An ad team posts leads (name, phone, email, debt amount, type of debt, address, credit score,
 * created at - whichever are switched on) to a SECRET endpoint that belongs to one user. The
 * leads show up live in that user's "Web Leads" window on their dashboard.
 *
 *   POST /api/web-leads/receive/:key       public (the key is the credential) - the ad team's endpoint
 *   GET  /api/web-leads                    the signed-in user's own leads, with filters
 *   GET  /api/web-leads/export             the same leads (same filters) as a CSV download
 *   GET  /api/web-leads/unseen?since=ISO   how many arrived since a moment (dashboard badge)
 *   GET  /api/web-leads/admin/:userId      setup of one user          (superadmin / main org admin)
 *   PUT  /api/web-leads/admin/:userId      turn on/off + choose fields (superadmin / main org admin)
 *   POST /api/web-leads/admin/:userId/regenerate-key                   (superadmin / main org admin)
 */
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const moment = require('moment-timezone');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const Organization = require('../models/Organization');
const WebLead = require('../models/WebLead');
const WebLeadSource = require('../models/WebLeadSource');
const { protect } = require('../middleware/auth');
const { escapeRegex } = require('../utils/regexUtils');
const { getEasternStartOfDay, getEasternEndOfDay, getEasternNow, formatEasternTime } = require('../utils/timeFilters');
const { FIELD_CATALOG, FIELD_KEYS, buildLeadRecord } = require('../utils/webLeads');

const router = express.Router();

const MAIN_ORG_NAME = (process.env.MAIN_ORG_NAME || 'DEBTIFY').trim().toUpperCase();
const MAX_BATCH = 100;
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const KEY_FORMAT = /^wl_[a-f0-9]{48}$/;

const newApiKey = () => 'wl_' + crypto.randomBytes(24).toString('hex');

// ─────────────────────────────────────────────────────────────────
// Public: the ad team's endpoint
// ─────────────────────────────────────────────────────────────────
const receiveCors = cors({ origin: '*', methods: ['POST', 'OPTIONS'], allowedHeaders: ['Content-Type'] });
router.options('/receive/:key', receiveCors);

// Per key (not per IP): an ad platform may send from many addresses, and a key is already a secret
const receiveLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => 'wl:' + String(req.params.key || '').slice(0, 64),
  message: { success: false, message: 'Too many requests, please slow down.' },
});

router.post('/receive/:key', receiveCors, receiveLimiter, async (req, res) => {
  try {
    const key = String(req.params.key || '');
    if (!KEY_FORMAT.test(key)) {
      return res.status(401).json({ success: false, message: 'Invalid endpoint key.' });
    }
    const source = await WebLeadSource.findOne({ apiKey: key }).lean();
    if (!source) {
      return res.status(401).json({ success: false, message: 'Invalid endpoint key.' });
    }
    const owner = await User.findById(source.user).select('isActive webLeadsEnabled').lean();
    if (!owner || owner.isActive === false) {
      return res.status(403).json({ success: false, message: 'This endpoint is not active.' });
    }
    if (!source.enabled || owner.webLeadsEnabled !== true) {
      return res.status(403).json({ success: false, message: 'Web Leads is turned off for this endpoint.' });
    }
    if (!Array.isArray(source.fields) || source.fields.length === 0) {
      return res.status(403).json({ success: false, message: 'No fields are configured for this endpoint.' });
    }

    // One lead as a JSON object, or a JSON array of up to 100 of them
    const body = req.body;
    const items = Array.isArray(body) ? body : [body];
    if (items.length === 0 || items.length > MAX_BATCH) {
      return res.status(400).json({ success: false, message: `Send one lead as a JSON object, or up to ${MAX_BATCH} leads as a JSON array.` });
    }

    const records = [];
    let rejected = 0;
    for (const item of items) {
      const rec = buildLeadRecord(item, source.fields);
      if (rec) records.push({ owner: source.user, ...rec }); else rejected += 1;
    }
    if (records.length === 0) {
      return res.status(400).json({
        success: false,
        message: `No usable data. Send a JSON object with at least one of: ${source.fields.join(', ')}.`,
      });
    }

    const created = await WebLead.insertMany(records);

    // Live: straight into the owner's open Web Leads window / dashboard badge
    if (req.io) {
      for (const lead of created) {
        req.io.to(`user_${String(source.user)}`).emit('newWebLead', {
          _id: lead._id,
          data: lead.data,
          adCreatedAt: lead.adCreatedAt,
          receivedAt: lead.createdAt,
        });
      }
    }

    return res.status(201).json({ success: true, message: 'Lead received.', received: created.length, ...(rejected ? { rejected } : {}) });
  } catch (err) {
    console.error('[WebLeads] receive error:', err);
    return res.status(500).json({ success: false, message: 'Could not save the lead. Please try again.' });
  }
});

// ─────────────────────────────────────────────────────────────────
// The signed-in user's own Web Leads
// ─────────────────────────────────────────────────────────────────
const requireWebLeads = (req, res, next) => {
  if (req.user.webLeadsEnabled !== true) {
    return res.status(403).json({ success: false, message: 'Web Leads is not turned on for your account.' });
  }
  next();
};

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};
// a real calendar day, YYYY-MM-DD (so 2026-02-31 is refused instead of crashing the query)
const isDay = (v) => typeof v === 'string' && moment(v, 'YYYY-MM-DD', true).isValid();

/**
 * Turn the query string into a MongoDB filter for ONE owner's leads. Returns { filter } or
 * { error } (a message for a 400). Dates are Eastern-time calendar days, inclusive on both ends,
 * like the rest of the LMS. They always apply to the day the LMS RECEIVED the lead - never to the
 * "created at" the ad team put inside it.
 */
const buildListFilter = (q, ownerId) => {
  const filter = { owner: ownerId };
  const and = [];

  if (q.search !== undefined && String(q.search).trim()) {
    and.push({ searchText: { $regex: escapeRegex(String(q.search).trim().slice(0, 100).toLowerCase()) } });
  }

  const hasFrom = q.from !== undefined && q.from !== '';
  const hasTo = q.to !== undefined && q.to !== '';
  if (hasFrom || hasTo) {
    if ((hasFrom && !isDay(q.from)) || (hasTo && !isDay(q.to))) return { error: 'from / to must be real dates in the form YYYY-MM-DD' };
    if (hasFrom && hasTo && q.from > q.to) return { error: 'The "from" date is after the "to" date' };
    const range = {};
    if (hasFrom) range.$gte = getEasternStartOfDay(q.from);
    if (hasTo) range.$lte = getEasternEndOfDay(q.to);
    and.push({ createdAt: range });
  }

  if (q.debtType !== undefined && String(q.debtType).trim()) {
    and.push({ 'data.debtType': { $regex: '^' + escapeRegex(String(q.debtType).trim().slice(0, 200)) + '$', $options: 'i' } });
  }
  const ranges = [['minDebt', 'maxDebt', 'debtAmountNum'], ['minScore', 'maxScore', 'creditScoreNum']];
  for (const [lo, hi, field] of ranges) {
    const a = num(q[lo]), b = num(q[hi]);
    if (Number.isNaN(a) || Number.isNaN(b)) return { error: `${lo} / ${hi} must be numbers` };
    if (a !== null || b !== null) and.push({ [field]: { ...(a !== null ? { $gte: a } : {}), ...(b !== null ? { $lte: b } : {}) } });
  }
  if (and.length) filter.$and = and;
  return { filter };
};

router.get('/', protect, requireWebLeads, async (req, res) => {
  try {
    const q = req.query;
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 25));

    const built = buildListFilter(q, req.user._id);
    if (built.error) return res.status(400).json({ success: false, message: built.error });
    const filter = built.filter;

    const todayStart = getEasternStartOfDay(getEasternNow());
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [total, leads, source, totalAll, today, last7, debtTypes] = await Promise.all([
      WebLead.countDocuments(filter),
      WebLead.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      WebLeadSource.findOne({ user: req.user._id }).select('fields').lean(),
      WebLead.countDocuments({ owner: req.user._id }),
      WebLead.countDocuments({ owner: req.user._id, createdAt: { $gte: todayStart } }),
      WebLead.countDocuments({ owner: req.user._id, createdAt: { $gte: weekAgo } }),
      WebLead.distinct('data.debtType', { owner: req.user._id }),
    ]);

    res.json({
      success: true,
      data: leads.map((l) => ({ _id: l._id, data: l.data || {}, adCreatedAt: l.adCreatedAt || null, receivedAt: l.createdAt })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      fields: (source && source.fields) || [],
      catalog: FIELD_CATALOG.map(({ key, label }) => ({ key, label })),
      summary: { total: totalAll, today, last7 },
      debtTypes: debtTypes.filter((d) => typeof d === 'string' && d).sort((a, b) => a.localeCompare(b)).slice(0, 200),
    });
  } catch (err) {
    console.error('[WebLeads] list error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ── CSV export of the signed-in user's own leads, honouring the same filters as the list ──────
const EXPORT_CAP = 50000;

// One CSV cell. Quotes/commas/new lines are escaped; text that a spreadsheet would run as a
// formula (starts with = @ tab, or +/- followed by anything other than a number/phone) is defused.
const csvCell = (v) => {
  if (v === undefined || v === null) return '';
  let t = String(v);
  if (typeof v === 'string' && t.length > 0) {
    const c = t[0];
    const numberLike = /^[+\-]?[\d\s().\-]+$/.test(t);
    if (c === '=' || c === '@' || c === '\t' || c === '\r' || ((c === '+' || c === '-') && !numberLike)) t = "'" + t;
  }
  return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};

router.get('/export', protect, requireWebLeads, async (req, res) => {
  try {
    const built = buildListFilter(req.query, req.user._id);
    if (built.error) return res.status(400).json({ success: false, message: built.error });

    const source = await WebLeadSource.findOne({ user: req.user._id }).select('fields').lean();
    const cols = FIELD_CATALOG.filter((f) => ((source && source.fields) || []).includes(f.key));
    const total = await WebLead.countDocuments(built.filter);
    const rows = Math.min(total, EXPORT_CAP);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="web_leads_${formatEasternTime(getEasternNow(), 'YYYYMMDD_HHmmss')}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Count', String(rows));
    res.setHeader('X-Export-Total', String(total));
    res.setHeader('Access-Control-Expose-Headers', 'X-Export-Count, X-Export-Total, Content-Disposition');

    // BOM so Excel reads accents / emoji correctly
    res.write('\uFEFF' + ['Received (Eastern)', ...cols.map((c) => c.label)].map(csvCell).join(',') + '\r\n');

    const cursor = WebLead.find(built.filter).sort({ createdAt: -1, _id: -1 }).limit(EXPORT_CAP).lean().cursor();
    let buffer = [];
    for await (const lead of cursor) {
      const d = lead.data || {};
      buffer.push([
        formatEasternTime(lead.createdAt),
        ...cols.map((c) => (c.key === 'createdAt' ? (lead.adCreatedAt ? formatEasternTime(lead.adCreatedAt) : d.createdAt) : d[c.key])),
      ].map(csvCell).join(','));
      if (buffer.length >= 500) { res.write(buffer.join('\r\n') + '\r\n'); buffer = []; }
    }
    if (buffer.length) res.write(buffer.join('\r\n') + '\r\n');
    res.end();
  } catch (err) {
    console.error('[WebLeads] export error:', err);
    if (res.headersSent) return res.end();
    res.status(500).json({ success: false, message: 'Export failed' });
  }
});

router.get('/unseen', protect, requireWebLeads, async (req, res) => {
  try {
    const since = req.query.since ? new Date(String(req.query.since)) : null;
    const filter = { owner: req.user._id };
    if (since && !isNaN(since.getTime())) filter.createdAt = { $gt: since };
    const count = await WebLead.countDocuments(filter);
    res.json({ success: true, count });
  } catch (err) {
    console.error('[WebLeads] unseen error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─────────────────────────────────────────────────────────────────
// Setup of one user (superadmin / main org admin)
// ─────────────────────────────────────────────────────────────────
const requireManager = async (req, res, next) => {
  try {
    if (req.user.role === 'superadmin') return next();
    if (req.user.role === 'admin' && req.user.organization) {
      const org = await Organization.findById(req.user.organization).select('name').lean();
      if (org && String(org.name || '').trim().toUpperCase() === MAIN_ORG_NAME) return next();
    }
    return res.status(403).json({ success: false, message: 'Only the superadmin or the main organisation admin can set up Web Leads.' });
  } catch (err) {
    console.error('[WebLeads] manager check error:', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Loads :userId; superadmin accounts are not part of this (they are not in User Management either)
const loadTarget = async (req, res, next) => {
  if (!OBJECT_ID.test(req.params.userId)) {
    return res.status(400).json({ success: false, message: 'Invalid user id' });
  }
  const target = await User.findById(req.params.userId).select('name email role isActive webLeadsEnabled').lean();
  if (!target || target.role === 'superadmin') {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  req.target = target;
  next();
};

const describe = async (target, source) => {
  const [total, latest] = await Promise.all([
    WebLead.countDocuments({ owner: target._id }),
    WebLead.findOne({ owner: target._id }).sort({ createdAt: -1 }).select('createdAt').lean(),
  ]);
  return {
    user: { _id: target._id, name: target.name, email: target.email, role: target.role, isActive: target.isActive !== false },
    enabled: !!(source && source.enabled && target.webLeadsEnabled),
    fields: (source && source.fields) || [],
    catalog: FIELD_CATALOG,
    apiKey: source ? source.apiKey : null,
    endpointPath: source ? `/api/web-leads/receive/${source.apiKey}` : null,
    stats: { total, lastReceivedAt: latest ? latest.createdAt : null },
  };
};

router.get('/admin/:userId', protect, requireManager, loadTarget, async (req, res) => {
  try {
    const source = await WebLeadSource.findOne({ user: req.target._id }).lean();
    res.json({ success: true, data: await describe(req.target, source) });
  } catch (err) {
    console.error('[WebLeads] setup read error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.put('/admin/:userId', protect, requireManager, loadTarget, async (req, res) => {
  try {
    const body = req.body || {};
    const set = { updatedBy: req.user._id };

    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') return res.status(400).json({ success: false, message: 'enabled must be true or false' });
      set.enabled = body.enabled;
    }
    if (body.fields !== undefined) {
      if (!Array.isArray(body.fields) || !body.fields.every((f) => typeof f === 'string' && FIELD_KEYS.includes(f))) {
        return res.status(400).json({ success: false, message: `fields must be a list chosen from: ${FIELD_KEYS.join(', ')}` });
      }
      set.fields = FIELD_KEYS.filter((k) => body.fields.includes(k)); // catalogue order, no duplicates
    }
    if (set.enabled === undefined && set.fields === undefined) {
      return res.status(400).json({ success: false, message: 'Nothing to update' });
    }

    const existing = await WebLeadSource.findOne({ user: req.target._id }).select('enabled fields').lean();
    const finalEnabled = set.enabled !== undefined ? set.enabled : !!(existing && existing.enabled);
    const finalFields = set.fields !== undefined ? set.fields : ((existing && existing.fields) || []);
    if (finalEnabled && finalFields.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one field before turning Web Leads on.' });
    }

    const source = await WebLeadSource.findOneAndUpdate(
      { user: req.target._id },
      { $set: set, $setOnInsert: { apiKey: newApiKey() } },
      { new: true, upsert: true, runValidators: true }
    ).lean();

    // the dashboard button follows the switch
    await User.updateOne({ _id: req.target._id }, { $set: { webLeadsEnabled: source.enabled } }, { timestamps: false });
    if (req.io) req.io.to(`user_${String(req.target._id)}`).emit('webLeadsAccessChanged', { enabled: source.enabled });

    const fresh = { ...req.target, webLeadsEnabled: source.enabled };
    res.json({ success: true, message: source.enabled ? 'Web Leads is on' : 'Web Leads is off', data: await describe(fresh, source) });
  } catch (err) {
    console.error('[WebLeads] setup update error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/admin/:userId/regenerate-key', protect, requireManager, loadTarget, async (req, res) => {
  try {
    const source = await WebLeadSource.findOneAndUpdate(
      { user: req.target._id },
      { $set: { apiKey: newApiKey(), updatedBy: req.user._id } },
      { new: true }
    ).lean();
    if (!source) return res.status(404).json({ success: false, message: 'Set up Web Leads for this user first.' });
    res.json({ success: true, message: 'New endpoint created. The old one no longer works.', data: await describe(req.target, source) });
  } catch (err) {
    console.error('[WebLeads] regenerate error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
