/**
 * The URA commodity code field: type a code, or "Find code" to search and browse
 * URA's commodity tree the way URA's own Goods/Services Configuration page works.
 * Matching branches appear, open one down to the last level, and pick a last-level
 * code to fill the field. URA accepts only last-level codes, so only those can be
 * picked.
 *
 * The tree is held on our server (GET /api/efris/commodities), because the
 * gateway's own lookup ignores the search term. When it isn't there yet, someone
 * who manages EFRIS can load it here.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Search, X, AlertTriangle } from 'lucide-react';

export interface CommodityNode {
  code: string; name: string; level: number; isLeaf: boolean; isService: boolean;
  isZeroRate: boolean; isExempt: boolean; rate: string | null; hasChildren: boolean;
  path?: { code: string; name: string }[];
}

interface Props {
  apiUrl: string;
  companyId: number;
  value: string;
  onChange: (code: string) => void;
  /**
   * Whether this product registers with URA as a service (hire) or as goods
   * (consumables). A code of the other kind gets a warning, since URA rejects
   * the mismatch or files it wrongly.
   */
  expectService?: boolean;
  placeholder?: string;
  /** Smaller text for the compact settings card. */
  compact?: boolean;
}

type ListState = { loaded: boolean; count: number; loadedAt: string | null };

type TreeProps = {
  expanded: Set<string>;
  kids: Record<string, CommodityNode[]>;
  toggle: (n: CommodityNode) => void;
  pick: (n: CommodityNode) => void;
};

const Badge = ({ children }: { children: any }) => (
  <span className="rounded bg-slate-200/70 dark:bg-slate-700 px-1.5 text-[10px] font-bold text-slate-500 dark:text-slate-300">{children}</span>
);

const Badges = ({ n }: { n: CommodityNode }) => (
  <>
    {n.isService ? <Badge>Service</Badge> : n.isLeaf ? <Badge>Goods</Badge> : null}
    {n.isZeroRate && <Badge>Zero-rated</Badge>}
    {n.isExempt && <Badge>Exempt</Badge>}
  </>
);

/**
 * One category in the tree. Its own component so a re-render of the form never
 * rebuilds the rows under the pointer.
 */
const Row = ({ n, depth, tree }: { n: CommodityNode; depth: number; tree: TreeProps }) => {
  const isOpen = tree.expanded.has(n.code);
  const branch = !n.isLeaf && n.hasChildren;
  const kids = tree.kids[n.code];
  return (
    <div>
      <div className="flex items-start gap-1.5 py-1" style={{ paddingLeft: depth * 14 }}>
        {branch ? (
          <button type="button" onClick={() => tree.toggle(n)} className="mt-0.5 cursor-pointer text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label={isOpen ? `Close ${n.name}` : `Open ${n.name}`} aria-expanded={isOpen}>
            {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : <span className="w-[14px] flex-shrink-0" />}
        {n.isLeaf ? (
          <button type="button" onClick={() => tree.pick(n)} title="Use this code"
            className="min-w-0 cursor-pointer text-left text-[12px] text-orange-600 dark:text-orange-400 hover:underline">
            <span className="font-mono">({n.code})</span> {n.name}
          </button>
        ) : (
          <button type="button" onClick={() => branch && tree.toggle(n)}
            className={`min-w-0 text-left text-[12px] text-slate-700 dark:text-slate-300 ${branch ? 'cursor-pointer' : 'cursor-default'}`}>
            <span className="font-mono text-slate-400">({n.code})</span> {n.name}
          </button>
        )}
        <span className="ml-1 flex flex-shrink-0 flex-wrap gap-1"><Badges n={n} /></span>
      </div>
      {isOpen && (
        kids
          ? kids.map(c => <Row key={c.code} n={c} depth={depth + 1} tree={tree} />)
          : <div className="py-1 text-[11px] text-slate-400" style={{ paddingLeft: (depth + 1) * 14 + 20 }}>Opening…</div>
      )}
    </div>
  );
};

export default function CommodityField({ apiUrl, companyId, value, onChange, expectService, placeholder, compact }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [nodes, setNodes] = useState<CommodityNode[] | null>(null);
  const [kids, setKids] = useState<Record<string, CommodityNode[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<ListState | null>(null);
  const [error, setError] = useState('');
  const [loadingList, setLoadingList] = useState(false);
  // What the current code is, so a typed or saved code shows its URA name.
  const [current, setCurrent] = useState<CommodityNode | null | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const ask = useCallback(async (params: Record<string, string>) => {
    const res = await fetch(`${apiUrl}/api/efris/commodities?${new URLSearchParams(params)}`, {
      headers: { 'x-company-id': String(companyId) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not read the commodity list.');
    setList({ loaded: !!data.loaded, count: data.count || 0, loadedAt: data.loadedAt || null });
    return (data.nodes || []) as CommodityNode[];
  }, [apiUrl, companyId]);

  // Look up the code in the field (after a pause while typing).
  useEffect(() => {
    const code = value.trim();
    if (!/^\d{4,20}$/.test(code)) { setCurrent(undefined); return; }
    if (current && current.code === code) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const found = await ask({ code });
        if (live) setCurrent(found[0] ?? null);
      } catch { if (live) setCurrent(undefined); }
    }, 300);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, ask]);

  // Search as the person types; an empty search shows URA's top level.
  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true); setError('');
      try {
        const found = await ask(query.trim() ? { q: query.trim() } : {});
        if (mine === seq.current) { setNodes(found); setExpanded(new Set()); }
      } catch (e: any) { if (mine === seq.current) setError(e.message); }
      finally { if (mine === seq.current) setBusy(false); }
    }, query.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [open, query, ask]);

  useEffect(() => { if (open) setTimeout(() => searchRef.current?.focus(), 0); }, [open]);

  const toggle = async (n: CommodityNode) => {
    const next = new Set(expanded);
    if (next.has(n.code)) { next.delete(n.code); setExpanded(next); return; }
    next.add(n.code); setExpanded(next);
    if (!kids[n.code]) {
      try { const k = await ask({ parent: n.code }); setKids(c => ({ ...c, [n.code]: k })); }
      catch (e: any) { setError(e.message); }
    }
  };

  const pick = (n: CommodityNode) => {
    setCurrent(n);
    onChange(n.code);
    setOpen(false);
  };

  const loadList = async () => {
    setLoadingList(true); setError('');
    try {
      const res = await fetch(`${apiUrl}/api/efris/commodities/load`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-company-id': String(companyId) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "URA's list could not be loaded.");
      setNodes(await ask(query.trim() ? { q: query.trim() } : {}));
    } catch (e: any) { setError(e.message); }
    finally { setLoadingList(false); }
  };

  const tree: TreeProps = { expanded, kids, toggle, pick };
  const text = compact ? 'text-[12px]' : 'text-xs';

  // What to say under the field about the code in it.
  let note: { warn: boolean; text: string } | null = null;
  if (current) {
    if (!current.isLeaf) note = { warn: true, text: `${current.name}: a category heading. URA accepts only the last level, so pick one under it.` };
    else if (expectService !== undefined && current.isService !== expectService) {
      note = {
        warn: true,
        text: expectService
          ? `${current.name}: a goods code, but hire is registered with URA as a service. Pick a service code.`
          : `${current.name}: a service code, but this is sold as goods. Pick a goods code.`,
      };
    } else note = { warn: false, text: current.name };
  } else if (current === null && list?.loaded) {
    note = { warn: true, text: "This code is not in URA's current list." };
  }

  return (
    <div className="w-full space-y-1">
      <div className="flex gap-2">
        <input
          value={value}
          onChange={e => onChange(e.target.value.replace(/\s/g, ''))}
          placeholder={placeholder || 'e.g. 78111808'}
          className={`flex-1 min-w-0 bg-neo shadow-neo-inset-sm border-none p-2.5 rounded-xl ${text} font-mono text-slate-800 dark:text-slate-200 focus:outline-none`}
        />
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
          className={`flex items-center gap-1.5 px-3 bg-neo shadow-neo-outset hover:shadow-neo-inset-sm rounded-xl ${text} font-bold text-orange-600 dark:text-orange-400 cursor-pointer whitespace-nowrap`}
        >
          {open ? <X size={13} /> : <Search size={13} />} {open ? 'Close' : 'Find code'}
        </button>
      </div>

      {note && (
        <p className={`text-[11px] flex items-start gap-1 ${note.warn ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
          {note.warn && <AlertTriangle size={11} className="mt-0.5 flex-shrink-0" />}
          <span>{note.text}</span>
        </p>
      )}

      {open && (
        <div className="mt-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 shadow-lg">
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search a word (e.g. rental, water) or the start of a code"
              className="w-full bg-neo shadow-neo-inset-sm border-none pl-7 p-2 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:outline-none"
            />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">Open a category down to the last level, then click the orange code to use it.</p>

          {list && !list.loaded ? (
            <div className="mt-2 rounded-lg border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2.5 text-[12px] text-slate-700 dark:text-slate-300">
              <p>URA's commodity list hasn't been loaded yet.</p>
              <button type="button" onClick={loadList} disabled={loadingList}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white text-[12px] font-bold rounded-lg cursor-pointer disabled:opacity-60">
                <Download size={13} /> {loadingList ? 'Loading URA’s list… about a minute' : 'Load URA’s list'}
              </button>
              <p className="mt-1.5 text-[11px] text-slate-500">Needs permission to manage EFRIS. Until then, type the code from URA's portal.</p>
            </div>
          ) : (
            <div className="mt-2 max-h-72 overflow-y-auto pr-1">
              {busy && !nodes && <p className="py-3 text-[12px] text-slate-400">Searching…</p>}
              {nodes && nodes.length === 0 && !busy && <p className="py-3 text-[12px] text-slate-400">Nothing matches. Try another word or fewer letters.</p>}
              {nodes?.map(n => (
                <div key={n.code} className={query.trim() ? 'border-b border-slate-100 dark:border-slate-800 py-0.5 last:border-0' : ''}>
                  {query.trim() && n.path && n.path.length > 0 && (
                    <p className="truncate pl-[20px] text-[10px] text-slate-400">{n.path.map(p => p.name).join(' › ')}</p>
                  )}
                  <Row n={n} depth={0} tree={tree} />
                </div>
              ))}
            </div>
          )}
          {error && <p className="mt-2 text-[12px] text-red-600">{error}</p>}
          {list?.loaded && (
            <p className="mt-2 text-[10px] text-slate-400">
              {list.count.toLocaleString()} categories from URA{list.loadedAt ? `, loaded ${new Date(list.loadedAt).toLocaleDateString()}` : ''}.{' '}
              <button type="button" className="cursor-pointer underline" onClick={loadList} disabled={loadingList}>
                {loadingList ? 'Refreshing…' : 'Refresh from URA'}
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
