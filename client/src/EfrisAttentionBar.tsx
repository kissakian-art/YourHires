/**
 * "Needs URA attention", across the top of the app for people who can act on it
 * (as in the POS): invoices and credit notes URA refused or never confirmed,
 * stock that did not reach URA, and catalogue entries or the charges product not
 * registered yet. Each part links to where it is fixed. Quiet when all is well.
 */
import { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';

interface Attention {
  enabled: boolean;
  invoices?: { id: number; referenceNumber: string; customerName: string; efrisStatus: string; efrisError: string | null }[];
  creditNotes?: { id: number; referenceNumber: string; efrisStatus: string; efrisError: string | null }[];
  stockMovements?: number;
  unregistered?: { items: number; assets: number; consumables: number };
  feeItemRegistered?: boolean;
}

const POLL_MS = 60_000;

export default function EfrisAttentionBar({ apiUrl, onInvoices, onCreditNotes, onCatalog, onStock, onSettings, reloadKey }: {
  apiUrl: string;
  onInvoices: () => void;
  onCreditNotes: () => void;
  onCatalog: (sub: 'rentals' | 'assets' | 'consumables') => void;
  onStock: () => void;
  onSettings: () => void;
  reloadKey?: unknown;
}) {
  const [a, setA] = useState<Attention | null>(null);
  // Hidden for this visit only: the problems are real and come back next time.
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () => fetch(`${apiUrl}/api/efris/attention`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (live && d) setA(d); })
      .catch(() => {});
    load();
    const t = setInterval(load, POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [apiUrl, reloadKey]);

  if (!a?.enabled || hidden) return null;
  const parts: { text: string; go: () => void }[] = [];
  const inv = a.invoices?.length || 0;
  const cn = a.creditNotes?.length || 0;
  const un = a.unregistered || { items: 0, assets: 0, consumables: 0 };
  if (inv) parts.push({ text: `${inv} invoice${inv === 1 ? '' : 's'} not accepted by URA`, go: onInvoices });
  if (cn) parts.push({ text: `${cn} credit note${cn === 1 ? '' : 's'} not accepted by URA`, go: onCreditNotes });
  if (a.stockMovements) parts.push({ text: `${a.stockMovements} stock movement${a.stockMovements === 1 ? '' : 's'} not at URA`, go: onStock });
  if (un.items) parts.push({ text: `${un.items} hire item${un.items === 1 ? '' : 's'} not registered`, go: () => onCatalog('rentals') });
  if (un.assets) parts.push({ text: `${un.assets} asset${un.assets === 1 ? '' : 's'} not registered`, go: () => onCatalog('assets') });
  if (un.consumables) parts.push({ text: `${un.consumables} consumable${un.consumables === 1 ? '' : 's'} not registered`, go: () => onCatalog('consumables') });
  if (a.feeItemRegistered === false) parts.push({ text: 'charges product not registered', go: onSettings });
  if (!parts.length) return null;

  const urgent = inv + cn + (a.stockMovements || 0) > 0;
  return (
    <div className={`shrink-0 flex items-start gap-3 border rounded-xl px-4 py-2.5 ${urgent ? 'bg-red-500/10 border-red-500/25 text-red-800 dark:text-red-300' : 'bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-300'}`}>
      <ShieldAlert size={15} className="mt-0.5 flex-shrink-0" />
      <div className="flex-1 min-w-0 text-xs">
        <span className="font-black mr-2">Needs URA attention:</span>
        {parts.map((p, i) => (
          <span key={p.text}>
            <button onClick={p.go} className="font-bold underline underline-offset-2 hover:opacity-80 cursor-pointer">{p.text}</button>
            {i < parts.length - 1 && <span className="opacity-60"> · </span>}
          </span>
        ))}
      </div>
      <button onClick={() => setHidden(true)} className="opacity-60 hover:opacity-100 cursor-pointer" aria-label="Hide for now"><X size={14} /></button>
    </div>
  );
}
