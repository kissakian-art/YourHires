/**
 * Small shared pieces for the platform console: the API call, formatting, and
 * the cards, tiles and badges every tab uses. Styled like the rest of YourHires
 * (neumorphic surfaces, orange brand).
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';

export type AccessState = 'SUSPENDED' | 'PAID' | 'TRIAL' | 'EXPIRED' | 'UNMETERED';
export type ConsoleRole = 'OWNER' | 'STAFF';

/** Calls the console API. The app's fetch wrapper adds the x-admin-token. */
export function makeApi(apiUrl: string) {
  return async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
    const res = await fetch(`${apiUrl}/api/admin${path}`, {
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
export type Api = ReturnType<typeof makeApi>;

/** Loads once and on reload(); keeps the last good data while reloading. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await load()); setError(''); }
    catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export const ugx = (n: number) => `UGX ${Math.round(n || 0).toLocaleString('en-US')}`;
export const money = (n: number, cur = 'UGX') => `${cur} ${Math.round(n || 0).toLocaleString('en-US')}`;
export const fmtDate = (d?: string | Date | null) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Kampala' }) : '—';
export const fmtDateTime = (d?: string | Date | null) =>
  d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }) : '—';

/** "3 hours ago", "yesterday", "12 days ago". */
export function ago(d?: string | Date | null): string {
  if (!d) return 'never';
  const ms = Date.now() - new Date(d).getTime();
  const min = Math.round(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const days = Math.round(h / 24);
  if (days === 1) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  return fmtDate(d);
}

/** Days from now to a date: positive ahead, negative past. */
export const daysUntil = (d?: string | Date | null) => (d ? Math.ceil((new Date(d).getTime() - Date.now()) / 86_400_000) : 0);

export function Card({ title, aside, children, className = '' }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`bg-neo shadow-neo-outset rounded-2xl p-5 ${className}`}>
      {(title || aside) && (
        <div className="flex items-center justify-between gap-3 mb-4">
          {title && <h2 className="text-sm font-black text-slate-800 dark:text-slate-100">{title}</h2>}
          {aside && <div className="text-xs text-slate-500">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Tile({ label, value, sub, onClick, tone }: { label: string; value: ReactNode; sub?: string; onClick?: () => void; tone?: 'warn' | 'good' }) {
  const Comp: any = onClick ? 'button' : 'div';
  return (
    <Comp
      onClick={onClick}
      className={`text-left bg-neo shadow-neo-outset rounded-2xl p-4 ${onClick ? 'hover:shadow-neo-inset-sm cursor-pointer transition-all' : ''}`}
    >
      <p className="text-[12px] uppercase font-bold text-slate-500 tracking-wide">{label}</p>
      <p className={`text-2xl font-black mt-1 ${tone === 'warn' ? 'text-amber-600 dark:text-amber-400' : tone === 'good' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-100'}`}>{value}</p>
      {sub && <p className="text-[12px] text-slate-500 mt-0.5">{sub}</p>}
    </Comp>
  );
}

const ACCESS: Record<AccessState, { label: string; cls: string }> = {
  PAID: { label: 'Paid', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  TRIAL: { label: 'On trial', cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-400' },
  EXPIRED: { label: 'Expired', cls: 'bg-red-500/15 text-red-700 dark:text-red-400' },
  SUSPENDED: { label: 'Suspended', cls: 'bg-slate-500/20 text-slate-700 dark:text-slate-300' },
  // Predates trials and payments: nothing limits it, which is worth seeing.
  UNMETERED: { label: 'No plan dates', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-400' },
};
export function AccessBadge({ state, daysLeft }: { state: AccessState; daysLeft?: number }) {
  const a = ACCESS[state] || ACCESS.UNMETERED;
  const days = (state === 'PAID' || state === 'TRIAL') && daysLeft !== undefined ? ` · ${daysLeft}d left` : '';
  return <span className={`inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold ${a.cls}`}>{a.label}{days}</span>;
}

export function Btn({ children, onClick, kind = 'plain', disabled, type = 'button', small }: {
  children: ReactNode; onClick?: () => void; kind?: 'plain' | 'primary' | 'danger'; disabled?: boolean; type?: 'button' | 'submit'; small?: boolean;
}) {
  const cls = kind === 'primary'
    ? 'bg-orange-600 hover:bg-orange-700 text-white shadow-md'
    : kind === 'danger'
      ? 'bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-red-600 dark:text-red-400'
      : 'bg-neo shadow-neo-outset hover:shadow-neo-inset-sm text-slate-700 dark:text-slate-200';
  return (
    <button type={type} onClick={onClick} disabled={disabled}
      className={`${small ? 'px-2.5 py-1.5 text-[12px]' : 'px-3.5 py-2 text-xs'} rounded-xl font-bold active-shrink transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 ${cls}`}>
      {children}
    </button>
  );
}

export const inputCls = 'w-full bg-neo shadow-neo-inset-sm border-none p-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] uppercase font-bold text-slate-500 tracking-wide">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

export function Notice({ kind, children }: { kind: 'ok' | 'error' | 'warn'; children: ReactNode }) {
  const cls = kind === 'ok' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
    : kind === 'warn' ? 'bg-amber-500/10 text-amber-800 dark:text-amber-300'
      : 'bg-red-500/10 text-red-700 dark:text-red-400';
  return <p role="status" className={`rounded-xl px-3 py-2 text-xs ${cls}`}>{children}</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-400">{children}</p>;
}

/** A table that scrolls sideways on narrow screens. */
export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200/60 dark:border-slate-700/60">
            {head.map((h, i) => <th key={i} className="py-2 pr-3 text-[11px] uppercase font-black text-slate-500 tracking-wide whitespace-nowrap">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200/50 dark:divide-slate-700/50">{children}</tbody>
      </table>
    </div>
  );
}
