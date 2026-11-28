/**
 * The chart of accounts with each account's balance. YourHires posts to the
 * system accounts by itself; the business can rename them and add its own.
 */
import { useState } from 'react';
import { Card, Btn, Field, Notice, inputCls } from '../console/ui';
import { type AcctApi, useData, ugx } from './shared';

interface Account { id: number; code: string; name: string; type: string; systemKey: string | null; description: string | null; isActive: boolean; balance: number }
const TYPES: [string, string][] = [['ASSET', 'Assets'], ['LIABILITY', 'Liabilities'], ['EQUITY', 'Equity'], ['INCOME', 'Income'], ['EXPENSE', 'Expenses']];

export default function AccountsTab({ api, canManage, onOpenLedger }: { api: AcctApi; canManage: boolean; onOpenLedger?: (id: number) => void }) {
  const { data, error, reload } = useData(() => api<Account[]>('/accounts'), [api]);
  const [f, setF] = useState({ code: '', name: '', type: 'EXPENSE', description: '' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setMsg(null); try { await fn(); setMsg({ kind: 'ok', text: ok }); reload(); } catch (e: any) { setMsg({ kind: 'error', text: e.message }); } };
  const rename = (a: Account) => {
    const name = prompt(`New name for ${a.code}:`, a.name);
    if (name && name.trim() !== a.name) run(() => api(`/accounts/${a.id}`, { method: 'PATCH', body: { name } }), 'Renamed.');
  };

  return (
    <div className="space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid lg:grid-cols-2 gap-5">
        {TYPES.map(([type, label]) => {
          const rows = (data || []).filter(a => a.type === type);
          const total = rows.reduce((s, a) => s + a.balance, 0);
          return (
            <Card key={type} title={label} aside={<span className="font-bold text-slate-700 dark:text-slate-200">{ugx(total)}</span>}>
              {rows.map(a => (
                <div key={a.id} className={`flex items-center gap-3 py-1.5 border-b border-slate-200/40 dark:border-slate-700/40 last:border-0 text-xs ${a.isActive ? '' : 'opacity-50'}`}>
                  <span className="w-12 font-mono text-slate-400">{a.code}</span>
                  <button onClick={() => onOpenLedger?.(a.id)} className="flex-1 min-w-0 text-left truncate text-slate-700 dark:text-slate-200 hover:text-orange-600 cursor-pointer" title={a.description || ''}>
                    {a.name}{a.systemKey && <span className="ml-1.5 text-[10px] text-slate-400">auto</span>}
                  </button>
                  <span className="font-mono">{a.balance ? ugx(a.balance) : '—'}</span>
                  {canManage && (
                    <span className="flex gap-1">
                      <button onClick={() => rename(a)} className="text-[11px] font-bold text-slate-400 hover:text-orange-600 cursor-pointer">Rename</button>
                      {!a.systemKey && <button onClick={() => run(() => api(`/accounts/${a.id}`, { method: 'PATCH', body: { isActive: !a.isActive } }), a.isActive ? 'Switched off.' : 'Switched on.')} className="text-[11px] font-bold text-slate-400 hover:text-red-600 cursor-pointer">{a.isActive ? 'Off' : 'On'}</button>}
                    </span>
                  )}
                </div>
              ))}
            </Card>
          );
        })}
      </div>
      {canManage && (
        <Card title="Add an account">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-24"><Field label="Code"><input value={f.code} onChange={e => setF(s => ({ ...s, code: e.target.value }))} placeholder="6910" className={inputCls} /></Field></div>
            <div className="w-64"><Field label="Name"><input value={f.name} onChange={e => setF(s => ({ ...s, name: e.target.value }))} className={inputCls} /></Field></div>
            <div className="w-40"><Field label="Type"><select value={f.type} onChange={e => setF(s => ({ ...s, type: e.target.value }))} className={inputCls}>{TYPES.map(([k]) => <option key={k} value={k}>{k[0] + k.slice(1).toLowerCase()}</option>)}</select></Field></div>
            <div className="flex-1 min-w-[180px]"><Field label="Description"><input value={f.description} onChange={e => setF(s => ({ ...s, description: e.target.value }))} className={inputCls} /></Field></div>
            <Btn kind="primary" disabled={!f.code.trim() || !f.name.trim()} onClick={() => run(async () => { await api('/accounts', { method: 'POST', body: f }); setF({ code: '', name: '', type: 'EXPENSE', description: '' }); }, 'Account added.')}>Add</Btn>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">Numbering: 1000s assets, 2000s liabilities, 3000s equity, 4000s income, 5000–6000s expenses.</p>
        </Card>
      )}
    </div>
  );
}
