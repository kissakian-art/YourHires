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

/**
 * Search by code (its start) or by words in the name. Higher levels come first, so a
 * search for "paper" shows "Paper Materials and Products" to open, as URA's page does;
 * each result carries its path from the top.
 */
export async function searchCommodities(prisma: PrismaClient, query: string, limit = 40) {
  const q = query.trim().slice(0, 80);
  if (!q) return [];
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  const where = /^\d+$/.test(q)
    ? { code: { startsWith: q }, enabled: true }
    : { AND: words.map(w => ({ name: { contains: w } })), enabled: true };
  // The database matches inside words ("tent" finds "Content"), so fetch a wider
  // set and put names where every word starts a word first: "tent" should show
  // tents before stents.
  const wide = await prisma.efrisCommodity.findMany({ where, orderBy: [{ level: 'asc' }, { code: 'asc' }], take: /^\d+$/.test(q) ? limit : 400 });
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const starts = words.map(w => new RegExp(`(^|[^a-z0-9])${esc(w)}`, 'i'));
  const wholeWords = (name: string) => starts.every(re => re.test(name));
  const rows = /^\d+$/.test(q) ? wide
    : [...wide.filter(r => wholeWords(r.name)), ...wide.filter(r => !wholeWords(r.name))].slice(0, limit);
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
