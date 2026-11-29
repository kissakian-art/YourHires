/**
 * The business reports: what is out, what earns, what is booked, what came in
 * and who owes. Each returns plain tables (columns, rows, totals) so one screen
 * can show, print and export any of them.
 */
import type { Express, Request, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { collectibleBalance, OPEN_INVOICE_STATUSES } from './invoice-service';
import { agingBucket, dayOf, daysBetween, endOfDay, isDay, moneyColumn, outstandingQty, startOfDay } from './business-rules';
import type { Action } from './permissions';

export type ColumnType = 'text' | 'money' | 'number' | 'date';
export interface Column { key: string; label: string; type?: ColumnType }
export interface Table { title?: string; columns: Column[]; rows: Record<string, any>[]; totals?: Record<string, number>; empty?: string }
export interface Report { summary: { label: string; value: number; type?: ColumnType }[]; tables: Table[]; note?: string }

interface Deps {
  prisma: PrismaClient;
  getCompanyId: (req: any) => number;
  requirePermission: (req: any, res: any, moduleKey: string, action: Action) => Promise<boolean>;
}

/** The period asked for, as calendar days on the business's clock. */
interface Period {
  from: string;
  to: string;
  today: string;
  has: (d: Date | string | null | undefined) => boolean;
}

function periodOf(req: Request): Period {
  const from = isDay(req.query.from) ? String(req.query.from) : '';
  const to = isDay(req.query.to) ? String(req.query.to) : '';
  return {
    from, to,
    today: dayOf(new Date()),
    has: d => {
      if (!from && !to) return true;
      const x = dayOf(d);
      return !!x && (!from || x >= from) && (!to || x <= to);
    },
  };
}

/** The period as a database filter, so a short period doesn't read years of history. */
const within = (p: Period) => (p.from || p.to ? { ...(p.from ? { gte: startOfDay(p.from) } : {}), ...(p.to ? { lte: endOfDay(p.to) } : {}) } : undefined);

const round = (n: number) => Math.round(n * 100) / 100;
const sum = <T,>(list: T[], value: (x: T) => number) => round(list.reduce((n, x) => n + value(x), 0));
/** Totals for the named columns of a table. */
const totalsOf = (rows: Record<string, any>[], keys: string[]) => Object.fromEntries(keys.map(k => [k, sum(rows, r => Number(r[k]) || 0)]));
const phoneOf = (c?: { phone?: string | null; contactInfo?: string | null } | null) => c?.phone || c?.contactInfo || '';

// ── Equipment out and overdue (as of now) ──────────────────────────────────
async function equipmentOut(prisma: PrismaClient, companyId: number, p: Period): Promise<Report> {
  const orders = await prisma.rentalOrder.findMany({
    where: { companyId, status: { notIn: ['Returned', 'Cancelled'] } },
    include: { customer: true, lineItems: { include: { item: true, asset: true } } },
  });
  const rows: Record<string, any>[] = [];
  for (const o of orders) {
    const due = dayOf(o.expectedReturnDate);
    const late = Math.max(0, daysBetween(due, p.today));
    for (const l of o.lineItems) {
      const out = outstandingQty(l);
      if (out <= 0) continue;
      rows.push({
        order: o.companyOrderNumber,
        customer: o.customerName,
        phone: phoneOf(o.customer),
        site: o.siteAddress || '',
        item: l.asset ? `${l.asset.name} (${l.asset.serialNumber})` : l.item?.name || 'Removed from catalogue',
        qty: out,
        since: dayOf(o.checkoutDate),
        due,
        late,
      });
    }
  }
  rows.sort((a, b) => b.late - a.late || a.due.localeCompare(b.due));
  const overdue = rows.filter(r => r.late > 0);
  return {
    summary: [
      { label: 'Units out', value: sum(rows, r => r.qty), type: 'number' },
      { label: 'Units overdue', value: sum(overdue, r => r.qty), type: 'number' },
      { label: 'Orders overdue', value: new Set(overdue.map(r => r.order)).size, type: 'number' },
    ],
    tables: [{
      columns: [
        { key: 'customer', label: 'Customer' }, { key: 'phone', label: 'Phone' }, { key: 'item', label: 'Equipment' },
        { key: 'qty', label: 'Qty', type: 'number' }, { key: 'site', label: 'Site' }, { key: 'order', label: 'Order' },
        { key: 'since', label: 'Out since', type: 'date' }, { key: 'due', label: 'Due back', type: 'date' }, { key: 'late', label: 'Days late', type: 'number' },
      ],
      rows,
      totals: totalsOf(rows, ['qty']),
      empty: 'Nothing is out at the moment.',
    }],
    note: 'As of today. The most overdue come first.',
  };
}

// ── Earnings by item and asset ─────────────────────────────────────────────

/**
 * The day each hire line stopped being out: when the return that accounted for
 * its last unit was recorded. Lines not fully accounted for by returns are absent.
 */
function lineBackDays(
  events: { lines: unknown; createdAt: Date }[],
  rented: Map<number, number>,
): Map<number, string> {
  const counted = new Map<number, number>();
  const back = new Map<number, string>();
  for (const e of [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    for (const l of (Array.isArray(e.lines) ? e.lines : []) as any[]) {
      const id = Number(l.lineItemId);
      const total = (counted.get(id) || 0) + (Number(l.returnedQty) || 0) + (Number(l.damagedQty) || 0) + (Number(l.lostQty) || 0);
      counted.set(id, total);
      if (!back.has(id) && rented.has(id) && total >= rented.get(id)!) back.set(id, dayOf(e.createdAt));
    }
  }
  return back;
}

async function earnings(prisma: PrismaClient, companyId: number, p: Period): Promise<Report> {
  const [items, assets, invoices, credits, outings, returns] = await Promise.all([
    prisma.item.findMany({ where: { companyId } }),
    prisma.serializedAsset.findMany({ where: { companyId } }),
    prisma.invoice.findMany({ where: { companyId, issueDate: within(p) }, include: { lineItems: true } }),
    prisma.creditNote.findMany({ where: { companyId, createdAt: within(p) }, include: { lineItems: true } }),
    prisma.rentalLineItem.findMany({
      where: { order: { companyId } },
      select: { id: true, orderId: true, itemType: true, itemId: true, assetId: true, rentedQty: true, returnedQty: true, damagedQty: true, lostQty: true, order: { select: { checkoutDate: true, actualReturnDate: true } } },
    }),
    prisma.returnEvent.findMany({ where: { companyId }, select: { lines: true, createdAt: true } }),
  ]);
  const backDays = lineBackDays(returns, new Map(outings.map(o => [o.id, o.rentedQty])));
  type Tally = { name: string; kind: string; category: string; hires: Set<number>; outs: Set<number>; unitDays: number; earned: number; last: string };
  const tallies = new Map<string, Tally>();
  const entry = (key: string, name: string, kind: string, category: string) =>
    tallies.get(key) || tallies.set(key, { name, kind, category, hires: new Set(), outs: new Set(), unitDays: 0, earned: 0, last: '' }).get(key)!;
  for (const i of items) entry(`item:${i.id}`, i.name, 'Item', i.category);
  for (const a of assets) entry(`asset:${a.id}`, `${a.name} (${a.serialNumber})`, 'Asset', a.assetType);
  const keyOf = (l: { itemType: string; itemId: number | null; assetId: number | null }) =>
    l.itemType === 'item' ? `item:${l.itemId ?? 'gone'}` : l.itemType === 'asset' ? `asset:${l.assetId ?? 'gone'}` : null;
  const gone = (key: string) => entry(key, 'Equipment since removed', key.startsWith('asset') ? 'Asset' : 'Item', '');

  let unlinked = 0;
  for (const inv of invoices) {
    if (!p.has(inv.issueDate || inv.createdAt)) continue;
    // Hire invoices raised before line items were kept can't be split by equipment.
    if (!inv.lineItems.length && inv.invoiceType === 'RENTAL') unlinked += Number(inv.amount) - Number(inv.taxTotal);
    for (const l of inv.lineItems) {
      const key = keyOf(l);
      if (!key) continue;
      const t = tallies.get(key) || gone(key);
      t.hires.add(inv.id);
      t.unitDays += Number(l.quantity) * Math.max(1, l.rentalDays);
      t.earned += Number(l.lineNet);
    }
  }
  for (const note of credits) {
    // A note URA refused or that was withdrawn takes nothing back.
    if (note.efrisStatus === 'VOIDED' || note.efrisStatus === 'REJECTED' || !p.has(note.createdAt)) continue;
    for (const l of note.lineItems) {
      const key = keyOf(l);
      if (key) (tallies.get(key) || gone(key)).earned -= Number(l.lineNet);
    }
  }
  for (const o of outings) {
    const t = tallies.get(o.assetId ? `asset:${o.assetId}` : `item:${o.itemId}`);
    if (!t || o.itemType === 'consumable') continue;
    const when = dayOf(o.order.checkoutDate);
    if (when > t.last) t.last = when;
    // Out during the period: it left before the period ended and wasn't back before it began.
    // Each line ends on its own return. Orders settled before returns were kept
    // line by line have only the order's closing date.
    const back = outstandingQty(o) > 0 ? '' : backDays.get(o.id) ?? dayOf(o.order.actualReturnDate);
    if ((!p.to || when <= p.to) && (!p.from || !back || back >= p.from)) t.outs.add(o.orderId);
  }

  const rows = [...tallies.values()]
    .map(t => ({ name: t.name, kind: t.kind, category: t.category, outs: t.outs.size, hires: t.hires.size, unitDays: round(t.unitDays), earned: round(t.earned), last: t.last }))
    .sort((a, b) => b.earned - a.earned || b.hires - a.hires || a.name.localeCompare(b.name));
  return {
    summary: [
      { label: 'Earned from equipment', value: sum(rows, r => r.earned), type: 'money' },
      { label: 'Earning', value: rows.filter(r => r.earned > 0).length, type: 'number' },
      { label: 'Idle (never out in this period)', value: rows.filter(r => r.outs === 0).length, type: 'number' },
      ...(unlinked ? [{ label: 'Hire income not tied to equipment', value: round(unlinked), type: 'money' as const }] : []),
    ],
    tables: [{
      columns: [
        { key: 'name', label: 'Equipment' }, { key: 'kind', label: 'Kind' }, { key: 'category', label: 'Category' },
        { key: 'outs', label: 'Times out', type: 'number' }, { key: 'hires', label: 'Times invoiced', type: 'number' }, { key: 'unitDays', label: 'Unit-days', type: 'number' },
        { key: 'earned', label: 'Earned', type: 'money' }, { key: 'last', label: 'Last went out (ever)', type: 'date' },
      ],
      rows,
      totals: totalsOf(rows, ['unitDays', 'earned']),
      empty: 'No items or assets yet.',
    }],
    note: 'Earned is what was invoiced in the period, before tax and less credit notes, whether or not it has been paid. Times out counts hire orders that had it out at any point in the period; your own events are not counted.',
  };
}

// ── Bookings ───────────────────────────────────────────────────────────────
async function bookings(prisma: PrismaClient, companyId: number, p: Period): Promise<Report> {
  const range = within(p);
  const all = await prisma.booking.findMany({
    where: { companyId, ...(range ? { OR: [{ scheduledPickupDate: range }, { scheduledPickupDate: null, bookingDate: range }] } : {}) },
    include: { customer: true },
  });
  const words: Record<string, string> = { pending: 'Pending', confirmed: 'Confirmed', converted: 'Dispatched', cancelled: 'Cancelled', expired: 'Expired' };
  const inPeriod = all.filter(b => p.has(b.scheduledPickupDate || b.bookingDate));
  const waiting = (status: string) => status === 'pending' || status === 'confirmed';
  const rows = inPeriod
    .map(b => {
      const pickup = dayOf(b.scheduledPickupDate);
      const cancelled = b.status === 'cancelled';
      return {
        number: b.bookingNumber,
        customer: b.customerName,
        phone: phoneOf(b.customer) || b.contactInfo || '',
        pickup,
        back: dayOf(b.scheduledReturnDate),
        status: waiting(b.status) && pickup && pickup < p.today ? `${words[b.status]} (pickup passed)` : words[b.status] || b.status,
        total: Number(b.estimatedTotalCost),
        deposit: b.depositPaid ? Number(b.depositAmount) : 0,
        kept: cancelled ? Number(b.cancellationKept) : 0,
        refunded: cancelled ? Number(b.cancellationRefund) : 0,
        reason: b.cancellationReason || '',
      };
    })
    .sort((a, b) => a.pickup.localeCompare(b.pickup));
  const count = (test: (b: (typeof inPeriod)[number]) => boolean) => inPeriod.filter(test).length;
  return {
    summary: [
      { label: 'Coming up', value: count(b => waiting(b.status) && dayOf(b.scheduledPickupDate) >= p.today), type: 'number' },
      { label: 'Pickup passed, not dispatched', value: count(b => waiting(b.status) && !!b.scheduledPickupDate && dayOf(b.scheduledPickupDate) < p.today), type: 'number' },
      { label: 'Cancelled', value: count(b => b.status === 'cancelled'), type: 'number' },
      { label: 'Kept on cancellations', value: sum(rows, r => r.kept), type: 'money' },
      { label: 'Refunded', value: sum(rows, r => r.refunded), type: 'money' },
    ],
    tables: [{
      columns: [
        { key: 'pickup', label: 'Pickup', type: 'date' }, { key: 'back', label: 'Return', type: 'date' }, { key: 'number', label: 'Booking' },
        { key: 'customer', label: 'Customer' }, { key: 'phone', label: 'Phone' }, { key: 'status', label: 'Status' },
        { key: 'total', label: 'Value', type: 'money' }, { key: 'deposit', label: 'Deposit paid', type: 'money' },
        { key: 'kept', label: 'Kept', type: 'money' }, { key: 'refunded', label: 'Refunded', type: 'money' }, { key: 'reason', label: 'Cancellation reason' },
      ],
      rows,
      totals: totalsOf(rows.filter(r => r.status !== 'Cancelled'), ['total']),
      empty: 'No bookings with a pickup in this period.',
    }],
    note: 'The period is by pickup date. The value total leaves out cancelled bookings.',
  };
}

// ── Money received ─────────────────────────────────────────────────────────
const SOURCES: Record<string, string> = {
  booking_deposit: 'Booking deposit', deposit_refund: 'Deposit refunded', invoice_payment: 'Invoice payment',
  function_fee: 'Event fee', manual: 'Recorded by hand', rental_order: 'Rental', late_fee: 'Late fee', damage_fee: 'Damage fee',
};

async function moneyReceived(prisma: PrismaClient, companyId: number, p: Period): Promise<Report> {
  const records = await prisma.income.findMany({ where: { companyId, paymentDate: within(p) }, orderBy: { paymentDate: 'asc' } });
  const days = new Map<string, { date: string; cash: number; mobile: number; bank: number; other: number; total: number }>();
  const receipts = records.map(r => {
    const date = dayOf(r.paymentDate);
    const amount = Number(r.amount);
    const row = days.get(date) || days.set(date, { date, cash: 0, mobile: 0, bank: 0, other: 0, total: 0 }).get(date)!;
    const column = moneyColumn(r.paymentMethod);
    row[column] = round(row[column] + amount);
    row.total = round(row.total + amount);
    return {
      date,
      what: SOURCES[r.incomeSource] || r.incomeSource,
      description: r.description,
      reference: r.referenceNumber || '',
      method: r.paymentMethod.replace(/_/g, ' '),
      amount,
    };
  });
  const daily = [...days.values()];
  const refunds = sum(records.filter(r => Number(r.amount) < 0), r => -Number(r.amount));
  return {
    summary: [
      { label: 'Net received', value: sum(daily, d => d.total), type: 'money' },
      { label: 'Cash', value: sum(daily, d => d.cash), type: 'money' },
      { label: 'Mobile money', value: sum(daily, d => d.mobile), type: 'money' },
      { label: 'Bank', value: sum(daily, d => d.bank), type: 'money' },
      ...(daily.some(d => d.other) ? [{ label: 'Other methods', value: sum(daily, d => d.other), type: 'money' as const }] : []),
      ...(refunds ? [{ label: 'Refunds already taken off', value: refunds, type: 'money' as const }] : []),
    ],
    tables: [
      {
        title: 'Day by day',
        columns: [
          { key: 'date', label: 'Date', type: 'date' }, { key: 'cash', label: 'Cash', type: 'money' },
          { key: 'mobile', label: 'Mobile money', type: 'money' }, { key: 'bank', label: 'Bank', type: 'money' }, { key: 'other', label: 'Other', type: 'money' }, { key: 'total', label: 'Total', type: 'money' },
        ],
        rows: daily,
        totals: totalsOf(daily, ['cash', 'mobile', 'bank', 'other', 'total']),
        empty: 'No money recorded in this period.',
      },
      {
        title: 'Each entry',
        columns: [
          { key: 'date', label: 'Date', type: 'date' }, { key: 'what', label: 'For' }, { key: 'description', label: 'Details' },
          { key: 'reference', label: 'Reference' }, { key: 'method', label: 'Paid by' }, { key: 'amount', label: 'Amount', type: 'money' },
        ],
        rows: receipts,
        totals: totalsOf(receipts, ['amount']),
        empty: 'No money recorded in this period.',
      },
    ],
    note: 'Other is money whose method is not cash, mobile money or bank. Deposits taken before the app asked how they were paid are counted as cash.',
  };
}

// ── Customer balances (as of now) ──────────────────────────────────────────
async function balances(prisma: PrismaClient, companyId: number, p: Period): Promise<Report> {
  const invoices = await prisma.invoice.findMany({ where: { companyId, status: { in: OPEN_INVOICE_STATUSES } }, include: { customer: true } });
  type Row = { customer: string; phone: string; invoices: number; current: number; d30: number; d60: number; d90: number; older: number; total: number; oldest: string };
  const map = new Map<string, Row>();
  for (const inv of invoices) {
    const owed = collectibleBalance(inv);
    if (owed <= 0) continue;
    const key = inv.customerId ? `id:${inv.customerId}` : `name:${inv.customerName.trim().toLowerCase()}`;
    const row = map.get(key) || map.set(key, { customer: inv.customer?.name || inv.customerName, phone: phoneOf(inv.customer), invoices: 0, current: 0, d30: 0, d60: 0, d90: 0, older: 0, total: 0, oldest: '' }).get(key)!;
    const due = dayOf(inv.dueDate);
    const bucket = agingBucket(inv.dueDate, p.today);
    row[bucket] = round(row[bucket] + owed);
    row.total = round(row.total + owed);
    row.invoices += 1;
    if (!row.oldest || due < row.oldest) row.oldest = due;
  }
  const rows = [...map.values()].sort((a, b) => b.total - a.total);
  const total = sum(rows, r => r.total);
  return {
    summary: [
      { label: 'Owed to you', value: total, type: 'money' },
      { label: 'Of which overdue', value: round(total - sum(rows, r => r.current)), type: 'money' },
      { label: 'Customers owing', value: rows.length, type: 'number' },
    ],
    tables: [{
      columns: [
        { key: 'customer', label: 'Customer' }, { key: 'phone', label: 'Phone' }, { key: 'invoices', label: 'Invoices', type: 'number' },
        { key: 'current', label: 'Not yet due', type: 'money' }, { key: 'd30', label: '1–30 days', type: 'money' }, { key: 'd60', label: '31–60', type: 'money' },
        { key: 'd90', label: '61–90', type: 'money' }, { key: 'older', label: 'Over 90', type: 'money' }, { key: 'total', label: 'Total', type: 'money' },
        { key: 'oldest', label: 'Oldest due', type: 'date' },
      ],
      rows,
      totals: totalsOf(rows, ['current', 'd30', 'd60', 'd90', 'older', 'total']),
      empty: 'Nobody owes you anything.',
    }],
    note: 'As of today, from unpaid invoices. Deposits held for bookings not yet invoiced are not taken off.',
  };
}

const REPORTS: Record<string, { permission: [string, Action]; build: (prisma: PrismaClient, companyId: number, p: Period) => Promise<Report> }> = {
  'equipment-out': { permission: ['dispatches', 'view'], build: equipmentOut },
  earnings: { permission: ['revenue', 'view'], build: earnings },
  bookings: { permission: ['bookings', 'view'], build: bookings },
  'money-received': { permission: ['revenue', 'view'], build: moneyReceived },
  balances: { permission: ['ledgers', 'view'], build: balances },
};

export function mountReports(app: Express, deps: Deps) {
  app.get('/api/reports/business/:key', async (req: Request, res: Response) => {
    const report = Object.prototype.hasOwnProperty.call(REPORTS, req.params.key) ? REPORTS[req.params.key] : null;
    if (!report) return res.status(404).json({ error: 'There is no such report.' });
    if (!(await deps.requirePermission(req, res, report.permission[0], report.permission[1]))) return;
    try {
      res.json(await report.build(deps.prisma, deps.getCompanyId(req), periodOf(req)));
    } catch (err: any) {
      console.error('[Report]', req.params.key, err?.message);
      res.status(500).json({ error: 'Could not build the report.' });
    }
  });
}
