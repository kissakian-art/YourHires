/**
 * Health: is the platform working? Server, database, backups, email, licence
 * signing, and EFRIS (gateways reachable, invoices stuck).
 */
import { RotateCcw } from 'lucide-react';
import { type Api, Card, Btn, Notice, useLoad, fmtDateTime, ago } from './ui';

interface Health {
  server: { uptimeSeconds: number; node: string; platform: string; memoryMb: number; heapMb: number; version: string | null; startedAt: string };
  database: { ok: boolean; ms: number; error?: string };
  backups: { enabled: boolean; hour: number; retention: number; last: { name: string; createdAt: string; sizeMb: number; kind: string } | null; ageHours: number | null; stale: boolean };
  email: { realSmtp: boolean };
  licensing: { canSign: boolean };
  efris: {
    fiscalized24h: number | null; failed: number | null; uncertain: number | null;
    gateways: { url: string; ok: boolean; status: number; ms: number; error?: string }[];
    commodityList: { count: number; loadedAt: string } | null;
  };
  usage: { signIns24h: number };
  openIncidents: number;
}

function Check({ ok, warn, label, detail }: { ok: boolean; warn?: boolean; label: string; detail: string }) {
  const dot = ok ? 'bg-emerald-500' : warn ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-slate-200/40 dark:border-slate-700/40 last:border-0">
      <span className={`mt-1 h-2.5 w-2.5 flex-shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0">
        <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{label}</p>
        <p className="text-[12px] text-slate-500 break-words">{detail}</p>
      </div>
    </div>
  );
}

const uptime = (s: number) => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};

export default function HealthTab({ api }: { api: Api }) {
  const { data: h, error, loading, reload } = useLoad(() => api<Health>('/health'), [api]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!h) return <p className="text-xs text-slate-400">Checking…</p>;

  return (
    <div className="space-y-5">
      <div className="flex justify-end"><Btn onClick={reload} disabled={loading}><RotateCcw size={13} /> {loading ? 'Checking…' : 'Check again'}</Btn></div>
      <div className="grid lg:grid-cols-2 gap-5">
        <Card title="Platform">
          <Check ok={true} label="Server" detail={`Up ${uptime(h.server.uptimeSeconds)} (since ${fmtDateTime(h.server.startedAt)}) · Node ${h.server.node} · ${h.server.memoryMb} MB${h.server.version ? ` · v${h.server.version}` : ''}`} />
          <Check ok={h.database.ok} label="Database" detail={h.database.ok ? `Answering in ${h.database.ms} ms` : `Not answering: ${h.database.error}`} />
          <Check ok={!h.backups.stale && h.backups.enabled} warn={h.backups.enabled}
            label="Backups"
            detail={!h.backups.enabled ? 'Automatic backups are switched off.'
              : h.backups.last ? `Last ${h.backups.last.kind} backup ${ago(h.backups.last.createdAt)} (${h.backups.last.sizeMb} MB). Daily at ${String(h.backups.hour).padStart(2, '0')}:00, keeping ${h.backups.retention}.${h.backups.stale ? ' More than 36 hours old: check the backup job.' : ''}`
                : 'No backup has been made yet.'} />
          <Check ok={h.email.realSmtp} warn label="Email" detail={h.email.realSmtp ? 'Sending through SMTP.' : 'No SMTP server set: verification and password-reset emails are not sent.'} />
          <Check ok={h.licensing.canSign} warn label="Desktop licence signing" detail={h.licensing.canSign ? 'This server can sign desktop licence keys.' : 'No signing key on this server: desktop licence keys cannot be issued.'} />
          <Check ok={h.openIncidents === 0} warn label="Status board" detail={h.openIncidents ? `${h.openIncidents} open incident(s) on the system status board.` : 'No open incidents.'} />
          <Check ok={true} label="Sign-ins, last 24 hours" detail={`${h.usage.signIns24h} business user(s) signed in.`} />
        </Card>

        <Card title="URA EFRIS">
          {h.efris.gateways.length === 0
            ? <Check ok={true} label="Gateways" detail="No business has EFRIS switched on." />
            : h.efris.gateways.map(g => (
              <Check key={g.url} ok={g.ok} label={g.url} detail={g.ok ? `Reachable (HTTP ${g.status}, ${g.ms} ms)` : `Not reachable: ${g.error}`} />
            ))}
          <Check ok={!h.efris.failed} warn label="Invoices URA refused" detail={h.efris.failed === null ? 'Could not count.' : h.efris.failed ? `${h.efris.failed} invoice(s) refused by URA and not yet sent again.` : 'None waiting.'} />
          <Check ok={!h.efris.uncertain} warn label="Invoices not confirmed" detail={h.efris.uncertain ? `${h.efris.uncertain} invoice(s) sent but not confirmed by URA (timed out). The business should check them with URA.` : 'None.'} />
          <Check ok={true} label="Fiscalized, last 24 hours" detail={`${h.efris.fiscalized24h ?? 0} invoice(s).`} />
          <Check ok={!!h.efris.commodityList} warn label="URA commodity list" detail={h.efris.commodityList ? `${h.efris.commodityList.count.toLocaleString()} categories, loaded ${ago(h.efris.commodityList.loadedAt)}.` : 'Not loaded yet: businesses cannot search commodity codes.'} />
        </Card>
      </div>
    </div>
  );
}
