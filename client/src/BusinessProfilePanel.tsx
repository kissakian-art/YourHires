/**
 * What is printed at the top of every invoice and receipt: the business's
 * address, phone, email and logo. The name and TIN come from registration and URA.
 */
import { useEffect, useState } from 'react';

export interface BusinessProfile {
  name: string;
  address: string;
  phone: string;
  email: string;
  logo: string | null;
}

interface Props {
  apiUrl: string;
  companyId: number;
  profile: BusinessProfile | null;
  canEdit: boolean;
  onSaved: (profile: BusinessProfile) => void;
}

const input = 'w-full bg-neo shadow-neo-inset-sm border-none p-3 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none disabled:opacity-60';
const label = 'text-[12px] uppercase font-bold text-slate-500 block';
const MAX_CHARS = 270_000; // about 200 KB of image once encoded

/** Shrinks any picture to logo size, as a PNG (or a JPEG if the PNG is still heavy). */
async function toLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 400 / img.width, 300 / img.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (png.length <= MAX_CHARS) return png;
    // JPEG has no transparency: put white behind the picture first.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function BusinessProfilePanel({ apiUrl, companyId, profile, canEdit, onSaved }: Props) {
  const [form, setForm] = useState({ address: '', phone: '', email: '' });
  /** undefined: unchanged · null: remove · string: the new picture. */
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (profile) setForm({ address: profile.address, phone: profile.phone, email: profile.email });
  }, [profile]);

  const shownLogo = logo === undefined ? profile?.logo : logo;
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm(f => ({ ...f, [key]: e.target.value }));
    setMessage(null);
  };

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMessage(null);
    try {
      setLogo(await toLogo(file));
    } catch {
      setMessage({ ok: false, text: 'That file could not be read as a picture.' });
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`${apiUrl}/api/company/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-company-id': String(companyId) },
        body: JSON.stringify({ ...form, logo }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage({ ok: false, text: body.error || 'Could not save.' }); return; }
      onSaved(body);
      setLogo(undefined);
      setMessage({ ok: true, text: 'Saved. Invoices now print with these details.' });
    } catch {
      setMessage({ ok: false, text: 'Could not reach the server.' });
    } finally {
      setSaving(false);
    }
  };

  if (!profile) return <p className="text-xs text-slate-400">Loading…</p>;

  return (
    <form onSubmit={save} noValidate className="bg-neo shadow-neo-outset border border-slate-200/5 p-6 rounded-2xl space-y-5 max-w-2xl">
      <div className="border-b border-slate-200/10 pb-2">
        <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase">Business Profile</h3>
        <p className="text-[12px] text-slate-500">Printed at the top of <strong>{profile.name}</strong>’s invoices and receipts.</p>
      </div>

      <div className="space-y-2">
        <span className={label}>Logo</span>
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-28 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden">
            {shownLogo ? <img src={shownLogo} alt="Business logo" className="max-w-full max-h-full object-contain" /> : <span className="text-[12px] text-slate-400">No logo</span>}
          </div>
          {canEdit && (
            <div className="flex gap-3">
              <label className="px-3 py-2 rounded-xl bg-neo shadow-neo-outset text-xs font-bold text-orange-600 cursor-pointer">
                {shownLogo ? 'Change logo' : 'Upload logo'}
                <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo file" onChange={pick} className="sr-only" />
              </label>
              {shownLogo && <button type="button" onClick={() => { setLogo(null); setMessage(null); }} className="text-xs font-bold text-slate-500 hover:text-red-500 cursor-pointer">Remove</button>}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="bp-address" className={label}>Address</label>
        <textarea id="bp-address" rows={2} maxLength={500} disabled={!canEdit} value={form.address} onChange={set('address')} placeholder="Plot, street, town" className={input} />
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label htmlFor="bp-phone" className={label}>Phone</label>
          <input id="bp-phone" maxLength={50} disabled={!canEdit} value={form.phone} onChange={set('phone')} placeholder="0772 123456" className={input} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="bp-email" className={label}>Email</label>
          <input id="bp-email" type="email" maxLength={255} disabled={!canEdit} value={form.email} onChange={set('email')} placeholder="accounts@yourbusiness.com" className={input} />
        </div>
      </div>

      {message && <p role="alert" className={`text-[12px] ${message.ok ? 'text-green-600' : 'text-red-500'}`}>{message.text}</p>}
      {canEdit
        ? <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer">{saving ? 'Saving…' : 'Save profile'}</button>
        : <p className="text-[12px] text-slate-500">Only someone allowed to manage business settings can change these.</p>}
    </form>
  );
}
