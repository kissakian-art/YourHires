/**
 * Businesses: every company on the platform, searchable and filterable by where
 * it stands; one opens to its own page (drill-in, not a stacked panel).
 */
import { useMemo, useState } from 'react';
import { Search, ChevronRight } from 'lucide-react';
import { type Api, type AccessState, Card, Table, Empty, Notice, AccessBadge, useLoad, fmtDate, ago, inputCls } from './ui';

export interface CompanyRow {
  id: number; name: string; email: string | null; phone: string | null; createdAt: string;
  isActive: boolean; suspendReason: string | null;
  plan: { id: number; name: string; priceMonthly: number } | null;
  paymentApprovalStatus: string;
  trialEndsAt: string | null; paidUntil: string | null;
  access: { state: AccessState; daysLeft: number };
  owner: { name: string; email: string; username: string } | null;
  counts: { users: number; customers: number; bookings: number; invoices: number };
  lastActivityAt: string | null;
  efris: 'VAT' | 'NON_VAT' | null;
}

const FILTERS: [string, string][] = [
  ['ALL', 'All'], ['PAID', 'Paid'], ['TRIAL', 'On trial'], ['EXPIRED', 'Expired'],
  ['SUSPENDED', 'Suspended'], ['UNMETERED', 'No plan dates'], ['QUIET', 'Quiet 14 days'],
];

export default function BusinessesTab({ api, open }: { api: Api; open: (id: number) => void }) {
  const { data, error } = useLoad(() => api<CompanyRow[]>('/companies'), [api]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('ALL');

  const rows = useMemo(() => {
    const list = data || [];
    const term = q.trim().toLowerCase();
    const quiet = Date.now() - 14 * 86_400_000;
    return list.filter(c => {
      if (filter === 'QUIET' ? !(c.isActive && (!c.lastActivityAt || new Date(c.lastActivityAt).getTime() < quiet))
        : filter !== 'ALL' && c.access.state !== filter) return false;
      if (!term) return true;
      return [c.name, c.email, c.phone, c.owner?.name, c.owner?.email, c.owner?.username].some(v => v && v.toLowerCase().includes(term));
    });
  }, [data, q, filter]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <p className="text-xs text-slate-400">Loading…</p>;
  const countOf = (f: string) => f === 'ALL' ? data.length
    : f === 'QUIET' ? data.filter(c => c.isActive && (!c.lastActivityAt || Date.now() - new Date(c.lastActivityAt).getTime() > 14 * 86_400_000)).length
      : data.filter(c => c.access.state === f).length;

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, owner, email or phone" className={`${inputCls} pl-8`} />
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map(([key, label]) => (
            <button key={key} onClick={() => setFilter(key)}
              className={`px-2.5 py-1.5 rounded-lg text-[12px] font-bold cursor-pointer transition-all ${filter === key ? 'bg-orange-600 text-white' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
              {label} <span className="opacity-70">{countOf(key)}</span>
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? <Empty>No businesses match.</Empty> : (
        <Table head={['Business', 'Standing', 'Plan', 'Usage', 'Last active', 'Joined', '']}>
          {rows.map(c => (
            <tr key={c.id} onClick={() => open(c.id)} className="cursor-pointer hover:bg-orange-500/5">
              <td className="py-3 pr-3">
                <p className="font-bold text-slate-800 dark:text-slate-100">{c.name}</p>
                <p className="text-[11px] text-slate-500">{c.owner ? `${c.owner.name} · ${c.owner.email}` : (c.email || '—')}</p>
              </td>
              <td className="py-3 pr-3"><AccessBadge state={c.access.state} daysLeft={c.access.daysLeft} /></td>
              <td className="py-3 pr-3 whitespace-nowrap text-slate-600 dark:text-slate-300">{c.plan?.name || '—'}</td>
              <td className="py-3 pr-3 whitespace-nowrap text-slate-500">
                {c.counts.users} user{c.counts.users === 1 ? '' : 's'} · {c.counts.invoices} invoices
                {c.efris && <span className="ml-1.5 rounded bg-blue-500/10 px-1.5 text-[10px] font-bold text-blue-700 dark:text-blue-400">EFRIS {c.efris === 'VAT' ? 'VAT' : 'non-VAT'}</span>}
              </td>
              <td className="py-3 pr-3 whitespace-nowrap text-slate-500">{ago(c.lastActivityAt)}</td>
              <td className="py-3 pr-3 whitespace-nowrap text-slate-500">{fmtDate(c.createdAt)}</td>
              <td className="py-3 text-slate-400"><ChevronRight size={14} /></td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
