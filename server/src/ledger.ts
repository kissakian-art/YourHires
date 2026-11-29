/**
 * The double-entry books.
 *
 * Every money event in YourHires becomes a balanced journal entry. Entries are
 * DERIVED from their source records (an invoice, a payment, an expense...) by
 * `syncLedger`, which recomputes what each record should post, writes what is
 * new or changed, and removes what no longer exists. Deriving instead of
 * hooking each of the dozens of places money moves means the books cannot
 * drift from the records: a missed hook would silently leave a hole, a rerun
 * here fills it. Manual journals (MANUAL / OPENING) are never touched by sync.
 *
 * Posting rules (accrual basis):
 *  - Invoice:          Dr Receivables          / Cr income (by line) + VAT payable
 *                      Dr Cost of sales        / Cr Stock (consumables sold, at cost)
 *  - Payment received: Dr Cash/Bank/MoMo       / Cr Receivables
 *  - Deposit received: Dr Cash                 / Cr Customer deposits (liability)
 *  - Deposit applied:  Dr Customer deposits    / Cr Receivables
 *  - Credit note:      Dr income + VAT payable / Cr Receivables
 *  - Expense:          Dr expense (+ VAT recoverable) / Cr where it was paid from, or Payables
 *  - Expense voided:   the reverse, dated when it was voided
 *  - PO received:      Dr Stock / Equipment    / Cr Payables (before the books began: Cr Cash)
 *  - Bill payment:     Dr Payables             / Cr where it was paid from
 *  - Payroll paid:     Dr Salaries & wages     / Cr where it was paid from
 *  - Event costs:      Dr Event costs          / Cr Cash
 *  - Event fee / other income: Dr Cash         / Cr Event income / Other income
 *  - Stock: opening    Dr Stock / Cr Opening balances; restock Dr Stock / Cr Cash;
 *           used       Dr Stock used / Cr Stock; returned from an event, the reverse
 *  - Petty cash:       issued Dr Petty cash / Cr source; change back Dr into / Cr Petty cash
 */
import crypto from 'crypto';
import type { PrismaClient, Prisma } from '@prisma/client';

type Db = PrismaClient;
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v: unknown) => Number(v) || 0;

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';

/** The accounts YourHires posts to by itself, created for every business. */
export const SYSTEM_ACCOUNTS: { key: string; code: string; name: string; type: AccountType; description: string }[] = [
  { key: 'CASH', code: '1000', name: 'Cash on hand', type: 'ASSET', description: 'Cash received and paid out.' },
  { key: 'BANK', code: '1010', name: 'Bank', type: 'ASSET', description: 'Bank transfers, cheques and cards.' },
  { key: 'MOBILE_MONEY', code: '1020', name: 'Mobile money', type: 'ASSET', description: 'MTN / Airtel mobile money.' },
  { key: 'PETTY_CASH', code: '1030', name: 'Petty cash', type: 'ASSET', description: 'Cash handed out to staff to spend.' },
  { key: 'AR', code: '1100', name: 'Accounts receivable', type: 'ASSET', description: 'What customers owe on invoices.' },
  { key: 'INVENTORY', code: '1200', name: 'Consumables stock', type: 'ASSET', description: 'Consumables on hand, at cost.' },
  { key: 'VAT_INPUT', code: '1300', name: 'VAT recoverable', type: 'ASSET', description: 'VAT paid on purchases that can be claimed back.' },
  { key: 'EQUIPMENT', code: '1500', name: 'Rental equipment', type: 'ASSET', description: 'Hire items and assets bought.' },
  { key: 'AP', code: '2000', name: 'Accounts payable', type: 'LIABILITY', description: 'What is owed to suppliers.' },
  { key: 'DEPOSITS', code: '2100', name: 'Customer deposits', type: 'LIABILITY', description: 'Deposits held until the hire is invoiced.' },
  { key: 'VAT_OUTPUT', code: '2200', name: 'VAT payable', type: 'LIABILITY', description: 'VAT charged on invoices, owed to URA.' },
  { key: 'OPENING', code: '3000', name: 'Opening balances & owner equity', type: 'EQUITY', description: 'Money put in by the owner, and balances the books started with.' },
  { key: 'RENTAL_INCOME', code: '4000', name: 'Rental income', type: 'INCOME', description: 'Hire of items and assets.' },
  { key: 'SALES_INCOME', code: '4100', name: 'Sales of consumables', type: 'INCOME', description: 'Consumables sold to customers.' },
  { key: 'FEE_INCOME', code: '4200', name: 'Late, damage & other fees', type: 'INCOME', description: 'Penalties and charges.' },
  { key: 'EVENT_INCOME', code: '4300', name: 'Event income', type: 'INCOME', description: 'Fees received for events/functions.' },
  { key: 'OTHER_INCOME', code: '4900', name: 'Other income', type: 'INCOME', description: 'Income recorded by hand.' },
  { key: 'COGS', code: '5000', name: 'Cost of consumables sold', type: 'EXPENSE', description: 'What sold consumables cost.' },
  { key: 'STOCK_USED', code: '5100', name: 'Consumables used', type: 'EXPENSE', description: 'Consumables used up without being sold.' },
  { key: 'WAGES', code: '6000', name: 'Salaries & wages', type: 'EXPENSE', description: 'Payroll paid.' },
  { key: 'EVENT_COSTS', code: '6100', name: 'Event costs', type: 'EXPENSE', description: 'Costs recorded against events.' },
  { key: 'GENERAL_EXPENSE', code: '6900', name: 'General expenses', type: 'EXPENSE', description: 'Expenses without a more specific account.' },
];

/** Expense categories a new business starts with, and the account each posts to. */
const DEFAULT_CATEGORIES: { name: string; code: string; account: string }[] = [
  { name: 'Fuel & transport', code: '6200', account: 'Fuel & transport' },
  { name: 'Repairs & maintenance', code: '6300', account: 'Repairs & maintenance' },
  { name: 'Rent & utilities', code: '6400', account: 'Rent & utilities' },
  { name: 'Office & admin', code: '6500', account: 'Office & admin' },
  { name: 'Marketing', code: '6600', account: 'Marketing' },
  { name: 'Bank & mobile money charges', code: '6700', account: 'Bank & mobile money charges' },
  { name: 'Staff welfare', code: '6800', account: 'Staff welfare' },
  { name: 'General', code: '6900', account: '' }, // the GENERAL_EXPENSE system account
  { name: 'Equipment purchase', code: '1500', account: '' }, // the EQUIPMENT system account (an asset)
];

export type AccountMap = Map<string, { id: number; name: string; type: string }>;

/**
 * Creates the chart of accounts and starter categories for a business the first
 * time, and brings older expenses into the new shape (number, category, date).
 * Returns the system accounts by key. Safe to call repeatedly.
 */
export async function ensureBooks(prisma: Db, companyId: number): Promise<AccountMap> {
  const existing = await prisma.ledgerAccount.findMany({ where: { companyId } });
  const byKey = new Map(existing.filter(a => a.systemKey).map(a => [a.systemKey!, a]));
  const codes = new Set(existing.map(a => a.code));
  for (const sa of SYSTEM_ACCOUNTS) {
    if (byKey.has(sa.key)) continue;
    let code = sa.code;
    while (codes.has(code)) code = String(Number(code) + 1); // a business already used it
    const a = await prisma.ledgerAccount.create({ data: { companyId, code, name: sa.name, type: sa.type, systemKey: sa.key, description: sa.description } });
    byKey.set(sa.key, a); codes.add(code);
  }

  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { ledgerStartedAt: true } });
  if (!company?.ledgerStartedAt) {
    await prisma.company.update({ where: { id: companyId }, data: { ledgerStartedAt: new Date() } });
  }

  // Starter categories, once.
  if ((await prisma.expenseCategory.count({ where: { companyId } })) === 0) {
    for (const dc of DEFAULT_CATEGORIES) {
      let accountId: number;
      if (!dc.account) accountId = (dc.name === 'General' ? byKey.get('GENERAL_EXPENSE') : byKey.get('EQUIPMENT'))!.id;
      else {
        const found = await prisma.ledgerAccount.findFirst({ where: { companyId, name: dc.account } });
        if (found) accountId = found.id;
        else {
          let code = dc.code;
          while (codes.has(code)) code = String(Number(code) + 1);
          accountId = (await prisma.ledgerAccount.create({ data: { companyId, code, name: dc.account, type: 'EXPENSE' } })).id;
          codes.add(code);
        }
      }
      await prisma.expenseCategory.create({ data: { companyId, name: dc.name, accountId } }).catch(() => {});
    }
  }

  await upgradeLegacyExpenses(prisma, companyId, byKey);

  const map: AccountMap = new Map();
  for (const [k, a] of byKey) map.set(k, { id: a.id, name: a.name, type: a.type });
  return map;
}

/** Expenses recorded before the books existed: give them a number, category, date and source. */
async function upgradeLegacyExpenses(prisma: Db, companyId: number, byKey: Map<string, any>) {
  const legacy = await prisma.expense.findMany({ where: { companyId, OR: [{ number: null }, { categoryId: null }, { spentAt: null }, { paidFrom: null }] }, orderBy: { id: 'asc' } });
  if (!legacy.length) return;
  const cats = await prisma.expenseCategory.findMany({ where: { companyId } });
  const findCat = async (name: string) => {
    const clean = (name || 'General').trim() || 'General';
    let c = cats.find(x => x.name.toLowerCase() === clean.toLowerCase());
    if (!c) {
      // An old free-text category becomes a real one, posting to General expenses.
      c = await prisma.expenseCategory.create({ data: { companyId, name: clean.slice(0, 80), accountId: byKey.get('GENERAL_EXPENSE').id } });
      cats.push(c);
    }
    return c;
  };
  let n = await nextNumber(prisma, companyId, 'expense');
  for (const e of legacy) {
    const cat = e.categoryId ? null : await findCat(e.expenseCategory);
    const when = e.spentAt || parseDate(e.expenseDate) || e.createdAt;
    await prisma.expense.update({
      where: { id: e.id },
      data: {
        ...(e.number ? {} : { number: `EXP-${String(n++).padStart(5, '0')}` }),
        ...(cat ? { categoryId: cat.id } : {}),
        ...(e.spentAt ? {} : { spentAt: when }),
        // 'internal' rows were the app's own note of stock used, not money paid.
        ...(e.paidFrom ? {} : { paidFrom: e.paymentMethod === 'internal' ? 'INTERNAL' : methodToSource(e.paymentMethod) }),
        ...(e.description || !e.notes ? {} : { description: e.notes.slice(0, 255) }),
      },
    });
  }
}

/** The next sequence number for EXP-, BILL- or PC- documents. */
export async function nextNumber(prisma: Db, companyId: number, kind: 'expense' | 'bill' | 'petty'): Promise<number> {
  const [prefix, rows] = kind === 'expense'
    ? ['EXP-', await prisma.expense.findMany({ where: { companyId, number: { not: null } }, select: { number: true } })]
    : kind === 'bill'
      ? ['BILL-', await prisma.supplierBill.findMany({ where: { companyId }, select: { number: true } })]
      : ['PC-', await prisma.pettyCashRequest.findMany({ where: { companyId }, select: { number: true } })];
  let max = 0;
  for (const r of rows as { number: string | null }[]) {
    const v = parseInt(String(r.number || '').replace(prefix, ''));
    if (v > max) max = v;
  }
  return max + 1;
}

export function parseDate(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? null : d;
}

/** How money was paid, as one of the money accounts. */
export function methodToSource(method: string | null | undefined): 'CASH' | 'BANK' | 'MOBILE_MONEY' | 'PETTY_CASH' {
  const m = String(method || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (/mobile|momo|airtel|mtn/.test(m)) return 'MOBILE_MONEY';
  if (/bank|transfer|cheque|check|card|stripe|eft|rtgs/.test(m)) return 'BANK';
  if (/petty/.test(m)) return 'PETTY_CASH';
  return 'CASH';
}
export const MONEY_SOURCES = ['CASH', 'BANK', 'MOBILE_MONEY', 'PETTY_CASH'] as const;

// ── Money in whole cents ────────────────────────────────────────────────────
// Balancing is checked in integer cents. Floating point let 2.01 − 2.00 pass a
// 0.01 tolerance; integers cannot be off by a fraction.
export const toCents = (v: unknown) => Math.round((Number(v) || 0) * 100);
export const fromCents = (c: number) => c / 100;

// ── Snapshots ───────────────────────────────────────────────────────────────
// A movement is valued when it happens. Each is frozen on its record the first
// time the books see it (within seconds of it happening), so a later cost or
// package-size change can never re-price history.

/** Freezes every not-yet-valued movement now (run as each change finishes). */
export async function freezeSnapshots(prisma: Db, companyId: number) {
  await freezeInvoiceLineCosts(prisma, companyId);
  await freezeStockLogCosts(prisma, companyId);
}

async function freezeInvoiceLineCosts(prisma: Db, companyId: number) {
  const lines = await prisma.invoiceLineItem.findMany({
    where: { invoice: { companyId }, itemType: 'consumable', consumableId: { not: null }, costSnapshot: null },
    select: { id: true, consumableId: true, quantity: true, unitOfMeasureId: true },
  });
  if (!lines.length) return;
  const cons = new Map((await prisma.consumable.findMany({ where: { id: { in: [...new Set(lines.map(l => l.consumableId!))] } }, select: { id: true, costPrice: true, packageUnitId: true, unitRatio: true } })).map(c => [c.id, c]));
  for (const l of lines) {
    const c = cons.get(l.consumableId!);
    if (!c) continue;
    const base = l.unitOfMeasureId && c.packageUnitId && l.unitOfMeasureId === c.packageUnitId ? num(l.quantity) * (c.unitRatio || 1) : num(l.quantity);
    await prisma.invoiceLineItem.update({ where: { id: l.id }, data: { costSnapshot: round2(base * num(c.costPrice)) } });
  }
}

async function freezeStockLogCosts(prisma: Db, companyId: number) {
  const logs = await prisma.consumableLog.findMany({ where: { consumable: { companyId }, unitCost: null }, select: { id: true, consumable: { select: { costPrice: true } } } });
  for (const l of logs) await prisma.consumableLog.update({ where: { id: l.id }, data: { unitCost: num(l.consumable.costPrice) } });
}

// ── Supplier bills for received purchase orders ─────────────────────────────

/**
 * The bill for a purchase order received since the books began (once). Called
 * inside the receipt's own transaction, and again by every sync, so a receipt
 * whose bill could not be written is billed on the next pass.
 */
export async function billForReceivedPurchaseOrder(db: Db, companyId: number, poId: number, by: string) {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { ledgerStartedAt: true } });
  const po = await db.purchaseOrder.findFirst({ where: { id: poId, companyId }, include: { lineItems: true } });
  if (!po || po.status !== 'Received') return null;
  const received = poReceivedAt(po);
  // Received before the books began: part of the opening position, not a bill.
  if (company?.ledgerStartedAt && received < company.ledgerStartedAt) return null;
  const exists = await db.supplierBill.findFirst({ where: { companyId, source: 'PURCHASE_ORDER', sourceId: po.id } });
  if (exists) return exists;
  const totalC = po.lineItems.reduce((s, l) => s + (toCents(l.totalCost) || toCents(num(l.unitCost) * l.quantity)), 0);
  if (!totalC) return null;
  const n = await nextNumber(db, companyId, 'bill');
  return db.supplierBill.create({
    data: {
      companyId, supplierId: po.supplierId, number: `BILL-${String(n).padStart(5, '0')}`, source: 'PURCHASE_ORDER', sourceId: po.id,
      supplierRef: po.poNumber, description: `Purchase order ${po.poNumber}`, billDate: received,
      total: fromCents(totalC), createdBy: by,
    },
  });
}

const poReceivedAt = (po: { receivedAt: Date | null; deliveryDate: string | null; orderDate: string; createdAt: Date }) =>
  po.receivedAt || parseDate(po.deliveryDate) || parseDate(po.orderDate) || po.createdAt;

// ── Drafting entries from source records ────────────────────────────────────

interface DraftLine { key?: string; accountId?: number; debit: number; credit: number; memo?: string }
interface Draft {
  sourceKey: string; sourceType: string; sourceId: number | null; date: Date; memo: string; reference?: string | null; lines: DraftLine[];
  /** Dated "when noticed" (a withdrawal with no timestamp): the date is not part of its identity. */
  floatingDate?: boolean;
}

/** How an invoice's money was settled, as the books see it. Shared with the AR reconciliation. */
export function invoiceSettlement(inv: {
  invoiceType: string; amount: unknown; amountPaid: unknown; paymentDate: Date | null;
  payments: { amount: unknown }[]; rentalOrder: { totalAmountPaid: unknown } | null;
}) {
  const recordedC = inv.payments.reduce((s, p) => s + toCents(p.amount), 0);
  const outsideC = Math.max(0, toCents(inv.amountPaid) - recordedC);
  // A deposit can only have been applied to a hire invoice with a deposit on its order.
  const depositC = inv.invoiceType === 'RENTAL' ? Math.min(toCents(inv.rentalOrder?.totalAmountPaid), outsideC) : 0;
  const restC = outsideC - depositC;
  // Money recorded on the invoice itself (before payment rows existed) is real
  // evidence of a receipt only when it is the only kind there is.
  const legacyCashC = !inv.payments.length && inv.paymentDate ? restC : 0;
  return { depositC, legacyCashC, unexplainedC: restC - legacyCashC };
}

async function draftAll(prisma: Db, companyId: number): Promise<Draft[]> {
  const drafts: Draft[] = [];
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { ledgerStartedAt: true } });
  const booksBegan = company?.ledgerStartedAt || new Date();
  const incomeKey = (itemType: string, invoiceType: string) =>
    itemType === 'consumable' ? 'SALES_INCOME'
      : itemType === 'fee' || invoiceType === 'PENALTY' ? 'FEE_INCOME'
        : itemType === 'item' || itemType === 'asset' ? 'RENTAL_INCOME'
          : 'OTHER_INCOME';

  // Invoices, deposits applied to them, and payments.
  const invoices = await prisma.invoice.findMany({
    where: { companyId },
    include: { lineItems: true, payments: true, rentalOrder: { select: { totalAmountPaid: true } } },
  });
  for (const inv of invoices) {
    const date = inv.issueDate || inv.createdAt;
    const lines: DraftLine[] = [{ key: 'AR', debit: num(inv.amount), credit: 0, memo: inv.customerName }];
    if (inv.lineItems.length) {
      const byIncome = new Map<string, number>();
      let cogs = 0;
      for (const l of inv.lineItems) {
        const k = incomeKey(l.itemType, inv.invoiceType);
        byIncome.set(k, (byIncome.get(k) || 0) + toCents(l.lineNet));
        if (l.itemType === 'consumable') cogs += toCents(l.costSnapshot);
      }
      for (const [k, v] of byIncome) lines.push({ key: k, debit: 0, credit: fromCents(v) });
      if (num(inv.taxTotal)) lines.push({ key: 'VAT_OUTPUT', debit: 0, credit: num(inv.taxTotal) });
      if (cogs > 0) lines.push({ key: 'COGS', debit: fromCents(cogs), credit: 0, memo: 'Consumables sold' }, { key: 'INVENTORY', debit: 0, credit: fromCents(cogs), memo: 'Consumables sold' });
    } else {
      // Invoices from before line items: the whole amount is income, by type.
      lines.push({ key: inv.invoiceType === 'PENALTY' ? 'FEE_INCOME' : inv.invoiceType === 'RENTAL' ? 'RENTAL_INCOME' : 'OTHER_INCOME', debit: 0, credit: fromCents(toCents(inv.amount) - toCents(inv.taxTotal)) });
      if (num(inv.taxTotal)) lines.push({ key: 'VAT_OUTPUT', debit: 0, credit: num(inv.taxTotal) });
    }
    drafts.push({ sourceKey: `INVOICE:${inv.id}`, sourceType: 'INVOICE', sourceId: inv.id, date, memo: `Invoice ${inv.referenceNumber} — ${inv.customerName}`, reference: inv.referenceNumber, lines });

    const s = invoiceSettlement(inv);
    if (s.depositC > 0) {
      const v = fromCents(s.depositC);
      drafts.push({ sourceKey: `DEPOSIT_APPLIED:${inv.id}`, sourceType: 'DEPOSIT', sourceId: inv.id, date, memo: `Deposit applied to ${inv.referenceNumber}`, reference: inv.referenceNumber,
        lines: [{ key: 'DEPOSITS', debit: v, credit: 0 }, { key: 'AR', debit: 0, credit: v }] });
    }
    if (s.legacyCashC > 0) {
      const v = fromCents(s.legacyCashC);
      drafts.push({ sourceKey: `INVOICE_PAID:${inv.id}`, sourceType: 'PAYMENT', sourceId: inv.id, date: inv.paymentDate || date, memo: `Payment on ${inv.referenceNumber}`, reference: inv.referenceNumber,
        lines: [{ key: methodToSource(inv.paymentMethod), debit: v, credit: 0 }, { key: 'AR', debit: 0, credit: v }] });
    }
    // Anything else marked paid has no evidence of how: it is NOT posted. It shows
    // on the receivables reconciliation for someone to settle deliberately.
    for (const p of inv.payments) {
      if (!num(p.amount)) continue;
      drafts.push({ sourceKey: `PAYMENT:${p.id}`, sourceType: 'PAYMENT', sourceId: p.id, date: p.paymentDate, memo: `Payment on ${inv.referenceNumber} — ${inv.customerName}`, reference: inv.referenceNumber,
        lines: [{ key: methodToSource(p.paymentMethod), debit: num(p.amount), credit: 0 }, { key: 'AR', debit: 0, credit: num(p.amount) }] });
    }
  }

  // Credit notes. A refused or withdrawn one keeps its original entry and is
  // reversed from the time it was refused, so earlier periods stay as reported.
  const notes = await prisma.creditNote.findMany({ where: { companyId }, include: { lineItems: true, invoice: { select: { invoiceType: true } } } });
  for (const n of notes) {
    const lines: DraftLine[] = [];
    if (n.lineItems.length) {
      const byIncome = new Map<string, number>();
      for (const l of n.lineItems) {
        const k = incomeKey(l.itemType, n.invoice?.invoiceType || 'MANUAL');
        byIncome.set(k, (byIncome.get(k) || 0) + toCents(l.lineNet));
      }
      for (const [k, v] of byIncome) lines.push({ key: k, debit: fromCents(v), credit: 0 });
    } else lines.push({ key: 'OTHER_INCOME', debit: fromCents(toCents(n.amount) - toCents(n.taxTotal)), credit: 0 });
    if (num(n.taxTotal)) lines.push({ key: 'VAT_OUTPUT', debit: num(n.taxTotal), credit: 0 });
    lines.push({ key: 'AR', debit: 0, credit: num(n.amount), memo: n.customerName });
    const memo = `Credit note ${n.referenceNumber} — ${n.customerName}`;
    drafts.push({ sourceKey: `CREDIT_NOTE:${n.id}`, sourceType: 'CREDIT_NOTE', sourceId: n.id, date: n.createdAt, memo, reference: n.referenceNumber, lines });
    if (n.efrisStatus === 'VOIDED' || n.efrisStatus === 'REJECTED') {
      drafts.push({ sourceKey: `CREDIT_NOTE_VOID:${n.id}`, sourceType: 'CREDIT_NOTE', sourceId: n.id, date: new Date(), floatingDate: true,
        memo: `${n.efrisStatus === 'REJECTED' ? 'Refused by URA' : 'Withdrawn'}: ${memo}`.slice(0, 250), reference: n.referenceNumber, lines: lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })) });
    }
  }

  // Cash received outside invoices: deposits, event fees, income recorded by hand.
  const incomes = await prisma.income.findMany({ where: { companyId, incomeSource: { in: ['booking_deposit', 'function_fee', 'manual', 'invoice_payment'] } } });
  for (const i of incomes) {
    const amt = num(i.amount);
    if (!amt) continue;
    let credit: string | null = null;
    if (i.incomeSource === 'booking_deposit') credit = 'DEPOSITS';
    else if (i.incomeSource === 'function_fee') credit = 'EVENT_INCOME';
    else if (i.incomeSource === 'manual') credit = 'OTHER_INCOME';
    // An invoice payment posts from the payment itself; only a ledger credit
    // adjustment (money taken with no invoice payment) posts from here.
    else if (i.incomeSource === 'invoice_payment' && /Customer Account Credit Adjustment/.test(i.description)) credit = 'AR';
    if (!credit) continue;
    drafts.push({ sourceKey: `INCOME:${i.id}`, sourceType: credit === 'DEPOSITS' ? 'DEPOSIT' : 'INCOME', sourceId: i.id, date: i.paymentDate || i.createdAt, memo: i.description.slice(0, 250), reference: i.referenceNumber,
      lines: [{ key: methodToSource(i.paymentMethod), debit: amt, credit: 0 }, { key: credit, debit: 0, credit: amt }] });
  }

  // Cancelled bookings: the deposit stops being held. What was refunded leaves
  // the money account; what was kept becomes fee income.
  const cancelled = await prisma.booking.findMany({ where: { companyId, status: 'cancelled', depositPaid: true, cancelledAt: { not: null } } });
  for (const b of cancelled) {
    const kept = num(b.cancellationKept), refund = num(b.cancellationRefund);
    if (!kept && !refund) continue;
    drafts.push({ sourceKey: `BOOKING_CANCEL:${b.id}`, sourceType: 'DEPOSIT', sourceId: b.id, date: b.cancelledAt!, memo: `Booking ${b.bookingNumber} cancelled — ${b.customerName}`.slice(0, 250), reference: b.bookingNumber,
      lines: [
        { key: 'DEPOSITS', debit: fromCents(toCents(kept) + toCents(refund)), credit: 0 },
        { key: methodToSource(b.refundMethod), debit: 0, credit: refund, memo: 'Deposit refunded' },
        { key: 'FEE_INCOME', debit: 0, credit: kept, memo: 'Deposit kept' },
      ] });
  }

  // Expenses, and their reversal when voided. Rows the app wrote for its own
  // bookkeeping of stock used ("internal") are not money spent: the stock
  // movement itself posts that cost, once.
  const expenses = await prisma.expense.findMany({ where: { companyId, NOT: { paymentMethod: 'internal' } }, include: { category: true } });
  for (const e of expenses) {
    const amtC = toCents(e.amount);
    if (!amtC) continue;
    // VAT as recorded at the time (zero unless the business could claim it then).
    const taxC = Math.min(toCents(e.taxAmount), amtC);
    const from = e.paidFrom === 'CREDIT' ? 'AP' : (e.paidFrom || methodToSource(e.paymentMethod));
    const date = e.spentAt || parseDate(e.expenseDate) || e.createdAt;
    const memo = `${e.number || 'Expense'} — ${e.category?.name || e.expenseCategory}${e.description ? `: ${e.description}` : ''}`.slice(0, 250);
    const lines: DraftLine[] = [
      e.category?.accountId ? { accountId: e.category.accountId, debit: fromCents(amtC - taxC), credit: 0 } : { key: 'GENERAL_EXPENSE', debit: fromCents(amtC - taxC), credit: 0 },
      ...(taxC ? [{ key: 'VAT_INPUT', debit: fromCents(taxC), credit: 0 }] : []),
      { key: from, debit: 0, credit: fromCents(amtC) },
    ];
    drafts.push({ sourceKey: `EXPENSE:${e.id}`, sourceType: 'EXPENSE', sourceId: e.id, date, memo, reference: e.reference || e.number, lines });
    if (e.status === 'VOID') {
      drafts.push({ sourceKey: `EXPENSE_VOID:${e.id}`, sourceType: 'EXPENSE', sourceId: e.id, date: e.voidedAt || new Date(), floatingDate: !e.voidedAt, memo: `Voided: ${memo}`.slice(0, 250), reference: e.number,
        lines: lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })) });
    }
  }

  // Purchase orders received: stock and equipment in. Received since the books
  // began: owed to the supplier (a bill). Before: part of the opening position.
  const pos = await prisma.purchaseOrder.findMany({ where: { companyId, status: 'Received' }, include: { lineItems: true, supplier: { select: { name: true } } } });
  for (const po of pos) {
    const lines: DraftLine[] = [];
    let totalC = 0;
    for (const l of po.lineItems) {
      const vC = toCents(l.totalCost) || toCents(num(l.unitCost) * l.quantity);
      if (!vC) continue;
      totalC += vC;
      lines.push({ key: l.consumableId ? 'INVENTORY' : l.itemId ? 'EQUIPMENT' : 'GENERAL_EXPENSE', debit: fromCents(vC), credit: 0, memo: l.description });
    }
    if (!totalC) continue;
    const date = poReceivedAt(po);
    const owed = date >= booksBegan;
    lines.push({ key: owed ? 'AP' : 'OPENING', debit: 0, credit: fromCents(totalC), memo: po.supplier?.name });
    drafts.push({ sourceKey: `PURCHASE:${po.id}`, sourceType: 'PURCHASE', sourceId: po.id, date, memo: `Purchase order ${po.poNumber} received — ${po.supplier?.name || ''}${owed ? '' : ' (before the books began)'}`, reference: po.poNumber, lines });
  }

  // Supplier bill payments; a voided one is reversed on the day it was voided.
  const billPays = await prisma.supplierBillPayment.findMany({ where: { companyId }, include: { bill: { select: { number: true, supplier: { select: { name: true } } } } } });
  for (const p of billPays) {
    const lines = [{ key: 'AP', debit: num(p.amount), credit: 0 }, { key: p.paidFrom, debit: 0, credit: num(p.amount) }];
    const memo = `Paid ${p.bill.number} — ${p.bill.supplier?.name || ''}`;
    drafts.push({ sourceKey: `BILL_PAYMENT:${p.id}`, sourceType: 'BILL_PAYMENT', sourceId: p.id, date: p.paidAt, memo, reference: p.reference || p.bill.number, lines });
    if (p.voidedAt) {
      drafts.push({ sourceKey: `BILL_PAYMENT_VOID:${p.id}`, sourceType: 'BILL_PAYMENT', sourceId: p.id, date: p.voidedAt, memo: `Voided: ${memo}`, reference: p.reference || p.bill.number,
        lines: lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })) });
    }
  }

  // Payroll paid.
  const payroll = await prisma.payrollPayment.findMany({ where: { companyId, status: 'Paid' }, include: { employee: { select: { name: true } } } });
  for (const p of payroll) {
    if (!num(p.amount)) continue;
    drafts.push({ sourceKey: `PAYROLL:${p.id}`, sourceType: 'PAYROLL', sourceId: p.id, date: parseDate(p.paymentDate) || p.createdAt, memo: `Pay — ${p.employee?.name || 'employee'}`,
      lines: [{ key: 'WAGES', debit: num(p.amount), credit: 0 }, { key: methodToSource(p.paymentMethod), debit: 0, credit: num(p.amount) }] });
  }

  // Event costs.
  const fexp = await prisma.functionExpense.findMany({ where: { companyId } });
  for (const f of fexp) {
    if (!num(f.amount)) continue;
    drafts.push({ sourceKey: `EVENT_COST:${f.id}`, sourceType: 'EXPENSE', sourceId: f.id, date: parseDate(f.expenseDate) || f.createdAt, memo: `Event cost: ${f.description}`.slice(0, 250), reference: f.receiptNumber,
      lines: [{ key: 'EVENT_COSTS', debit: num(f.amount), credit: 0 }, { key: 'CASH', debit: 0, credit: num(f.amount) }] });
  }

  // Consumable stock moved outside sales and purchase orders, at its frozen cost.
  const logs = await prisma.consumableLog.findMany({ where: { consumable: { companyId } }, include: { consumable: { select: { name: true } } } });
  for (const l of logs) {
    const vC = Math.round(Math.abs(l.quantity) * num(l.unitCost) * 100);
    if (!vC) continue;
    const v = fromCents(vC);
    const note = l.notes || '';
    const name = l.consumable.name;
    let lines: DraftLine[] | null = null;
    let memo = '';
    if (l.action === 'adjustment' && /Initial stock/i.test(note)) { lines = [{ key: 'INVENTORY', debit: v, credit: 0 }, { key: 'OPENING', debit: 0, credit: v }]; memo = `Opening stock: ${name}`; }
    else if (l.action === 'restock' && /^Received on purchase order/i.test(note)) lines = null; // the purchase order posts it
    else if (l.action === 'restock' && /^Returned unused from event/i.test(note)) { lines = [{ key: 'INVENTORY', debit: v, credit: 0 }, { key: 'STOCK_USED', debit: 0, credit: v }]; memo = `Returned to stock: ${name}`; }
    else if (l.action === 'restock') { lines = [{ key: 'INVENTORY', debit: v, credit: 0 }, { key: 'CASH', debit: 0, credit: v }]; memo = `Restock: ${name}`; }
    else if (l.action === 'use' && /^Sold/i.test(note)) lines = null; // the invoice posts its cost
    else if (l.action === 'use' || l.action === 'write_off') { lines = [{ key: 'STOCK_USED', debit: v, credit: 0 }, { key: 'INVENTORY', debit: 0, credit: v }]; memo = `Used: ${name}`; }
    if (!lines) continue;
    drafts.push({ sourceKey: `STOCK:${l.id}`, sourceType: 'STOCK', sourceId: l.id, date: l.createdAt, memo: `${memo} (${Math.abs(l.quantity)})`, lines });
  }

  // Petty cash handed out and change returned.
  const petty = await prisma.pettyCashRequest.findMany({ where: { companyId, issuedAt: { not: null } } });
  for (const r of petty) {
    if (num(r.issuedAmount) > 0 && r.issuedFrom) {
      drafts.push({ sourceKey: `PETTY_ISSUE:${r.id}`, sourceType: 'PETTY_CASH', sourceId: r.id, date: r.issuedAt!, memo: `Petty cash ${r.number} to ${r.requestedBy}: ${r.reason}`.slice(0, 250), reference: r.number,
        lines: [{ key: 'PETTY_CASH', debit: num(r.issuedAmount), credit: 0 }, { key: r.issuedFrom, debit: 0, credit: num(r.issuedAmount) }] });
    }
    if (num(r.returnedAmount) > 0 && r.returnedInto) {
      drafts.push({ sourceKey: `PETTY_RETURN:${r.id}`, sourceType: 'PETTY_CASH', sourceId: r.id, date: r.settledAt || new Date(), floatingDate: !r.settledAt, memo: `Change returned on ${r.number}`, reference: r.number,
        lines: [{ key: r.returnedInto, debit: num(r.returnedAmount), credit: 0 }, { key: 'PETTY_CASH', debit: 0, credit: num(r.returnedAmount) }] });
    }
  }

  return drafts;
}

// ── Posting ─────────────────────────────────────────────────────────────────

type Resolved = { accountId: number; debitC: number; creditC: number; memo: string | null };

/** Resolves keys to accounts, drops empty lines, and checks the entry balances to the cent. */
function resolve(d: Draft, acc: AccountMap) {
  const lines: Resolved[] = [];
  const missing: string[] = [];
  for (const l of d.lines) {
    const accountId = l.accountId ?? acc.get(l.key || '')?.id;
    const debitC = toCents(l.debit), creditC = toCents(l.credit);
    if (!debitC && !creditC) continue;
    if (!accountId) { missing.push(l.key || '?'); continue; }
    if (debitC < 0 || creditC < 0) return { lines, drC: 0, crC: 0, problem: 'A line has a negative amount.' };
    lines.push({ accountId, debitC, creditC, memo: l.memo ? l.memo.slice(0, 255) : null });
  }
  const drC = lines.reduce((s, l) => s + l.debitC, 0), crC = lines.reduce((s, l) => s + l.creditC, 0);
  const problem = missing.length ? `No account for ${missing.join(', ')}.`
    : drC !== crC ? `Debits ${fromCents(drC).toLocaleString()} and credits ${fromCents(crC).toLocaleString()} differ — the record's figures do not add up.`
      : null;
  return { lines, drC, crC, problem };
}

/** What identifies a posting: its date (unless floating) and amounts per account. Memos are not part of it. */
const fingerprint = (d: Draft, lines: Resolved[]) => crypto.createHash('sha256').update(JSON.stringify([
  d.floatingDate ? '' : d.date.toISOString().slice(0, 10),
  [...lines].sort((a, b) => a.accountId - b.accountId || a.debitC - b.debitC || a.creditC - b.creditC).map(l => [l.accountId, l.debitC, l.creditC]),
])).digest('hex');

/** The first moment a posting may be dated: after the closed period, if there is one. */
const openFrom = (lock: Date | null) => (lock ? new Date(lock.getTime() + 1) : null);
function postingDate(want: Date, lock: Date | null) {
  const first = openFrom(lock);
  return first && want <= lock! ? { date: first, moved: true } : { date: want, moved: false };
}

/** Another sync got to this record first. */
class AlreadyDone extends Error {}

export interface SyncResult { posted: number; corrected: number; reversed: number; invalid: { sourceKey: string; problem: string }[] }

/** Where we are in the posting rules; a business below it is re-posted once from scratch. */
const LEDGER_VERSION = 2;

async function upgradeRules(prisma: Db, companyId: number) {
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { ledgerVersion: true } });
  if ((c?.ledgerVersion ?? 0) >= LEDGER_VERSION) return;
  // Version 1 entries were rewritten in place and valued at today's prices; they
  // were never released for reporting. Replace them once under the new rules.
  // Manual journals and opening balances are kept as they are.
  await prisma.journalEntry.deleteMany({ where: { companyId, sourceType: { notIn: ['MANUAL', 'OPENING'] } } });
  await prisma.ledgerSourceState.deleteMany({ where: { companyId } });
  await prisma.company.update({ where: { id: companyId }, data: { ledgerVersion: LEDGER_VERSION } });
}

async function doSync(prisma: Db, companyId: number): Promise<SyncResult> {
  const acc = await ensureBooks(prisma, companyId);
  await upgradeRules(prisma, companyId);
  await freezeInvoiceLineCosts(prisma, companyId);
  await freezeStockLogCosts(prisma, companyId);
  // A receipt whose bill was not written (a failure after the stock went in) is billed now.
  const unbilled = await prisma.purchaseOrder.findMany({ where: { companyId, status: 'Received' }, select: { id: true } });
  for (const po of unbilled) await billForReceivedPurchaseOrder(prisma, companyId, po.id, 'system').catch(() => null);

  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { booksLockedUntil: true } });
  const lock = company?.booksLockedUntil || null;
  const drafts = await draftAll(prisma, companyId);
  const states = new Map((await prisma.ledgerSourceState.findMany({ where: { companyId } })).map(s => [s.sourceKey, s]));
  const result: SyncResult = { posted: 0, corrected: 0, reversed: 0, invalid: [] };
  const seen = new Set<string>();

  /** Posts an entry (inside a transaction); returns its id. */
  const write = async (tx: any, d: { date: Date; memo: string; reference?: string | null; sourceType: string; sourceId: number | null; sourceKey: string; kind: string; reversalOfId?: number | null; fingerprint?: string | null }, lines: Resolved[]) => {
    const e = await tx.journalEntry.create({
      data: {
        companyId, date: d.date, memo: d.memo.slice(0, 255), reference: d.reference || null, sourceType: d.sourceType, sourceId: d.sourceId,
        sourceKey: d.sourceKey, fingerprint: d.fingerprint || null, kind: d.kind, reversalOfId: d.reversalOfId || null, createdBy: 'system',
      },
    });
    await tx.journalLine.createMany({ data: lines.map(l => ({ companyId, entryId: e.id, accountId: l.accountId, debit: fromCents(l.debitC), credit: fromCents(l.creditC), memo: l.memo })) });
    return e.id as number;
  };
  /** The exact opposite of an existing entry. */
  const reverse = async (tx: any, entryId: number, date: Date, why: string) => {
    const old = await tx.journalEntry.findUnique({ where: { id: entryId }, include: { lines: true } });
    if (!old) return null;
    const lines: Resolved[] = old.lines.map((l: any) => ({ accountId: l.accountId, debitC: toCents(l.credit), creditC: toCents(l.debit), memo: l.memo }));
    return write(tx, { date, memo: `${why}: ${old.memo}`.slice(0, 255), reference: old.reference, sourceType: old.sourceType, sourceId: old.sourceId, sourceKey: old.sourceKey, kind: 'REVERSAL', reversalOfId: old.id }, lines);
  };

  for (const d of drafts) {
    seen.add(d.sourceKey);
    const st = states.get(d.sourceKey);
    const r = resolve(d, acc);
    if (!r.lines.length && !r.problem) { seen.delete(d.sourceKey); continue; } // posts nothing: treated as absent below
    if (r.problem) {
      // Keep whatever was last posted for it, and say so.
      result.invalid.push({ sourceKey: d.sourceKey, problem: r.problem });
      if (!st || st.status !== 'INVALID' || st.problem !== r.problem.slice(0, 255)) {
        await prisma.ledgerSourceState.upsert({
          where: { companyId_sourceKey: { companyId, sourceKey: d.sourceKey } },
          update: { status: 'INVALID', problem: r.problem.slice(0, 255) },
          create: { companyId, sourceKey: d.sourceKey, status: 'INVALID', problem: r.problem.slice(0, 255) },
        });
      }
      continue;
    }
    const fp = fingerprint(d, r.lines);
    if (st && st.currentEntryId && st.fingerprint === fp) {
      if (st.status !== 'OK') await prisma.ledgerSourceState.update({ where: { id: st.id }, data: { status: 'OK', problem: null } });
      continue;
    }
    try {
      await prisma.$transaction(async (tx) => {
        // Each posting first claims its record's state row, conditional on what
        // this sync read. Another sync (another server process) doing the same
        // record at the same moment finds the row changed and posts nothing.
        if (st?.currentEntryId) {
          const claimed = await tx.ledgerSourceState.updateMany({ where: { id: st.id, currentEntryId: st.currentEntryId, fingerprint: st.fingerprint }, data: { fingerprint: fp } });
          if (claimed.count !== 1) throw new AlreadyDone();
          // The record changed after it was posted: reverse what was posted and
          // post it again as it is now, both dated now. The earlier period keeps
          // the figures it was reported with.
          const now = postingDate(new Date(), lock).date;
          await reverse(tx, st.currentEntryId, now, 'Corrected');
          const id = await write(tx, { ...d, date: now, memo: `${d.memo} (corrected)`, kind: 'CORRECTION', reversalOfId: st.currentEntryId, fingerprint: fp }, r.lines);
          await tx.ledgerSourceState.update({ where: { id: st.id }, data: { currentEntryId: id, status: 'OK', problem: null } });
          result.corrected++;
        } else {
          let stateId: number;
          if (st) {
            const claimed = await tx.ledgerSourceState.updateMany({ where: { id: st.id, currentEntryId: null, updatedAt: st.updatedAt }, data: { fingerprint: fp } });
            if (claimed.count !== 1) throw new AlreadyDone();
            stateId = st.id;
          } else {
            // A new record: creating its state row is the claim (unique per record).
            stateId = (await tx.ledgerSourceState.create({ data: { companyId, sourceKey: d.sourceKey, fingerprint: fp, status: 'OK' } })).id;
          }
          const pd = postingDate(d.date, lock);
          const memo = pd.moved ? `${d.memo} (dated ${d.date.toISOString().slice(0, 10)}, in a closed period)` : d.memo;
          const id = await write(tx, { ...d, date: pd.date, memo, kind: st?.status === 'REMOVED' ? 'CORRECTION' : 'ORIGINAL', fingerprint: fp }, r.lines);
          await tx.ledgerSourceState.update({ where: { id: stateId }, data: { currentEntryId: id, fingerprint: fp, status: 'OK', problem: null } });
          result.posted++;
        }
      });
    } catch (err: any) {
      if (err instanceof AlreadyDone || err?.code === 'P2002') continue; // another sync posted it
      throw err;
    }
  }

  // A record that no longer exists (or no longer posts): reverse it, dated now.
  for (const st of states.values()) {
    if (seen.has(st.sourceKey) || !st.currentEntryId) continue;
    try {
      await prisma.$transaction(async (tx) => {
        const claimed = await tx.ledgerSourceState.updateMany({ where: { id: st.id, currentEntryId: st.currentEntryId }, data: { currentEntryId: null, status: 'REMOVED', problem: null } });
        if (claimed.count !== 1) throw new AlreadyDone();
        await reverse(tx, st.currentEntryId!, postingDate(new Date(), lock).date, 'Record removed');
      });
      result.reversed++;
    } catch (err) {
      if (!(err instanceof AlreadyDone)) throw err;
    }
  }
  if (result.invalid.length) console.warn(`[Ledger] company ${companyId}: ${result.invalid.length} record(s) could not be posted`, result.invalid.slice(0, 5));
  return result;
}

// One sync at a time per business; a request during one queues exactly one more.
const running = new Map<number, Promise<SyncResult>>();
const again = new Set<number>();

export function syncLedger(prisma: Db, companyId: number): Promise<SyncResult> {
  const current = running.get(companyId);
  if (current) {
    again.add(companyId);
    return current.then(() => running.get(companyId) || doSync(prisma, companyId));
  }
  const p = doSync(prisma, companyId).finally(() => {
    running.delete(companyId);
    if (again.delete(companyId)) syncLedger(prisma, companyId).catch(err => console.error('[Ledger] sync failed:', err?.message));
  });
  running.set(companyId, p);
  return p;
}

// After a change, sync shortly (several changes in a burst become one sync).
const timers = new Map<number, NodeJS.Timeout>();
export function scheduleLedgerSync(prisma: Db, companyId: number, delayMs = 1500) {
  const t = timers.get(companyId);
  if (t) clearTimeout(t);
  timers.set(companyId, setTimeout(() => {
    timers.delete(companyId);
    syncLedger(prisma, companyId).catch(err => console.error('[Ledger] sync failed:', err?.message));
  }, delayMs));
}

/** Records the books could not post (each keeps its last good entry). */
export async function ledgerExceptions(prisma: Db, companyId: number) {
  return prisma.ledgerSourceState.findMany({ where: { companyId, status: 'INVALID' }, select: { sourceKey: true, problem: true, currentEntryId: true, updatedAt: true }, orderBy: { updatedAt: 'desc' } });
}

/**
 * Receivables, invoice by invoice: what the invoice register says is still due
 * against what the books hold for it. Differences are listed, never guessed:
 * someone settles each one deliberately (see the cutover settlement endpoint).
 */
export async function receivablesReconciliation(prisma: Db | Prisma.TransactionClient, companyId: number, onlyInvoiceId?: number) {
  const invoices = await prisma.invoice.findMany({
    where: { companyId, ...(onlyInvoiceId ? { id: onlyInvoiceId } : {}) },
    include: { payments: true, rentalOrder: { select: { totalAmountPaid: true } } },
    orderBy: { issueDate: 'asc' },
  });
  const notes = await prisma.creditNote.findMany({ where: { companyId, invoiceId: onlyInvoiceId ?? { not: null }, OR: [{ efrisStatus: null }, { efrisStatus: { notIn: ['VOIDED', 'REJECTED'] } }] }, select: { invoiceId: true, amount: true } });
  const credited = new Map<number, number>();
  for (const n of notes) credited.set(n.invoiceId!, (credited.get(n.invoiceId!) || 0) + toCents(n.amount));
  // Settlements made deliberately (CUTOVER:<invoiceId>) and their reversals
  // (CUTOVER:<invoiceId>:REV). Only what each does to Receivables counts —
  // credit less debit on the receivables account — so a settlement and its
  // reversal cancel, instead of both counting as money settled.
  const arAccount = await prisma.ledgerAccount.findFirst({ where: { companyId, systemKey: 'AR' }, select: { id: true } });
  const cutovers = await prisma.journalEntry.findMany({ where: { companyId, sourceType: 'OPENING', ...(onlyInvoiceId ? { OR: [{ sourceKey: `CUTOVER:${onlyInvoiceId}` }, { sourceKey: { startsWith: `CUTOVER:${onlyInvoiceId}:` } }] } : { sourceKey: { startsWith: 'CUTOVER:' } }) }, include: { lines: true } });
  const settled = new Map<number, number>();
  for (const e of cutovers) {
    const id = parseInt(String(e.sourceKey).split(':')[1]);
    const arNetCreditC = e.lines.filter(l => l.accountId === arAccount?.id).reduce((s, l) => s + toCents(l.credit) - toCents(l.debit), 0);
    settled.set(id, (settled.get(id) || 0) + arNetCreditC);
  }
  const rows = [];
  for (const inv of invoices) {
    const s = invoiceSettlement(inv);
    const recordedC = inv.payments.reduce((x, p) => x + toCents(p.amount), 0);
    const booksC = toCents(inv.amount) - recordedC - s.depositC - s.legacyCashC - (credited.get(inv.id) || 0) - (settled.get(inv.id) || 0);
    // The register's view (see invoice-service collectibleBalance).
    const registerC = inv.status === 'Paid' || inv.status === 'Credited' ? 0
      : Math.max(0, toCents(inv.amount) - toCents(inv.amountPaid) - toCents(inv.amountCredited));
    if (booksC !== registerC) {
      rows.push({
        invoiceId: inv.id, referenceNumber: inv.referenceNumber, customerName: inv.customerName, status: inv.status,
        issueDate: inv.issueDate, amount: num(inv.amount), register: fromCents(registerC), books: fromCents(booksC), difference: fromCents(booksC - registerC),
        reason: s.unexplainedC > 0 ? 'Marked paid with no record of how it was paid'
          : inv.status === 'Paid' || inv.status === 'Credited' ? 'Marked settled, but no payment or credit is recorded'
            : 'Payments, deposits and credits recorded do not add up to the invoice status',
      });
    }
  }
  return rows;
}
