import React, { useState, useEffect, useMemo } from 'react';
import { X, WalletCards, Loader, Check } from 'lucide-react';
import axios from '../utils/axios';
import toast from 'react-hot-toast';

// Main-org-admin tool: pick, in one go, the Multi Vendor LOGINS that get "Vendor Paid".
// Those logins see a "Paid to You" column in their Payment Status, and the admin can mark each
// Cleared sale of their vendors as paid out (Payment Status -> Multi Vendors -> CPA Vendors).
// It is per login, so two logins covering the same lead vendors can differ: tick only one.
const VendorPaidSetupModal = ({ isOpen, onClose, onSaved }) => {
  const [accounts, setAccounts] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    setLoading(true);
    setFilter('');
    axios.get('/api/multivendor/payment-status/admin/vendor-paid-accounts')
      .then((res) => {
        if (cancelled) return;
        const data = res.data?.data || [];
        setAccounts(data);
        setSelected(new Set(data.filter((a) => a.vendorPaidTracking === true).map((a) => a._id)));
      })
      .catch(() => { if (!cancelled) toast.error('Failed to load Multi Vendor logins'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter((a) =>
      a.name.toLowerCase().includes(q) ||
      (a.email || '').toLowerCase().includes(q) ||
      (a.organization || '').toLowerCase().includes(q) ||
      a.vendors.some((v) => v.toLowerCase().includes(q))
    );
  }, [accounts, filter]);

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  // "Select all" / "Clear" act on what is currently listed (so they respect the search box)
  const selectListed = () => setSelected((prev) => new Set([...prev, ...visible.map((a) => a._id)]));
  const clearListed = () => setSelected((prev) => {
    const hide = new Set(visible.map((a) => a._id));
    return new Set([...prev].filter((id) => !hide.has(id)));
  });

  const save = async () => {
    setSaving(true);
    try {
      const res = await axios.put('/api/multivendor/payment-status/admin/vendor-paid-accounts', { accountIds: [...selected] });
      if (res.data?.success) {
        toast.success(selected.size === 0 ? 'Vendor Paid turned off for every login' : `Vendor Paid turned on for ${selected.size} login${selected.size === 1 ? '' : 's'}`);
        onSaved?.();
        onClose();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col">
        <div className="flex justify-between items-center p-6 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-gradient-to-br from-emerald-500 to-teal-600 rounded-xl">
              <WalletCards size={20} className="text-white" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Vendor Paid — choose logins</h2>
              <p className="text-xs text-gray-500">Only the ticked Multi Vendor logins get the &quot;Paid to You&quot; column.</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition-colors" aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="px-6 pt-4 pb-2 shrink-0 space-y-2">
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search by name, email or lead vendor…"
            className="w-full px-3 py-2 border-2 border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-emerald-400 focus:border-transparent"
          />
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-gray-500">{selected.size} selected</span>
            <span className="flex gap-3">
              <button type="button" onClick={selectListed} className="font-bold text-emerald-600 hover:text-emerald-700">Select all</button>
              <button type="button" onClick={clearListed} className="font-bold text-gray-500 hover:text-gray-700">Clear</button>
            </span>
          </div>
        </div>

        <div className="px-6 pb-4 overflow-y-auto flex-1">
          {loading ? (
            <div className="flex items-center justify-center py-10"><Loader size={20} className="animate-spin text-gray-400" /></div>
          ) : visible.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">{accounts.length === 0 ? 'No Multi Vendor logins yet.' : 'No login matches your search.'}</p>
          ) : (
            <ul className="space-y-1.5">
              {visible.map((a) => {
                const on = selected.has(a._id);
                return (
                  <li key={a._id}>
                    <label className={`flex items-start gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${on ? 'border-emerald-300 bg-emerald-50' : 'border-gray-200 hover:bg-gray-50'}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(a._id)} className="h-4 w-4 mt-1 accent-emerald-600" />
                      <span className="flex-1 min-w-0">
                        <span className={`block text-sm font-semibold ${a.isActive ? 'text-gray-800' : 'text-gray-400'}`}>
                          {a.name}
                          {!a.isActive && <span className="ml-2 text-[10px] font-bold text-gray-400 uppercase">inactive</span>}
                        </span>
                        <span className="block text-xs text-gray-500 truncate">{a.email}{a.organization ? ` · ${a.organization}` : ''}</span>
                        <span className="block text-[11px] text-gray-400 mt-0.5">Vendors: {a.vendors.length ? a.vendors.join(', ') : '—'}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2 p-4 border-t border-gray-100 shrink-0">
          <button onClick={onClose} disabled={saving} className="px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100 rounded-xl disabled:opacity-50">Cancel</button>
          <button onClick={save} disabled={saving || loading}
            className="px-4 py-2 text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-teal-600 rounded-xl hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 flex items-center gap-1.5">
            {saving ? <Loader size={15} className="animate-spin" /> : <Check size={15} />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
};

export default VendorPaidSetupModal;
