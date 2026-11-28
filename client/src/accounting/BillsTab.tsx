/**
 * Supplier bills: what is owed for expenses bought on credit and purchase
 * orders received, and paying them (in full or in parts).
 */
import { useState } from 'react';
import { Card, Btn, Field, Notice, Empty, Table, inputCls, fmtDate } from '../console/ui';
import { type AcctApi, useData, SOURCES, sourceLabel, ugx, today } from './shared';

interface Bill {
  id: number; number: string; source: string; supplierRef: string | null; description: string; billDate: string; dueDate: string | null;
  total: number; amountPaid: number; balance: number; status: string; supplier: { id: number; name: string };
  payments: { id: number; amount: number; paidFrom: string; paidAt: string; reference: string | null }[];
}

const STATUS: Record<string, string> = {
  OPEN: 'bg-amber-500/15 text-amber-700 dark:text-amber-400', PART_PAID: 'bg-blue-500/15 text-blue-700 dark:text-blue-400',
  PAID: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400', VOID: 'bg-slate-500/15 text-slate-500',
};
const STATUS_LABEL: Record<string, string> = { OPEN: 'Unpaid', PART_PAID: 'Part paid', PAID: 'Paid', VOID: 'Void' };

export default function BillsTab({ api, canPay }: { api: AcctApi; canPay: boolean }) {
  const [filter, setFilter] = useState<'unpaid' | ''>('unpaid');
  const { data, error, reload } = useData(() => api<Bill[]>(`/bills${filter ? `?status=${filter}` : ''}`), [api, filter]);
  const [paying, setPaying] = useState<number | null>(null);
  const newKey = () => (crypto as any).randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const [pay, setPay] = useState({ amount: '', paidFrom: 'BANK', paidAt: today(), reference: '', requestKey: newKey() });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const owed = (data || []).filter(b => b.status === 'OPEN' || b.status === 'PART_PAID').reduce((s, b) => s + b.balance, 0);
  const overdue = (data || []).filter(b => (b.status === 'OPEN' || b.status === 'PART_PAID') && b.dueDate && new Date(b.dueDate) < new Date());

  const submit = async (b: Bill) => {
    try {
      await api(`/bills/${b.id}/pay`, { method: 'POST', body: { ...pay, amount: Number(pay.amount) || b.balance } });
      setMsg({ kind: 'ok', text: `Payment recorded on ${b.number}.` }); setPaying(null); reload();
    } catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
  };
  const undo = async (pid: number) => {
    if (!confirm('Void this payment? The bill goes back to owing it.')) return;
    try { await api(`/bill-payments/${pid}/void`, { method: 'POST' }); reload(); }
    catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
  };

  return (
    <Card title="Supplier bills" aside={<span>Owed: <strong className="text-slate-800 dark:text-slate-100">{ugx(owed)}</strong>{overdue.length ? <span className="ml-2 font-bold text-red-600">{overdue.length} overdue</span> : null}</span>}>
      <div className="flex gap-1 mb-4">
        {([['unpaid', 'To pay'], ['', 'All bills']] as const).map(([k, l]) => (
          <button key={l} onClick={() => setFilter(k)} className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${filter === k ? 'bg-orange-600 text-white' : 'text-slate-500'}`}>{l}</button>
        ))}
      </div>
      {msg && <div className="mb-3"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      {error && <Notice kind="error">{error}</Notice>}
      {data && data.length === 0 ? <Empty>{filter ? 'Nothing owed to suppliers.' : 'No bills yet. They come from expenses bought on credit and purchase orders received.'}</Empty> : data && (
        <Table head={['Bill', 'Supplier', 'For', 'Dated', 'Due', 'Total', 'Owed', '']}>
          {data.map(b => [
            <tr key={b.id}>
              <td className="py-2.5 pr-3 font-mono font-bold whitespace-nowrap">{b.number}<span className={`block w-fit mt-1 rounded px-1.5 font-sans text-[10px] font-bold ${STATUS[b.status]}`}>{STATUS_LABEL[b.status]}</span></td>
              <td className="py-2.5 pr-3 font-bold">{b.supplier.name}</td>
              <td className="py-2.5 pr-3 text-slate-500">{b.description}{b.supplierRef && <span className="block text-[11px]">ref {b.supplierRef}</span>}</td>
              <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(b.billDate)}</td>
              <td className={`py-2.5 pr-3 whitespace-nowrap ${b.dueDate && new Date(b.dueDate) < new Date() && b.balance > 0 ? 'font-bold text-red-600' : ''}`}>{b.dueDate ? fmtDate(b.dueDate) : '—'}</td>
              <td className="py-2.5 pr-3 whitespace-nowrap text-right">{ugx(b.total)}</td>
              <td className="py-2.5 pr-3 whitespace-nowrap text-right font-bold">{b.balance > 0 ? ugx(b.balance) : '—'}</td>
              <td className="py-2.5 text-right">
                {canPay && b.balance > 0 && b.status !== 'VOID' && <Btn small kind="primary" onClick={() => { setPaying(paying === b.id ? null : b.id); setPay({ amount: String(b.balance), paidFrom: 'BANK', paidAt: today(), reference: '', requestKey: newKey() }); }}>{paying === b.id ? 'Close' : 'Pay'}</Btn>}
              </td>
            </tr>,
            (paying === b.id || b.payments.length > 0) ? (
              <tr key={`${b.id}-x`}>
                <td colSpan={8} className="pb-3 pt-0">
                  {b.payments.length > 0 && (
                    <div className="text-[11px] text-slate-500 space-y-0.5 mb-2">
                      {b.payments.map(p => (
                        <div key={p.id}>Paid {ugx(p.amount)} from {sourceLabel(p.paidFrom).toLowerCase()} on {fmtDate(p.paidAt)}{p.reference ? ` (ref ${p.reference})` : ''}
                          {canPay && <button onClick={() => undo(p.id)} className="ml-2 font-bold hover:text-red-600 cursor-pointer">Void</button>}</div>
                      ))}
                    </div>
                  )}
                  {paying === b.id && (
                    <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-100/70 dark:bg-slate-800/50 p-3">
                      <div className="w-36"><Field label="Amount"><input type="number" value={pay.amount} onChange={e => setPay(s => ({ ...s, amount: e.target.value }))} className={inputCls} /></Field></div>
                      <div className="w-40"><Field label="Paid from"><select value={pay.paidFrom} onChange={e => setPay(s => ({ ...s, paidFrom: e.target.value }))} className={inputCls}>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
                      <div className="w-40"><Field label="Date"><input type="date" value={pay.paidAt} onChange={e => setPay(s => ({ ...s, paidAt: e.target.value }))} className={inputCls} /></Field></div>
                      <div className="w-40"><Field label="Reference"><input value={pay.reference} onChange={e => setPay(s => ({ ...s, reference: e.target.value }))} className={inputCls} /></Field></div>
                      <Btn kind="primary" onClick={() => submit(b)}>Record payment</Btn>
                    </div>
                  )}
                </td>
              </tr>
            ) : null,
          ])}
        </Table>
      )}
    </Card>
  );
}
