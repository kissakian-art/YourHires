/**
 * Account: your password; console accounts (owners); and the desktop licence
 * key tool for offline installs.
 */
import { useState } from 'react';
import { type Api, type ConsoleRole, Card, Btn, Field, Notice, Table, useLoad, ago, inputCls } from './ui';

interface Me { userId: number; username: string; email: string; fullName: string; role: ConsoleRole; lastLoginAt: string | null; bootstrapStillSet: boolean }
interface Staff { id: number; username: string; email: string; fullName: string; role: ConsoleRole; isActive: boolean; lastLoginAt: string | null }

function PasswordCard({ api }: { api: Api }) {
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (f.next !== f.again) return setMsg({ kind: 'error', text: 'The two new passwords do not match.' });
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ message: string }>('/password', { method: 'POST', body: { current: f.current, next: f.next } });
      setMsg({ kind: 'ok', text: r.message }); setF({ current: '', next: '', again: '' });
    } catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
    finally { setBusy(false); }
  };
  return (
    <Card title="Change your password">
      <div className="grid md:grid-cols-3 gap-3">
        <Field label="Current password"><input type="password" autoComplete="current-password" value={f.current} onChange={e => setF({ ...f, current: e.target.value })} className={inputCls} /></Field>
        <Field label="New password" hint="At least 12 characters"><input type="password" autoComplete="new-password" value={f.next} onChange={e => setF({ ...f, next: e.target.value })} className={inputCls} /></Field>
        <Field label="New password again"><input type="password" autoComplete="new-password" value={f.again} onChange={e => setF({ ...f, again: e.target.value })} className={inputCls} /></Field>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Btn kind="primary" onClick={save} disabled={busy || !f.current || f.next.length < 12}>{busy ? 'Saving…' : 'Change password'}</Btn>
      </div>
      {msg && <div className="mt-3"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
    </Card>
  );
}

function StaffCard({ api, me }: { api: Api; me: Me }) {
  const { data, error, reload } = useLoad(() => api<Staff[]>('/staff'), [api]);
  const [f, setF] = useState({ username: '', email: '', firstName: '', lastName: '', password: '', role: 'STAFF' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ kind: 'ok', text: ok }); reload(); }
    catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
    finally { setBusy(false); }
  };
  const add = () => run(async () => { await api('/staff', { method: 'POST', body: f }); setF({ username: '', email: '', firstName: '', lastName: '', password: '', role: 'STAFF' }); }, 'Console account added. Give them the password in person, not by email.');
  const resetPw = (s: Staff) => {
    const pw = prompt(`New password for ${s.username} (at least 12 characters). Their sign-ins end.`);
    if (!pw) return;
    run(() => api(`/staff/${s.id}`, { method: 'PATCH', body: { password: pw } }), `Password for ${s.username} changed.`);
  };

  return (
    <Card title="Console accounts" aside="Owners manage everything. Staff work with businesses and payments.">
      {error && <Notice kind="error">{error}</Notice>}
      {data && (
        <Table head={['Name', 'Role', 'Last sign-in', '']}>
          {data.map(s => (
            <tr key={s.id} className={s.isActive ? '' : 'opacity-50'}>
              <td className="py-2.5 pr-3"><span className="font-bold">{s.fullName}</span><span className="block text-[11px] text-slate-500">{s.username} · {s.email}</span></td>
              <td className="py-2.5 pr-3">
                <select value={s.role} disabled={busy || s.id === me.userId} className="bg-transparent text-xs font-bold cursor-pointer"
                  onChange={e => run(() => api(`/staff/${s.id}`, { method: 'PATCH', body: { role: e.target.value } }), `${s.username} is now ${e.target.value === 'OWNER' ? 'an owner' : 'staff'}.`)}>
                  <option value="OWNER">Owner</option><option value="STAFF">Staff</option>
                </select>
              </td>
              <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{ago(s.lastLoginAt)}</td>
              <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                {s.id !== me.userId && <>
                  <Btn small onClick={() => resetPw(s)} disabled={busy}>Set password</Btn>
                  <Btn small kind={s.isActive ? 'danger' : 'plain'} disabled={busy}
                    onClick={() => run(() => api(`/staff/${s.id}`, { method: 'PATCH', body: { isActive: !s.isActive } }), s.isActive ? `${s.username} switched off and signed out.` : `${s.username} switched on.`)}>
                    {s.isActive ? 'Switch off' : 'Switch on'}
                  </Btn>
                </>}
                {s.id === me.userId && <span className="text-[11px] text-slate-400">You</span>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <div className="mt-5 pt-4 border-t border-slate-200/50 dark:border-slate-700/50">
        <p className="text-xs font-black text-slate-700 dark:text-slate-200 mb-3">Add a console account</p>
        <div className="grid md:grid-cols-3 gap-3">
          <Field label="Username"><input value={f.username} onChange={e => setF({ ...f, username: e.target.value })} className={inputCls} /></Field>
          <Field label="Email"><input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={inputCls} /></Field>
          <Field label="Role">
            <select value={f.role} onChange={e => setF({ ...f, role: e.target.value })} className={inputCls}><option value="STAFF">Staff</option><option value="OWNER">Owner</option></select>
          </Field>
          <Field label="First name"><input value={f.firstName} onChange={e => setF({ ...f, firstName: e.target.value })} className={inputCls} /></Field>
          <Field label="Last name"><input value={f.lastName} onChange={e => setF({ ...f, lastName: e.target.value })} className={inputCls} /></Field>
          <Field label="Password" hint="At least 12 characters"><input type="password" autoComplete="new-password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} className={inputCls} /></Field>
        </div>
        <div className="mt-3"><Btn kind="primary" onClick={add} disabled={busy || !f.username || !f.email || f.password.length < 12}>Add account</Btn></div>
      </div>
      {msg && <div className="mt-3"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
    </Card>
  );
}

function LicenceCard({ api }: { api: Api }) {
  const [fp, setFp] = useState('');
  const [days, setDays] = useState('365');
  const [licensee, setLicensee] = useState('');
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true); setMsg(''); setKey('');
    try { setKey((await api<{ key: string }>('/licenses/generate', { method: 'POST', body: { fingerprint: fp.trim(), days, licensee } })).key); }
    catch (e: any) { setMsg(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Card title="Desktop licence key" aside="for offline Windows installs">
      <div className="grid md:grid-cols-3 gap-3">
        <Field label="Machine fingerprint"><input value={fp} onChange={e => setFp(e.target.value)} placeholder="From the customer's License screen" className={`${inputCls} font-mono`} /></Field>
        <Field label="Days (0 = no end)"><input type="number" min={0} value={days} onChange={e => setDays(e.target.value)} className={inputCls} /></Field>
        <Field label="Licensed to"><input value={licensee} onChange={e => setLicensee(e.target.value)} placeholder="Business name" className={inputCls} /></Field>
      </div>
      <div className="mt-3"><Btn kind="primary" onClick={make} disabled={busy || !fp.trim()}>{busy ? 'Signing…' : 'Make key'}</Btn></div>
      {msg && <div className="mt-3"><Notice kind="error">{msg}</Notice></div>}
      {key && (
        <div className="mt-3 rounded-xl bg-slate-100/70 dark:bg-slate-800/50 p-3 space-y-2">
          <p className="text-[11px] uppercase font-bold text-slate-500">Licence key: send this to the customer</p>
          <code className="block text-xs font-mono text-slate-800 dark:text-slate-200 break-all select-all">{key}</code>
          <Btn small onClick={() => navigator.clipboard?.writeText(key)}>Copy key</Btn>
        </div>
      )}
    </Card>
  );
}

export default function AccountTab({ api, me }: { api: Api; me: Me }) {
  return (
    <div className="space-y-5">
      <Card title="Signed in as">
        <p className="text-sm font-black text-slate-800 dark:text-slate-100">{me.fullName}</p>
        <p className="text-xs text-slate-500">{me.username} · {me.email} · {me.role === 'OWNER' ? 'Owner' : 'Staff'}</p>
        {me.bootstrapStillSet && (
          <div className="mt-3"><Notice kind="warn">PLATFORM_ADMIN_PASSWORD is still set in this server's environment. Remove it now that the first owner exists.</Notice></div>
        )}
      </Card>
      <PasswordCard api={api} />
      {me.role === 'OWNER' && <StaffCard api={api} me={me} />}
      <LicenceCard api={api} />
    </div>
  );
}

export type { Me };
