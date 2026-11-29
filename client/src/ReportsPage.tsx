/**
 * The business reports. An index of cards opens one report at a time; every
 * report comes as plain tables, so showing, printing and exporting is shared.
 */
import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, Truck, TrendingUp, CalendarRange, Banknote, Users, BarChart3, Printer, Download } from 'lucide-react';
import { printHtmlDocument } from './invoiceTemplates';

type ColumnType = 'text' | 'money' | 'number' | 'date';
interface Column { key: string; label: string; type?: ColumnType }
interface Table { title?: string; columns: Column[]; rows: Record<string, any>[]; totals?: Record<string, number>; empty?: string }
interface Report { summary: { label: string; value: number; type?: ColumnType }[]; tables: Table[]; note?: string }

interface Props {
  apiUrl: string;
  companyId: number;
  companyName: string;
  currency: string;
  can: (moduleKey: string, action: string) => boolean;
  onOpenAccounting: () => void;
}

/** `period` is the range a report opens on; reports without one are "as of today". */
export const REPORT_LIST = [
  { key: 'equipment-out', title: 'Equipment out and overdue', description: 'What is out now, with whom and where, and what is late.', icon: Truck, module: 'dispatches' },
  { key: 'earnings', title: 'Earnings by item and asset', description: 'Which equipment makes money, and which sits idle.', icon: TrendingUp, module: 'revenue', period: 'year' },
  { key: 'bookings', title: 'Bookings', description: 'What is coming up, and what was cancelled, kept or refunded.', icon: CalendarRange, module: 'bookings', period: 'all' },
  { key: 'money-received', title: 'Money received', description: 'What came in each day, by cash, mobile money and bank.', icon: Banknote, module: 'revenue', period: 'month' },
  { key: 'balances', title: 'Customer balances', description: 'Who owes you, how much, and for how long.', icon: Users, module: 'ledgers' },
] as const;

type Preset = 'month' | 'lastMonth' | 'year' | 'all';
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'month', label: 'This month' }, { key: 'lastMonth', label: 'Last month' }, { key: 'year', label: 'This year' }, { key: 'all', label: 'All time' },
];

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function rangeOf(preset: Preset): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  if (preset === 'month') return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
  if (preset === 'lastMonth') return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  if (preset === 'year') return { from: ymd(new Date(y, 0, 1)), to: ymd(new Date(y, 11, 31)) };
  return { from: '', to: '' };
}

const isFigure = (t?: ColumnType) => t === 'money' || t === 'number';
const show = (value: unknown, type?: ColumnType) => {
  if (isFigure(type)) return Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return String(value ?? '') || '—';
};
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c]);

/** One CSV cell. Text a spreadsheet would run as a formula is kept as text. */
function csvCell(value: unknown, type?: ColumnType): string {
  let s = String(value ?? '');
  // A bare +256… number: a space keeps it a phone number rather than 2.6E+11.
  if (/^\+\d{9,}$/.test(s)) s = `${s.slice(0, 4)} ${s.slice(4)}`;
  if (!isFigure(type) && /^[=+\-@\t\r]/.test(s) && !/^\+\d+ [\d ]+$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(report: Report, context: { company: string; title: string; period: string; currency: string }): string {
  const head = [
    ['Business', context.company], ['Report', context.title], ['Period', context.period], ['Currency', context.currency],
    ['Exported', new Date().toLocaleString()],
    ...report.summary.map(s => [s.label, String(s.value)]),
    ...(report.note ? [['Note', report.note]] : []),
  ].map(([label, value]) => `${csvCell(label)},${csvCell(value)}`).join('\r\n');
  return `${head}\r\n\r\n` + report.tables.map(t => {
    const lines = [t.columns.map(c => csvCell(c.label)).join(',')];
    for (const row of t.rows) lines.push(t.columns.map(c => csvCell(row[c.key], c.type)).join(','));
    if (t.totals && t.rows.length) lines.push(t.columns.map((c, i) => (c.key in t.totals! ? csvCell(t.totals![c.key], c.type) : i === 0 ? 'Total' : '')).join(','));
    return (t.title ? `${csvCell(t.title)}\r\n` : '') + lines.join('\r\n');
  }).join('\r\n\r\n');
}

function toPrintHtml(report: Report, title: string, company: string, period: string, currency: string): string {
  const cell = (c: Column, v: unknown, tag = 'td') => `<${tag}${isFigure(c.type) ? ' class="n"' : ''}>${escapeHtml(v === '' ? '' : String(v))}</${tag}>`;
  const tables = report.tables.map(t => `
    ${t.title ? `<h3>${escapeHtml(t.title)}</h3>` : ''}
    <table>
      <thead><tr>${t.columns.map(c => cell(c, c.label, 'th')).join('')}</tr></thead>
      <tbody>${t.rows.map(r => `<tr>${t.columns.map(c => cell(c, show(r[c.key], c.type))).join('')}</tr>`).join('') || `<tr><td colspan="${t.columns.length}">${escapeHtml(t.empty || 'Nothing to show.')}</td></tr>`}</tbody>
      ${t.totals && t.rows.length ? `<tfoot><tr>${t.columns.map((c, i) => cell(c, c.key in t.totals! ? show(t.totals![c.key], c.type) : i === 0 ? 'Total' : '')).join('')}</tr></tfoot>` : ''}
    </table>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${escapeHtml(title)}</title><style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 10px; font-variant-numeric: tabular-nums; }
    h1 { font-size: 16px; margin: 0; } h2 { font-size: 12px; margin: 2px 0 0; } h3 { font-size: 11px; margin: 14px 0 4px; }
    p { margin: 2px 0; color: #475569; }
    .sum { display: flex; flex-wrap: wrap; gap: 18px; margin: 10px 0; } .sum b { display: block; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th, td { text-align: left; padding: 4px 5px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f1f5f9; font-size: 9px; text-transform: uppercase; }
    .n { text-align: right; white-space: nowrap; } tfoot td { font-weight: bold; border-top: 1.5px solid #0f172a; }
    thead { display: table-header-group; } tr { break-inside: avoid; }
  </style></head><body>
    <h1>${escapeHtml(company)}</h1><h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(period)} · Amounts in ${escapeHtml(currency)} · Printed ${escapeHtml(new Date().toLocaleString())}</p>
    <div class="sum">${report.summary.map(s => `<div>${escapeHtml(s.label)}<b>${escapeHtml(show(s.value, s.type))}</b></div>`).join('')}</div>
    ${tables}
    ${report.note ? `<p style="margin-top:10px">${escapeHtml(report.note)}</p>` : ''}
  </body></html>`;
}

const btn = 'flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-xs font-bold cursor-pointer disabled:opacity-50';
const field = 'bg-neo shadow-neo-inset-sm border-none px-2.5 py-2 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none';

export default function ReportsPage(props: Props) {
  const { can, onOpenAccounting } = props;
  const [open, setOpen] = useState<string | null>(null);
  const allowed = REPORT_LIST.filter(r => can(r.module, 'view'));
  const current = allowed.find(r => r.key === open);

  if (current) return <ReportView {...props} report={current} onBack={() => setOpen(null)} />;

  const card = (key: string, title: string, description: string, Icon: any, onClick: () => void) => (
    <button key={key} onClick={onClick} className="group bg-neo shadow-neo-outset hover:shadow-neo-inset-sm border border-slate-200/5 rounded-2xl p-5 flex gap-4 items-start text-left active-shrink cursor-pointer">
      <span className="w-10 h-10 shrink-0 bg-neo shadow-neo-inset-sm rounded-xl flex items-center justify-center"><Icon size={17} className="text-slate-600 dark:text-slate-300" /></span>
      <span className="min-w-0">
        <span className="block text-xs font-black text-slate-800 dark:text-white">{title}</span>
        <span className="block text-[12px] text-slate-500 mt-0.5 leading-snug">{description}</span>
      </span>
      <ChevronRight size={14} className="ml-auto shrink-0 text-slate-300 dark:text-slate-600 group-hover:text-orange-500" />
    </button>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {allowed.map(r => card(r.key, r.title, r.description, r.icon, () => setOpen(r.key)))}
      {can('accounting', 'view') && card('accounting', 'Accounting statements', 'Profit and loss, balance sheet, trial balance and general ledger.', BarChart3, onOpenAccounting)}
    </div>
  );
}

function ReportView({ apiUrl, companyId, companyName, currency, report, onBack }: Props & { report: (typeof REPORT_LIST)[number]; onBack: () => void }) {
  const opening: Preset | null = 'period' in report ? report.period : null;
  const [range, setRange] = useState(() => rangeOf(opening || 'all'));
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    const query = new URLSearchParams(opening ? range : {});
    fetch(`${apiUrl}/api/reports/business/${report.key}?${query}`, { headers: { 'x-company-id': String(companyId) } })
      .then(async r => {
        const body = await r.json().catch(() => ({}));
        if (!live) return;
        if (r.ok) setData(body); else setError(body.error || 'Could not load the report.');
      })
      .catch(() => { if (live) setError('Could not reach the server.'); });
    return () => { live = false; };
  }, [apiUrl, companyId, report.key, opening, range]);

  const period = !opening ? 'As of today'
    : !range.from && !range.to ? 'All time'
    : `${range.from || 'the beginning'} to ${range.to || 'today'}`;

  const download = () => {
    // The byte-order mark makes Excel read the file as UTF-8.
    const url = URL.createObjectURL(new Blob(['﻿' + toCsv(data!, { company: companyName, title: report.title, period, currency })], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    const span = !opening ? `as-at-${ymd(new Date())}` : !range.from && !range.to ? 'all-time' : `${range.from || 'start'}_to_${range.to || ymd(new Date())}`;
    a.download = `${report.key}-${span}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-orange-600 cursor-pointer">
        <ArrowLeft size={13} /> All reports
      </button>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-extrabold text-slate-800 dark:text-white">{report.title}</h3>
          <p className="text-[12px] text-slate-500">{period} · amounts in {currency}</p>
        </div>
        <div className="flex gap-2">
          <button disabled={!data} onClick={() => printHtmlDocument(toPrintHtml(data!, report.title, companyName, period, currency))} className={`${btn} text-slate-600 dark:text-slate-300`}><Printer size={13} /> Print</button>
          <button disabled={!data} onClick={download} className={`${btn} text-orange-600 dark:text-orange-400`}><Download size={13} /> CSV</button>
        </div>
      </div>

      {opening && (
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map(p => {
            const r = rangeOf(p.key);
            const on = r.from === range.from && r.to === range.to;
            return (
              <button key={p.key} onClick={() => setRange(r)} aria-pressed={on}
                className={`px-3 py-1.5 rounded-xl bg-neo text-[12px] font-bold cursor-pointer ${on ? 'shadow-neo-inset-sm text-orange-600' : 'shadow-neo-outset text-slate-600 dark:text-slate-400'}`}>
                {p.label}
              </button>
            );
          })}
          <span className="flex items-center gap-2 ml-auto text-[12px] text-slate-500">
            <input type="date" aria-label="From date" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} className={field} />
            to
            <input type="date" aria-label="To date" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} className={field} />
          </span>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {!data && !error && <p className="text-xs text-slate-400">Loading…</p>}

      {data && (
        <>
          <div className="flex flex-wrap gap-3">
            {data.summary.map(s => (
              <div key={s.label} className="bg-neo shadow-neo-outset rounded-2xl px-4 py-3 min-w-[140px]">
                <p className="text-[11px] uppercase font-bold text-slate-500">{s.label}</p>
                <p className="text-base font-extrabold text-slate-800 dark:text-white">{show(s.value, s.type)}</p>
              </div>
            ))}
          </div>

          {data.tables.map((t, i) => (
            <section key={i} className="space-y-2">
              {t.title && <h4 className="text-[12px] font-black uppercase tracking-wide text-slate-500">{t.title}</h4>}
              {/* A wide table scrolls inside this box, with its bar in view and headings fixed. */}
              <div className="bg-neo shadow-neo-outset border border-slate-200/5 rounded-2xl overflow-auto max-h-[60vh]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0" style={{ background: 'var(--surface)' }}>
                    <tr className="text-[11px] uppercase font-black text-slate-500 border-b border-slate-200/10">
                      {t.columns.map(c => <th key={c.key} className={`px-2 py-2.5${isFigure(c.type) ? 'text-right' : ''}`}>{c.label}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/10">
                    {t.rows.length === 0 && <tr><td colSpan={t.columns.length} className="px-3 py-6 text-center text-slate-400">{t.empty || 'Nothing to show.'}</td></tr>}
                    {t.rows.map((row, n) => (
                      <tr key={n}>
                        {t.columns.map(c => (
                          <td key={c.key} className={`px-2 py-2 align-top${isFigure(c.type) ? 'text-right whitespace-nowrap' : c.type === 'date' ? 'whitespace-nowrap' : ''} ${c.key === 'late' && row[c.key] > 0 ? 'text-red-500 font-bold' : 'text-slate-700 dark:text-slate-300'}`}>
                            {show(row[c.key], c.type)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {t.totals && t.rows.length > 0 && (
                    <tfoot className="sticky bottom-0" style={{ background: 'var(--surface)' }}>
                      <tr className="font-extrabold text-slate-900 dark:text-white border-t border-slate-200/10">
                        {t.columns.map((c, n) => (
                          <td key={c.key} className={`px-2 py-2.5${isFigure(c.type) ? 'text-right whitespace-nowrap' : ''}`}>
                            {c.key in t.totals! ? show(t.totals![c.key], c.type) : n === 0 ? 'Total' : ''}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </section>
          ))}
          {data.note && <p className="text-[12px] text-slate-500">{data.note}</p>}
        </>
      )}
    </div>
  );
}
