/**
 * Accounting: the business's double-entry books. Expenses, supplier bills and
 * petty cash are recorded here; invoices, payments, deposits, purchase orders,
 * payroll and stock post to the same books from where they happen. Reports
 * read the books.
 */
import { useMemo, useState } from 'react';
import { Receipt, FileText, Wallet, BarChart3, BookOpen, ListTree, ShieldCheck } from 'lucide-react';
import { makeAcctApi, setReportingCurrency } from './shared';
import ExpensesTab from './ExpensesTab';
import BillsTab from './BillsTab';
import PettyCashTab from './PettyCashTab';
import ReportsTab from './ReportsTab';
import JournalTab from './JournalTab';
import AccountsTab from './AccountsTab';
import CloseTab from './CloseTab';

type Tab = 'expenses' | 'bills' | 'petty' | 'reports' | 'journal' | 'accounts' | 'close';

export default function AccountingPage({ apiUrl, company, currency, vatRegistered, can }: {
  apiUrl: string; company: string; currency: string; vatRegistered: boolean;
  can: (module: string, action: string) => boolean;
}) {
  setReportingCurrency(currency);
  const api = useMemo(() => makeAcctApi(apiUrl), [apiUrl]);
  const books = can('accounting', 'view');
  const manage = can('accounting', 'manage');
  const tabs = ([
    { key: 'expenses', label: 'Expenses', icon: Receipt, show: can('expenses', 'view') },
    { key: 'bills', label: 'Bills to pay', icon: FileText, show: can('expenses', 'view') },
    { key: 'petty', label: 'Petty cash', icon: Wallet, show: can('expenses', 'view') },
    { key: 'reports', label: 'Reports', icon: BarChart3, show: books },
    { key: 'journal', label: 'Journal', icon: BookOpen, show: books },
    { key: 'accounts', label: 'Chart of accounts', icon: ListTree, show: books },
    { key: 'close', label: 'Close & reconcile', icon: ShieldCheck, show: books },
  ] as { key: Tab; label: string; icon: any; show: boolean }[]).filter(t => t.show);
  const [tab, setTab] = useState<Tab>(tabs[0]?.key || 'expenses');
  const [pettyForExpense, setPettyForExpense] = useState<number | null>(null);
  const [ledgerAccount, setLedgerAccount] = useState<number | null>(null);

  if (!tabs.length) return <p className="text-xs text-slate-500">Your role does not include accounting.</p>;

  return (
    <div className="space-y-5">
      <div className="bg-neo shadow-neo-outset p-2 rounded-2xl flex flex-wrap gap-1 w-fit">
        {tabs.map(t => {
          const Icon = t.icon;
          return (
            <button key={t.key} onClick={() => { setTab(t.key); setPettyForExpense(null); setLedgerAccount(null); }}
              className={`px-3.5 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer inline-flex items-center gap-1.5 ${tab === t.key ? 'bg-neo shadow-neo-inset text-orange-600 dark:text-orange-400' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}>
              <Icon size={13} /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'expenses' && (
        <ExpensesTab key={pettyForExpense ?? 'x'} api={api} apiUrl={apiUrl} vatRegistered={vatRegistered}
          canCreate={can('expenses', 'create')} canVoid={can('expenses', 'delete')} canManage={manage}
          prefillPetty={pettyForExpense} onPettyUsed={() => setPettyForExpense(null)} />
      )}
      {tab === 'bills' && <BillsTab api={api} canPay={manage} />}
      {tab === 'petty' && (
        <PettyCashTab api={api} canRequest={can('expenses', 'create')} canManage={manage}
          onRecordSpend={(id) => { setPettyForExpense(id); setTab('expenses'); }} />
      )}
      {tab === 'reports' && <ReportsTab key={ledgerAccount ?? 'r'} api={api} company={company} ledgerAccountId={ledgerAccount} />}
      {tab === 'journal' && <JournalTab api={api} canManage={manage} />}
      {tab === 'close' && <CloseTab api={api} canManage={manage} />}
      {tab === 'accounts' && <AccountsTab api={api} canManage={manage} onOpenLedger={(id) => { setLedgerAccount(id); setTab('reports'); }} />}
    </div>
  );
}
