/**
 * The customer on a new booking: search the business's customers by name or
 * phone, or add a new one on the spot. The rest of their details (ID,
 * guarantor) are filled in later under Customers.
 */
import { useState } from 'react';
import { Search, UserPlus, X, Check } from 'lucide-react';

export interface PickableCustomer {
  id: number;
  name: string;
  contactInfo?: string | null;
  phone?: string | null;
  isOnWatchList?: boolean;
  watchListReason?: string | null;
}

interface Props {
  apiUrl: string;
  companyId: number;
  customers: PickableCustomer[];
  selected: PickableCustomer | null;
  onSelect: (customer: PickableCustomer | null) => void;
  /** Called after a customer is added, so the app's list includes them. */
  onCreated: () => void | Promise<void>;
  canCreate: boolean;
}

const input = 'w-full bg-neo shadow-neo-inset-sm border-none p-3 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none';
const label = 'text-[12px] uppercase font-bold text-slate-500 block';

export default function BookingCustomerPicker({ apiUrl, companyId, customers, selected, onSelect, onCreated, canCreate }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<{ name: string; phone: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const q = query.trim().toLowerCase();
  const matches = customers
    .filter(c => !q || c.name.toLowerCase().includes(q) || (c.phone || '').includes(q) || (c.contactInfo || '').toLowerCase().includes(q))
    .slice(0, 8);

  const pick = (c: PickableCustomer) => {
    onSelect(c);
    setQuery('');
    setOpen(false);
  };

  const startAdding = () => {
    const typed = query.trim();
    const isPhone = /^[+\d][\d\s()-]*$/.test(typed);
    setAdding({ name: isPhone ? '' : typed, phone: isPhone ? typed : '' });
    setError('');
    setOpen(false);
  };

  const save = async () => {
    if (!adding) return;
    const name = adding.name.trim();
    const phone = adding.phone.trim();
    if (!name || !phone) { setError('Enter the customer’s name and phone number.'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${apiUrl}/api/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-company-id': String(companyId) },
        body: JSON.stringify({ name, phone, contactInfo: phone, customerType: 'INDIVIDUAL' }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || 'Could not add the customer.'); return; }
      await onCreated();
      setAdding(null);
      pick(body);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  };

  if (selected) {
    return (
      <div className="space-y-1.5">
        <span className={label}>Customer *</span>
        <div className="flex items-center gap-3 bg-neo shadow-neo-inset-sm p-3 rounded-xl">
          <Check size={14} className="text-green-600 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">{selected.name}</p>
            <p className="text-[12px] text-slate-500 truncate">{selected.phone || selected.contactInfo || 'No contact on record'}</p>
          </div>
          <button type="button" onClick={() => onSelect(null)} className="text-[12px] font-bold text-orange-600 hover:text-orange-700 cursor-pointer">Change</button>
        </div>
        {selected.isOnWatchList && (
          <p className="text-[12px] font-bold text-red-500">On the watch list{selected.watchListReason ? `: ${selected.watchListReason}` : ''}</p>
        )}
      </div>
    );
  }

  if (adding) {
    return (
      <div className="space-y-2 border border-orange-500/30 rounded-2xl p-3">
        <div className="flex items-center justify-between">
          <span className={label}>New customer</span>
          <button type="button" onClick={() => setAdding(null)} aria-label="Cancel new customer" className="text-slate-400 hover:text-slate-600 cursor-pointer"><X size={14} /></button>
        </div>
        <input autoFocus={!adding.name} aria-label="New customer name" value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })}
          placeholder="Full name or business name *" className={input} />
        <input autoFocus={!!adding.name} aria-label="New customer phone" value={adding.phone} onChange={e => setAdding({ ...adding, phone: e.target.value })}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
          placeholder="Phone number *, e.g. 0772 123456" className={input} />
        {error && <p className="text-[12px] text-red-500">{error}</p>}
        <button type="button" onClick={save} disabled={saving}
          className="w-full py-2 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl active-shrink cursor-pointer">
          {saving ? 'Saving…' : 'Save customer'}
        </button>
        <p className="text-[11px] text-slate-400">Add their ID and guarantor later under Customers.</p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className={label}>Customer *</span>
        {canCreate && (
          <button type="button" onClick={startAdding} className="flex items-center gap-1 text-[12px] font-bold text-orange-600 hover:text-orange-700 cursor-pointer">
            <UserPlus size={13} /> New customer
          </button>
        )}
      </div>
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          role="combobox"
          aria-expanded={open}
          aria-label="Search customers"
          value={query}
          onChange={e => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); if (matches.length === 1) pick(matches[0]); }
            if (e.key === 'Escape') setOpen(false);
          }}
          placeholder="Search by name or phone…"
          className={`${input} pl-9`}
        />
        {open && (
          // Keeps the input focused while clicking inside the list.
          <div onMouseDown={e => e.preventDefault()} className="absolute z-20 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl">
            {matches.map(c => (
              <button key={c.id} type="button" onClick={() => pick(c)} className="w-full text-left px-3 py-2 hover:bg-orange-500/10 cursor-pointer">
                <span className="block text-xs font-bold text-slate-800 dark:text-slate-200">{c.name}</span>
                <span className="block text-[12px] text-slate-500">{c.phone || c.contactInfo || 'No contact'}</span>
              </button>
            ))}
            {matches.length === 0 && <p className="px-3 py-2 text-[12px] text-slate-400">No customer matches “{query.trim()}”.</p>}
            {canCreate && (
              <button type="button" onClick={startAdding} className="w-full flex items-center gap-1.5 px-3 py-2 border-t border-slate-200 dark:border-slate-700 text-[12px] font-bold text-orange-600 hover:bg-orange-500/10 cursor-pointer">
                <UserPlus size={13} /> Add {query.trim() ? `“${query.trim()}”` : 'a new customer'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
