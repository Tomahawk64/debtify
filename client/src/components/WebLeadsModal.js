import React, { useState, useEffect, useCallback, useRef } from 'react';
import { X, Globe, RefreshCw, Search, ChevronLeft, ChevronRight, Radio, Download } from 'lucide-react';
import axios from '../utils/axios';
import toast from 'react-hot-toast';
import { useSocket } from '../contexts/SocketContext';
import { formatEasternTimeForDisplay } from '../utils/dateUtils';

// The user's own Web Leads: everything their ad team has posted to their endpoint, newest first,
// arriving LIVE (socket) with a slow refresh as a safety net. Columns and filters follow the
// fields that were switched on for this user.

// from / to are always the day the LMS RECEIVED the lead
const EMPTY_FILTERS = { search: '', from: '', to: '', debtType: '', minDebt: '', maxDebt: '', minScore: '', maxScore: '' };
const FILTER_KEYS = ['search', 'from', 'to', 'debtType', 'minDebt', 'maxDebt', 'minScore', 'maxScore'];
const hasFilters = (f) => FILTER_KEYS.some((k) => f[k] !== '');
// only what is set goes to the server
const toParams = (f) => {
  const params = {};
  for (const [k, v] of Object.entries(f)) if (v !== '') params[k] = v;
  return params;
};
const PAGE_SIZE = 25;

const cellText = (key, lead) => {
  const v = lead.data?.[key];
  if (v === undefined || v === null || v === '') return '—';
  // a plain number is shown as money; text (e.g. "$25,000" or "about 30k") is shown exactly as sent
  if (key === 'debtAmount' && typeof v === 'number') return `$${v.toLocaleString()}`;
  if (key === 'createdAt') {
    // show the date the ad team sent when it is a readable date, otherwise exactly what they sent
    return lead.adCreatedAt ? formatEasternTimeForDisplay(lead.adCreatedAt) : String(v);
  }
  return String(v);
};

const WebLeadsModal = ({ onClose, onSeen }) => {
  const { socket } = useSocket();
  const [leads, setLeads] = useState([]);
  const [fields, setFields] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [summary, setSummary] = useState({ total: 0, today: 0, last7: 0 });
  const [debtTypes, setDebtTypes] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_SIZE, total: 0, pages: 0 });
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pending, setPending] = useState(0); // arrivals that don't fit the current view (other page / filters)
  const [detail, setDetail] = useState(null);
  const reqId = useRef(0);
  const stateRef = useRef({});
  stateRef.current = { page, applied };

  const labelOf = (key) => catalog.find((c) => c.key === key)?.label || key;
  const filtersActive = hasFilters(applied);

  const load = useCallback(async ({ silent = false } = {}) => {
    const my = ++reqId.current;
    if (silent) setRefreshing(true); else setLoading(true);
    try {
      const params = { page, limit: PAGE_SIZE, ...toParams(applied) };
      const res = await axios.get('/api/web-leads', { params });
      if (my !== reqId.current) return; // a newer request superseded this one
      const d = res.data;
      setLeads(d.data || []);
      setPagination(d.pagination);
      setFields(d.fields || []);
      setCatalog(d.catalog || []);
      setSummary(d.summary || { total: 0, today: 0, last7: 0 });
      setDebtTypes(d.debtTypes || []);
      setPending(0);
    } catch (err) {
      if (my !== reqId.current) return;
      if (!silent) toast.error(err.response?.data?.message || 'Failed to load Web Leads');
    } finally {
      if (my === reqId.current) { setLoading(false); setRefreshing(false); }
    }
  }, [page, applied]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { onSeen?.(); }, [onSeen]);

  // LIVE: a lead the ad team just posted
  useEffect(() => {
    if (!socket) return undefined;
    const onNew = (lead) => {
      const { page: p, applied: a } = stateRef.current;
      const unfiltered = !hasFilters(a);
      setSummary((s) => ({ total: s.total + 1, today: s.today + 1, last7: s.last7 + 1 }));
      if (p === 1 && unfiltered) {
        setLeads((prev) => (prev.some((l) => l._id === lead._id) ? prev : [lead, ...prev].slice(0, PAGE_SIZE)));
        setPagination((pg) => ({ ...pg, total: pg.total + 1, pages: Math.ceil((pg.total + 1) / PAGE_SIZE) }));
      } else {
        setPending((n) => n + 1);
      }
      onSeen?.();
    };
    socket.on('newWebLead', onNew);
    return () => socket.off('newWebLead', onNew);
  }, [socket, onSeen]);

  // safety net if a live event is missed (dropped connection etc.)
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load({ silent: true }); }, 30000);
    return () => clearInterval(t);
  }, [load]);

  const apply = (e) => {
    if (e) e.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      toast.error('The "from" date is after the "to" date');
      return;
    }
    setPage(1);
    setApplied({ ...draft });
  };
  const clear = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  // CSV of exactly what the table is showing (same filters), every page of it
  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await axios.get('/api/web-leads/export', { params: toParams(applied), responseType: 'blob' });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' });
      const disposition = res.headers?.['content-disposition'] || '';
      const name = (/filename="?([^";]+)"?/i.exec(disposition) || [])[1] || 'web_leads.csv';
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      const count = Number(res.headers?.['x-export-count']);
      const total = Number(res.headers?.['x-export-total']);
      if (total > count) toast(`Exported the newest ${count.toLocaleString()} of ${total.toLocaleString()} leads - narrow the filters to get the rest`, { icon: '⚠️' });
      else toast.success(Number.isFinite(count) ? `Exported ${count.toLocaleString()} lead${count === 1 ? '' : 's'}` : 'Exported');
    } catch (err) {
      // an error comes back as a JSON blob - read the message out of it
      let message = 'Export failed';
      try { message = JSON.parse(await err.response.data.text()).message || message; } catch { /* keep the default */ }
      toast.error(message);
    } finally {
      setExporting(false);
    }
  };

  const input = 'px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-emerald-400 focus:border-transparent';
  const lbl = 'text-[11px] font-semibold text-gray-500 uppercase tracking-wider';

  return (
    <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50 p-3">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-7xl max-h-[92vh] flex flex-col">
        {/* header */}
        <div className="flex justify-between items-center px-6 py-4 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-gradient-to-br from-emerald-500 to-teal-600 rounded-xl"><Globe size={20} className="text-white" /></div>
            <div>
              <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                Web Leads
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5"><Radio size={10} /> LIVE</span>
              </h2>
              <p className="text-xs text-gray-500">Leads from your ad campaigns, as they arrive</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={exportCsv}
              disabled={exporting || loading || pagination.total === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
              title="Download what is shown below (with the current filters) as a CSV file"
            >
              {exporting ? <RefreshCw size={14} className="animate-spin" /> : <Download size={14} />}
              Export CSV
            </button>
            <button onClick={() => load({ silent: true })} disabled={refreshing || loading}
              className="p-2 text-gray-500 hover:text-gray-800 hover:bg-gray-100 rounded-lg disabled:opacity-50" title="Refresh">
              <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
            </button>
            <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg" aria-label="Close"><X size={20} /></button>
          </div>
        </div>

        {/* summary */}
        <div className="px-6 pt-4 grid grid-cols-3 gap-3 shrink-0">
          {[['Total', summary.total], ['Today', summary.today], ['Last 7 days', summary.last7]].map(([label, n]) => (
            <div key={label} className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-2.5">
              <p className={lbl}>{label}</p>
              <p className="text-xl font-extrabold text-gray-900">{n.toLocaleString()}</p>
            </div>
          ))}
        </div>

        {/* filters */}
        <form onSubmit={apply} noValidate className="px-6 pt-4 shrink-0">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
              <label className={lbl} htmlFor="wl-search">Search</label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input id="wl-search" type="text" value={draft.search} onChange={(e) => setDraft({ ...draft, search: e.target.value })}
                  placeholder="Name, phone, email, address…" className={`${input} pl-9 w-full`} />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <label className={lbl} htmlFor="wl-from">Received from</label>
              <input id="wl-from" type="date" value={draft.from} max={draft.to || undefined} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className={input} />
            </div>
            <div className="flex flex-col gap-1">
              <label className={lbl} htmlFor="wl-to">to</label>
              <input id="wl-to" type="date" value={draft.to} min={draft.from || undefined} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className={input} />
            </div>
            {fields.includes('debtType') && debtTypes.length > 0 && (
              <div className="flex flex-col gap-1">
                <label className={lbl} htmlFor="wl-type">Type of debt</label>
                <select id="wl-type" value={draft.debtType} onChange={(e) => setDraft({ ...draft, debtType: e.target.value })} className={`${input} bg-white`}>
                  <option value="">All</option>
                  {debtTypes.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            )}
            {fields.includes('debtAmount') && (
              <div className="flex flex-col gap-1">
                <span className={lbl}>Debt amount</span>
                <div className="flex items-center gap-1">
                  <input type="number" min="0" placeholder="Min" aria-label="Minimum debt amount" value={draft.minDebt} onChange={(e) => setDraft({ ...draft, minDebt: e.target.value })} className={`${input} w-24`} />
                  <span className="text-gray-400">–</span>
                  <input type="number" min="0" placeholder="Max" aria-label="Maximum debt amount" value={draft.maxDebt} onChange={(e) => setDraft({ ...draft, maxDebt: e.target.value })} className={`${input} w-24`} />
                </div>
              </div>
            )}
            {fields.includes('creditScore') && (
              <div className="flex flex-col gap-1">
                <span className={lbl}>Credit score</span>
                <div className="flex items-center gap-1">
                  <input type="number" placeholder="Min" aria-label="Minimum credit score" value={draft.minScore} onChange={(e) => setDraft({ ...draft, minScore: e.target.value })} className={`${input} w-20`} />
                  <span className="text-gray-400">–</span>
                  <input type="number" placeholder="Max" aria-label="Maximum credit score" value={draft.maxScore} onChange={(e) => setDraft({ ...draft, maxScore: e.target.value })} className={`${input} w-20`} />
                </div>
              </div>
            )}
            <button type="submit" className="px-4 py-2 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg">Apply</button>
            <button type="button" onClick={clear} className="px-4 py-2 text-sm font-semibold text-gray-600 border border-gray-200 hover:bg-gray-50 rounded-lg">Clear</button>
          </div>
        </form>

        {pending > 0 && (
          <div className="mx-6 mt-3 flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-2 text-sm shrink-0">
            <span className="text-emerald-800 font-semibold">{pending} new lead{pending === 1 ? '' : 's'} arrived</span>
            <button onClick={() => { setPage(1); if (page === 1) load({ silent: true }); }} className="text-emerald-700 font-bold hover:underline">Show</button>
          </div>
        )}

        {/* table */}
        <div className="px-6 py-4 overflow-auto flex-1 min-h-[200px]">
          {loading ? (
            <div className="flex items-center justify-center py-16"><RefreshCw size={24} className="animate-spin text-gray-300" /></div>
          ) : leads.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2 text-center">
              <Globe size={36} className="text-gray-300" />
              <p className="text-sm font-semibold text-gray-600">{filtersActive ? 'No leads match these filters' : 'No leads yet'}</p>
              <p className="text-xs text-gray-400">{filtersActive ? 'Try clearing the filters.' : 'Leads your ad team sends will appear here the moment they arrive.'}</p>
            </div>
          ) : (
            <table className="min-w-full text-sm border-collapse">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="px-3 py-2.5 text-left text-xs font-bold text-gray-600 uppercase tracking-wider whitespace-nowrap">Received</th>
                  {fields.map((f) => (
                    <th key={f} className="px-3 py-2.5 text-left text-xs font-bold text-gray-600 uppercase tracking-wider whitespace-nowrap">{labelOf(f)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {leads.map((lead) => (
                  <tr key={lead._id} onClick={() => setDetail(lead)} className="border-b border-gray-100 hover:bg-emerald-50/50 cursor-pointer transition-colors">
                    <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">{formatEasternTimeForDisplay(lead.receivedAt)}</td>
                    {fields.map((f) => (
                      <td key={f} className="px-3 py-2.5 text-gray-800 max-w-[260px] truncate" title={cellText(f, lead)}>{cellText(f, lead)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* pagination */}
        {pagination.pages > 1 && (
          <div className="flex items-center justify-between px-6 py-3 border-t border-gray-100 shrink-0">
            <p className="text-xs text-gray-500">{pagination.total.toLocaleString()} lead{pagination.total === 1 ? '' : 's'}</p>
            <div className="flex items-center gap-2">
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1 || loading}
                className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40"><ChevronLeft size={16} /></button>
              <span className="text-sm text-gray-600">{page} / {pagination.pages}</span>
              <button onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))} disabled={page >= pagination.pages || loading}
                className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40"><ChevronRight size={16} /></button>
            </div>
          </div>
        )}
      </div>

      {/* one lead, every field in full */}
      {detail && (
        <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-[60] p-4" onClick={() => setDetail(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center px-5 py-4 border-b border-gray-100">
              <h3 className="text-base font-bold text-gray-900">Lead details</h3>
              <button onClick={() => setDetail(null)} className="p-1 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100" aria-label="Close details"><X size={18} /></button>
            </div>
            <dl className="px-5 py-4 space-y-3">
              <div><dt className={lbl}>Received</dt><dd className="text-sm text-gray-800">{formatEasternTimeForDisplay(detail.receivedAt)}</dd></div>
              {fields.map((f) => (
                <div key={f}><dt className={lbl}>{labelOf(f)}</dt><dd className="text-sm text-gray-800 break-words whitespace-pre-wrap">{cellText(f, detail)}</dd></div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
};

export default WebLeadsModal;
