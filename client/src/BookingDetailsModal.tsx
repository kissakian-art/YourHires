/**
 * Everything about one booking: who, where, when, what is being hired, the money,
 * and the order and invoices that came out of it. The actions available on the
 * bookings table (collect deposit, dispatch, receipt) are offered here too.
 */
import { useEffect } from 'react';
import { X } from 'lucide-react';

interface Props {
  booking: any;
  order?: any;
  invoices: any[];
  currency: string;
  onClose: () => void;
  onReceipt: () => void;
  /** Left out when the action doesn't apply to this booking. */
  onCollectDeposit?: () => void;
  onDispatch?: () => void;
  onCancel?: () => void;
}

const day = (d?: string | null) => (d ? String(d).split('T')[0] : '—');

function Fact({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] uppercase font-bold text-slate-400">{title}</p>
      <p className="text-sm text-slate-800 dark:text-slate-200 break-words">{children}</p>
    </div>
  );
}

const heading = 'text-[12px] font-black uppercase tracking-wide text-orange-600';

export default function BookingDetailsModal({ booking: b, order, invoices, currency, onClose, onReceipt, onCollectDeposit, onDispatch, onCancel }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const money = (n: unknown) => `${currency} ${Number(n || 0).toLocaleString()}`;
  const lines: any[] = b.lineItems || [];
  const total = Number(b.estimatedTotalCost || 0);
  const deposit = Number(b.depositAmount || 0);
  const paid = b.depositPaid ? deposit : 0;

  const describe = (l: any) => {
    if (l.asset) return { name: l.asset.name, note: `Serial ${l.asset.serialNumber}` };
    if (l.item) return { name: l.item.name, note: l.item.category };
    if (l.consumable) return { name: l.consumable.name, note: `Sold${l.unitOfMeasure ? ` per ${l.unitOfMeasure.name || l.unitOfMeasure.abbreviation}` : ''}` };
    return { name: 'Item no longer in the catalogue', note: '' };
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-label={`Booking ${b.bookingNumber}`}
        onClick={e => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[92vh] flex flex-col bg-neo shadow-neo-outset border border-slate-200/5 rounded-3xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/10 px-6 sm:px-8 py-5 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-slate-800 dark:text-white font-mono break-all">{b.bookingNumber}</h3>
            <p className="text-[12px] text-slate-400">
              <span className="uppercase font-bold">{b.status}</span> · booked {day(b.bookingDate)}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="w-9 h-9 shrink-0 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm flex items-center justify-center text-slate-400 active-shrink cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <div className="overflow-y-auto px-6 sm:px-8 py-5 space-y-6">
          <section className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <Fact title="Customer">{b.customerName}</Fact>
            <Fact title="Contact">{b.contactInfo || '—'}</Fact>
            <Fact title="Booking type">{b.bookingType === 'function' ? 'Internal function hire' : 'Customer rental'}</Fact>
            <Fact title="Pickup">{day(b.scheduledPickupDate)}</Fact>
            <Fact title="Expected return">{day(b.scheduledReturnDate)}</Fact>
            <Fact title="Site / delivery">{b.siteAddress || '—'}</Fact>
          </section>

          <section className="space-y-2">
            <h4 className={heading}>What is booked</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[11px] uppercase font-black text-slate-400 border-b border-slate-200/10">
                    <th className="py-2 pr-3">Item</th>
                    <th className="py-2 px-3 text-right">Qty</th>
                    <th className="py-2 px-3 text-right">Rate</th>
                    <th className="py-2 px-3 text-right">Days</th>
                    <th className="py-2 pl-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/10">
                  {lines.length === 0 && <tr><td colSpan={5} className="py-3 text-slate-400">No lines recorded.</td></tr>}
                  {lines.map(l => {
                    const d = describe(l);
                    return (
                      <tr key={l.id}>
                        <td className="py-2 pr-3">
                          <span className="block font-bold text-slate-800 dark:text-slate-200">{d.name}</span>
                          <span className="block text-[11px] text-slate-500">{d.note}</span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono">{l.quantity}</td>
                        <td className="py-2 px-3 text-right font-mono whitespace-nowrap">{money(l.dailyRateAtBooking)}</td>
                        <td className="py-2 px-3 text-right font-mono">{l.itemType === 'consumable' ? '—' : l.estimatedRentalDays}</td>
                        <td className="py-2 pl-3 text-right font-mono font-bold whitespace-nowrap">{money(l.estimatedLineTotal)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="ml-auto w-full sm:w-72 space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-slate-500">Booking total</span><span className="font-mono font-bold">{money(total)}</span></div>
            <div className="flex justify-between">
              <span className="text-slate-500">Deposit {b.depositPaid ? 'paid' : 'to collect'}</span>
              <span className={`font-mono font-bold ${b.depositPaid ? 'text-green-600' : 'text-amber-500'}`}>{money(deposit)}</span>
            </div>
            {b.status !== 'cancelled' && b.depositPaidDate && <div className="flex justify-between text-[12px] text-slate-400"><span>Paid on</span><span>{day(b.depositPaidDate)}{b.depositMethod ? ` by ${String(b.depositMethod).replace('_', ' ')}` : ''}</span></div>}
            {b.status !== 'cancelled' && (
              <div className="flex justify-between border-t border-slate-200/10 pt-1"><span className="text-slate-500">Balance after deposit</span><span className="font-mono font-bold">{money(total - paid)}</span></div>
            )}
          </section>

          {b.status === 'cancelled' && (
            <section className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
              <h4 className={heading}>Cancelled</h4>
              <p>{day(b.cancelledAt)}{b.cancelledBy ? ` by ${b.cancelledBy}` : ''}</p>
              {b.cancellationReason && <p className="whitespace-pre-wrap">Reason: {b.cancellationReason}</p>}
              {b.depositPaid && (
                <p className="font-bold">
                  Kept {money(b.cancellationKept)} · refunded {money(b.cancellationRefund)}
                  {b.refundMethod ? ` by ${String(b.refundMethod).replace('_', ' ')}` : ''}
                </p>
              )}
            </section>
          )}

          {(order || invoices.length > 0) && (
            <section className="space-y-2">
              <h4 className={heading}>Order and invoices</h4>
              {order && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Dispatched as rental order <span className="font-mono font-bold">{order.companyOrderNumber}</span> · {order.status}
                  {order.actualReturnDate ? ` · returned ${day(order.actualReturnDate)}` : ''}
                </p>
              )}
              {invoices.map(inv => (
                <p key={inv.id} className="text-xs text-slate-600 dark:text-slate-300">
                  Invoice <span className="font-mono font-bold">{inv.referenceNumber}</span> · {money(inv.amount)} · paid {money(inv.amountPaid)}
                  {inv.efrisFDN ? ` · URA FDN ${inv.efrisFDN}` : ''}
                </p>
              ))}
            </section>
          )}

          {(b.notes || b.customerNotes) && (
            <section className="space-y-2">
              <h4 className={heading}>Notes</h4>
              {[b.notes, b.customerNotes].filter(Boolean).map((n, i) => (
                <p key={i} className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{n}</p>
              ))}
            </section>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200/10 px-6 sm:px-8 py-4 shrink-0">
          {onCancel && (
            <button onClick={onCancel} className="mr-auto px-4 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold text-red-600 active-shrink cursor-pointer">Cancel booking</button>
          )}
          <button onClick={onReceipt} className="px-4 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold text-slate-600 dark:text-slate-400 active-shrink cursor-pointer">Receipt</button>
          {onCollectDeposit && (
            <button onClick={onCollectDeposit} className="px-4 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold text-amber-600 active-shrink cursor-pointer">Collect {money(deposit)}</button>
          )}
          {onDispatch && (
            <button onClick={onDispatch} className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold active-shrink cursor-pointer">Dispatch Order</button>
          )}
        </div>
      </div>
    </div>
  );
}
