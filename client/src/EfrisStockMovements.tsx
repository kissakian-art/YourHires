/**
 * Consumable stock as reported to URA, shown under Consumable Stock (it used to
 * sit in Settings). Movements go to URA on their own (opening stock on
 * registration, restocks, received purchase orders, stock used); this is where
 * one URA did not take is found and sent again. Problems are listed first.
 */
import { useEffect, useState } from 'react';
import { ShieldCheck, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import type { StockMovement } from './efris-types';

const STYLE: Record<string, string> = {
  ACCEPTED: 'text-emerald-600 bg-emerald-500/10',
  UNCERTAIN: 'text-amber-600 bg-amber-500/10',
  PENDING: 'text-slate-500 bg-slate-500/10',
  FAILED: 'text-red-500 bg-red-500/10',
};
const LABEL: Record<string, string> = { ACCEPTED: 'At URA', UNCERTAIN: 'No answer', PENDING: 'Sending', FAILED: 'Not sent' };

export default function EfrisStockMovements({ apiUrl, startOpen, reloadKey }: { apiUrl: string; startOpen?: boolean; reloadKey?: unknown }) {
  const [list, setList] = useState<StockMovement[] | null>(null);
  const [expanded, setExpanded] = useState(!!startOpen);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [supplier, setSupplier] = useState({ name: '', tin: '' });
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = async () => {
    try {
      const res = await fetch(`${apiUrl}/api/efris/stock-movements`);
      if (res.ok) setList(await res.json());
    } catch { /* stays as it was */ }
  };
  useEffect(() => { load(); }, [reloadKey]);
  useEffect(() => { if (startOpen) setExpanded(true); }, [startOpen]);

  if (!list) return null;
  const problems = list.filter(m => m.status !== 'ACCEPTED');
  const shown = showAll ? list : problems;
  const needsSupplier = (m: StockMovement) =>
    m.direction === 'INCREASE' && (m.stockInType === '101' || m.stockInType === '102') && !m.supplierName;

  const retry = async (m: StockMovement) => {
    if (m.status === 'UNCERTAIN' && !window.confirm('Send this to URA again? Only do this after checking URA does not already have it.')) return;
    setBusy(m.id); setMsg(null);
    try {
      const res = await fetch(`${apiUrl}/api/efris/stock-movements/${m.id}/retry`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          force: m.status === 'UNCERTAIN',
          ...(needsSupplier(m) ? { supplierName: supplier.name.trim(), supplierTin: supplier.tin.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'URA did not take it.');
      setMsg({ kind: 'ok', text: data.message || 'Sent to URA.' }); setOpen(null);
      await load();
    } catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
    finally { setBusy(null); }
  };

  return (
    <div className="bg-neo shadow-neo-outset border border-slate-200/5 p-5 rounded-2xl space-y-3">
      <button onClick={() => setExpanded(v => !v)} className="w-full flex items-center justify-between gap-3 cursor-pointer text-left">
        <span className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase flex items-center gap-2">
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Stock reported to URA
        </span>
        {problems.length > 0
          ? <span className="flex items-center gap-1 text-[12px] font-bold text-amber-600 dark:text-amber-400"><AlertTriangle size={13} /> {problems.length} did not reach URA</span>
          : list.length === 0
            ? <span className="text-[12px] text-slate-400">Nothing reported yet</span>
            : <span className="flex items-center gap-1 text-[12px] font-bold text-emerald-600 dark:text-emerald-400"><ShieldCheck size={13} /> All {list.length} at URA</span>}
      </button>

      {expanded && (
        <>
          <p className="text-[12px] text-slate-500 leading-relaxed">
            Only consumables carry stock at URA; hired items are services. Stock goes to URA on its own:
            opening stock when a consumable is registered, restocks, received purchase orders and stock used.
            A sale reduces URA's stock through its fiscal invoice.
          </p>
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-slate-500">{showAll ? `All ${list.length} movements` : `${problems.length} needing attention`}</span>
            {list.length > problems.length && (
              <button onClick={() => setShowAll(v => !v)} className="text-[12px] font-bold text-orange-600 dark:text-orange-400 hover:underline cursor-pointer">
                {showAll ? 'Show only problems' : 'Show all movements'}
              </button>
            )}
          </div>
          {msg && <p className={`rounded-lg p-2 text-[12px] ${msg.kind === 'ok' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>{msg.text}</p>}
          {shown.length === 0 ? (
            <p className="text-[12px] text-slate-400 text-center py-4">{list.length ? 'Nothing needs attention.' : 'Nothing reported to URA yet.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/10 text-[12px] text-slate-500 uppercase font-black">
                    <th className="p-2">Reference</th><th className="p-2">Movement</th><th className="p-2">When</th><th className="p-2 text-center">URA</th><th className="p-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/10">
                  {shown.map(m => [
                    <tr key={m.id}>
                      <td className="p-2 font-mono text-slate-600 dark:text-slate-400">{m.reference}</td>
                      <td className="p-2 text-slate-500">
                        {m.direction === 'INCREASE' ? 'In' : 'Out'} · {m.typeLabel}
                        {m.supplierName && <span className="block text-[11px] text-slate-400">{m.supplierName}</span>}
                      </td>
                      <td className="p-2 font-mono text-[12px] text-slate-400">{m.createdAt?.split('T')[0]}</td>
                      <td className="p-2 text-center">
                        <span className={`text-[11px] font-black uppercase px-1.5 py-0.5 rounded-full whitespace-nowrap ${STYLE[m.status] || STYLE.FAILED}`}>{LABEL[m.status] || m.status}</span>
                      </td>
                      <td className="p-2 text-right">
                        {m.status !== 'ACCEPTED' && (
                          <button onClick={() => { setOpen(open === m.id ? null : m.id); setSupplier({ name: '', tin: '' }); }}
                            className="text-[12px] font-bold text-orange-600 dark:text-orange-400 hover:underline cursor-pointer whitespace-nowrap">
                            {open === m.id ? 'Close' : 'Fix & send'}
                          </button>
                        )}
                      </td>
                    </tr>,
                    open === m.id ? (
                      <tr key={`${m.id}-fix`}>
                        <td colSpan={5} className="p-3 bg-slate-500/5">
                          <div className="space-y-2">
                            {m.error && <p className="text-[12px] text-red-600 dark:text-red-400 leading-snug">{m.error}</p>}
                            {m.status === 'UNCERTAIN' && (
                              <p className="text-[12px] text-amber-600 dark:text-amber-400 leading-snug">
                                This was sent but no answer came back, so URA may already have it. Check the item's stock on the
                                EFRIS portal first: sending it again when URA has it counts it twice.
                              </p>
                            )}
                            {needsSupplier(m) && (
                              <div className="grid grid-cols-2 gap-2">
                                <input value={supplier.name} onChange={e => setSupplier(s => ({ ...s, name: e.target.value }))} placeholder="Supplier name"
                                  className="bg-neo shadow-neo-inset-sm border-none p-2 rounded-lg text-[12px] text-slate-800 dark:text-slate-200 focus:outline-none" />
                                <input value={supplier.tin} onChange={e => setSupplier(s => ({ ...s, tin: e.target.value }))} placeholder="Supplier TIN (if any)"
                                  className="bg-neo shadow-neo-inset-sm border-none p-2 rounded-lg text-[12px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none" />
                              </div>
                            )}
                            <button disabled={busy !== null || (needsSupplier(m) && !supplier.name.trim())} onClick={() => retry(m)}
                              className="px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white text-[12px] font-bold rounded-lg active-shrink transition-all cursor-pointer disabled:opacity-40">
                              {busy === m.id ? 'Sending…' : m.status === 'UNCERTAIN' ? 'Send anyway' : 'Send to URA'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : null,
                  ])}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
