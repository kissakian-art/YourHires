/**
 * Cancelling a booking that has not been dispatched. Where a deposit was paid,
 * the person cancelling says how much the business keeps; the facts that bear
 * on that (how long ago it was booked, how soon the pickup is) are shown, and
 * the amount is left blank so it is always a deliberate choice.
 */
import { useState } from 'react';
import { X } from 'lucide-react';

interface Props {
  apiUrl: string;
  companyId: number;
  booking: any;
  currency: string;
  onClose: () => void;
  /** Called once the booking is cancelled. */
  onCancelled: () => void | Promise<void>;
}

const input = 'w-full bg-neo shadow-neo-inset-sm border-none p-3 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none';
const label = 'text-[12px] uppercase font-bold text-slate-500 block';

/** Whole calendar days from today to a date: negative means it has passed. */
const daysFromToday = (d: string) => {
  const then = new Date(d);
  const now = new Date();
  return Math.round((new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()
    - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
};
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

export default function CancelBookingModal({ apiUrl, companyId, booking: b, currency, onClose, onCancelled }: Props) {
  const held = b.depositPaid ? Number(b.depositAmount || 0) : 0;
  const [keep, setKeep] = useState('');
  const [method, setMethod] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const money = (n: number) => `${currency} ${n.toLocaleString()}`;
  const kept = keep.trim() === '' ? null : Number(keep);
  const keptValid = kept !== null && Number.isFinite(kept) && kept >= 0 && kept <= held;
  const refund = keptValid ? Math.round((held - kept) * 100) / 100 : null;

  const booked = b.bookingDate ? -daysFromToday(b.bookingDate) : null;
  const pickup = b.scheduledPickupDate ? daysFromToday(b.scheduledPickupDate) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (held > 0 && !keptValid) { setError(`Enter how much to keep, from 0 to ${held.toLocaleString()}.`); return; }
    if (refund && !method) { setError('Choose how the refund is being paid.'); return; }
    if (!reason.trim()) { setError('Say why the booking is being cancelled.'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${apiUrl}/api/bookings/${b.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-company-id': String(companyId) },
        body: JSON.stringify({ reason: reason.trim(), keep: held > 0 ? kept : undefined, refundMethod: refund ? method : undefined }),
      });
      if (!res.ok) { setError((await res.json().catch(() => ({}))).error || 'Could not cancel the booking.'); return; }
      await onCancelled();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <form
        role="dialog"
        aria-label={`Cancel booking ${b.bookingNumber}`}
        onSubmit={submit}
        noValidate
        className="w-full max-w-md max-h-[92vh] overflow-y-auto bg-neo shadow-neo-outset border border-slate-200/5 rounded-3xl p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/10 pb-3">
          <div className="min-w-0">
            <h3 className="text-sm font-black text-slate-800 dark:text-white">Cancel booking</h3>
            <p className="text-[12px] text-slate-500 break-words"><span className="font-mono">{b.bookingNumber}</span> · {b.customerName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600 cursor-pointer"><X size={18} /></button>
        </div>

        <dl className="text-xs space-y-1">
          <div className="flex justify-between"><dt className="text-slate-500">Deposit paid</dt><dd className="font-mono font-bold text-slate-800 dark:text-slate-200">{held > 0 ? `${money(held)}${b.depositMethod ? ` by ${String(b.depositMethod).replace('_', ' ')}` : ''}` : 'None'}</dd></div>
          {booked !== null && (
            <div className="flex justify-between"><dt className="text-slate-500">Booked</dt><dd className="font-bold text-slate-800 dark:text-slate-200">{booked <= 0 ? 'Today' : `${days(booked)} ago`}</dd></div>
          )}
          {pickup !== null && (
            <div className="flex justify-between"><dt className="text-slate-500">Pickup</dt>
              <dd className={`font-bold ${pickup <= 1 ? 'text-amber-600' : 'text-slate-800 dark:text-slate-200'}`}>
                {pickup === 0 ? 'Today' : pickup === 1 ? 'Tomorrow' : pickup > 1 ? `In ${days(pickup)}` : `${days(-pickup)} ago`}
              </dd>
            </div>
          )}
        </dl>

        {held > 0 && (
          <>
            <div className="space-y-1.5">
              <label htmlFor="cancel-keep" className={label}>Amount to keep *</label>
              <input id="cancel-keep" autoFocus type="number" min={0} max={held} value={keep} onChange={e => setKeep(e.target.value)}
                placeholder="Type 0 to refund everything" className={`${input} font-mono`} />
              <p className="text-[12px] text-slate-500 flex justify-between">
                <span>Refund to customer</span>
                <span className="font-mono font-bold">{refund === null ? '—' : money(refund)}</span>
              </p>
            </div>
            {!!refund && (
              <div className="space-y-1.5">
                <label htmlFor="cancel-method" className={label}>Refund paid by *</label>
                <select id="cancel-method" value={method} onChange={e => setMethod(e.target.value)} className={input}>
                  <option value="">Choose…</option>
                  <option value="cash">Cash</option>
                  <option value="mobile_money">Mobile money</option>
                  <option value="bank_transfer">Bank transfer</option>
                </select>
              </div>
            )}
          </>
        )}

        <div className="space-y-1.5">
          <label htmlFor="cancel-reason" className={label}>Reason *</label>
          <textarea id="cancel-reason" rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)}
            placeholder="e.g. Customer postponed the job" className={input} />
        </div>

        {error && <p role="alert" className="text-[12px] text-red-500">{error}</p>}
        {!!refund && <p className="text-[12px] text-slate-500">Hand over or send the {money(refund)} yourself; this records it.</p>}

        <div className="flex justify-end gap-3 border-t border-slate-200/10 pt-4">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold text-slate-600 dark:text-slate-400 cursor-pointer">Keep booking</button>
          <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer">
            {saving ? 'Cancelling…' : 'Cancel booking'}
          </button>
        </div>
      </form>
    </div>
  );
}
