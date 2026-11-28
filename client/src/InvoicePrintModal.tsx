/**
 * The invoice print preview, as in the YourBooks POS: a thermal receipt or an
 * A4 invoice, shown as the sheet of paper it prints as. Once URA has fiscalized
 * the invoice, both take URA's tax invoice / e-receipt layout.
 */
import { useEffect, useMemo, useState } from 'react';
import { X, Printer, Download } from 'lucide-react';
import type { Invoice } from './efris-types';
import { invoiceA4Html, invoiceThermalHtml, printHtmlDocument, type PrintCompany, type PrinterWidth } from './invoiceTemplates';

interface Props {
  apiUrl: string;
  companyId: number;
  invoice: Invoice;
  company: PrintCompany;
  servedBy: string;
  onDownloadPdf: () => void;
  onClose: () => void;
}

type Format = 'thermal' | 'a4';
const FORMAT_KEY = 'yourhires_print_format';
const WIDTH_KEY = 'yourhires_printer_width';

export default function InvoicePrintModal({ apiUrl, companyId, invoice, company, servedBy, onDownloadPdf, onClose }: Props) {
  // Each computer keeps its own choice: the front desk has a roll printer, the office an A4 one.
  const [format, setFormat] = useState<Format>(() => (localStorage.getItem(FORMAT_KEY) as Format) || 'a4');
  const [width, setWidth] = useState<PrinterWidth>(() => (localStorage.getItem(WIDTH_KEY) as PrinterWidth) || '80mm');
  const [full, setFull] = useState<Invoice>(invoice);
  const [height, setHeight] = useState(0);

  useEffect(() => { localStorage.setItem(FORMAT_KEY, format); }, [format]);
  useEffect(() => { localStorage.setItem(WIDTH_KEY, width); }, [width]);

  // The list row may lack the lines, tax summary and URA's reply; the document needs them.
  useEffect(() => {
    let live = true;
    fetch(`${apiUrl}/api/invoices/${invoice.id}`, { headers: { 'x-company-id': String(companyId) } })
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (live && data) setFull(data); })
      .catch(() => { /* print what the list had */ });
    return () => { live = false; };
  }, [apiUrl, companyId, invoice.id]);

  const html = useMemo(
    () => (format === 'thermal' ? invoiceThermalHtml(full, company, servedBy, width) : invoiceA4Html(full, company, servedBy)),
    [format, full, company, servedBy, width],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tab = (id: Format, label: string) => (
    <button
      type="button"
      onClick={() => { setFormat(id); setHeight(0); }}
      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
        format === id ? 'bg-orange-600 text-white shadow' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
      }`}
    >
      {label}
    </button>
  );

  const fiscal = !!full.efrisFDN;
  const docName = fiscal ? (full.efrisInvoiceKind === '2' ? 'e-receipt' : 'tax invoice') : 'invoice';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto no-print animate-fade-in" onClick={onClose}>
      <div
        className={`rounded-3xl p-5 w-full space-y-4 bg-white dark:bg-slate-900 border border-slate-200/10 shadow-2xl my-4 ${format === 'a4' ? 'max-w-4xl' : 'max-w-md'}`}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-800 dark:text-white uppercase tracking-wider">Print {docName}</h3>
            <p className="text-[12px] text-slate-500">
              {full.referenceNumber} · {full.customerName}
              {fiscal && <span className="ml-1.5 text-emerald-600 dark:text-emerald-400 font-bold">· Fiscalized with URA</span>}
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl bg-neo shadow-neo-outset-sm hover:shadow-neo-inset-sm text-slate-500 active-shrink cursor-pointer" aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            {tab('thermal', 'Thermal receipt')}
            {tab('a4', fiscal ? 'A4 tax invoice' : 'A4 invoice')}
          </div>
          <div className="flex items-center gap-2">
            {format === 'thermal' && (
              <select
                value={width}
                onChange={e => { setWidth(e.target.value as PrinterWidth); setHeight(0); }}
                className="bg-neo shadow-neo-inset-sm border-none py-2 px-2.5 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                title="Receipt roll width"
              >
                <option value="80mm">80 mm roll</option>
                <option value="58mm">58 mm roll</option>
              </select>
            )}
            {format === 'a4' && (
              <button
                onClick={onDownloadPdf}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-orange-600 dark:text-orange-400 font-bold text-xs active-shrink cursor-pointer"
              >
                <Download size={13} /> PDF
              </button>
            )}
            <button
              onClick={() => printHtmlDocument(html)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs shadow-md active-shrink cursor-pointer"
            >
              <Printer size={13} /> Print {format === 'thermal' ? 'receipt' : 'A4'}
            </button>
          </div>
        </div>

        {/* The document itself: a sheet of paper, grown to its content so the dialog scrolls once. */}
        <div className="flex w-full justify-center rounded-2xl bg-slate-100 dark:bg-slate-800/60 p-4">
          <iframe
            srcDoc={html}
            title="Invoice print preview"
            onLoad={e => {
              const doc = e.currentTarget.contentDocument;
              if (doc) setHeight(Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight) + 2);
            }}
            style={{ height: height ? `${height}px` : '480px' }}
            className={`w-full rounded-lg border border-slate-200 bg-white shadow ${format === 'thermal' ? 'max-w-[320px]' : 'max-w-[820px]'}`}
          />
        </div>
      </div>
    </div>
  );
}
