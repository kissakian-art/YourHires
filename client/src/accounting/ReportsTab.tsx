/**
 * The financial reports, read straight from the books: profit and loss,
 * balance sheet, trial balance and the general ledger of one account.
 */
import { useState } from 'react';
import { Printer, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Card, Btn, Field, Notice, Empty, Table, inputCls, fmtDate } from '../console/ui';
import { type AcctApi, useData, ugx, amt, figure, today, yearStart, monthStart, printReport } from './shared';

type Report = 'pl' | 'bs' | 'tb' | 'gl';
interface Row { id: number; code: string; name: string; amount: number }

export default function ReportsTab({ api, company, ledgerAccountId }: { api: AcctApi; company: string; ledgerAccountId?: number | null }) {
  const [report, setReport] = useState<Report>(ledgerAccountId ? 'gl' : 'pl');
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1">
        {([['pl', 'Profit & loss'], ['bs', 'Balance sheet'], ['tb', 'Trial balance'], ['gl', 'General ledger']] as [Report, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setReport(k)} className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${report === k ? 'bg-orange-600 text-white' : 'bg-neo shadow-neo-outset text-slate-500'}`}>{l}</button>
        ))}
      </div>
      {report === 'pl' && <ProfitLoss api={api} company={company} />}
      {report === 'bs' && <BalanceSheet api={api} company={company} />}
      {report === 'tb' && <TrialBalance api={api} company={company} />}
      {report === 'gl' && <GeneralLedger api={api} company={company} initialAccountId={ledgerAccountId} />}
    </div>
  );
}

const Section = ({ title, rows, total, totalLabel }: { title: string; rows: Row[]; total: number; totalLabel: string }) => (
  <div className="mb-5">
    <p className="text-[11px] uppercase font-black text-slate-500 tracking-wide mb-1">{title}</p>
    {rows.length === 0 ? <p className="text-xs text-slate-400 py-1">None</p> : rows.map(r => (
      <div key={r.id} className="flex justify-between py-1.5 text-xs border-b border-slate-200/40 dark:border-slate-700/40">
        <span className="text-slate-600 dark:text-slate-300"><span className="font-mono text-slate-400 mr-2">{r.code}</span>{r.name}</span>
        <span className="font-mono">{ugx(r.amount)}</span>
      </div>
    ))}
    <div className="flex justify-between py-2 text-xs font-black text-slate-800 dark:text-slate-100"><span>{totalLabel}</span><span className="font-mono">{ugx(total)}</span></div>
  </div>
);

/** Shown while some record could not be posted: the figures leave it out. */
const Incomplete = ({ d }: { d: any }) => d && d.complete === false ? (
  <div className="mb-4"><Notice kind="warn">Incomplete: {d.exceptions?.length} record{d.exceptions?.length === 1 ? '' : 's'} could not be posted, so these figures leave {d.exceptions?.length === 1 ? 'it' : 'them'} out (each keeps its last good entry). See Close &amp; reconcile.</Notice></div>
) : null;

const warningOf = (d: any): string | undefined => (d && d.complete === false
  ? `INCOMPLETE: ${d.exceptions?.length} record${d.exceptions?.length === 1 ? '' : 's'} could not be posted and ${d.exceptions?.length === 1 ? 'is' : 'are'} left out of these figures.`
  : undefined);

const Balanced = ({ ok, what }: { ok: boolean; what: string }) => ok
  ? <span className="inline-flex items-center gap-1 text-emerald-600 font-bold"><CheckCircle2 size={13} /> {what} balance</span>
  : <span className="inline-flex items-center gap-1 text-red-600 font-bold"><AlertTriangle size={13} /> Out of balance</span>;

function ProfitLoss({ api, company }: { api: AcctApi; company: string }) {
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const { data: d, error } = useData(() => api<any>(`/reports/profit-loss?from=${from}&to=${to}`), [api, from, to]);
  const period = `${fmtDate(from)} to ${fmtDate(to)}`;
  const print = () => d && printReport(company, 'Profit and loss', period, [
    { heading: 'Income', rows: [...d.income.map((r: Row) => [`${r.code} ${r.name}`, amt(r.amount)]), ['Total income', amt(d.totalIncome), true]] },
    ...(d.costOfSales.length ? [{ heading: 'Cost of sales', rows: [...d.costOfSales.map((r: Row) => [`${r.code} ${r.name}`, amt(r.amount)]), ['Gross profit', amt(d.grossProfit), true]] as any }] : []),
    { heading: 'Expenses', rows: [...d.expenses.map((r: Row) => [`${r.code} ${r.name}`, amt(r.amount)]), ['Total expenses', amt(d.totalExpenses), true]] },
    { rows: [[d.netProfit >= 0 ? 'Net profit' : 'Net loss', amt(Math.abs(d.netProfit)), true]] },
  ], undefined, warningOf(d));
  return (
    <Card title="Profit and loss" aside={<Btn small onClick={print} disabled={!d}><Printer size={12} /> Print</Btn>}>
      <div className="flex flex-wrap items-end gap-2 mb-5">
        <div className="w-40"><Field label="From"><input type="date" value={from} onChange={e => setFrom(e.target.value)} className={inputCls} /></Field></div>
        <div className="w-40"><Field label="To"><input type="date" value={to} onChange={e => setTo(e.target.value)} className={inputCls} /></Field></div>
        <Btn small onClick={() => { setFrom(monthStart()); setTo(today()); }}>This month</Btn>
        <Btn small onClick={() => { setFrom(yearStart()); setTo(today()); }}>This year</Btn>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <Incomplete d={d} />
      {d && (
        <div className="max-w-2xl">
          <Section title="Income" rows={d.income} total={d.totalIncome} totalLabel="Total income" />
          {d.costOfSales.length > 0 && <Section title="Cost of sales" rows={d.costOfSales} total={d.totalCostOfSales} totalLabel="Total cost of sales" />}
          {d.costOfSales.length > 0 && <div className="flex justify-between py-2 mb-4 text-xs font-black border-y border-slate-300 dark:border-slate-600"><span>Gross profit</span><span className="font-mono">{ugx(d.grossProfit)}</span></div>}
          <Section title="Expenses" rows={d.expenses} total={d.totalExpenses} totalLabel="Total expenses" />
          <div className={`flex justify-between py-3 text-sm font-black border-t-2 ${d.netProfit >= 0 ? 'border-emerald-500 text-emerald-700 dark:text-emerald-400' : 'border-red-500 text-red-600'}`}>
            <span>{d.netProfit >= 0 ? 'Net profit' : 'Net loss'}</span><span className="font-mono">{ugx(Math.abs(d.netProfit))}</span>
          </div>
        </div>
      )}
    </Card>
  );
}

function BalanceSheet({ api, company }: { api: AcctApi; company: string }) {
  const [asOf, setAsOf] = useState(today());
  const { data: d, error } = useData(() => api<any>(`/reports/balance-sheet?asOf=${asOf}`), [api, asOf]);
  const print = () => d && printReport(company, 'Balance sheet', `As at ${fmtDate(asOf)}`, [
    { heading: 'Assets', rows: [...d.assets.map((r: Row) => [`${r.code} ${r.name}`, amt(r.amount)]), ['Total assets', amt(d.totalAssets), true]] },
    { heading: 'Liabilities', rows: [...d.liabilities.map((r: Row) => [`${r.code} ${r.name}`, amt(r.amount)]), ['Total liabilities', amt(d.totalLiabilities), true]] },
    { heading: 'Equity', rows: [...d.equity.map((r: Row) => [`${r.code} ${r.name}`, amt(r.amount)]), ['Profit to date', amt(d.earnings)], ['Total equity', amt(d.totalEquity), true]] },
    { rows: [['Liabilities and equity', amt(d.totalLiabilities + d.totalEquity), true]] },
  ], undefined, warningOf(d));
  return (
    <Card title="Balance sheet" aside={<span className="flex items-center gap-3">{d && <Balanced ok={d.balanced} what="Assets and claims" />}<Btn small onClick={print} disabled={!d}><Printer size={12} /> Print</Btn></span>}>
      <div className="w-44 mb-5"><Field label="As at"><input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} className={inputCls} /></Field></div>
      {error && <Notice kind="error">{error}</Notice>}
      <Incomplete d={d} />
      {d && (
        <div className="grid lg:grid-cols-2 gap-8">
          <div><Section title="Assets" rows={d.assets} total={d.totalAssets} totalLabel="Total assets" /></div>
          <div>
            <Section title="Liabilities" rows={d.liabilities} total={d.totalLiabilities} totalLabel="Total liabilities" />
            <Section title="Equity" rows={[...d.equity, { id: -1, code: '', name: 'Profit to date (not yet closed)', amount: d.earnings }]} total={d.totalEquity} totalLabel="Total equity" />
            <div className="flex justify-between py-2 text-xs font-black border-t-2 border-slate-400"><span>Liabilities and equity</span><span className="font-mono">{ugx(d.totalLiabilities + d.totalEquity)}</span></div>
          </div>
        </div>
      )}
    </Card>
  );
}

function TrialBalance({ api, company }: { api: AcctApi; company: string }) {
  const [asOf, setAsOf] = useState(today());
  const { data: d, error } = useData(() => api<any>(`/reports/trial-balance?asOf=${asOf}`), [api, asOf]);
  const print = () => d && printReport(company, 'Trial balance', `As at ${fmtDate(asOf)}`, [
    { rows: [...d.rows.map((r: any) => [`${r.code} ${r.name}`, r.debitBalance ? `Dr ${amt(r.debitBalance)}` : `Cr ${amt(r.creditBalance)}`]), ['Totals', `Dr ${amt(d.totalDebit)}  ·  Cr ${amt(d.totalCredit)}`, true]] },
  ], undefined, warningOf(d));
  return (
    <Card title="Trial balance" aside={<span className="flex items-center gap-3">{d && <Balanced ok={d.balanced} what="Debits and credits" />}<Btn small onClick={print} disabled={!d}><Printer size={12} /> Print</Btn></span>}>
      <div className="w-44 mb-5"><Field label="As at"><input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} className={inputCls} /></Field></div>
      {error && <Notice kind="error">{error}</Notice>}
      <Incomplete d={d} />
      {d && (d.rows.length === 0 ? <Empty>Nothing posted yet.</Empty> : (
        <Table head={['Code', 'Account', 'Debit', 'Credit']}>
          {d.rows.map((r: any) => (
            <tr key={r.id}><td className="py-2 pr-3 font-mono text-slate-400">{r.code}</td><td className="py-2 pr-3">{r.name}</td>
              <td className="py-2 pr-3 text-right font-mono">{r.debitBalance ? amt(r.debitBalance) : ''}</td><td className="py-2 text-right font-mono">{r.creditBalance ? amt(r.creditBalance) : ''}</td></tr>
          ))}
          <tr className="font-black"><td /><td className="py-2.5 pr-3">Totals</td><td className="py-2.5 pr-3 text-right font-mono">{amt(d.totalDebit)}</td><td className="py-2.5 text-right font-mono">{amt(d.totalCredit)}</td></tr>
        </Table>
      ))}
    </Card>
  );
}

function GeneralLedger({ api, company, initialAccountId }: { api: AcctApi; company: string; initialAccountId?: number | null }) {
  const { data: accounts } = useData(() => api<{ id: number; code: string; name: string }[]>('/accounts'), [api]);
  const [accountId, setAccountId] = useState(initialAccountId ? String(initialAccountId) : '');
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const [page, setPage] = useState(0);
  const { data: d, error } = useData(async () => (accountId ? api<any>(`/reports/general-ledger?accountId=${accountId}&from=${from}&to=${to}&page=${page}`) : null), [api, accountId, from, to, page]);
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    if (!d || printing) return;
    setPrinting(true);
    try {
      let lines = d.rows;
      if (d.pages > 1) {
        lines = [];
        for (let p = 0; p < d.pages; p++) {
          lines.push(...(p === d.page ? d.rows : (await api<any>(`/reports/general-ledger?accountId=${accountId}&from=${from}&to=${to}&page=${p}`)).rows));
        }
      }
      printReport(company, `General ledger: ${d.account.code} ${d.account.name}`, `${fmtDate(from)} to ${fmtDate(to)}`, [
    { rows: [['Opening balance', amt(d.opening)], ...lines.map((r: any) => [`${fmtDate(r.date)}  ${r.memo}`, `${r.debit ? `Dr ${amt(r.debit)}` : `Cr ${amt(r.credit)}`}  →  ${amt(r.balance)}`]), ['Closing balance', amt(d.closing), true]] as any },
      ], undefined, warningOf(d));
    } catch (err: any) {
      alert(`The ledger was not printed: ${err.message}`);
    } finally {
      setPrinting(false);
    }
  };
  return (
    <Card title="General ledger" aside={<Btn small onClick={print} disabled={!d || printing}><Printer size={12} /> {printing ? 'Preparing…' : 'Print'}</Btn>}>
      <div className="flex flex-wrap items-end gap-2 mb-5">
        <div className="w-72"><Field label="Account">
          <select value={accountId} onChange={e => { setAccountId(e.target.value); setPage(0); }} className={inputCls}>
            <option value="">Choose an account…</option>
            {(accounts || []).map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
        </Field></div>
        <div className="w-40"><Field label="From"><input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(0); }} className={inputCls} /></Field></div>
        <div className="w-40"><Field label="To"><input type="date" value={to} onChange={e => { setTo(e.target.value); setPage(0); }} className={inputCls} /></Field></div>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <Incomplete d={d} />
      {!accountId && <Empty>Choose an account to see every entry on it.</Empty>}
      {d && (
        <Table head={['Date', 'Details', 'Debit', 'Credit', 'Balance']}>
          <tr className="text-slate-500"><td /><td className="py-2 pr-3 italic">Opening balance</td><td /><td /><td className="py-2 text-right font-mono">{figure(d.opening)}</td></tr>
          {d.rows.map((r: any) => (
            <tr key={r.id}>
              <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(r.date)}</td>
              <td className="py-2 pr-3">{r.memo}{r.reference && <span className="block text-[11px] text-slate-400">{r.reference}</span>}</td>
              <td className="py-2 pr-3 text-right font-mono">{amt(r.debit)}</td>
              <td className="py-2 pr-3 text-right font-mono">{amt(r.credit)}</td>
              <td className="py-2 text-right font-mono font-bold">{figure(r.balance)}</td>
            </tr>
          ))}
          <tr className="font-black"><td /><td className="py-2.5 pr-3">Closing balance</td><td /><td /><td className="py-2.5 text-right font-mono">{figure(d.closing)}</td></tr>
        </Table>
      )}
      {d && d.pages > 1 && (
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          <Btn small disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</Btn>
          <span>Page {page + 1} of {d.pages} · {d.lineCount.toLocaleString()} lines; the closing balance covers them all</span>
          <Btn small disabled={page + 1 >= d.pages} onClick={() => setPage(p => p + 1)}>Next</Btn>
        </div>
      )}
    </Card>
  );
}
