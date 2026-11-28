/**
 * Announcements: a banner shown inside every business's app between two dates
 * (maintenance, new features, price changes). Owners post and withdraw them.
 */
import { useState } from 'react';
import { type Api, type ConsoleRole, Card, Btn, Field, Notice, Empty, useLoad, fmtDateTime, inputCls } from './ui';

interface Announcement { id: number; title: string; body: string; level: string; audience: string; startsAt: string; endsAt: string; createdBy: string; withdrawnAt: string | null }

const LEVEL_CLS: Record<string, string> = {
  INFO: 'bg-blue-500/15 text-blue-700 dark:text-blue-400',
  WARNING: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  CRITICAL: 'bg-red-500/15 text-red-700 dark:text-red-400',
};
const AUDIENCE_LABEL: Record<string, string> = { ALL: 'Every business', TRIAL: 'Businesses on trial', PAID: 'Paying businesses' };
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export default function AnnouncementsTab({ api, role }: { api: Api; role: ConsoleRole }) {
  const { data, error, reload } = useLoad(() => api<Announcement[]>('/announcements'), [api]);
  const [form, setForm] = useState(() => ({
    title: '', body: '', level: 'INFO', audience: 'ALL',
    startsAt: local(new Date()), endsAt: local(new Date(Date.now() + 7 * 86_400_000)),
  }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const owner = role === 'OWNER';

  const post = async () => {
    setBusy(true); setMsg(null);
    try {
      await api('/announcements', { method: 'POST', body: { ...form, startsAt: new Date(form.startsAt).toISOString(), endsAt: new Date(form.endsAt).toISOString() } });
      setMsg({ kind: 'ok', text: 'Posted. Businesses see it the next time their app loads.' });
      setForm(f => ({ ...f, title: '', body: '' }));
      reload();
    } catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
    finally { setBusy(false); }
  };
  const withdraw = async (a: Announcement) => {
    if (!confirm(`Withdraw "${a.title}"? It disappears from every business's app.`)) return;
    try { await api(`/announcements/${a.id}/withdraw`, { method: 'POST' }); reload(); }
    catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
  };

  if (error) return <Notice kind="error">{error}</Notice>;
  const now = Date.now();
  const stateOf = (a: Announcement) => a.withdrawnAt ? 'Withdrawn'
    : new Date(a.endsAt).getTime() < now ? 'Ended'
      : new Date(a.startsAt).getTime() > now ? 'Scheduled' : 'Showing now';

  return (
    <div className="space-y-5">
      {owner ? (
        <Card title="New announcement">
          <div className="space-y-3">
            <div className="grid md:grid-cols-3 gap-3">
              <div className="md:col-span-3"><Field label="Title"><input value={form.title} maxLength={150} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} className={inputCls} placeholder="Scheduled maintenance on Sunday" /></Field></div>
              <div className="md:col-span-3"><Field label="Message"><textarea value={form.body} maxLength={2000} rows={3} onChange={e => setForm(f => ({ ...f, body: e.target.value }))} className={inputCls} /></Field></div>
              <Field label="Level">
                <select value={form.level} onChange={e => setForm(f => ({ ...f, level: e.target.value }))} className={inputCls}>
                  <option value="INFO">Information</option><option value="WARNING">Warning</option><option value="CRITICAL">Critical</option>
                </select>
              </Field>
              <Field label="Shown to">
                <select value={form.audience} onChange={e => setForm(f => ({ ...f, audience: e.target.value }))} className={inputCls}>
                  {Object.entries(AUDIENCE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
              <div />
              <Field label="From"><input type="datetime-local" value={form.startsAt} onChange={e => setForm(f => ({ ...f, startsAt: e.target.value }))} className={inputCls} /></Field>
              <Field label="Until"><input type="datetime-local" value={form.endsAt} onChange={e => setForm(f => ({ ...f, endsAt: e.target.value }))} className={inputCls} /></Field>
            </div>
            <Btn kind="primary" onClick={post} disabled={busy || !form.title.trim() || !form.body.trim()}>{busy ? 'Posting…' : 'Post announcement'}</Btn>
            {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
          </div>
        </Card>
      ) : <Notice kind="warn">Only a console owner can post or withdraw announcements.</Notice>}

      <Card title="Announcements" aside={`${data?.length ?? 0}`}>
        {!data ? <p className="text-xs text-slate-400">Loading…</p> : data.length === 0 ? <Empty>Nothing posted yet.</Empty> : (
          <ul className="space-y-3">
            {data.map(a => {
              const s = stateOf(a);
              return (
                <li key={a.id} className={`rounded-xl bg-slate-100/70 dark:bg-slate-800/50 p-3 ${s === 'Withdrawn' || s === 'Ended' ? 'opacity-60' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${LEVEL_CLS[a.level] || LEVEL_CLS.INFO}`}>{a.level}</span>
                    <span className="font-bold text-xs text-slate-800 dark:text-slate-100">{a.title}</span>
                    <span className={`text-[11px] font-bold ${s === 'Showing now' ? 'text-emerald-600' : 'text-slate-400'}`}>{s}</span>
                    {owner && !a.withdrawnAt && new Date(a.endsAt).getTime() > now && <span className="ml-auto"><Btn small kind="danger" onClick={() => withdraw(a)}>Withdraw</Btn></span>}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{a.body}</p>
                  <p className="mt-1.5 text-[11px] text-slate-400">{AUDIENCE_LABEL[a.audience] || a.audience} · {fmtDateTime(a.startsAt)} to {fmtDateTime(a.endsAt)} · by {a.createdBy}</p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
