/**
 * Shared helpers for the Web Leads feature (routes/webLeads.js).
 *
 * The ad team can only ever send these 8 fields. Which of them a given endpoint accepts is
 * chosen per user. Values are NOT validated for format: letters, digits, symbols, emoji, any
 * length up to a generous cap - whatever is sent is kept as it was sent.
 */

const FIELD_CATALOG = [
  { key: 'name',        label: 'Name',          example: 'John Smith' },
  { key: 'phone',       label: 'Phone Number',  example: '+15551234567' },
  { key: 'email',       label: 'Email',         example: 'john.smith@example.com' },
  { key: 'debtAmount',  label: 'Debt Amount',   example: 25000 },
  { key: 'debtType',    label: 'Type of Debt',  example: 'Credit Cards' },
  { key: 'address',     label: 'Address',       example: '123 Main St, Austin, TX 78701' },
  { key: 'creditScore', label: 'Credit Score',  example: 650 },
  { key: 'createdAt',   label: 'Created At',    example: '2026-12-15T10:30:00Z' },
];
const FIELD_KEYS = FIELD_CATALOG.map((f) => f.key);

const MAX_VALUE_LENGTH = 5000;

// Be forgiving about how the KEY is spelled (debt_amount, Debt Amount, phoneNumber ...) - only
// the key; the value is always taken as it comes.
const squash = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
const KEY_LOOKUP = {};
for (const k of FIELD_KEYS) KEY_LOOKUP[squash(k)] = k;
Object.assign(KEY_LOOKUP, {
  fullname: 'name',
  phonenumber: 'phone',
  emailaddress: 'email',
  typeofdebt: 'debtType',
  totaldebt: 'debtAmount',
  totaldebtamount: 'debtAmount',
  creationdate: 'createdAt',
});
const canonicalKey = (k) => KEY_LOOKUP[squash(k)];

// One received value -> what we store, or undefined to skip it (null / empty / unusable).
const KEEP_TYPE = new Set(['debtAmount', 'creditScore', 'createdAt']); // numbers stay numbers here only
const normalizeValue = (v, key) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? undefined : t.slice(0, MAX_VALUE_LENGTH);
  }
  if (typeof v === 'number') return Number.isFinite(v) && KEEP_TYPE.has(key) ? v : String(v);
  if (typeof v === 'boolean') return KEEP_TYPE.has(key) ? v : String(v);
  if (typeof v === 'object') {
    try {
      const text = JSON.stringify(v);
      return text === '{}' || text === '[]' ? undefined : text.slice(0, MAX_VALUE_LENGTH);
    } catch { return undefined; }
  }
  return undefined;
};

// "$25,000" / "25000.50" / 25000 -> number; anything unreadable -> null
const parseNumber = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const cleaned = v.replace(/[^0-9.\-]/g, '');
  if (!/\d/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

// ISO strings, common date strings, and epoch seconds / milliseconds -> Date; else null
const parseDate = (v) => {
  let d = null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    d = new Date(v > 1e12 ? v : v > 1e9 ? v * 1000 : NaN);
  } else if (typeof v === 'string') {
    d = new Date(v);
  }
  if (!d || isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  return y >= 1990 && y <= 2100 ? d : null;
};

/**
 * Turn one incoming object into a WebLead payload, keeping only the configured fields.
 * Returns null when none of the configured fields carried any data.
 */
const buildLeadRecord = (item, fields) => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const allowed = new Set(fields);
  const data = {};
  for (const rawKey of Object.keys(item)) {
    const key = canonicalKey(rawKey);
    if (!key || !allowed.has(key) || data[key] !== undefined) continue;
    const value = normalizeValue(item[rawKey], key);
    if (value !== undefined) data[key] = value;
  }
  if (Object.keys(data).length === 0) return null;

  return {
    data,
    debtAmountNum: data.debtAmount !== undefined ? parseNumber(data.debtAmount) : null,
    creditScoreNum: data.creditScore !== undefined ? parseNumber(data.creditScore) : null,
    adCreatedAt: data.createdAt !== undefined ? parseDate(data.createdAt) : null,
    searchText: Object.values(data).map((v) => String(v)).join(' ').toLowerCase().slice(0, 3000),
  };
};

module.exports = { FIELD_CATALOG, FIELD_KEYS, MAX_VALUE_LENGTH, canonicalKey, normalizeValue, parseNumber, parseDate, buildLeadRecord };
