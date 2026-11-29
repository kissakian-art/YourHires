/**
 * Expenses: record what was spent (paid from cash, bank, mobile money or petty
 * cash, or bought on credit as a supplier bill), attach the receipt, see this
 * month against each category's budget, and void a mistake. Every expense
 * posts itself to the books.
 */
import { useMemo, useState } from 'react';
import { Paperclip, Plus, X, Settings2 } from 'lucide-react';
import { Card, Btn, Field, Notice, Empty, Table, inputCls, fmtDate } from '../console/ui';
import { type AcctApi, useData, SOURCES, sourceLabel, ugx, currencyCode, today, monthStart } from './shared';

interface Category { id: number; name: string; isActive: boolean; monthlyBudget: number | null; spentThisMonth: number; account: { id: number; code: string; name: string; type: string } }
interface Expense {
  id: number; number: string | null; spentAt: string | null; expenseDate: string; amount: number; taxAmount: number;
  category: { id: number; name: string } | null; expenseCategory: string; description: string | null; payee: string | null;
  supplier: { id: number; name: string } | null; paidFrom: string | null; reference: string | null; status: string;
  voidReason: string | null; attachments: { id: number; fileName: string; mimeType: string; size: number }[]; createdBy: string | null;
}
interface Petty { id: number; number: string; reason: string; status: string; left: number }

const readFile = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new Error('Could not read the file.'));
  r.readAsDataURL(f);
});

export default function ExpensesTab({ api, apiUrl, vatRegistered, canCreate, canVoid, canManage, prefillPetty, onPettyUsed }: {
  api: AcctApi; apiUrl: string; vatRegistered: boolean;
  canCreate: boolean; canVoid: boolean; canManage: boolean;
  /** Opened from Petty cash: record what that money went on. */
  prefillPetty?: number | null; onPettyUsed?: () => void;
}) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [catFilter, setCatFilter] = useState('');
  const { data: list, error, reload } = useData(() => api<Expense[]>(`/expenses?from=${from}&to=${to}${catFilter ? `&categoryId=${catFilter}` : ''}`), [api, from, to, catFilter]);
  const { data: cats, reload: reloadCats } = useData(() => api<Category[]>('/expense-categories'), [api]);
  const { data: petty, reload: reloadPetty } = useData(() => api<Petty[]>('/petty-cash'), [api]);
  const { data: suppliers } = useData(async () => {
    const r = await fetch(`${apiUrl}/api/suppliers`); return r.ok ? (await r.json()) as { id: number; name: string }[] : [];
  }, [apiUrl]);
  const [showForm, setShowForm] = useState(!!prefillPetty);
  const [showCats, setShowCats] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const recorded = (list || []).filter(e => e.status !== 'VOID');
  const total = recorded.reduce((s, e) => s + e.amount, 0);
  const activeCats = (cats || []).filter(c => c.isActive);

  const voidExpense = async (e: Expense) => {
    const reason = prompt(`Void ${e.number} (${ugx(e.amount)})? The books reverse it.\n\nReason:`);
    if (!reason?.trim()) return;
    try { await api(`/expenses/${e.id}/void`, { method: 'POST', body: { reason } }); setMsg({ kind: 'ok', text: `${e.number} voided.` }); reload(); reloadCats(); }
    catch (err: any) { setMsg({ kind: 'error', text: err.message }); }
  };
  const attach = async (e: Expense, file: File) => {
    try {
      await api(`/expenses/${e.id}/attachments`, { method: 'POST', body: { fileName: file.name, mimeType: file.type, data: await readFile(file) } });
      reload();
    } catch (err: any) { setMsg({ kind: 'error', text: err.message }); }
  };
  const openAttachment = async (id: number) => {
    const r = await fetch(`${apiUrl}/api/accounting/attachments/${id}`);
    if (!r.ok) return setMsg({ kind: 'error', text: 'Could not open the receipt.' });
    window.open(URL.createObjectURL(await r.blob()), '_blank');
  };

  return (
    <div className="space-y-5">
      {/* This month against budget */}
      {cats && cats.some(c => c.monthlyBudget || c.spentThisMonth) && (
        <Card title="This month by category" aside={<button onClick={() => setShowCats(v => !v)} className="inline-flex items-center gap-1 font-bold text-orange-600 dark:text-orange-400 cursor-pointer"><Settings2 size={12} /> {showCats ? 'Close' : canManage ? 'Categories & budgets' : 'Categories'}</button>}>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {cats.filter(c => c.monthlyBudget || c.spentThisMonth).map(c => {
              const pct = c.monthlyBudget ? Math.min(100, (c.spentThisMonth / c.monthlyBudget) * 100) : 0;
              const over = !!c.monthlyBudget && c.spentThisMonth > c.monthlyBudget;
              return (
                <div key={c.id} className="rounded-xl bg-slate-100/70 dark:bg-slate-800/50 p-3">
                  <div className="flex justify-between text-xs"><span className="font-bold text-slate-700 dark:text-slate-200">{c.name}</span><span className={over ? 'font-bold text-red-600' : 'text-slate-500'}>{ugx(c.spentThisMonth)}</span></div>
                  {c.monthlyBudget ? (
                    <>
                      <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div className={`h-full ${over ? 'bg-red-500' : pct > 80 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} /></div>
                      <p className="mt-1 text-[11px] text-slate-400">{over ? `${ugx(c.spentThisMonth - c.monthlyBudget)} over` : `${ugx(c.monthlyBudget - c.spentThisMonth)} left`} of {ugx(c.monthlyBudget)}</p>
                    </>
                  ) : <p className="mt-1 text-[11px] text-slate-400">No budget set</p>}
                </div>
              );
            })}
          </div>
        </Card>
      )}
      {(showCats || (cats && !cats.some(c => c.monthlyBudget || c.spentThisMonth))) && cats && (
        <CategoriesCard api={api} cats={cats} canManage={canManage} onChanged={() => { reloadCats(); reload(); }} />
      )}

      {canCreate && (
        showForm ? (
          <Card title="Record an expense" aside={<button onClick={() => setShowForm(false)} className="cursor-pointer"><X size={14} /></button>}>
            <ExpenseForm api={api} cats={activeCats} suppliers={suppliers || []} petty={(petty || []).filter(p => p.status === 'ISSUED')} vatRegistered={vatRegistered} prefillPetty={prefillPetty}
              onSaved={(n) => { setMsg({ kind: 'ok', text: `Recorded as ${n}.` }); reload(); reloadCats(); reloadPetty(); if (prefillPetty) onPettyUsed?.(); }} />
          </Card>
        ) : <Btn kind="primary" onClick={() => setShowForm(true)}><Plus size={13} /> Record an expense</Btn>
      )}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      <Card title="Expenses" aside={<span className="font-bold text-slate-700 dark:text-slate-200">{ugx(total)}</span>}>
        <div className="flex flex-wrap gap-2 mb-4">
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={`${inputCls} !w-auto`} />
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className={`${inputCls} !w-auto`} />
          <select value={catFilter} onChange={e => setCatFilter(e.target.value)} className={`${inputCls} !w-auto`}>
            <option value="">All categories</option>
            {(cats || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        {list && list.length === 0 ? <Empty>No expenses in this period.</Empty> : list && (
          <Table head={['No.', 'Date', 'Category', 'Details', 'Paid from', 'Amount', '']}>
            {list.map(e => (
              <tr key={e.id} className={e.status === 'VOID' ? 'opacity-50' : ''}>
                <td className="py-2.5 pr-3 font-mono font-bold whitespace-nowrap">{e.number || '—'}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(e.spentAt || e.expenseDate)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap">{e.category?.name || e.expenseCategory}</td>
                <td className="py-2.5 pr-3">
                  <span className="text-slate-700 dark:text-slate-200">{e.description || '—'}</span>
                  <span className="block text-[11px] text-slate-400">{[e.supplier?.name || e.payee, e.reference && `ref ${e.reference}`].filter(Boolean).join(' · ')}</span>
                  {e.status === 'VOID' && <span className="block text-[11px] font-bold text-red-600">Voided: {e.voidReason}</span>}
                </td>
                <td className="py-2.5 pr-3 whitespace-nowrap text-slate-500">{sourceLabel(e.paidFrom)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap font-bold text-right">
                  {ugx(e.amount)}
                  {e.taxAmount > 0 && <span className="block text-[11px] font-normal text-slate-400">VAT {ugx(e.taxAmount)}</span>}
                </td>
                <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                  {e.attachments.map(a => (
                    <button key={a.id} onClick={() => openAttachment(a.id)} title={a.fileName} className="inline-flex items-center text-orange-600 dark:text-orange-400 cursor-pointer"><Paperclip size={13} /></button>
                  ))}
                  {canCreate && e.status !== 'VOID' && (
                    <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-orange-600 cursor-pointer" title="Attach the receipt">
                      <input type="file" accept="image/*,application/pdf" className="hidden" onChange={ev => { const f = ev.target.files?.[0]; if (f) attach(e, f); ev.target.value = ''; }} />
                      {e.attachments.length ? '+' : <><Paperclip size={12} /> Receipt</>}
                    </label>
                  )}
                  {canVoid && e.status !== 'VOID' && <Btn small kind="danger" onClick={() => voidExpense(e)}>Void</Btn>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

function ExpenseForm({ api, cats, suppliers, petty, vatRegistered, prefillPetty, onSaved }: {
  api: AcctApi; cats: Category[]; suppliers: { id: number; name: string }[]; petty: Petty[]; vatRegistered: boolean;
  prefillPetty?: number | null; onSaved: (number: string) => void;
}) {
  const blank = () => ({
    categoryId: cats[0]?.id ? String(cats[0].id) : '', amount: '', taxAmount: '', spentAt: today(),
    paidFrom: prefillPetty ? 'PETTY_CASH' : 'CASH', pettyCashId: prefillPetty ? String(prefillPetty) : '',
    supplierId: '', payee: '', description: '', reference: '', dueDate: '',
  });
  const [f, setF] = useState(blank);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: string, v: string) => setF(s => ({ ...s, [k]: v }));
  const credit = f.paidFrom === 'CREDIT';
  const pettyLeft = useMemo(() => petty.find(p => String(p.id) === f.pettyCashId)?.left, [petty, f.pettyCashId]);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const e = await api<{ id: number; number: string }>('/expenses', {
        method: 'POST',
        body: { ...f, amount: Number(f.amount), taxAmount: Number(f.taxAmount) || 0, supplierId: f.supplierId || null, pettyCashId: f.pettyCashId || null, dueDate: f.dueDate || null },
      });
      if (file) await api(`/expenses/${e.id}/attachments`, { method: 'POST', body: { fileName: file.name, mimeType: file.type, data: await readFile(file) } }).catch(() => {});
      setF(blank()); setFile(null);
      onSaved(e.number);
    } catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Field label="Category">
          <select value={f.categoryId} onChange={e => set('categoryId', e.target.value)} className={inputCls}>
            {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={`Amount paid (${currencyCode()})`}><input type="number" min={0} value={f.amount} onChange={e => set('amount', e.target.value)} className={inputCls} /></Field>
        {vatRegistered && <Field label="VAT in it (claimable)" hint="From the supplier's tax invoice"><input type="number" min={0} value={f.taxAmount} onChange={e => set('taxAmount', e.target.value)} className={inputCls} /></Field>}
        <Field label="Date"><input type="date" value={f.spentAt} max={today()} onChange={e => set('spentAt', e.target.value)} className={inputCls} /></Field>
        <Field label="Paid from">
          <select value={f.paidFrom} onChange={e => set('paidFrom', e.target.value)} className={inputCls}>
            {SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            <option value="CREDIT">On credit (pay the supplier later)</option>
          </select>
        </Field>
        {f.paidFrom === 'PETTY_CASH' && (
          <Field label="Which petty cash" hint={pettyLeft !== undefined ? `${ugx(pettyLeft)} still out` : petty.length ? '' : 'None is handed out at the moment'}>
            <select value={f.pettyCashId} onChange={e => set('pettyCashId', e.target.value)} className={inputCls}>
              <option value="">Choose…</option>
              {petty.map(p => <option key={p.id} value={p.id}>{p.number}: {p.reason}</option>)}
            </select>
          </Field>
        )}
        <Field label={credit ? 'Supplier (owed to)' : 'Supplier (optional)'}>
          <select value={f.supplierId} onChange={e => set('supplierId', e.target.value)} className={inputCls}>
            <option value="">{credit ? 'Choose…' : 'Not a listed supplier'}</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        {!f.supplierId && <Field label="Paid to"><input value={f.payee} onChange={e => set('payee', e.target.value)} placeholder="e.g. Shell Ntinda" className={inputCls} /></Field>}
        {credit && <Field label="Due date"><input type="date" value={f.dueDate} onChange={e => set('dueDate', e.target.value)} className={inputCls} /></Field>}
        <Field label="Receipt / invoice no."><input value={f.reference} onChange={e => set('reference', e.target.value)} className={inputCls} /></Field>
        <div className="sm:col-span-2"><Field label="What it was for"><input value={f.description} onChange={e => set('description', e.target.value)} placeholder="e.g. Diesel for the delivery truck" className={inputCls} /></Field></div>
        <Field label="Receipt photo or PDF">
          <input type="file" accept="image/*,application/pdf" onChange={e => setFile(e.target.files?.[0] || null)} className="block w-full text-xs text-slate-500 file:mr-2 file:rounded-lg file:border-0 file:bg-orange-600 file:px-2.5 file:py-1.5 file:text-xs file:font-bold file:text-white" />
        </Field>
      </div>
      <Btn kind="primary" onClick={save} disabled={busy || !f.categoryId || !(Number(f.amount) > 0) || (credit && !f.supplierId) || (f.paidFrom === 'PETTY_CASH' && !f.pettyCashId)}>
        {busy ? 'Saving…' : 'Record expense'}
      </Btn>
      {err && <Notice kind="error">{err}</Notice>}
    </div>
  );
}

function CategoriesCard({ api, cats, canManage, onChanged }: { api: AcctApi; cats: Category[]; canManage: boolean; onChanged: () => void }) {
  const { data: accounts } = useData(() => api<{ id: number; code: string; name: string; type: string; isActive: boolean }[]>('/accounts'), [api]);
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [err, setErr] = useState('');
  const run = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); onChanged(); } catch (e: any) { setErr(e.message); } };
  const postable = (accounts || []).filter(a => a.isActive && (a.type === 'EXPENSE' || a.type === 'ASSET'));

  return (
    <Card title="Expense categories" aside="each posts to its own account">
      <Table head={['Category', 'Posts to', 'Monthly budget', '']}>
        {cats.map(c => (
          <tr key={c.id} className={c.isActive ? '' : 'opacity-50'}>
            <td className="py-2 pr-3 font-bold">{c.name}</td>
            <td className="py-2 pr-3">
              {canManage ? (
                <select value={c.account.id} onChange={e => run(() => api(`/expense-categories/${c.id}`, { method: 'PATCH', body: { accountId: e.target.value } }))} className="bg-transparent text-xs cursor-pointer">
                  {postable.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </select>
              ) : `${c.account.code} ${c.account.name}`}
            </td>
            <td className="py-2 pr-3">
              {canManage ? (
                <input type="number" min={0} defaultValue={c.monthlyBudget ?? ''} placeholder="None" className={`${inputCls} !w-32 !p-1.5`}
                  onBlur={e => { const v = e.target.value; if (String(c.monthlyBudget ?? '') !== v) run(() => api(`/expense-categories/${c.id}`, { method: 'PATCH', body: { monthlyBudget: v } })); }} />
              ) : (c.monthlyBudget ? ugx(c.monthlyBudget) : '—')}
            </td>
            <td className="py-2 text-right">
              {canManage && <Btn small kind={c.isActive ? 'danger' : 'plain'} onClick={() => run(() => api(`/expense-categories/${c.id}`, { method: 'PATCH', body: { isActive: !c.isActive } }))}>{c.isActive ? 'Switch off' : 'Switch on'}</Btn>}
            </td>
          </tr>
        ))}
      </Table>
      {canManage && (
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <div className="w-56"><Field label="New category"><input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Security" className={inputCls} /></Field></div>
          <div className="w-40"><Field label="Monthly budget"><input type="number" min={0} value={budget} onChange={e => setBudget(e.target.value)} className={inputCls} /></Field></div>
          <Btn kind="primary" disabled={!name.trim()} onClick={() => run(async () => { await api('/expense-categories', { method: 'POST', body: { name, monthlyBudget: budget } }); setName(''); setBudget(''); })}>Add</Btn>
          <span className="text-[11px] text-slate-400 pb-2">A new category gets its own expense account.</span>
        </div>
      )}
      {err && <div className="mt-3"><Notice kind="error">{err}</Notice></div>}
    </Card>
  );
}
