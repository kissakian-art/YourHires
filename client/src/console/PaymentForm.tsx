/**
 * Record money a business paid. "Months" extends its paid access from its
 * current paid date (or today, if that has passed); 0 records the money only.
 */
import { useEffect, useState } from 'react';
import { type Api, Btn, Field, Notice, inputCls, ugx } from './ui';

export interface PlanLite { id: number; name: string; priceMonthly: number }

const METHODS: [string, string][] = [
  ['MOBILE_MONEY', 'Mobile money'], ['BANK', 'Bank transfer'], ['CASH', 'Cash'], ['CARD', 'Card'], ['OTHER', 'Other'],
];

export default function PaymentForm({ api, companies, companyId, plan, onSaved }: {
  api: Api;
  /** Pick-list of businesses; omitted when the form is on one business's page. */
  companies?: { id: number; name: string; plan: PlanLite | null }[];
  companyId?: number;
  /** The business's plan, to suggest an amount. */
  plan?: PlanLite | null;
  onSaved: (receiptNo: string) => void;
}) {
  const [cid, setCid] = useState<number | ''>(companyId ?? '');
  const chosenPlan = companyId ? plan : companies?.find(c => c.id === cid)?.plan;
  const [months, setMonths] = useState('1');
  const [amount, setAmount] = useState('');
  const [touched, setTouched] = useState(false);
  const [method, setMethod] = useState('MOBILE_MONEY');
  const [reference, setReference] = useState('');
  // Today on this computer's calendar (toISOString is UTC: yesterday until 3am in Kampala).
  const [paidAt, setPaidAt] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Suggest plan price × months until the amount is typed by hand.
  useEffect(() => {
    if (touched) return;
    const m = parseInt(months) || 0;
    setAmount(chosenPlan && m > 0 ? String(chosenPlan.priceMonthly * m) : '');
  }, [months, chosenPlan, touched]);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const p = await api<{ receiptNo: string }>('/payments', {
        method: 'POST',
        body: { companyId: cid, amount: Number(amount), method, reference, months: parseInt(months) || 0, paidAt, note },
      });
      setMsg({ kind: 'ok', text: `Recorded as receipt ${p.receiptNo}.` });
      setReference(''); setNote(''); setTouched(false);
      onSaved(p.receiptNo);
    } catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {companies && (
          <div className="col-span-2">
            <Field label="Business">
              <select value={cid} onChange={e => { setCid(e.target.value ? Number(e.target.value) : ''); setTouched(false); }} className={inputCls}>
                <option value="">Choose…</option>
                {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          </div>
        )}
        <Field label="Months of access" hint={chosenPlan ? `${chosenPlan.name}: ${ugx(chosenPlan.priceMonthly)}/month` : '0 = money only'}>
          <input type="number" min={0} max={60} value={months} onChange={e => setMonths(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Amount (UGX)">
          <input type="number" min={0} value={amount} onChange={e => { setAmount(e.target.value); setTouched(true); }} className={inputCls} />
        </Field>
        <Field label="Paid by">
          <select value={method} onChange={e => setMethod(e.target.value)} className={inputCls}>
            {METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Reference">
          <input value={reference} onChange={e => setReference(e.target.value)} placeholder="Transaction ID" className={inputCls} />
        </Field>
        <Field label="Date received">
          <input type="date" value={paidAt} onChange={e => setPaidAt(e.target.value)} className={inputCls} />
        </Field>
        <div className="col-span-2 md:col-span-3">
          <Field label="Note (optional)">
            <input value={note} onChange={e => setNote(e.target.value)} className={inputCls} />
          </Field>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Btn kind="primary" onClick={save} disabled={busy || !cid || !(Number(amount) > 0)}>{busy ? 'Recording…' : 'Record payment'}</Btn>
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    </div>
  );
}
