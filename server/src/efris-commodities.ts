/**
 * URA's commodity category tree (EFRIS T123), kept locally so the commodity code field can be
 * searched and browsed like URA's own Goods/Services Configuration page: search, open
 * a branch down to the last level, pick it. Only the last level (a leaf) may go on a
 * product.
 *
 * Shared by every business: the tree is URA's. Loaded through whichever business's
 * EFRIS middleware asks first, then refreshed in place: new codes added, changed ones
 * updated, codes URA dropped switched off (never deleted, since products may carry them).
 */
import type { PrismaClient } from '@prisma/client';

export type CommodityRow = {
  code: string; parentCode: string | null; name: string; level: number; isLeaf: boolean;
  isService: boolean; rate: string | null; isZeroRate: boolean; isExempt: boolean;
  exclusion: string | null; enabled: boolean;
};

const yes = (v: unknown) => String(v ?? '').trim() === '101';

/**
 * The rows in a middleware's reply. Both middlewares put URA's content under `result`
 * (EfrisAPI also keeps `data.decrypted_content`); T123 sends an array, T124 a page with
 * `records`. Anything that is not a usable row is left out.
 */
export function commodityRowsFrom(body: any): CommodityRow[] {
  let content: any = body?.result ?? body?.data?.decrypted_content ?? body;
  if (typeof content === 'string') { try { content = JSON.parse(content); } catch { return []; } }
  const list: any[] = Array.isArray(content) ? content
    : Array.isArray(content?.records) ? content.records
    : Array.isArray(content?.commodityCategoryList) ? content.commodityCategoryList
    : [];
  const out: CommodityRow[] = [];
  for (const r of list) {
    const code = String(r?.commodityCategoryCode ?? r?.code ?? '').trim();
    const name = String(r?.commodityCategoryName ?? r?.name ?? '').trim();
    if (!/^\d{1,20}$/.test(code) || !name) continue;
    const parent = String(r?.parentCode ?? '').trim();
    out.push({
      code,
      parentCode: parent && parent !== '0' && parent !== code ? parent : null,
      name: name.slice(0, 255),
      level: Number(r?.commodityCategoryLevel) || 1,
      isLeaf: yes(r?.isLeafNode),
      isService: yes(r?.serviceMark),
      rate: r?.rate === undefined || r?.rate === null || r?.rate === '' ? null : String(r.rate).slice(0, 20),
      isZeroRate: yes(r?.isZeroRate),
      isExempt: yes(r?.isExempt),
      exclusion: r?.exclusion === undefined || r?.exclusion === null ? null : String(r.exclusion).slice(0, 4),
      // URA: 1 enabled, 0 disabled. Missing means enabled.
      enabled: r?.enableStatusCode === undefined || r?.enableStatusCode === null || String(r.enableStatusCode) !== '0',
    });
  }
  return out;
}

const same = (a: CommodityRow, b: CommodityRow) =>
  a.parentCode === b.parentCode && a.name === b.name && a.level === b.level && a.isLeaf === b.isLeaf
  && a.isService === b.isService && a.rate === b.rate && a.isZeroRate === b.isZeroRate
  && a.isExempt === b.isExempt && a.exclusion === b.exclusion && a.enabled === b.enabled;

/** Stores URA's tree: adds, updates, and switches off what URA dropped. */
export async function storeCommodities(prisma: PrismaClient, rows: CommodityRow[], loadedBy: string | null) {
  const incoming = new Map(rows.map(r => [r.code, r]));
  const existing = await prisma.efrisCommodity.findMany();
  const known = new Map(existing.map(e => [e.code, e as unknown as CommodityRow]));

  const fresh = rows.filter(r => !known.has(r.code));
  const changed = rows.filter(r => known.has(r.code) && !same(known.get(r.code)!, r));
  const dropped = existing.filter(e => e.enabled && !incoming.has(e.code)).map(e => e.code);

  for (let i = 0; i < fresh.length; i += 2000) {
    await prisma.efrisCommodity.createMany({ data: fresh.slice(i, i + 2000), skipDuplicates: true });
  }
  for (const r of changed) {
    const { code, ...data } = r;
    await prisma.efrisCommodity.update({ where: { code }, data });
  }
  for (let i = 0; i < dropped.length; i += 2000) {
    await prisma.efrisCommodity.updateMany({ where: { code: { in: dropped.slice(i, i + 2000) } }, data: { enabled: false } });
  }
  const count = await prisma.efrisCommodity.count({ where: { enabled: true } });
  await prisma.efrisDictionaryState.upsert({
    where: { key: 'commodities' },
    update: { count, loadedAt: new Date(), loadedBy },
    create: { key: 'commodities', count, loadedBy },
  });
  return { added: fresh.length, updated: changed.length, switchedOff: dropped.length, count };
}

export type CommodityNode = {
  code: string; name: string; level: number; isLeaf: boolean; isService: boolean;
  isZeroRate: boolean; isExempt: boolean; rate: string | null; hasChildren: boolean;
  /** Its parents from the top, for the line above a search result. */
  path?: { code: string; name: string }[];
};

async function withChildFlags(prisma: PrismaClient, rows: any[]): Promise<CommodityNode[]> {
  const parents = rows.filter(r => !r.isLeaf).map(r => r.code);
  const kids = parents.length
    ? await prisma.efrisCommodity.groupBy({ by: ['parentCode'], where: { parentCode: { in: parents }, enabled: true }, _count: { _all: true } })
    : [];
  const hasKids = new Set(kids.map(k => k.parentCode));
  return rows.map(r => ({
    code: r.code, name: r.name, level: r.level, isLeaf: r.isLeaf, isService: r.isService,
    isZeroRate: r.isZeroRate, isExempt: r.isExempt, rate: r.rate, hasChildren: hasKids.has(r.code),
  }));
}

/** The branches under one code (or the top level), in code order, as URA lists them. */
export async function commodityChildren(prisma: PrismaClient, parentCode: string | null) {
  const rows = await prisma.efrisCommodity.findMany({
    where: parentCode ? { parentCode, enabled: true } : { parentCode: null, enabled: true },
    orderBy: { code: 'asc' }, take: 500,
  });
  return withChildFlags(prisma, rows);
}

/** Words people use for hiring out; URA's list says "rental" or "lease/leasing". */
const HIRE_WORDS = new Set(['hire', 'hiring', 'hired', 'rent', 'renting', 'rentals', 'letting']);
const HIRE_ALTERNATIVES = ['rental', 'leas'];
/** Hired things URA files under a broader word (chairs and tables are "furniture"). */
const BROADER: Record<string, string> = { chair: 'furniture', chairs: 'furniture', table: 'furniture', tables: 'furniture', sofa: 'furniture', sofas: 'furniture' };

/**
 * Search by code (its start) or by words in the name.
 *
 * Names where every word starts a word come first ("tent" shows tents before
 * stents). "Hire" also finds URA's "rental" and "leasing". When the caller says
 * which kind of code it wants (a hire service wants service codes), that kind
 * comes first. When nothing has every word, the closest last-level codes come
 * back instead of nothing, those with more of the words first. Each result
 * carries its path from the top.
 */
export async function searchCommodities(prisma: PrismaClient, query: string, limit = 40, prefer?: 'service' | 'goods') {
  const q = query.trim().slice(0, 80);
  if (!q) return [];
  const isCode = /^\d+$/.test(q);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  const groups = words.map(w => (HIRE_WORDS.has(w) ? HIRE_ALTERNATIVES : BROADER[w] ? [w, BROADER[w]] : [w]));
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startsWord = groups.map(g => g.map(w => new RegExp(`(^|[^a-z0-9])${esc(w)}`, 'i')));
  const hits = (name: string) => startsWord.filter(g => g.some(re => re.test(name))).length;
  // In the closest matches, the thing hired ("tent") counts for more than "hire".
  // The word as typed, whole ("tent", "tents"), beats it starting a longer word
  // ("tentorial"), which beats the broader word ("chair" → "furniture").
  const whole = groups.map(g => new RegExp(`(^|[^a-z0-9])${esc(g[0])}(s|es)?([^a-z0-9]|$)`, 'i'));
  const score = (name: string) => startsWord.reduce((n, g, i) => n + (
    groups[i] === HIRE_ALTERNATIVES ? (g.some(re => re.test(name)) ? 1 : 0)
      : whole[i].test(name) ? 4 : g[0].test(name) ? 3 : g.some(re => re.test(name)) ? 2 : 0
  ), 0);
  const kindRank = (r: any) => (prefer === 'service' ? (r.isService ? 0 : 1) : prefer === 'goods' ? (r.isService ? 1 : 0) : 0);
  const anyOf = (g: string[]) => ({ OR: g.map(w => ({ name: { contains: w } })) });

  let rows: any[];
  if (isCode) {
    rows = await prisma.efrisCommodity.findMany({ where: { code: { startsWith: q }, enabled: true }, orderBy: [{ level: 'asc' }, { code: 'asc' }], take: limit });
  } else {
    // The database matches inside words ("tent" finds "Content"), so fetch a
    // wider set and keep the names where each word starts a word.
    const wide = await prisma.efrisCommodity.findMany({ where: { AND: groups.map(anyOf), enabled: true }, orderBy: [{ level: 'asc' }, { code: 'asc' }], take: 400 });
    let found = wide.filter(r => hits(r.name) === groups.length);
    if (!found.length && groups.length > 1) {
      // Each word on its own, so a common one ("lease") can't crowd out the rest.
      const perWord = await Promise.all(groups.map(g => prisma.efrisCommodity.findMany({
        where: { ...anyOf(g), enabled: true, isLeaf: true }, orderBy: { code: 'asc' }, take: 400,
      })));
      const seen = new Set<string>();
      found = perWord.flat().filter(r => !seen.has(r.code) && seen.add(r.code) && hits(r.name) > 0);
    } else if (!found.length) {
      found = wide;
    }
    rows = found
      .map((r, i) => ({ r, i }))
      .sort((a, b) => score(b.r.name) - score(a.r.name) || kindRank(a.r) - kindRank(b.r) || a.i - b.i)
      .map(x => x.r)
      .slice(0, limit);
  }
  const nodes = await withChildFlags(prisma, rows);

  // The path for each result: walk up its parents (few levels, so a handful of lookups).
  const names = new Map<string, { name: string; parentCode: string | null }>();
  let need = new Set(rows.map(r => r.parentCode).filter((p): p is string => !!p));
  for (let depth = 0; depth < 8 && need.size; depth++) {
    const found = await prisma.efrisCommodity.findMany({ where: { code: { in: [...need] } }, select: { code: true, name: true, parentCode: true } });
    need = new Set();
    for (const f of found) {
      names.set(f.code, { name: f.name, parentCode: f.parentCode });
      if (f.parentCode && !names.has(f.parentCode)) need.add(f.parentCode);
    }
  }
  return nodes.map((n, i) => {
    const path: { code: string; name: string }[] = [];
    let p = rows[i].parentCode;
    for (let guard = 0; p && guard < 10; guard++) {
      const up = names.get(p);
      if (!up) break;
      path.unshift({ code: p, name: up.name });
      p = up.parentCode;
    }
    return { ...n, path };
  });
}
