/**
 * The platform console, shown instead of the business app when a platform
 * operator signs in. Sections follow the YourBooks POS console: Overview,
 * Businesses (each with its own page), Payments, Announcements, Health, Account.
 */
import { useMemo, useState } from 'react';
import { LogOut, Sun, Moon, LayoutDashboard, Building2, Wallet, Megaphone, Activity, UserCog } from 'lucide-react';
import { makeApi, useLoad, Notice } from './ui';
import OverviewTab from './OverviewTab';
import BusinessesTab from './BusinessesTab';
import BusinessPage from './BusinessPage';
import PaymentsTab from './PaymentsTab';
import AnnouncementsTab from './AnnouncementsTab';
import HealthTab from './HealthTab';
import AccountTab, { type Me } from './AccountTab';

type Tab = 'overview' | 'businesses' | 'payments' | 'announcements' | 'health' | 'account';

const TABS: { key: Tab; label: string; icon: any }[] = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'businesses', label: 'Businesses', icon: Building2 },
  { key: 'payments', label: 'Payments', icon: Wallet },
  { key: 'announcements', label: 'Announcements', icon: Megaphone },
  { key: 'health', label: 'Health', icon: Activity },
  { key: 'account', label: 'Account', icon: UserCog },
];

export default function PlatformConsole({ apiUrl, isDarkMode, onToggleDark, onSignOut }: {
  apiUrl: string; isDarkMode: boolean; onToggleDark: () => void; onSignOut: () => void;
}) {
  const api = useMemo(() => makeApi(apiUrl), [apiUrl]);
  const { data: me, error } = useLoad(() => api<Me>('/me'), [api]);
  const [tab, setTab] = useState<Tab>('overview');
  // An open business page (drill-in from Overview or Businesses).
  const [companyId, setCompanyId] = useState<number | null>(null);

  const go = (t: string) => { setCompanyId(null); setTab(t as Tab); window.scrollTo({ top: 0 }); };
  const open = (id: number) => { setTab('businesses'); setCompanyId(id); window.scrollTo({ top: 0 }); };

  return (
    <div className={`min-h-screen bg-neo transition-colors duration-300 ${isDarkMode ? 'dark' : ''}`}>
      <header className="border-b border-slate-200/60 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-6 pt-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-orange-600 flex items-center justify-center font-black text-white">YH</div>
            <div>
              <h1 className="text-base font-black text-slate-800 dark:text-slate-100">YourHires Console</h1>
              <p className="text-[12px] text-slate-500">{me ? `${me.fullName} · ${me.role === 'OWNER' ? 'Owner' : 'Staff'}` : '…'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={onToggleDark} className="p-2 bg-neo shadow-neo-outset hover:shadow-neo-inset-sm rounded-xl text-slate-500 active-shrink transition-all cursor-pointer" aria-label="Toggle dark mode">
              {isDarkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button onClick={onSignOut} className="px-3 py-2 bg-neo shadow-neo-outset hover:shadow-neo-inset-sm rounded-xl text-xs font-bold text-red-500 active-shrink transition-all cursor-pointer flex items-center gap-1.5">
              <LogOut size={13} /> Sign out
            </button>
          </div>
        </div>
        <nav className="max-w-6xl mx-auto px-6 mt-4 flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
          {TABS.map(t => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button key={t.key} onClick={() => go(t.key)}
                className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[13px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  active ? 'border-orange-600 text-orange-600 dark:text-orange-400' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}>
                <Icon size={14} /> {t.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-6">
        {error && <Notice kind="error">{error}</Notice>}
        {me && (
          <>
            {tab === 'overview' && <OverviewTab api={api} go={go} open={open} />}
            {tab === 'businesses' && (companyId
              ? <BusinessPage api={api} id={companyId} role={me.role} me={me.username} back={() => setCompanyId(null)} />
              : <BusinessesTab api={api} open={open} />)}
            {tab === 'payments' && <PaymentsTab api={api} role={me.role} />}
            {tab === 'announcements' && <AnnouncementsTab api={api} role={me.role} />}
            {tab === 'health' && <HealthTab api={api} />}
            {tab === 'account' && <AccountTab api={api} me={me} />}
          </>
        )}
      </main>
    </div>
  );
}
