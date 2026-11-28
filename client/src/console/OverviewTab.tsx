/**
 * Overview: how the platform is doing today, and who needs a call. The follow-up
 * lists (trials ending, trials lapsed, renewals) are the day's work.
 */
import { type Api, Card, Tile, Table, Empty, Notice, useLoad, ugx, fmtDate, ago, daysUntil } from './ui';

interface Contact { id: number; name: string; email: string | null; phone: string | null; owner: string | null }
interface Overview {
  totals: { companies: number; users: number; paid: number; trial: number; expired: number; suspended: number; unmetered: number };
  signups: { week: number; month: number };
  activity: { today: number; quiet14: number };
  received: { thisMonth: number; lastMonth: number };
  trialsEnding: (Contact & { endsAt: string; lastActivityAt: string | null })[];
  trialsEnded: (Contact & { endedAt: string; lastActivityAt: string | null })[];
  renewals: (Contact & { paidUntil: string })[];
}

export default function OverviewTab({ api, go, open }: { api: Api; go: (tab: string) => void; open: (companyId: number) => void }) {
  const { data, error } = useLoad(() => api<Overview>('/overview'), [api]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <p className="text-xs text-slate-400">Loading…</p>;
  const t = data.totals;

  const who = (c: Contact) => (
    <button onClick={() => open(c.id)} className="text-left cursor-pointer group">
      <span className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-orange-600">{c.name}</span>
      <span className="block text-[11px] text-slate-500">{[c.owner, c.email, c.phone].filter(Boolean).join(' · ') || 'No contact details'}</span>
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile label="Sign-ups this week" value={data.signups.week} sub={`${data.signups.month} in the last 30 days`} onClick={() => go('businesses')} />
        <Tile label="Trials ending in 7 days" value={data.trialsEnding.length} sub={`${data.trialsEnded.length} lapsed, not paid`} tone={data.trialsEnding.length ? 'warn' : undefined} />
        <Tile label="Active today" value={data.activity.today} sub={`${data.activity.quiet14} quiet for 14 days`} onClick={() => go('businesses')} />
        <Tile label="Received this month" value={ugx(data.received.thisMonth)} sub={`Last month ${ugx(data.received.lastMonth)}`} onClick={() => go('payments')} tone="good" />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {([
          ['Businesses', t.companies], ['Paid', t.paid], ['On trial', t.trial],
          ['Expired', t.expired], ['Suspended', t.suspended], ['Users', t.users],
        ] as [string, number][]).map(([label, n]) => (
          <div key={label} className="rounded-xl bg-slate-100/70 dark:bg-slate-800/50 px-3 py-2.5">
            <p className="text-[11px] uppercase font-bold text-slate-500">{label}</p>
            <p className="text-lg font-black text-slate-800 dark:text-slate-100">{n}</p>
          </div>
        ))}
      </div>
      {t.unmetered > 0 && (
        <Notice kind="warn">
          {t.unmetered} business{t.unmetered === 1 ? ' has' : 'es have'} neither a trial end date nor a paid date, so nothing limits their access.
          Open one under Businesses to give it a trial or record a payment.
        </Notice>
      )}

      <Card title="Follow up: trials ending" aside="within 7 days">
        {data.trialsEnding.length === 0 ? <Empty>No trials end this week.</Empty> : (
          <Table head={['Business', 'Trial ends', 'Last active']}>
            {data.trialsEnding.map(c => (
              <tr key={c.id}>
                <td className="py-2.5 pr-3">{who(c)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(c.endsAt)} <span className="text-slate-400">({daysUntil(c.endsAt)}d)</span></td>
                <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{ago(c.lastActivityAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Trials that lapsed without paying" aside="last 30 days">
        {data.trialsEnded.length === 0 ? <Empty>None.</Empty> : (
          <Table head={['Business', 'Trial ended', 'Last active']}>
            {data.trialsEnded.map(c => (
              <tr key={c.id}>
                <td className="py-2.5 pr-3">{who(c)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(c.endedAt)}</td>
                <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{ago(c.lastActivityAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Renewals" aside="paid access ending or ended within 30 days">
        {data.renewals.length === 0 ? <Empty>No renewals due.</Empty> : (
          <Table head={['Business', 'Paid until', '']}>
            {data.renewals.map(c => {
              const d = daysUntil(c.paidUntil);
              return (
                <tr key={c.id}>
                  <td className="py-2.5 pr-3">{who(c)}</td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(c.paidUntil)}</td>
                  <td className={`py-2.5 pr-3 whitespace-nowrap font-bold ${d < 0 ? 'text-red-600' : 'text-amber-600'}`}>{d < 0 ? `ended ${-d}d ago` : `${d}d left`}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </div>
  );
}
