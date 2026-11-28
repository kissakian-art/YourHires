/**
 * The journal: every entry in the books, newest first, each showing its debit
 * and credit lines and the record it came from. Manual journals and opening
 * balances are written here; entries from records change only through them.
 */
import { useState } from 'react';
import { Plus, Trash2, ChevronDown, ChevronRight } from 'lucide-react';
import { Card, Btn, Field, Notice, Empty, inputCls, fmtDate } from '../console/ui';
import { type AcctApi, useData, ugx, amt, today, monthStart } from './shared';

interface Account { id: number; code: string; name: string; type: string; isActive: boolean }
interface Entry {
  id: number; date: string; memo: string; reference: string | null; sourceType: string; status: string; voidReason: string | null; createdBy: string | null; total: number;
  kind: string; voidedAt: string | null; reversalOfId: number | null;
  lines: { id: number; accountId: number; debit: number; credit: number; memo: string | null; account: { code: string; name: string } }[];
}
const SOURCE_LABEL: Record<string, string> = {
  INVOICE: 'Invoice', PAYMENT: 'Payment', DEPOSIT: 'Deposit', CREDIT_NOTE: 'Credit note', EXPENSE: 'Expense', BILL_PAYMENT: 'Bill payment',
  PURCHASE: 'Purchase', PAYROLL: 'Payroll', STOCK: 'Stock', INCOME: 'Income', PETTY_CASH: 'Petty cash', MANUAL: 'Manual', OPENING: 'Opening',
};

export default function JournalTab({ api, canManage }: { api: AcctApi; canManage: boolean }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const { data, error, reload } = useData(() => api<Entry[]>(`/journal?from=${from}&to=${to}${type ? `&sourceType=${type}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`), [api, from, to, type, q]);
  const { data: accounts } = useData(() => api<Account[]>('/accounts'), [api]);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [writing, setWriting] = useState<null | 'manual' | 'opening'>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const toggle = (id: number) => setOpen(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const voidEntry = async (e: Entry) => {
    const reason = prompt(`Reverse this entry (${e.memo})? Its exact opposite is posted today; the original stays in its period.\n\nReason:`);
    if (!reason?.trim()) return;
    try { await api(`/journal/${e.id}/void`, { method: 'POST', body: { reason } }); reload(); } catch (x: any) { setMsg({ kind: 'error', text: x.message }); }
  };

  return (
    <div className="space-y-5">
      {canManage && !writing && (
        <div className="flex gap-2">
          <Btn kind="primary" onClick={() => setWriting('manual')}><Plus size={13} /> Journal entry</Btn>
          <Btn onClick={() => setWriting('opening')}>Opening balances</Btn>
        </div>
      )}
      {writing && accounts && (
        <JournalForm api={api} accounts={accounts.filter(a => a.isActive)} opening={writing === 'opening'} onClose={() => setWriting(null)}
          onSaved={() => { setWriting(null); setMsg({ kind: 'ok', text: 'Posted to the books.' }); reload(); }} />
      )}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      <Card title="Journal" aside={`${data?.length ?? 0} entries`}>
        <div className="flex flex-wrap gap-2 mb-4">
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={`${inputCls} !w-auto`} />
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className={`${inputCls} !w-auto`} />
          <select value={type} onChange={e => setType(e.target.value)} className={`${inputCls} !w-auto`}>
            <option value="">Everything</option>
            {Object.entries(SOURCE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search details or reference" className={`${inputCls} !w-60`} />
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        {data && data.length === 0 ? <Empty>No entries in this period.</Empty> : data && (
          <div className="divide-y divide-slate-200/50 dark:divide-slate-700/50">
            {data.map(e => (
              <div key={e.id} className="py-2">
                <button onClick={() => toggle(e.id)} className="w-full flex items-center gap-3 text-left text-xs cursor-pointer">
                  {open.has(e.id) ? <ChevronDown size={13} className="text-slate-400" /> : <ChevronRight size={13} className="text-slate-400" />}
                  <span className="w-24 flex-shrink-0 text-slate-500">{fmtDate(e.date)}</span>
                  <span className="w-24 flex-shrink-0"><span className="rounded bg-slate-200/70 dark:bg-slate-700 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">{SOURCE_LABEL[e.sourceType] || e.sourceType}</span></span>
                  <span className="flex-1 min-w-0 truncate text-slate-700 dark:text-slate-200">
                    {e.memo}
                    {e.kind === 'REVERSAL' && <span className="ml-2 rounded bg-red-500/10 px-1.5 text-[10px] font-bold text-red-600">reversal</span>}
                    {e.kind === 'CORRECTION' && <span className="ml-2 rounded bg-blue-500/10 px-1.5 text-[10px] font-bold text-blue-600">correction</span>}
                    {e.voidedAt && <span className="ml-2 text-[11px] font-bold text-red-600">Reversed{e.voidReason ? `: ${e.voidReason}` : ''}</span>}
                  </span>
                  <span className="font-mono font-bold whitespace-nowrap">{ugx(e.total)}</span>
                </button>
                {open.has(e.id) && (
                  <div className="ml-8 mt-2 rounded-xl bg-slate-100/70 dark:bg-slate-800/50 p-3">
                    <table className="w-full text-xs">
                      <thead><tr className="text-[10px] uppercase text-slate-400"><th className="text-left pb-1">Account</th><th className="text-right pb-1">Debit</th><th className="text-right pb-1">Credit</th></tr></thead>
                      <tbody>
                        {e.lines.map(l => (
                          <tr key={l.id}>
                            <td className={`py-0.5 ${l.credit ? 'pl-6' : ''}`}><span className="font-mono text-slate-400 mr-2">{l.account.code}</span>{l.account.name}{l.memo && <span className="text-slate-400"> · {l.memo}</span>}</td>
                            <td className="py-0.5 text-right font-mono">{amt(l.debit)}</td>
                            <td className="py-0.5 text-right font-mono">{amt(l.credit)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                      <span>{e.reference ? `Ref ${e.reference} · ` : ''}{e.sourceType === 'MANUAL' || e.sourceType === 'OPENING' ? `By ${e.createdBy}` : 'Posted automatically from the record'}</span>
                      {canManage && (e.sourceType === 'MANUAL' || e.sourceType === 'OPENING') && e.kind === 'ORIGINAL' && !e.voidedAt && e.status !== 'VOID' && <Btn small kind="danger" onClick={() => voidEntry(e)}>Reverse</Btn>}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function JournalForm({ api, accounts, opening, onClose, onSaved }: { api: AcctApi; accounts: Account[]; opening: boolean; onClose: () => void; onSaved: () => void }) {
  const blankLine = () => ({ accountId: '', debit: '', credit: '', memo: '' });
  const [date, setDate] = useState(today());
  const [memo, setMemo] = useState(opening ? 'Opening balances' : '');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState(() => [blankLine(), blankLine(), ...(opening ? [blankLine(), blankLine()] : [])]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const dr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0), cr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const diff = Math.round((dr - cr) * 100) / 100;
  const setLine = (i: number, k: string, v: string) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === 'debit' && v ? { credit: '' } : k === 'credit' && v ? { debit: '' } : {}) } : l)));

  const save = async () => {
    setBusy(true); setErr('');
    try { await api('/journal', { method: 'POST', body: { date, memo, reference, opening, lines: lines.filter(l => l.accountId && (Number(l.debit) || Number(l.credit))) } }); onSaved(); }
    catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  };

  return (
    <Card title={opening ? 'Opening balances' : 'New journal entry'} aside={<button onClick={onClose} className="font-bold cursor-pointer">Close</button>}>
      {opening && (
        <p className="text-[12px] text-slate-500 mb-3 leading-relaxed">
          What the business had and owed on the day its books here began: money in the bank and in cash, what customers and suppliers owed, equipment. Put assets as debits and what is owed as credits; the difference goes to <strong>Opening balances &amp; owner equity</strong> by itself.
        </p>
      )}
      <div className="grid sm:grid-cols-3 gap-3 mb-3">
        <Field label="Date"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputCls} /></Field>
        <Field label="What it is for"><input value={memo} onChange={e => setMemo(e.target.value)} className={inputCls} /></Field>
        <Field label="Reference"><input value={reference} onChange={e => setReference(e.target.value)} className={inputCls} /></Field>
      </div>
      <table className="w-full text-xs">
        <thead><tr className="text-[11px] uppercase text-slate-500"><th className="text-left pb-1">Account</th><th className="text-left pb-1 w-36">Debit</th><th className="text-left pb-1 w-36">Credit</th><th className="text-left pb-1">Note</th><th /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="py-1 pr-2"><select value={l.accountId} onChange={e => setLine(i, 'accountId', e.target.value)} className={inputCls}><option value="">Account…</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></td>
              <td className="py-1 pr-2"><input type="number" min={0} value={l.debit} onChange={e => setLine(i, 'debit', e.target.value)} className={inputCls} /></td>
              <td className="py-1 pr-2"><input type="number" min={0} value={l.credit} onChange={e => setLine(i, 'credit', e.target.value)} className={inputCls} /></td>
              <td className="py-1 pr-2"><input value={l.memo} onChange={e => setLine(i, 'memo', e.target.value)} className={inputCls} /></td>
              <td className="py-1">{lines.length > 2 && <button onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600 cursor-pointer"><Trash2 size={13} /></button>}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className="pt-2"><button onClick={() => setLines(ls => [...ls, blankLine()])} className="text-orange-600 dark:text-orange-400 cursor-pointer inline-flex items-center gap-1"><Plus size={12} /> Add line</button></td>
            <td className="pt-2 font-mono">{amt(dr) || '0'}</td><td className="pt-2 font-mono">{amt(cr) || '0'}</td>
            <td className="pt-2 text-[11px]" colSpan={2}>
              {diff === 0 ? <span className="text-emerald-600">Balanced</span>
                : opening ? <span className="text-slate-500">{ugx(Math.abs(diff))} goes to opening equity as a {diff > 0 ? 'credit' : 'debit'}</span>
                  : <span className="text-red-600">Out by {ugx(Math.abs(diff))}</span>}
            </td>
          </tr>
        </tbody>
      </table>
      <div className="mt-3"><Btn kind="primary" onClick={save} disabled={busy || !memo.trim() || (!opening && (diff !== 0 || dr === 0)) || (opening && dr + cr === 0)}>{busy ? 'Posting…' : 'Post to the books'}</Btn></div>
      {err && <div className="mt-3"><Notice kind="error">{err}</Notice></div>}
    </Card>
  );
}
