/**
 * Payments: money businesses paid YourHires. Record one, see income by month,
 * print a receipt, void a mistake (owners; a payment is never deleted).
 */
import { useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { type Api, type ConsoleRole, Card, Btn, Table, Empty, Notice, useLoad, money, ugx, fmtDate, inputCls } from './ui';
import PaymentForm, { type PlanLite } from './PaymentForm';
import { printHtmlDocument } from '../invoiceTemplates';

interface PaymentRow {
  id: number; companyId: number; companyName: string; receiptNo: string; amount: number; currency: string;
  method: string; reference: string | null; description: string; months: number; coversUntil: string | null;
  paidAt: string; note: string | null; recordedBy: string; voidedAt: string | null; voidReason: string | null;
}

const METHOD_LABEL: Record<string, string> = { CASH: 'Cash', MOBILE_MONEY: 'Mobile money', BANK: 'Bank transfer', CARD: 'Card', OTHER: 'Other' };
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c]);

/** A printable A5-ish receipt for one payment, from YourHires to the business. */
export async function printPaymentReceipt(api: Api, id: number) {
  try {
    const p = await api<PaymentRow & { company: { name: string; email: string | null; phone: string | null; address: string | null } }>(`/payments/${id}`);
    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Receipt ${esc(p.receiptNo)}</title>
<style>
  @page { size: A5; margin: 12mm; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0; padding: 24px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #cbd5e1; padding-bottom: 14px; margin-bottom: 18px; }
  h1 { margin: 0; font-size: 22px; letter-spacing: 1px; }
  .brand { font-weight: 800; font-size: 16px; color: #ea580c; }
  .muted { color: #475569; font-size: 12px; margin: 2px 0; }
  .row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
  .row span:first-child { color: #475569; }
  .row span:last-child { font-weight: 700; text-align: right; }
  .amount { margin: 18px 0; padding: 14px; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 8px; display: flex; justify-content: space-between; font-size: 18px; font-weight: 800; }
  .void { margin-top: 14px; padding: 10px; border: 2px solid #dc2626; color: #dc2626; font-weight: 800; text-align: center; letter-spacing: 2px; }
  .foot { margin-top: 22px; font-size: 11px; color: #64748b; text-align: center; }
</style></head><body>
<div class="top">
  <div><div class="brand">YourHires</div><p class="muted">Equipment &amp; venue hire software</p></div>
  <div style="text-align:right"><h1>RECEIPT</h1><p class="muted">No. <strong>${esc(p.receiptNo)}</strong></p><p class="muted">${esc(fmtDate(p.paidAt))}</p></div>
</div>
<p class="muted" style="text-transform:uppercase;font-weight:700;font-size:10px;letter-spacing:.5px">Received from</p>
<p style="margin:2px 0 14px;font-weight:800;font-size:15px">${esc(p.company.name)}</p>
<div class="row"><span>For</span><span>${esc(p.description)}</span></div>
${p.months ? `<div class="row"><span>Period</span><span>${p.months} month${p.months === 1 ? '' : 's'}${p.coversUntil ? `, paid to ${esc(fmtDate(p.coversUntil))}` : ''}</span></div>` : ''}
<div class="row"><span>Paid by</span><span>${esc(METHOD_LABEL[p.method] || p.method)}</span></div>
${p.reference ? `<div class="row"><span>Reference</span><span>${esc(p.reference)}</span></div>` : ''}
<div class="amount"><span>Amount received</span><span>${esc(money(p.amount, p.currency))}</span></div>
${p.voidedAt ? `<div class="void">VOID — ${esc(p.voidReason || '')}</div>` : ''}
<div class="foot">Recorded by ${esc(p.recordedBy)}. Thank you for your business.</div>
</body></html>`;
    printHtmlDocument(html);
  } catch (e: any) {
    alert(e.message);
  }
}

export default function PaymentsTab({ api, role }: { api: Api; role: ConsoleRole }) {
  const { data, error, reload } = useLoad(() => api<{ payments: PaymentRow[]; months: { month: string; total: number }[] }>('/payments'), [api]);
  const { data: companies } = useLoad(() => api<{ id: number; name: string; plan: PlanLite | null }[]>('/companies'), [api]);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data?.payments || []).filter(p => !term || [p.companyName, p.receiptNo, p.reference].some(v => v && v.toLowerCase().includes(term)));
  }, [data, q]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <p className="text-xs text-slate-400">Loading…</p>;
  const max = Math.max(1, ...data.months.map(m => m.total));
  const year = data.months.reduce((s, m) => s + m.total, 0);

  const voidPayment = async (p: PaymentRow) => {
    const reason = prompt(`Void receipt ${p.receiptNo} (${money(p.amount, p.currency)}) from ${p.companyName}? Any paid period it bought is taken back.\n\nReason:`);
    if (!reason?.trim()) return;
    try { await api(`/payments/${p.id}/void`, { method: 'POST', body: { reason } }); setMsg({ kind: 'ok', text: `Receipt ${p.receiptNo} voided.` }); reload(); }
    catch (e: any) { setMsg({ kind: 'error', text: e.message }); }
  };

  return (
    <div className="space-y-5">
      <Card title="Record a payment">
        <PaymentForm api={api} companies={(companies || []).map(c => ({ id: c.id, name: c.name, plan: c.plan }))} onSaved={() => reload()} />
      </Card>

      <Card title="Income, last 12 months" aside={`${ugx(year)} · UGX payments only`}>
        <div className="flex items-end gap-1.5 h-36">
          {data.months.map(m => (
            <div key={m.month} className="flex-1 flex flex-col items-center justify-end gap-1 h-full" title={`${m.month}: ${ugx(m.total)}`}>
              <div className="w-full rounded-t-md bg-orange-500/80" style={{ height: `${Math.max(m.total ? 4 : 1, (m.total / max) * 100)}%`, opacity: m.total ? 1 : 0.25 }} />
              <span className="text-[10px] text-slate-400">{new Date(m.month + '-01').toLocaleDateString('en-GB', { month: 'short' })}</span>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Payments" aside={`${data.payments.length}`}>
        {msg && <div className="mb-3"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search business, receipt or reference" className={`${inputCls} mb-3`} />
        {list.length === 0 ? <Empty>No payments recorded.</Empty> : (
          <Table head={['Receipt', 'Business', 'Date', 'Amount', 'Paid by', 'Covers to', '']}>
            {list.map(p => (
              <tr key={p.id} className={p.voidedAt ? 'opacity-50' : ''}>
                <td className="py-2.5 pr-3 font-mono font-bold whitespace-nowrap">{p.receiptNo}{p.voidedAt && <span className="block font-sans text-[11px] text-red-600">Voided: {p.voidReason}</span>}</td>
                <td className="py-2.5 pr-3 font-bold">{p.companyName}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(p.paidAt)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap font-bold">{money(p.amount, p.currency)}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap text-slate-500">{METHOD_LABEL[p.method] || p.method}{p.reference ? ` · ${p.reference}` : ''}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap text-slate-500">{p.coversUntil ? fmtDate(p.coversUntil) : '—'}</td>
                <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                  <Btn small onClick={() => printPaymentReceipt(api, p.id)}><Printer size={12} /> Receipt</Btn>
                  {!p.voidedAt && role === 'OWNER' && <Btn small kind="danger" onClick={() => voidPayment(p)}>Void</Btn>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
