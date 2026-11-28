/**
 * The URA strip above a catalogue list (hire items, assets or consumables):
 * how many are registered with URA, a filter to show only those that are not,
 * and one button to register every entry that has its details in place.
 *
 * Registering one entry, or filling in its commodity code and unit, is still
 * done from that row's "Tax & URA" button; this strip is for the list as a whole.
 */
import { useEffect, useState } from 'react';
import { ShieldCheck, AlertTriangle } from 'lucide-react';
import type { EfrisCatalogEntry } from './efris-types';

type Kind = 'item' | 'asset' | 'consumable';
const GROUP: Record<Kind, 'items' | 'assets' | 'consumables'> = { item: 'items', asset: 'assets', consumable: 'consumables' };
const NOUN: Record<Kind, string> = { item: 'hire item', asset: 'asset', consumable: 'consumable' };

export default function EfrisCatalogBar({ apiUrl, kind, onlyUnregistered, onToggle, onChanged, reloadKey }: {
  apiUrl: string;
  kind: Kind;
  onlyUnregistered: boolean;
  onToggle: (v: boolean) => void;
  /** After registering: the app reloads its lists so each row's badge updates. */
  onChanged: () => Promise<void> | void;
  /** Changes when the lists were reloaded elsewhere (a Tax & URA edit). */
  reloadKey?: unknown;
}) {
  const [rows, setRows] = useState<EfrisCatalogEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState<{ ok: number; failed: { name: string; error: string }[] } | null>(null);

  const load = async () => {
    try {
      const res = await fetch(`${apiUrl}/api/efris/catalog-status`);
      if (res.ok) setRows((await res.json())[GROUP[kind]] || []);
    } catch { /* the strip just stays quiet */ }
  };
  useEffect(() => { load(); setResult(null); }, [kind, reloadKey]);

  if (!rows || rows.length === 0) return null;
  const registered = rows.filter(r => r.registered).length;
  const notRegistered = rows.filter(r => !r.registered);
  const ready = notRegistered.filter(r => r.missing.length === 0);
  const needDetails = notRegistered.filter(r => r.missing.length > 0);
  const noun = NOUN[kind];

  const registerAll = async () => {
    if (!confirm(`Register ${ready.length} ${noun}${ready.length === 1 ? '' : 's'} with URA now?`)) return;
    setBusy(true); setResult(null);
    const failed: { name: string; error: string }[] = [];
    let ok = 0;
    // One at a time: URA's middleware is not built for a burst, and a clear
    // per-entry reason is worth more than speed here.
    for (let i = 0; i < ready.length; i++) {
      const r = ready[i];
      setProgress(`${i + 1} of ${ready.length}: ${r.name}`);
      try {
        const res = await fetch(`${apiUrl}/api/efris/register/${kind}/${r.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (res.ok) ok++; else failed.push({ name: r.name, error: data.error || `HTTP ${res.status}` });
      } catch {
        failed.push({ name: r.name, error: 'Could not reach the server.' });
      }
    }
    setProgress(''); setBusy(false);
    setResult({ ok, failed });
    await onChanged();
    await load();
  };

  const allDone = notRegistered.length === 0;
  return (
    <div className={`rounded-xl px-4 py-3 border text-xs space-y-2 ${allDone ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-amber-500/5 border-amber-500/25'}`}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`flex items-center gap-1.5 font-bold ${allDone ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
          {allDone ? <ShieldCheck size={14} /> : <AlertTriangle size={14} />}
          URA: {registered} of {rows.length} registered
        </span>
        {!allDone && (
          <span className="text-slate-500">
            {notRegistered.length} not registered; an invoice using one is refused by URA.
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          {!allDone && (
            <label className="flex items-center gap-1.5 text-[12px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
              <input type="checkbox" checked={onlyUnregistered} onChange={e => onToggle(e.target.checked)} className="accent-orange-600 cursor-pointer" />
              Show only not registered
            </label>
          )}
          {ready.length > 0 && (
            <button onClick={registerAll} disabled={busy}
              className="px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white text-[12px] font-bold rounded-lg active-shrink transition-all cursor-pointer disabled:opacity-60">
              {busy ? 'Registering…' : `Register ${ready.length} ready`}
            </button>
          )}
        </span>
      </div>
      {busy && progress && <p className="text-[12px] text-slate-500">{progress}</p>}
      {needDetails.length > 0 && !busy && (
        <p className="text-[12px] text-slate-500 leading-relaxed">
          {needDetails.length} need details first (use their <strong>Tax &amp; URA</strong> button):{' '}
          {needDetails.slice(0, 6).map(r => `${r.name} (${r.missing.join(', ')})`).join('; ')}
          {needDetails.length > 6 ? ` and ${needDetails.length - 6} more` : ''}.
        </p>
      )}
      {result && (
        <div className="text-[12px] space-y-0.5">
          {result.ok > 0 && <p className="text-emerald-700 dark:text-emerald-400 font-bold">{result.ok} registered with URA.</p>}
          {result.failed.map(f => <p key={f.name} className="text-red-600 dark:text-red-400"><strong>{f.name}:</strong> {f.error}</p>)}
        </div>
      )}
    </div>
  );
}
