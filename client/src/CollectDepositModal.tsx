/**
 * Taking a booking's deposit: how it was paid is always asked, so the cash,
 * mobile money and bank figures match what is really in each.
 */
import { useState } from 'react';
import { X } from 'lucide-react';

export function PaymentMethodSelect({ id, value, onChange }: { id: string; value: string; onChange: (method: string) => void }) {
  return (
    <select id={id} value={value} onChange={e => onChange(e.target.value)}
      className="w-full bg-neo shadow-neo-inset-sm border-none p-3 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer">
      <option value="">Choose…</option>
      <option value="cash">Cash</option>
      <option value="mobile_money">Mobile money</option>
      <option value="bank_transfer">Bank transfer</option>
    </select>
  );
}

interface Props {
  booking: any;
  currency: string;
  onClose: () => void;
  /** Throws with a readable message if the server refuses. */
  onCollect: (method: string) => Promise<void>;
}

export default function CollectDepositModal({ booking: b, currency, onClose, onCollect }: Props) {
  const [method, setMethod] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const amount = `${currency} ${Number(b.depositAmount || 0).toLocaleString()}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!method) { setError('Choose how the deposit was paid.'); return; }
    setSaving(true);
    setError('');
    try {
      await onCollect(method);
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <form role="dialog" aria-label={`Collect deposit for ${b.bookingNumber}`} onSubmit={submit} noValidate
        className="w-full max-w-sm bg-neo shadow-neo-outset border border-slate-200/5 rounded-3xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/10 pb-3">
          <div className="min-w-0">
            <h3 className="text-sm font-black text-slate-800 dark:text-white">Collect deposit</h3>
            <p className="text-[12px] text-slate-500 break-words"><span className="font-mono">{b.bookingNumber}</span> · {b.customerName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600 cursor-pointer"><X size={18} /></button>
        </div>
        <p className="text-lg font-extrabold text-slate-900 dark:text-white">{amount}</p>
        <div className="space-y-1.5">
          <label htmlFor="collect-method" className="text-[12px] uppercase font-bold text-slate-500 block">Paid by *</label>
          <PaymentMethodSelect id="collect-method" value={method} onChange={m => { setMethod(m); setError(''); }} />
        </div>
        {error && <p role="alert" className="text-[12px] text-red-500">{error}</p>}
        <div className="flex justify-end gap-3 border-t border-slate-200/10 pt-4">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-neo shadow-neo-outset text-xs font-bold text-slate-600 dark:text-slate-400 cursor-pointer">Not now</button>
          <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer">
            {saving ? 'Saving…' : 'Record payment'}
          </button>
        </div>
      </form>
    </div>
  );
}
