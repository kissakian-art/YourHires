/**
 * The invoices screen. Each invoice is one row that wraps to fit the window, so
 * nothing ever sits off to the side: the row carries what you act on most (send
 * to URA, record a payment) and opening it shows everything else.
 */
import { useEffect, useMemo, useState } from 'react';
import { Search, X, ChevronRight } from 'lucide-react';
import { fmtMoney, type Invoice } from './efris-types';
import { invoiceA4Html, type PrintCompany } from './invoiceTemplates';

interface Props {
  apiUrl: string;
  companyId: number;
  /** The seller as printed on the invoice. */
  company: PrintCompany;
  servedBy: string;
  invoices: Invoice[];
  currency: string;
  /** URA EFRIS is switched on and set up. */
  efrisReady: boolean;
  fiscalizingId: number | null;
  onFiscalize: (inv: Invoice) => void;
  onRecordPayment: (inv: Invoice) => void;
  onPrint: (inv: Invoice) => void;
  onPdf: (inv: Invoice) => void;
  onCreditMemo: (inv: Invoice) => void;
  onCancelAtUra: (inv: Invoice) => void;
}

const PAGE = 50;
const btn = 'px-3 py-1.5 text-[12px] font-bold rounded-lg active-shrink cursor-pointer whitespace-nowrap disabled:opacity-50';
const plain = `${btn} bg-neo shadow-neo-outset hover:shadow-neo-inset-sm`;
const green = `${btn} bg-emerald-600 hover:bg-emerald-700 text-white`;
const primary = `${btn} bg-orange-600 hover:bg-orange-700 text-white`;
const pill = 'text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full whitespace-nowrap';

const day = (d?: string | null) => (d ? String(d).split('T')[0] : '—');
const balanceOf = (i: Invoice) => i.balanceDue ?? (Number(i.amount) - Number(i.amountPaid || 0));
const isOpen = (i: Invoice) => i.status !== 'Paid' && i.status !== 'Credited';
const isOverdue = (i: Invoice) => balanceOf(i) > 0 && i.status !== 'Credited' && day(i.dueDate) < new Date().toISOString().slice(0, 10);
const notAtUra = (i: Invoice) => !i.efrisFDN && i.status !== 'Credited';

function Badges({ inv }: { inv: Invoice }) {
  return (
    <>
      <span className={`${pill} ${
        inv.status === 'Paid' ? 'text-green-600 bg-green-500/10' :
        inv.status === 'Credited' ? 'text-slate-500 bg-slate-500/10' :
        inv.status === 'Part Paid' ? 'text-amber-600 bg-amber-500/10' :
        'text-red-500 bg-red-500/10'
      }`}>{inv.status}</span>
      {inv.efrisFDN && (
        <span className={`${pill} text-orange-600 bg-orange-500/10`} title={`FDN ${inv.efrisFDN}`}>
          {inv.efrisInvoiceKind === '2' ? 'URA receipt' : 'Fiscalized'}
        </span>
      )}
      {!inv.efrisFDN && inv.efrisStatus === 'UNCERTAIN' && (
        <span className={`${pill} text-amber-600 bg-amber-500/10`} title={inv.efrisError || ''}>URA: no answer</span>
      )}
      {!inv.efrisFDN && inv.efrisStatus === 'FAILED' && (
        <span className={`${pill} text-red-500 bg-red-500/10`} title={inv.efrisError || ''}>URA rejected</span>
      )}
    </>
  );
}

export default function InvoicesPage(props: Props) {
  const { invoices, currency, efrisReady, fiscalizingId, onFiscalize, onRecordPayment } = props;
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [openId, setOpenId] = useState<number | null>(null);

  const filters = [
    { key: 'all', label: 'All', test: (_: Invoice) => true },
    { key: 'unpaid', label: 'Unpaid', test: (i: Invoice) => isOpen(i) && balanceOf(i) > 0 },
    { key: 'overdue', label: 'Overdue', test: isOverdue },
    ...(efrisReady ? [{ key: 'ura', label: 'Not sent to URA', test: notAtUra }] : []),
    { key: 'paid', label: 'Paid', test: (i: Invoice) => i.status === 'Paid' },
    { key: 'credited', label: 'Credited', test: (i: Invoice) => i.status === 'Credited' },
  ];
  const active = filters.find(f => f.key === filter) || filters[0];
  const q = query.trim().toLowerCase();
  const matches = invoices.filter(i => active.test(i)
    && (!q || [i.referenceNumber, i.customerName, i.description, i.customerTin, i.efrisFDN].some(v => String(v || '').toLowerCase().includes(q))));
  const sum = (list: Invoice[]) => list.reduce((n, i) => n + Math.max(0, balanceOf(i)), 0);
  const outstanding = sum(invoices.filter(isOpen));
  const overdue = sum(invoices.filter(isOverdue));

  const fiscalButton = (inv: Invoice) => efrisReady && (
    <button
      onClick={() => onFiscalize(inv)}
      disabled={fiscalizingId === inv.id}
      className={inv.efrisFDN ? `${plain} text-orange-600 dark:text-orange-400` : green}
      title={inv.efrisFDN ? 'View the URA fiscal document' : 'Report this invoice to URA'}
    >
      {fiscalizingId === inv.id ? 'Sending…' : inv.efrisFDN ? 'Fiscal Invoice' : 'Fiscalize'}
    </button>
  );

  const opened = invoices.find(i => i.id === openId);

  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-10 space-y-3 pb-1" style={{ background: 'var(--app-bg)' }}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-neo shadow-neo-inset-sm px-3.5 py-2 rounded-xl flex-1 min-w-[220px] max-w-sm">
            <Search size={14} className="text-slate-400 shrink-0" />
            <input
              aria-label="Search invoices"
              value={query}
              onChange={e => { setQuery(e.target.value); setShown(PAGE); }}
              placeholder="Search number, customer, details…"
              className="bg-transparent border-none text-xs text-slate-800 dark:text-slate-200 focus:outline-none w-full"
            />
          </div>
          <p className="ml-auto text-xs text-slate-500">
            Outstanding <strong className="font-mono text-slate-800 dark:text-slate-200">{fmtMoney(outstanding, currency)}</strong>
            {overdue > 0 && <> · Overdue <strong className="font-mono text-red-500">{fmtMoney(overdue, currency)}</strong></>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {filters.map(f => (
            <button
              key={f.key}
              onClick={() => { setFilter(f.key); setShown(PAGE); }}
              aria-pressed={active.key === f.key}
              className={`px-3 py-1.5 rounded-xl bg-neo text-[12px] font-bold cursor-pointer ${active.key === f.key ? 'shadow-neo-inset-sm text-orange-600' : 'shadow-neo-outset text-slate-600 dark:text-slate-400'}`}
            >
              {f.label} <span className="font-mono opacity-70">{invoices.filter(f.test).length}</span>
            </button>
          ))}
        </div>
      </div>

      <ul aria-label="Invoices" className="bg-neo shadow-neo-outset border border-slate-200/5 rounded-2xl divide-y divide-slate-200/10">
        {matches.length === 0 && (
          <li className="p-6 text-center text-xs text-slate-400">{invoices.length === 0 ? 'No invoices yet.' : 'No invoice matches.'}</li>
        )}
        {matches.slice(0, shown).map(inv => {
          const balance = balanceOf(inv);
          const late = isOverdue(inv);
          return (
            <li
              key={inv.id}
              // The whole row opens the invoice; its own buttons keep their job.
              onClick={e => { if (!(e.target as HTMLElement).closest('button')) setOpenId(inv.id); }}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 cursor-pointer hover:bg-slate-200/20 dark:hover:bg-slate-800/40"
            >
              <div className="flex-1 basis-56 min-w-0">
                <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">{inv.customerName}</p>
                <p className="text-[12px] text-slate-500 truncate">
                  <button onClick={() => setOpenId(inv.id)} className="font-mono font-bold text-orange-600 dark:text-orange-400 hover:underline cursor-pointer">{inv.referenceNumber}</button>
                  <span className={late ? 'text-red-500 font-bold' : ''}> · Due {day(inv.dueDate)}{late ? ' · overdue' : ''}</span>
                </p>
                <p className="text-[12px] text-slate-400 truncate" title={inv.description}>{inv.description}</p>
              </div>
              <div className="w-36 text-right">
                <p className="text-sm font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">{fmtMoney(inv.amount, inv.currency || currency)}</p>
                <p className={`text-[12px] font-mono whitespace-nowrap ${balance > 0 && inv.status !== 'Credited' ? (late ? 'text-red-500' : 'text-amber-600') : 'text-slate-400'}`}>
                  {balance > 0 && inv.status !== 'Credited' ? `Owes ${Number(balance).toLocaleString()}` : 'Nothing owed'}
                </p>
              </div>
              <div className="w-28 flex flex-col items-start gap-1"><Badges inv={inv} /></div>
              <div className="ml-auto flex items-center justify-end gap-2 sm:w-[250px]">
                {fiscalButton(inv)}
                {isOpen(inv) && <button onClick={() => onRecordPayment(inv)} className={primary}>Record Pay</button>}
                <button onClick={() => setOpenId(inv.id)} aria-label={`Open ${inv.referenceNumber}`} title="Open invoice" className="p-1.5 text-slate-400 hover:text-orange-600 cursor-pointer">
                  <ChevronRight size={16} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {matches.length > shown && (
        <button onClick={() => setShown(n => n + PAGE)} className={`${plain} w-full text-slate-600 dark:text-slate-400`}>
          Show more ({matches.length - shown} left)
        </button>
      )}

      {opened && <InvoiceDetails {...props} inv={opened} fiscal={fiscalButton(opened)} onClose={() => setOpenId(null)} />}
    </div>
  );
}

/**
 * One invoice, shown as the document it prints as (the same A4 sheet as Print),
 * with what can be done to it underneath.
 */
function InvoiceDetails({ inv, apiUrl, companyId, company, servedBy, efrisReady, fiscalizingId, fiscal, onClose, onRecordPayment, onPrint, onPdf, onCreditMemo, onCancelAtUra }:
  Props & { inv: Invoice; fiscal: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // The list row may lack the tax summary and URA's reply; the document needs them.
  // Read again whenever the row changes (a payment, or URA's answer).
  const [full, setFull] = useState<Invoice | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${apiUrl}/api/invoices/${inv.id}`, { headers: { 'x-company-id': String(companyId) } })
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (live) setFull(data || inv); })
      .catch(() => { if (live) setFull(inv); });
    return () => { live = false; };
  }, [apiUrl, companyId, inv]);

  const html = useMemo(() => (full ? invoiceA4Html(full, company, servedBy) : ''), [full, company, servedBy]);
  const [height, setHeight] = useState(0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={`Invoice ${inv.referenceNumber}`}
        onClick={e => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[94vh] flex flex-col bg-neo shadow-neo-outset border border-slate-200/5 rounded-3xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200/10 px-5 py-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h3 className="text-sm font-extrabold text-slate-800 dark:text-white break-all">{inv.referenceNumber}</h3>
            <Badges inv={inv} />
          </div>
          <button onClick={onClose} aria-label="Close" className="w-9 h-9 shrink-0 rounded-xl bg-neo shadow-neo-outset flex items-center justify-center text-slate-400 cursor-pointer"><X size={16} /></button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto bg-slate-100 dark:bg-slate-800/60 p-3 sm:p-4">
          {!inv.efrisFDN && inv.efrisError && (
            <p className="max-w-[820px] mx-auto mb-3 text-xs text-red-500">{inv.efrisStatus === 'FAILED' ? 'URA rejected it: ' : ''}{inv.efrisError}</p>
          )}
          {html ? (
            <iframe
              srcDoc={html}
              title="Invoice document"
              onLoad={e => {
                const doc = e.currentTarget.contentDocument;
                if (doc) setHeight(Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight) + 2);
              }}
              style={{ height: height ? `${height}px` : '480px' }}
              className="block w-full max-w-[820px] mx-auto rounded-lg border border-slate-200 bg-white shadow"
            />
          ) : (
            <p className="py-16 text-center text-xs text-slate-400">Loading the invoice…</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/10 px-5 py-3 shrink-0">
          <button onClick={() => onPrint(inv)} className={`${plain} text-slate-600 dark:text-slate-400`}>Print</button>
          <button onClick={() => onPdf(inv)} className={`${plain} text-orange-600 dark:text-orange-400`}>PDF</button>
          {isOpen(inv) && <button onClick={() => onCreditMemo(inv)} className={`${plain} text-amber-600 dark:text-amber-400`}>Credit Memo</button>}
          {inv.efrisFDN && inv.status !== 'Credited' && efrisReady && (
            <button onClick={() => onCancelAtUra(inv)} disabled={fiscalizingId === inv.id} title="Cancel this fiscal document at URA with a full credit note" className={`${plain} text-red-600 dark:text-red-400`}>
              Cancel at URA
            </button>
          )}
          <div className="ml-auto flex gap-2">
            {isOpen(inv) && <button onClick={() => onRecordPayment(inv)} className={primary}>Record Pay</button>}
            {fiscal}
          </div>
        </div>
      </div>
    </div>
  );
}
