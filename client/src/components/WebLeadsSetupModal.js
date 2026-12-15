import React, { useState, useEffect, useMemo } from 'react';
import { X, Globe, Loader, Copy, Check, KeyRound, RefreshCw } from 'lucide-react';
import axios, { apiBaseURL } from '../utils/axios';
import toast from 'react-hot-toast';
import { formatEasternTimeForDisplay } from '../utils/dateUtils';

// Superadmin / main org admin: set up "Web Leads" for ONE user.
//   1. switch it on for the user (only then does the user get a Web Leads button),
//   2. choose which of the 8 fields the ad team may send,
//   3. share the JSON format and the endpoint shown here with the ad team.
// The endpoint is secret to this user; every lead posted to it lands in this user's Web Leads.

const baseUrl = () => ((apiBaseURL || '').replace(/\/+$/, '') || window.location.origin);

const CopyButton = ({ text, label = 'Copy' }) => {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      toast.error('Could not copy - select the text and copy it manually');
    }
  };
  return (
    <button type="button" onClick={copy}
      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors">
      {done ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
      {done ? 'Copied' : label}
    </button>
  );
};

const WebLeadsSetupModal = ({ user, onClose, onChanged }) => {
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [fields, setFields] = useState([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    axios.get(`/api/web-leads/admin/${user._id}`)
      .then((res) => {
        if (cancelled) return;
        const d = res.data.data;
        setConfig(d);
        setEnabled(d.enabled);
        setFields(d.fields);
      })
      .catch((err) => {
        if (cancelled) return;
        toast.error(err.response?.data?.message || 'Failed to load Web Leads setup');
        onClose();
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user._id]);

  const catalog = useMemo(() => config?.catalog || [], [config]);
  const toggleField = (key) => setFields((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const allSelected = catalog.length > 0 && fields.length === catalog.length;

  const dirty = config && (enabled !== config.enabled || (enabled && [...fields].sort().join() !== [...config.fields].sort().join()));

  const save = async () => {
    if (enabled && fields.length === 0) {
      toast.error('Select at least one field');
      return;
    }
    setSaving(true);
    try {
      // turning off keeps the saved fields and the endpoint, so switching back on reuses them
      const body = enabled ? { enabled: true, fields } : { enabled: false };
      const res = await axios.put(`/api/web-leads/admin/${user._id}`, body);
      const d = res.data.data;
      setConfig(d);
      setEnabled(d.enabled);
      setFields(d.fields);
      toast.success(res.data.message);
      onChanged?.(d.enabled);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const regenerate = async () => {
    setRegenerating(true);
    try {
      const res = await axios.post(`/api/web-leads/admin/${user._id}/regenerate-key`);
      setConfig(res.data.data);
      setConfirmRegen(false);
      toast.success(res.data.message);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create a new endpoint');
    } finally {
      setRegenerating(false);
    }
  };

  // What the ad team sends: one JSON object with the saved fields (an array of up to 100 also works)
  const payload = useMemo(() => {
    if (!config) return '';
    const obj = {};
    for (const f of catalog) if (config.fields.includes(f.key)) obj[f.key] = f.example;
    return JSON.stringify(obj, null, 2);
  }, [config, catalog]);

  const endpoint = config?.endpointPath ? `${baseUrl()}${config.endpointPath}` : '';
  const curl = endpoint
    ? `curl -X POST "${endpoint}" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(JSON.parse(payload || '{}'))}'`
    : '';
  const live = config && config.enabled && config.fields.length > 0 && endpoint;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="flex justify-between items-center p-6 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-gradient-to-br from-emerald-500 to-teal-600 rounded-xl"><Globe size={20} className="text-white" /></div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Web Leads — {user.name}</h2>
              <p className="text-xs text-gray-500">Leads your ad team sends arrive straight in this user&apos;s Web Leads window.</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100" aria-label="Close"><X size={20} /></button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-6">
          {loading ? (
            <div className="flex justify-center py-12"><Loader size={22} className="animate-spin text-gray-400" /></div>
          ) : (
            <>
              {/* 1. switch */}
              <section>
                <div className="flex items-center justify-between rounded-xl border border-gray-200 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-gray-800">Web Leads for this user</p>
                    <p className="text-xs text-gray-500">{enabled ? 'On — the user sees a Web Leads button on their dashboard.' : 'Off — the user has no Web Leads button.'}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label="Web Leads on or off"
                    onClick={() => setEnabled((v) => !v)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${enabled ? 'bg-emerald-500' : 'bg-gray-300'}`}
                  >
                    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
                  </button>
                </div>
              </section>

              {/* 2. fields */}
              {enabled && (
                <section>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold text-gray-800">What data do you receive?</p>
                    <button type="button" onClick={() => setFields(allSelected ? [] : catalog.map((f) => f.key))}
                      className="text-xs font-bold text-emerald-600 hover:text-emerald-700">
                      {allSelected ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {catalog.map((f) => {
                      const on = fields.includes(f.key);
                      return (
                        <label key={f.key} className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${on ? 'border-emerald-300 bg-emerald-50' : 'border-gray-200 hover:bg-gray-50'}`}>
                          <input type="checkbox" checked={on} onChange={() => toggleField(f.key)} className="h-4 w-4 accent-emerald-600" />
                          <span className="flex-1 text-sm font-semibold text-gray-800">{f.label}</span>
                          <code className="text-[11px] text-gray-400">{f.key}</code>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-gray-400 mt-2">Any value is accepted for these fields — letters, numbers, symbols, anything. Nothing is rejected for its format.</p>
                </section>
              )}

              {/* 3. what to share */}
              {live ? (
                <section className="space-y-4">
                  {dirty && (
                    <p className="text-xs font-semibold text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      You changed the selection — press Save so the format and endpoint below match.
                    </p>
                  )}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-sm font-semibold text-gray-800">1. JSON format for the ad team</p>
                      <CopyButton text={payload} />
                    </div>
                    <pre className="bg-gray-900 text-emerald-300 text-xs rounded-xl p-4 overflow-x-auto">{payload}</pre>
                    <p className="text-[11px] text-gray-400 mt-1">Send one lead as a JSON object like this. A JSON array of up to 100 such objects also works.</p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-sm font-semibold text-gray-800">2. API endpoint</p>
                      <CopyButton text={endpoint} />
                    </div>
                    <div className="flex items-start gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5">
                      <span className="text-[11px] font-bold text-white bg-emerald-600 rounded px-1.5 py-0.5 mt-0.5">POST</span>
                      <code className="text-xs text-gray-800 break-all select-all">{endpoint}</code>
                    </div>
                    <p className="text-[11px] text-gray-400 mt-1">Header: <code>Content-Type: application/json</code>. Keep this link private — it belongs to this user only.</p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-sm font-semibold text-gray-800">Test it (cURL)</p>
                      <CopyButton text={curl} />
                    </div>
                    <pre className="bg-gray-900 text-gray-200 text-[11px] rounded-xl p-4 overflow-x-auto whitespace-pre-wrap break-all">{curl}</pre>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 px-4 py-3">
                    <p className="text-xs text-gray-600">
                      {config.stats.total} lead{config.stats.total === 1 ? '' : 's'} received
                      {config.stats.lastReceivedAt ? ` · last ${formatEasternTimeForDisplay(config.stats.lastReceivedAt)}` : ''}
                    </p>
                    {confirmRegen ? (
                      <span className="flex items-center gap-2 text-xs">
                        <span className="text-gray-600">The current endpoint stops working. Continue?</span>
                        <button onClick={regenerate} disabled={regenerating} className="px-2.5 py-1 font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50">
                          {regenerating ? <Loader size={12} className="animate-spin" /> : 'Create new'}
                        </button>
                        <button onClick={() => setConfirmRegen(false)} disabled={regenerating} className="px-2.5 py-1 font-bold text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
                      </span>
                    ) : (
                      <button onClick={() => setConfirmRegen(true)} className="inline-flex items-center gap-1 text-xs font-bold text-gray-500 hover:text-red-600">
                        <KeyRound size={13} /> New endpoint
                      </button>
                    )}
                  </div>
                </section>
              ) : (
                enabled && config && (
                  <p className="text-xs text-gray-500 flex items-center gap-1.5"><RefreshCw size={12} /> Press Save to get the JSON format and the endpoint.</p>
                )
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 p-4 border-t border-gray-100 shrink-0">
          <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100 rounded-xl">Close</button>
          <button onClick={save} disabled={saving || loading || !dirty}
            className="px-4 py-2 text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-teal-600 rounded-xl hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 flex items-center gap-1.5">
            {saving ? <Loader size={15} className="animate-spin" /> : <Check size={15} />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
};

export default WebLeadsSetupModal;
