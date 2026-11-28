/**
 * One business: where it stands, what to do about it (trial, payment, plan,
 * suspend), who uses it, how much, EFRIS, payments, notes and recent activity.
 */
import { useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import {
  type Api, type AccessState, type ConsoleRole, Card, Btn, Field, Notice, Empty, Table, AccessBadge,
  useLoad, money, fmtDate, fmtDateTime, ago, inputCls,
} from './ui';
import PaymentForm, { type PlanLite } from './PaymentForm';
import { printPaymentReceipt } from './PaymentsTab';

interface Detail {
  id: number; name: string; email: string | null; phone: string | null; address: string | null; createdAt: string;
  currency: string; country: string; industry: string;
  isActive: boolean; suspendReason: string | null;
  plan: PlanLite | null; paymentApprovalStatus: string;
  trialEndsAt: string | null; paidUntil: string | null;
  access: { state: AccessState; daysLeft: number };
  counts: { users: number; customers: number; bookings: number; invoices: number; items: number; serializedAssets: number };
  lastActivityAt: string | null;
  usage: { invoices30: number; invoiced30: number };
  efris: { enabled: boolean; configured: boolean; vatRegistered: boolean; tin: string | null; fiscalized: number; problems: number };
  users: { id: number; username: string; email: string; name: string; role: string; isActive: boolean; lastLoginAt: string | null }[];
  payments: { id: number; receiptNo: string; amount: number; currency: string; method: string; reference: string | null; description: string; months: number; coversUntil: string | null; paidAt: string; voidedAt: string | null; voidReason: string | null; recordedBy: string }[];
  notes: { id: number; body: string; author: string; createdAt: string }[];
  recentActivity: { id: number; username: string; action: string; objectRepr: string; additionalInfo: string | null; createdAt: string }[];
}

export default function BusinessPage({ api, id, role, me, back }: { api: Api; id: number; role: ConsoleRole; me: string; back: () => void }) {
  const { data: c, error, reload } = useLoad(() => api<Detail>(`/companies/${id}`), [api, id]);
  const { data: plans } = useLoad(() => api<PlanLite[]>('/plans'), [api]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [trialDays, setTrialDays] = useState('14');
  const [note, setNote] = useState('');
  const [showPay, setShowPay] = useState(false);

  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key); setMsg(null);
    try { await fn(); setMsg({ kind: 'ok', text: ok }); await reload(); }
    catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
    finally { setBusy(''); }
  };

  if (error) return <div className="space-y-3"><Btn onClick={back}><ArrowLeft size={13} /> Businesses</Btn><Notice kind="error">{error}</Notice></div>;
  if (!c) return <p className="text-xs text-slate-400">Loading…</p>;

  const suspend = () => {
    const reason = prompt(`Suspend ${c.name}? Everyone in it is signed out and cannot sign in until you reactivate it.\n\nReason (for your records):`);
    if (!reason?.trim()) return;
    act('suspend', () => api(`/companies/${c.id}`, { method: 'PATCH', body: { isActive: false, suspendReason: reason } }), `${c.name} is suspended.`);
  };
  const reactivate = () => act('suspend', () => api(`/companies/${c.id}`, { method: 'PATCH', body: { isActive: true } }), `${c.name} is active again.`);
  const voidPayment = (p: Detail['payments'][number]) => {
    const reason = prompt(`Void receipt ${p.receiptNo} (${money(p.amount, p.currency)})? Its paid period is taken back.\n\nReason:`);
    if (!reason?.trim()) return;
    act(`void${p.id}`, () => api(`/payments/${p.id}/void`, { method: 'POST', body: { reason } }), `Receipt ${p.receiptNo} voided.`);
  };

  const row = (label: string, value: any) => (
    <div className="flex justify-between gap-4 py-1.5 border-b border-slate-200/40 dark:border-slate-700/40 last:border-0">
      <span className="text-[12px] text-slate-500">{label}</span>
      <span className="text-xs font-bold text-slate-800 dark:text-slate-200 text-right">{value === null || value === undefined || value === '' ? '—' : value}</span>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <button onClick={back} className="text-[12px] font-bold text-slate-500 hover:text-orange-600 inline-flex items-center gap-1 cursor-pointer"><ArrowLeft size={12} /> Businesses</button>
          <h2 className="text-xl font-black text-slate-800 dark:text-slate-100">{c.name}</h2>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
            <AccessBadge state={c.access.state} daysLeft={c.access.daysLeft} />
            <span>Joined {fmtDate(c.createdAt)}</span>
            <span>· Last active {ago(c.lastActivityAt)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn kind="primary" onClick={() => setShowPay(v => !v)}>{showPay ? 'Close payment' : 'Record payment'}</Btn>
          {c.isActive
            ? <Btn kind="danger" onClick={suspend} disabled={!!busy}>Suspend</Btn>
            : <Btn onClick={reactivate} disabled={!!busy}>Reactivate</Btn>}
        </div>
      </div>

      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {!c.isActive && <Notice kind="warn">Suspended{c.suspendReason ? `: ${c.suspendReason}` : ''}. Nobody in this business can sign in.</Notice>}

      {showPay && (
        <Card title={`Record a payment from ${c.name}`}>
          <PaymentForm api={api} companyId={c.id} plan={c.plan} onSaved={() => { reload(); }} />
        </Card>
      )}

      <div className="grid lg:grid-cols-3 gap-5">
        <Card title="Subscription">
          {row('Standing', <AccessBadge state={c.access.state} daysLeft={c.access.daysLeft} />)}
          {row('Paid until', c.paidUntil ? fmtDate(c.paidUntil) : 'Never paid')}
          {row('Trial ends', c.trialEndsAt ? fmtDate(c.trialEndsAt) : '—')}
          <div className="pt-3 space-y-3">
            <Field label="Plan">
              <select value={c.plan?.id ?? ''} disabled={busy === 'plan'} className={inputCls}
                onChange={e => act('plan', () => api(`/companies/${c.id}`, { method: 'PATCH', body: { planId: e.target.value || null } }), 'Plan changed.')}>
                <option value="">No plan</option>
                {(plans || []).map(p => <option key={p.id} value={p.id}>{p.name} · UGX {p.priceMonthly.toLocaleString()}/mo</option>)}
              </select>
            </Field>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Field label="Extend trial by">
                  <select value={trialDays} onChange={e => setTrialDays(e.target.value)} className={inputCls}>
                    {[7, 14, 30, 60, 90].map(d => <option key={d} value={d}>{d} days</option>)}
                  </select>
                </Field>
              </div>
              <Btn disabled={busy === 'trial'} onClick={() => act('trial', () => api(`/companies/${c.id}/trial`, { method: 'POST', body: { days: Number(trialDays) } }), `Trial extended by ${trialDays} days.`)}>Extend</Btn>
            </div>
            <p className="text-[11px] text-slate-400">A trial runs on from its end date, or from today if it has ended. Paid access comes from recording a payment with months.</p>
          </div>
        </Card>

        <Card title="Business">
          {row('Owner', c.users.find(u => u.role === 'Administrator')?.name)}
          {row('Email', c.email || c.users[0]?.email)}
          {row('Phone', c.phone)}
          {row('Address', c.address)}
          {row('Industry', c.industry)}
          {row('Currency', c.currency)}
        </Card>

        <Card title="Usage">
          {row('Users', c.counts.users)}
          {row('Customers', c.counts.customers)}
          {row('Items / assets', `${c.counts.items} / ${c.counts.serializedAssets}`)}
          {row('Bookings', c.counts.bookings)}
          {row('Invoices', c.counts.invoices)}
          {row('Invoiced, last 30 days', `${money(c.usage.invoiced30, c.currency)} (${c.usage.invoices30})`)}
          {row('URA EFRIS', c.efris.enabled ? `${c.efris.vatRegistered ? 'VAT' : 'Non-VAT'}${c.efris.configured ? '' : ', no key'} · ${c.efris.fiscalized} fiscalized` : 'Off')}
          {c.efris.problems > 0 && <p className="pt-2 text-[12px] font-bold text-amber-600">{c.efris.problems} invoice{c.efris.problems === 1 ? '' : 's'} not accepted or not confirmed by URA.</p>}
        </Card>
      </div>

      <Card title="Payments" aside={`${c.payments.filter(p => !p.voidedAt).length} recorded`}>
        {c.payments.length === 0 ? <Empty>No payments recorded yet.</Empty> : (
          <Table head={['Receipt', 'Date', 'Amount', 'Paid by', 'Covers to', '']}>
            {c.payments.map(p => (
              <tr key={p.id} className={p.voidedAt ? 'opacity-50' : ''}>
                <td className="py-2.5 pr-3 font-mono font-bold">{p.receiptNo}{p.voidedAt && <span className="block font-sans text-[11px] font-bold text-red-600">Voided: {p.voidReason}</span>}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(p.paidAt)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{money(p.amount, p.currency)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap text-slate-500">{p.method.replace('_', ' ').toLowerCase()}{p.reference ? ` · ${p.reference}` : ''}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap text-slate-500">{p.coversUntil ? fmtDate(p.coversUntil) : '—'}</td>
                <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                  <Btn small onClick={() => printPaymentReceipt(api, p.id)}><Printer size={12} /> Receipt</Btn>
                  {!p.voidedAt && role === 'OWNER' && <Btn small kind="danger" disabled={!!busy} onClick={() => voidPayment(p)}>Void</Btn>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="grid lg:grid-cols-2 gap-5">
        <Card title="Notes">
          <div className="flex gap-2 mb-3">
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="A call, a promise, something to remember" className={inputCls}
              onKeyDown={e => { if (e.key === 'Enter' && note.trim()) act('note', async () => { await api(`/companies/${c.id}/notes`, { method: 'POST', body: { body: note } }); setNote(''); }, 'Note added.'); }} />
            <Btn disabled={!note.trim() || busy === 'note'} onClick={() => act('note', async () => { await api(`/companies/${c.id}/notes`, { method: 'POST', body: { body: note } }); setNote(''); }, 'Note added.')}>Add</Btn>
          </div>
          {c.notes.length === 0 ? <Empty>No notes yet.</Empty> : (
            <ul className="space-y-2">
              {c.notes.map(n => (
                <li key={n.id} className="rounded-xl bg-slate-100/70 dark:bg-slate-800/50 px-3 py-2">
                  <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap">{n.body}</p>
                  <p className="mt-1 text-[11px] text-slate-400 flex justify-between">
                    <span>{n.author} · {fmtDateTime(n.createdAt)}</span>
                    {(n.author === me || role === 'OWNER') && (
                      <button className="font-bold hover:text-red-600 cursor-pointer" onClick={() => act('note', () => api(`/companies/${c.id}/notes/${n.id}`, { method: 'DELETE' }), 'Note removed.')}>Remove</button>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="People" aside={`${c.users.length}`}>
          {c.users.length === 0 ? <Empty>No users.</Empty> : (
            <Table head={['Name', 'Role', 'Last sign-in']}>
              {c.users.map(u => (
                <tr key={u.id} className={u.isActive ? '' : 'opacity-50'}>
                  <td className="py-2 pr-3"><span className="font-bold">{u.name}</span><span className="block text-[11px] text-slate-500">{u.email}</span></td>
                  <td className="py-2 pr-3 text-slate-500">{u.role}{u.isActive ? '' : ' (off)'}</td>
                  <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">{ago(u.lastLoginAt)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>

      <Card title="Recent activity" aside="from the business's audit trail">
        {c.recentActivity.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
          <ul className="divide-y divide-slate-200/50 dark:divide-slate-700/50">
            {c.recentActivity.map(a => (
              <li key={a.id} className="py-2 flex gap-3 text-xs">
                <span className="w-28 flex-shrink-0 text-slate-400 whitespace-nowrap">{fmtDateTime(a.createdAt)}</span>
                <span className="w-32 flex-shrink-0 font-bold text-slate-600 dark:text-slate-300 truncate">{a.action.replace(/_/g, ' ').toLowerCase()}</span>
                <span className="text-slate-500 min-w-0 truncate" title={a.additionalInfo || a.objectRepr}>{a.username}: {a.additionalInfo || a.objectRepr}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
