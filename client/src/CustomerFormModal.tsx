/**
 * Adding or editing a customer. Customers take the business's equipment away,
 * so the form asks for what is needed to reach them and to recover it: who
 * they are (and an ID for an individual), how to contact them, and a guarantor.
 */
import { useState } from 'react';
import { X, User, Building2, Upload, FileText, Trash2 } from 'lucide-react';

export interface CustomerDoc { id: number; fileName: string; mimeType: string; size: number; createdAt?: string }
export interface CustomerRecord {
  id: number;
  name: string;
  contactInfo: string;
  customerType?: 'INDIVIDUAL' | 'BUSINESS';
  contactPerson?: string | null;
  phone?: string | null;
  phoneAlt?: string | null;
  email?: string | null;
  district?: string | null;
  address?: string | null;
  idType?: string | null;
  idNumber?: string | null;
  taxId?: string | null;
  guarantorName?: string | null;
  guarantorPhone?: string | null;
  guarantorRelation?: string | null;
  notes?: string | null;
  documents?: CustomerDoc[];
}

const ID_TYPES = [
  { value: 'NIN', label: 'National ID (NIN)' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'DRIVING_PERMIT', label: 'Driving permit' },
];
const DOC_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

const input = 'w-full bg-neo shadow-neo-inset-sm border-none p-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-orange-500/40';
const label = 'text-[12px] uppercase font-bold text-slate-500 block';

function Field({ title, required, hint, children, wide }: { title: string; required?: boolean; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`space-y-1 ${wide ? 'sm:col-span-2' : ''}`}>
      <label className={label}>{title}{required && <span className="text-orange-600"> *</span>}</label>
      {children}
      {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h4 className="text-[12px] font-black uppercase tracking-wide text-orange-600">{title}</h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{children}</div>
    </section>
  );
}

const readFile = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new Error('Could not read the file.'));
  r.readAsDataURL(f);
});

export default function CustomerFormModal({ apiUrl, customer, efrisEnabled, onClose, onSaved }: {
  apiUrl: string;
  customer: CustomerRecord | null; // null = a new customer
  efrisEnabled: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const v = (x?: string | null) => x || '';
  const [f, setF] = useState({
    customerType: customer?.customerType || 'INDIVIDUAL',
    name: v(customer?.name), contactPerson: v(customer?.contactPerson),
    phone: v(customer?.phone), phoneAlt: v(customer?.phoneAlt), email: v(customer?.email),
    district: v(customer?.district), address: v(customer?.address),
    idType: customer?.idType || 'NIN', idNumber: v(customer?.idNumber), taxId: v(customer?.taxId),
    guarantorName: v(customer?.guarantorName), guarantorPhone: v(customer?.guarantorPhone), guarantorRelation: v(customer?.guarantorRelation),
    notes: v(customer?.notes),
  });
  const [docs, setDocs] = useState<CustomerDoc[]>(customer?.documents || []);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF(s => ({ ...s, [k]: e.target.value }));
  const business = f.customerType === 'BUSINESS';

  const pickFile = (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (!DOC_TYPES.includes(file.type)) return setError('Attach a photo (JPG, PNG, WebP) or a PDF.');
    if (file.size > 5 * 1024 * 1024) return setError('The file must be under 5 MB.');
    setPendingFile(file);
  };

  const upload = async (customerId: number, file: File) => {
    const res = await fetch(`${apiUrl}/api/customers/${customerId}/documents`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: file.name, mimeType: file.type, data: await readFile(file) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'The document could not be saved.');
    return body as CustomerDoc;
  };

  const removeDoc = async (d: CustomerDoc) => {
    if (!customer || !confirm(`Remove ${d.fileName}?`)) return;
    const res = await fetch(`${apiUrl}/api/customers/${customer.id}/documents/${d.id}`, { method: 'DELETE' });
    if (res.ok) setDocs(ds => ds.filter(x => x.id !== d.id));
    else setError((await res.json().catch(() => ({}))).error || 'Could not remove the document.');
  };

  const openDoc = async (d: CustomerDoc) => {
    if (!customer) return;
    const res = await fetch(`${apiUrl}/api/customers/${customer.id}/documents/${d.id}`);
    if (!res.ok) return setError('Could not open the document.');
    window.open(URL.createObjectURL(await res.blob()), '_blank');
  };

  const save = async () => {
    setError('');
    if (!f.name.trim()) return setError(business ? 'Enter the business name.' : 'Enter the customer\'s full name.');
    if (!f.phone.trim()) return setError('Enter a phone number, so the customer can be reached about the equipment.');
    if (!business && !f.idNumber.trim()) return setError('Enter the customer\'s ID number. An individual taking equipment away must be identified.');
    setSaving(true);
    try {
      const body = { ...f, idType: business && !f.idNumber.trim() ? '' : f.idType, contactPerson: business ? f.contactPerson : '' };
      const res = await fetch(customer ? `${apiUrl}/api/customers/${customer.id}` : `${apiUrl}/api/customers`, {
        method: customer ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const saved = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(saved.error || 'The customer could not be saved.');
      if (pendingFile) {
        try { await upload(saved.id, pendingFile); }
        // The customer exists now: close, so saving again cannot add them twice.
        catch (e: any) { alert(`The customer was saved, but the ID document was not: ${e.message} Open the customer to attach it again.`); }
      }
      await onSaved();
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-neo shadow-neo-outset rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200/10 shrink-0">
          <div>
            <h3 className="text-sm font-black text-slate-800 dark:text-white">{customer ? `Edit ${customer.name}` : 'New Customer'}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{customer ? 'Update the customer\'s details' : 'Add a customer to the register'}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-2 rounded-xl bg-neo shadow-neo-outset-sm hover:shadow-neo-inset-sm text-slate-500 active-shrink">
            <X size={14} />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-6">
          <div className="grid grid-cols-2 gap-3">
            {([['INDIVIDUAL', 'Individual', User], ['BUSINESS', 'Business', Building2]] as const).map(([val, text, Icon]) => (
              <button key={val} type="button" onClick={() => setF(s => ({ ...s, customerType: val }))}
                className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold transition-all active-shrink ${f.customerType === val ? 'bg-orange-600 text-white shadow-md' : 'bg-neo shadow-neo-outset-sm text-slate-600 dark:text-slate-300 hover:shadow-neo-inset-sm'}`}>
                <Icon size={14} /> {text}
              </button>
            ))}
          </div>

          <Section title={business ? 'The business' : 'Who they are'}>
            <Field title={business ? 'Business name' : 'Full name'} required wide>
              <input className={input} value={f.name} onChange={set('name')} placeholder={business ? 'E.g. Kampala Events Ltd' : 'E.g. John Ssekandi'} />
            </Field>
            {business && (
              <Field title="Contact person" hint="Who you deal with at the business">
                <input className={input} value={f.contactPerson} onChange={set('contactPerson')} placeholder="E.g. Grace Namata" />
              </Field>
            )}
            {business && (
              <Field title="TIN" hint={efrisEnabled ? 'With a TIN their invoices go to URA as B2B; without one, as B2C.' : undefined}>
                <input className={`${input} font-mono`} value={f.taxId} onChange={set('taxId')} placeholder="E.g. 1000123456" />
              </Field>
            )}
            <Field title="ID type" required={!business}>
              <select className={input} value={f.idType} onChange={set('idType')}>
                {ID_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <Field title={business ? 'Contact person\'s ID number' : 'ID number'} required={!business}>
              <input className={`${input} font-mono uppercase`} value={f.idNumber} onChange={set('idNumber')} placeholder={f.idType === 'NIN' ? 'E.g. CM90012345ABCD' : 'Document number'} />
            </Field>
            <Field title="Copy of ID" wide hint="A photo or scan (JPG, PNG, WebP or PDF, up to 5 MB)">
              <div className="flex flex-wrap items-center gap-2">
                {docs.map(d => (
                  <span key={d.id} className="inline-flex items-center gap-1.5 bg-neo shadow-neo-outset-sm rounded-lg px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <FileText size={12} />
                    <button type="button" className="hover:text-orange-600 underline-offset-2 hover:underline" onClick={() => openDoc(d)}>{d.fileName}</button>
                    <button type="button" aria-label={`Remove ${d.fileName}`} className="text-slate-400 hover:text-red-500" onClick={() => removeDoc(d)}><Trash2 size={12} /></button>
                  </span>
                ))}
                {pendingFile && (
                  <span className="inline-flex items-center gap-1.5 bg-orange-500/10 text-orange-700 dark:text-orange-400 rounded-lg px-2.5 py-1.5 text-xs">
                    <FileText size={12} /> {pendingFile.name}
                    <button type="button" aria-label="Remove the chosen file" onClick={() => setPendingFile(null)}><X size={12} /></button>
                  </span>
                )}
                {!pendingFile && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer bg-neo shadow-neo-outset-sm hover:shadow-neo-inset-sm rounded-lg px-3 py-1.5 text-xs font-bold text-slate-600 dark:text-slate-300">
                    <Upload size={12} /> {docs.length ? 'Add another' : 'Attach ID'}
                    <input type="file" accept={DOC_TYPES.join(',')} className="hidden" onChange={e => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                )}
              </div>
            </Field>
          </Section>

          <Section title="How to reach them">
            <Field title="Phone" required>
              <input className={input} type="tel" value={f.phone} onChange={set('phone')} placeholder="E.g. +256 772 123456" />
            </Field>
            <Field title="Second phone">
              <input className={input} type="tel" value={f.phoneAlt} onChange={set('phoneAlt')} placeholder="Optional" />
            </Field>
            <Field title="Email" wide>
              <input className={input} type="email" value={f.email} onChange={set('email')} placeholder="E.g. john@example.com" />
            </Field>
            <Field title="District / town">
              <input className={input} value={f.district} onChange={set('district')} placeholder="E.g. Wakiso" />
            </Field>
            <Field title="Area / street">
              <input className={input} value={f.address} onChange={set('address')} placeholder="E.g. Kira, Plot 12 Mamerito Rd" />
            </Field>
          </Section>

          <Section title="Guarantor / next of kin">
            <Field title="Name">
              <input className={input} value={f.guarantorName} onChange={set('guarantorName')} placeholder="Who answers for the equipment" />
            </Field>
            <Field title="Phone">
              <input className={input} type="tel" value={f.guarantorPhone} onChange={set('guarantorPhone')} placeholder="E.g. +256 701 234567" />
            </Field>
            <Field title="Relationship" wide>
              <input className={input} value={f.guarantorRelation} onChange={set('guarantorRelation')} placeholder="E.g. Brother, Employer, Landlord" />
            </Field>
          </Section>

          <section className="space-y-3">
            <h4 className="text-[12px] font-black uppercase tracking-wide text-orange-600">Notes</h4>
            <textarea className={`${input} min-h-[70px] resize-y`} value={f.notes} onChange={set('notes')} placeholder="E.g. Pays by mobile money. Regular client since 2024." />
            {customer?.contactInfo && (
              <p className="text-[11px] text-slate-400"><span className="font-bold uppercase">Previous contact info:</span> {customer.contactInfo}</p>
            )}
          </section>
        </div>

        <div className="px-6 py-4 border-t border-slate-200/10 shrink-0 space-y-3">
          {error && <p role="alert" className="text-xs text-red-600 bg-red-500/10 rounded-lg px-3 py-2">{error}</p>}
          <div className="flex justify-end gap-3">
            <button onClick={onClose} className="px-4 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold text-slate-600 dark:text-slate-400 active-shrink cursor-pointer">
              Cancel
            </button>
            <button onClick={save} disabled={saving} className="bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-bold text-xs px-5 py-2 rounded-xl shadow-lg active-shrink cursor-pointer">
              {saving ? 'Saving…' : customer ? 'Save changes' : 'Add Customer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
