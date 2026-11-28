/**
 * Close & reconcile: what must be true before a period's reports are relied on.
 *  - Records the books could not post (each keeps its last good entry).
 *  - Receivables that disagree with the invoice register, invoice by invoice;
 *    one from before the books began can be settled deliberately, never guessed.
 *  - Closing the books up to a date, after which nothing posts into the period.
 */
import { useState } from 'react';
import { Lock, Unlock, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Card, Btn, Field, Notice, Empty, Table, inputCls, fmtDate } from '../console/ui';
import { type AcctApi, useData, ugx } from './shared';

interface Exceptions {
  ledger: { sourceKey: string; problem: string; currentEntryId: number | null; updatedAt: string }[];
  receivables: { invoiceId: number; referenceNumber: string; customerName: string; status: string; issueDate: string; amount: number; register: number; books: number; difference: number; reason: string }[];
}

const SOURCE: Record<string, string> = {
  INVOICE: 'Invoice', PAYMENT: 'Payment', DEPOSIT_APPLIED: 'Deposit on invoice', INVOICE_PAID: 'Invoice payment', CREDIT_NOTE: 'Credit note', CREDIT_NOTE_VOID: 'Credit note withdrawal',
  INCOME: 'Income', EXPENSE: 'Expense', EXPENSE_VOID: 'Expense void', PURCHASE: 'Purchase order', BILL_PAYMENT: 'Bill payment', BILL_PAYMENT_VOID: 'Bill payment void',
  PAYROLL: 'Payroll', EVENT_COST: 'Event cost', STOCK: 'Stock movement', PETTY_ISSUE: 'Petty cash', PETTY_RETURN: 'Petty cash return',
};
const describe = (key: string) => { const [k, id] = key.split(':'); return `${SOURCE[k] || k} #${id}`; };

export default function CloseTab({ api, canManage }: { api: AcctApi; canManage: boolean }) {
  const { data: ex, error, reload } = useData(() => api<Exceptions>('/exceptions'), [api]);
  const { data: lock, reload: reloadLock } = useData(() => api<{ lockedUntil: string | null }>('/period-lock'), [api]);
  const [until, setUntil] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setMsg(null); try { await fn(); setMsg({ kind: 'ok', text: ok }); reload(); reloadLock(); } catch (e: any) { setMsg({ kind: 'error', text: e.message }); } };

  const settle = (r: Exceptions['receivables'][number]) => {
    const note = prompt(`${r.referenceNumber} (${r.customerName}): the invoice register says ${ugx(r.register)} is due, the books hold ${ugx(r.books)}.\n\nIf ${ugx(r.difference)} was settled before the books began, say how (e.g. "cash, recorded in the old book"). It is posted against Opening balances, and kept on the record.`);
    if (!note?.trim()) return;
    run(() => api(`/receivables/${r.invoiceId}/settle-before-books`, { method: 'POST', body: { note } }), `${r.referenceNumber} settled as before the books began.`);
  };
  const clean = ex && !ex.ledger.length && !ex.receivables.length;

  return (
    <div className="space-y-5">
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {ex && (clean
        ? <Notice kind="ok"><span className="inline-flex items-center gap-1.5"><CheckCircle2 size={13} /> Every record is posted and receivables agree with the invoice register.</span></Notice>
        : <Notice kind="warn"><span className="inline-flex items-center gap-1.5"><AlertTriangle size={13} /> Resolve what is listed below before relying on the reports for a closed period.</span></Notice>)}

      <Card title="Records the books could not post" aside={ex ? `${ex.ledger.length}` : ''}>
        <p className="text-[12px] text-slate-500 mb-3">A record whose figures do not add up is not posted; anything it posted before stays in the books untouched. Correct the record and it posts on its own.</p>
        {ex && (ex.ledger.length === 0 ? <Empty>None.</Empty> : (
          <Table head={['Record', 'Problem', 'Last good entry', 'Since']}>
            {ex.ledger.map(l => (
              <tr key={l.sourceKey}>
                <td className="py-2 pr-3 font-bold whitespace-nowrap">{describe(l.sourceKey)}</td>
                <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{l.problem}</td>
                <td className="py-2 pr-3 text-slate-500">{l.currentEntryId ? `kept (#${l.currentEntryId})` : 'never posted'}</td>
                <td className="py-2 text-slate-500 whitespace-nowrap">{fmtDate(l.updatedAt)}</td>
              </tr>
            ))}
          </Table>
        ))}
      </Card>

      <Card title="Receivables against the invoice register" aside={ex ? `${ex.receivables.length} to reconcile` : ''}>
        <p className="text-[12px] text-slate-500 mb-3">Each invoice's balance in the books should equal what the invoice register says is due. Differences come mostly from invoices marked paid before payments were recorded; none is guessed.</p>
        {ex && (ex.receivables.length === 0 ? <Empty>Every invoice agrees.</Empty> : (
          <Table head={['Invoice', 'Customer', 'Status', 'Register says due', 'Books hold', 'Difference', '']}>
            {ex.receivables.map(r => (
              <tr key={r.invoiceId}>
                <td className="py-2 pr-3 font-mono font-bold whitespace-nowrap">{r.referenceNumber}<span className="block font-sans text-[11px] font-normal text-slate-400">{fmtDate(r.issueDate)}</span></td>
                <td className="py-2 pr-3">{r.customerName}<span className="block text-[11px] text-slate-400">{r.reason}</span></td>
                <td className="py-2 pr-3 text-slate-500">{r.status}</td>
                <td className="py-2 pr-3 text-right whitespace-nowrap">{ugx(r.register)}</td>
                <td className="py-2 pr-3 text-right whitespace-nowrap">{ugx(r.books)}</td>
                <td className={`py-2 pr-3 text-right whitespace-nowrap font-bold ${r.difference > 0 ? 'text-amber-600' : 'text-red-600'}`}>{ugx(r.difference)}</td>
                <td className="py-2 text-right">{canManage && r.difference > 0 && <Btn small onClick={() => settle(r)}>Settled before the books</Btn>}</td>
              </tr>
            ))}
          </Table>
        ))}
      </Card>

      <Card title="Close the books" aside={lock?.lockedUntil ? <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200"><Lock size={12} /> Closed up to {fmtDate(lock.lockedUntil)}</span> : 'Open'}>
        <p className="text-[12px] text-slate-500 mb-3">
          Once a period is closed nothing posts into it: a later change or void is posted after the closing date, so the closed period's reports never change.
        </p>
        {canManage ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-44"><Field label="Close up to and including"><input type="date" value={until} onChange={e => setUntil(e.target.value)} className={inputCls} /></Field></div>
            <Btn kind="primary" disabled={!until || !!ex?.ledger.length} onClick={() => {
              if (ex?.receivables.length && !confirm('Some receivables still differ from the invoice register. Close the period anyway?')) return;
              run(() => api('/period-lock', { method: 'PUT', body: { lockedUntil: until } }), `Books closed up to ${until}.`);
            }}><Lock size={12} /> Close</Btn>
            {lock?.lockedUntil && <Btn onClick={() => { if (confirm('Reopen the books? Postings into the closed period become possible again.')) run(() => api('/period-lock', { method: 'PUT', body: { lockedUntil: null } }), 'Books reopened.'); }}><Unlock size={12} /> Reopen</Btn>}
          </div>
        ) : <p className="text-xs text-slate-400">Only someone who manages the books can close a period.</p>}
        {canManage && !!ex?.ledger.length && <p className="mt-2 text-[12px] font-bold text-amber-600">A period cannot be closed while records are not posted: correct the ones listed above first.</p>}
      </Card>
    </div>
  );
}
