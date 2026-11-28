/**
 * Petty cash: someone asks for money to spend, a manager approves and hands it
 * over, what it went on is recorded as expenses paid from petty cash, and the
 * change comes back. The books follow each step.
 */
import { useState } from 'react';
import { Card, Btn, Field, Notice, Empty, Table, inputCls, fmtDate } from '../console/ui';
import { type AcctApi, useData, ugx } from './shared';

interface Petty {
  id: number; number: string; requestedBy: string; reason: string; amount: number; status: string;
  approvedAmount: number | null; decisionNote: string | null; issuedAmount: number | null; issuedFrom: string | null; issuedAt: string | null;
  returnedAmount: number; spent: number; left: number; createdAt: string; settledAt: string | null;
}
const STATUS: Record<string, [string, string]> = {
  PENDING: ['Waiting', 'bg-amber-500/15 text-amber-700 dark:text-amber-400'],
  APPROVED: ['Approved', 'bg-blue-500/15 text-blue-700 dark:text-blue-400'],
  DECLINED: ['Declined', 'bg-slate-500/15 text-slate-500'],
  ISSUED: ['Money out', 'bg-orange-500/15 text-orange-700 dark:text-orange-400'],
  SETTLED: ['Settled', 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'],
  CANCELLED: ['Cancelled', 'bg-slate-500/15 text-slate-500'],
};
const FROM: [string, string][] = [['CASH', 'Cash'], ['BANK', 'Bank'], ['MOBILE_MONEY', 'Mobile money']];

export default function PettyCashTab({ api, canRequest, canManage, onRecordSpend }: {
  api: AcctApi; canRequest: boolean; canManage: boolean; onRecordSpend: (pettyId: number) => void;
}) {
  const { data, error, reload } = useData(() => api<Petty[]>('/petty-cash'), [api]);
  const [form, setForm] = useState({ amount: '', reason: '' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const out = (data || []).filter(r => r.status === 'ISSUED').reduce((s, r) => s + r.left, 0);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'ok', text: ok }); reload(); } catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
  };
  const decide = (r: Petty, approve: boolean) => {
    if (approve) {
      const a = prompt(`Approve ${r.number}. Amount approved:`, String(r.amount));
      if (!a) return;
      run(() => api(`/petty-cash/${r.id}/decide`, { method: 'POST', body: { approve: true, amount: Number(a) } }), `${r.number} approved.`);
    } else {
      const note = prompt(`Decline ${r.number}? Reason (optional):`);
      if (note === null) return;
      run(() => api(`/petty-cash/${r.id}/decide`, { method: 'POST', body: { approve: false, note } }), `${r.number} declined.`);
    }
  };
  const [issuing, setIssuing] = useState<{ id: number; from: string; amount: string } | null>(null);
  const issue = (r: Petty) => setIssuing(issuing?.id === r.id ? null : { id: r.id, from: 'CASH', amount: String(r.approvedAmount || r.amount) });
  const confirmIssue = (r: Petty) => issuing && run(async () => { await api(`/petty-cash/${r.id}/issue`, { method: 'POST', body: { from: issuing.from, amount: Number(issuing.amount) } }); setIssuing(null); }, `${r.number}: money handed over.`);
  const settle = (r: Petty) => {
    const back = prompt(`Settle ${r.number}. ${ugx(r.spent)} recorded as spent; ${ugx(r.left)} should come back.\n\nAmount returned:`, String(r.left));
    if (back === null) return;
    run(async () => {
      const res = await api<{ shortfall: number }>(`/petty-cash/${r.id}/settle`, { method: 'POST', body: { returned: Number(back), into: 'CASH' } });
      if (res.shortfall > 0) alert(`${ugx(res.shortfall)} was neither spent nor returned. It stays in petty cash on the books until it is accounted for.`);
    }, `${r.number} settled.`);
  };

  return (
    <div className="space-y-5">
      {canRequest && (
        <Card title="Ask for petty cash">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-40"><Field label="Amount"><input type="number" min={0} value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} className={inputCls} /></Field></div>
            <div className="flex-1 min-w-[220px]"><Field label="What it is for"><input value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. Transport for the Entebbe delivery" className={inputCls} /></Field></div>
            <Btn kind="primary" disabled={!(Number(form.amount) > 0) || !form.reason.trim()} onClick={() => run(async () => { await api('/petty-cash', { method: 'POST', body: { amount: Number(form.amount), reason: form.reason } }); setForm({ amount: '', reason: '' }); }, 'Request sent for approval.')}>Send request</Btn>
          </div>
        </Card>
      )}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <Card title="Petty cash" aside={<span>Out with staff: <strong className="text-slate-800 dark:text-slate-100">{ugx(out)}</strong></span>}>
        {error && <Notice kind="error">{error}</Notice>}
        {data && data.length === 0 ? <Empty>No petty cash requests yet.</Empty> : data && (
          <Table head={['No.', 'Asked by', 'For', 'Asked', 'Handed out', 'Spent', 'Still out', '']}>
            {data.map(r => [
              <tr key={r.id}>
                <td className="py-2.5 pr-3 font-mono font-bold whitespace-nowrap">{r.number}<span className={`block w-fit mt-1 rounded px-1.5 font-sans text-[10px] font-bold ${STATUS[r.status]?.[1]}`}>{STATUS[r.status]?.[0]}</span></td>
                <td className="py-2.5 pr-3">{r.requestedBy}<span className="block text-[11px] text-slate-400">{fmtDate(r.createdAt)}</span></td>
                <td className="py-2.5 pr-3 text-slate-500">{r.reason}{r.decisionNote && <span className="block text-[11px]">Note: {r.decisionNote}</span>}</td>
                <td className="py-2.5 pr-3 text-right whitespace-nowrap">{ugx(r.amount)}</td>
                <td className="py-2.5 pr-3 text-right whitespace-nowrap">{r.issuedAmount ? ugx(r.issuedAmount) : '—'}</td>
                <td className="py-2.5 pr-3 text-right whitespace-nowrap">{r.spent ? ugx(r.spent) : '—'}</td>
                <td className="py-2.5 pr-3 text-right whitespace-nowrap font-bold">{r.status === 'ISSUED' ? ugx(r.left) : '—'}</td>
                <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                  {canManage && r.status === 'PENDING' && <><Btn small kind="primary" onClick={() => decide(r, true)}>Approve</Btn><Btn small kind="danger" onClick={() => decide(r, false)}>Decline</Btn></>}
                  {canManage && r.status === 'APPROVED' && <Btn small kind="primary" onClick={() => issue(r)}>Hand over</Btn>}
                  {canRequest && r.status === 'ISSUED' && r.left > 0 && <Btn small onClick={() => onRecordSpend(r.id)}>Record spend</Btn>}
                  {canManage && r.status === 'ISSUED' && <Btn small onClick={() => settle(r)}>Settle</Btn>}
                  {canRequest && (r.status === 'PENDING' || r.status === 'APPROVED') && <Btn small kind="danger" onClick={() => run(() => api(`/petty-cash/${r.id}/cancel`, { method: 'POST' }), `${r.number} cancelled.`)}>Cancel</Btn>}
                </td>
              </tr>,
              issuing?.id === r.id ? (
                <tr key={`${r.id}-issue`}>
                  <td colSpan={8} className="pb-3">
                    <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-100/70 dark:bg-slate-800/50 p-3">
                      <div className="w-36"><Field label="Amount handed over"><input type="number" value={issuing.amount} onChange={e => setIssuing(s => s && ({ ...s, amount: e.target.value }))} className={inputCls} /></Field></div>
                      <div className="w-44"><Field label="Taken from"><select value={issuing.from} onChange={e => setIssuing(s => s && ({ ...s, from: e.target.value }))} className={inputCls}>{FROM.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
                      <Btn kind="primary" onClick={() => confirmIssue(r)}>Hand over</Btn>
                    </div>
                  </td>
                </tr>
              ) : null,
            ])}
          </Table>
        )}
      </Card>
      <p className="text-[11px] text-slate-400">Money handed out moves to Petty cash on the books; each spend recorded against it is an expense paid from petty cash; change returned goes back to where you say.</p>
    </div>
  );
}

export { FROM as PETTY_FROM };
