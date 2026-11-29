/**
 * Shared pieces for the Accounting area: the API call, the money sources, and
 * a printable report sheet. Cards, buttons and tables come from the console's
 * ui module, which is app-wide styling.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { printHtmlDocument } from '../invoiceTemplates';

export function makeAcctApi(apiUrl: string) {
  return async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
    const res = await fetch(`${apiUrl}/api/accounting${path}`, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
    return data as T;
  };
}
export type AcctApi = ReturnType<typeof makeAcctApi>;

export function useData<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    try {
      const result = await load();
      // A slower, earlier request must not overwrite a later one.
      if (mine === latest.current) { setData(result); setError(''); }
    } catch (e: any) {
      if (mine === latest.current) setError(e.message);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  // A new query starts empty: old figures are never shown, or printed, under new dates.
  useEffect(() => { setData(null); setError(''); reload(); }, [reload]);
  return { data, error, loading, reload };
}

export const SOURCES: [string, string][] = [['CASH', 'Cash'], ['BANK', 'Bank'], ['MOBILE_MONEY', 'Mobile money'], ['PETTY_CASH', 'Petty cash']];
export const sourceLabel = (s?: string | null) => (s === 'CREDIT' ? 'On credit' : SOURCES.find(x => x[0] === s)?.[1] || s || '—');

// The business's currency, set by the Accounting page before its tabs draw.
let reportingCurrency = 'UGX';
export const setReportingCurrency = (code: string) => { reportingCurrency = code || 'UGX'; };
export const currencyCode = () => reportingCurrency;
/** Shillings and the like have no cents; everything else keeps two places. */
const NO_CENTS = ['UGX', 'RWF', 'BIF', 'JPY', 'KRW', 'XAF', 'XOF'];
export const figure = (n: number) => {
  const places = NO_CENTS.includes(reportingCurrency) ? 0 : 2;
  return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places });
};
/** An amount with its currency code. */
export const ugx = (n: number) => `${reportingCurrency} ${figure(n)}`;
export const amt = (n: number) => (Number(n) ? figure(n) : '');
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };
export const yearStart = () => `${new Date().getFullYear()}-01-01`;

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c]);

/** Prints a report as a clean A4 sheet: title, subtitle, and sections of rows. */
export function printReport(company: string, title: string, subtitle: string, sections: { heading?: string; rows: [string, string, boolean?][] }[], cols?: string[], warning?: string) {
  const body = sections.map(s => `
    ${s.heading ? `<h3>${esc(s.heading)}</h3>` : ''}
    <table>${cols ? `<thead><tr>${cols.map((c, i) => `<th${i ? ' class="r"' : ''}>${esc(c)}</th>`).join('')}</tr></thead>` : ''}
      <tbody>${s.rows.map(([a, b, strong]) => `<tr class="${strong ? 'strong' : ''}"><td>${esc(a)}</td><td class="r">${esc(b)}</td></tr>`).join('')}</tbody>
    </table>`).join('');
  printHtmlDocument(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 14mm; }
    body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; font-size: 12px; }
    h1 { font-size: 18px; margin: 0; } h2 { font-size: 13px; color: #475569; margin: 2px 0 16px; font-weight: 600; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .5px; color: #475569; margin: 18px 0 4px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 10px; text-transform: uppercase; color: #475569; border-bottom: 1.5px solid #cbd5e1; padding: 6px 4px; }
    td { padding: 5px 4px; border-bottom: 1px solid #e2e8f0; }
    .r { text-align: right; font-variant-numeric: tabular-nums; }
    tr.strong td { font-weight: 800; border-top: 1.5px solid #0f172a; }
    .warn { border: 2px solid #b45309; color: #92400e; padding: 8px 10px; margin: 0 0 14px; font-weight: 700; }
    .co { font-weight: 800; color: #ea580c; font-size: 11px; text-transform: uppercase; letter-spacing: .5px; }
  </style></head><body><div class="co">${esc(company)}</div><h1>${esc(title)}</h1><h2>${esc(subtitle)} · amounts in ${esc(reportingCurrency)}</h2>${warning ? `<p class="warn">${esc(warning)}</p>` : ''}${body}</body></html>`);
}
