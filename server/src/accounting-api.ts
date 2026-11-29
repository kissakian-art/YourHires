/**
 * The accounting API: expenses (with categories, budgets and receipts), supplier
 * bills, petty cash, the chart of accounts, manual journals and the reports.
 *
 * Nothing here writes journal lines for a business event directly: the event
 * is recorded (an expense, a bill payment, petty cash handed out) and the
 * ledger derives the entry from it (see ledger.ts). Reports sync first, so
 * they always show the books as the records stand.
 */
import type { Express, Request, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  ensureBooks, syncLedger, scheduleLedgerSync, nextNumber, parseDate, MONEY_SOURCES, toCents, fromCents,
  billForReceivedPurchaseOrder, ledgerExceptions, receivablesReconciliation,
} from './ledger';
import { dayOf, startOfDay, endOfDay, isDay } from './business-rules';
export { billForReceivedPurchaseOrder };

type Action = 'view' | 'create' | 'edit' | 'delete' | 'manage';
export interface AccountingDeps {
  prisma: PrismaClient;
  getCompanyId: (req: any) => number;
  getActor: (req: any) => string;
  requirePermission: (req: any, res: any, moduleKey: string, action: any) => Promise<boolean>;
  audit: (req: any, action: string, modelName: string, objectId: number | null, objectRepr: string, message: string) => unknown;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v: unknown) => Number(v) || 0;
const PAID_FROM = [...MONEY_SOURCES, 'CREDIT'] as const;
const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'];
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

/** Bill status from its figures. */
const billStatus = (total: number, paid: number, voided = false) =>
  voided ? 'VOID' : paid <= 0.004 ? 'OPEN' : paid + 0.004 >= total ? 'PAID' : 'PART_PAID';

export function mountAccounting(app: Express, deps: AccountingDeps) {
  const { prisma } = deps;

  /** Handler wrapper: permission check, the business, errors as JSON. */
  const route = (module: string, action: Action, fn: (req: Request, res: Response, companyId: number) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      if (!(await deps.requirePermission(req, res, module, action))) return;
      const companyId = deps.getCompanyId(req);
      try { await fn(req, res, companyId); }
      catch (err: any) {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
        console.error('[Accounting]', req.method, req.path, err?.message);
        if (!res.headersSent) res.status(500).json({ error: err?.message || 'Something went wrong.' });
      }
    };
  const changed = (companyId: number) => scheduleLedgerSync(prisma, companyId, 300);
  /** The closed-period date, if any: nothing may be posted on or before it. */
  const lockOf = async (companyId: number) => (await prisma.company.findUnique({ where: { id: companyId }, select: { booksLockedUntil: true } }))?.booksLockedUntil || null;
  const assertOpen = async (companyId: number, date: Date, what: string) => {
    const lock = await lockOf(companyId);
    if (lock && date <= lock) throw new HttpError(409, `The books are closed up to ${lock.toISOString().slice(0, 10)}. ${what} must be dated after that.`);
  };
  /** Records the books could not post: a report is incomplete while any exist. */
  const completeness = async (companyId: number) => {
    const ex = await ledgerExceptions(prisma, companyId);
    return { complete: ex.length === 0, exceptions: ex };
  };

  // ── Expense categories ──

  app.get('/api/accounting/expense-categories', route('expenses', 'view', async (_req, res, companyId) => {
    await ensureBooks(prisma, companyId);
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [cats, spend] = await Promise.all([
      prisma.expenseCategory.findMany({ where: { companyId }, include: { account: { select: { id: true, code: true, name: true, type: true } } }, orderBy: { name: 'asc' } }),
      prisma.expense.groupBy({ by: ['categoryId'], where: { companyId, status: 'RECORDED', spentAt: { gte: monthStart } }, _sum: { amount: true } }),
    ]);
    const spent = new Map(spend.map(s => [s.categoryId, num(s._sum.amount)]));
    res.json(cats.map(c => ({ ...c, monthlyBudget: c.monthlyBudget === null ? null : num(c.monthlyBudget), spentThisMonth: spent.get(c.id) || 0 })));
  }));

  app.post('/api/accounting/expense-categories', route('accounting', 'manage', async (req, res, companyId) => {
    await ensureBooks(prisma, companyId);
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!name) throw new HttpError(400, 'Give the category a name.');
    let accountId = parseInt(req.body?.accountId);
    if (!accountId) {
      // A new expense account of the same name, numbered after the last expense account.
      const accts = await prisma.ledgerAccount.findMany({ where: { companyId, type: 'EXPENSE' }, select: { code: true } });
      const codes = new Set((await prisma.ledgerAccount.findMany({ where: { companyId }, select: { code: true } })).map(a => a.code));
      let code = String(Math.max(6000, ...accts.map(a => parseInt(a.code) || 0)) + 10);
      while (codes.has(code)) code = String(Number(code) + 1);
      accountId = (await prisma.ledgerAccount.create({ data: { companyId, code, name, type: 'EXPENSE' } })).id;
    } else if (!(await prisma.ledgerAccount.findFirst({ where: { id: accountId, companyId } }))) throw new HttpError(400, 'That account does not exist.');
    const budget = req.body?.monthlyBudget === '' || req.body?.monthlyBudget == null ? null : Math.max(0, num(req.body.monthlyBudget));
    const c = await prisma.expenseCategory.create({ data: { companyId, name, accountId, monthlyBudget: budget } }).catch((e: any) => {
      if (e?.code === 'P2002') throw new HttpError(409, 'A category with that name already exists.');
      throw e;
    });
    res.status(201).json(c);
  }));

  app.patch('/api/accounting/expense-categories/:id', route('accounting', 'manage', async (req, res, companyId) => {
    const c = await prisma.expenseCategory.findFirst({ where: { id: parseInt(req.params.id), companyId } });
    if (!c) throw new HttpError(404, 'Category not found.');
    const data: any = {};
    if (req.body?.name !== undefined) data.name = String(req.body.name).trim().slice(0, 80) || c.name;
    if (req.body?.isActive !== undefined) data.isActive = !!req.body.isActive;
    if (req.body?.monthlyBudget !== undefined) data.monthlyBudget = req.body.monthlyBudget === '' || req.body.monthlyBudget === null ? null : Math.max(0, num(req.body.monthlyBudget));
    if (req.body?.accountId !== undefined) {
      const a = await prisma.ledgerAccount.findFirst({ where: { id: parseInt(req.body.accountId), companyId } });
      if (!a) throw new HttpError(400, 'That account does not exist.');
      data.accountId = a.id; // its expenses move to the new account at the next sync
    }
    await prisma.expenseCategory.update({ where: { id: c.id }, data });
    if (data.accountId) changed(companyId);
    res.json({ ok: true });
  }));

  // ── Expenses ──

  app.get('/api/accounting/expenses', route('expenses', 'view', async (req, res, companyId) => {
    await ensureBooks(prisma, companyId);
    const where: any = { companyId, NOT: { paymentMethod: 'internal' } };
    const from = fromDay(req.query.from), to = toDay(req.query.to);
    if (from || to) where.spentAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    if (req.query.categoryId) where.categoryId = parseInt(String(req.query.categoryId));
    if (req.query.status) where.status = String(req.query.status);
    const list = await prisma.expense.findMany({
      where, orderBy: [{ spentAt: 'desc' }, { id: 'desc' }], take: 1000,
      include: { category: { select: { id: true, name: true } }, supplier: { select: { id: true, name: true } }, attachments: { select: { id: true, fileName: true, mimeType: true, size: true } } },
    });
    res.json(list.map(e => ({ ...e, amount: num(e.amount), taxAmount: num(e.taxAmount) })));
  }));

  app.post('/api/accounting/expenses', route('expenses', 'create', async (req, res, companyId) => {
    await ensureBooks(prisma, companyId);
    const b = req.body || {};
    const amount = round2(num(b.amount));
    if (!(amount > 0)) throw new HttpError(400, 'Enter what was paid.');
    const category = await prisma.expenseCategory.findFirst({ where: { id: parseInt(b.categoryId), companyId } });
    if (!category) throw new HttpError(400, 'Choose a category.');
    if (!category.isActive) throw new HttpError(400, `${category.name} is switched off. Choose another category.`);
    const paidFrom = String(b.paidFrom || 'CASH');
    if (!(PAID_FROM as readonly string[]).includes(paidFrom)) throw new HttpError(400, 'Choose how it was paid.');
    const supplier = b.supplierId ? await prisma.supplier.findFirst({ where: { id: parseInt(b.supplierId), companyId } }) : null;
    if (b.supplierId && !supplier) throw new HttpError(400, 'Supplier not found.');
    if (paidFrom === 'CREDIT' && !supplier) throw new HttpError(400, 'Bought on credit needs the supplier it is owed to.');
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { vatRegistered: true } });
    const taxAmount = company?.vatRegistered ? Math.min(amount, Math.max(0, round2(num(b.taxAmount)))) : 0;
    const spentAt = parseDate(b.spentAt) || new Date();
    if (spentAt.getTime() > Date.now() + 86_400_000) throw new HttpError(400, 'The date is in the future.');

    let pettyCashId: number | null = null;
    let petty: { id: number; number: string } | null = null;
    if (paidFrom === 'PETTY_CASH') {
      const r = await prisma.pettyCashRequest.findFirst({ where: { id: parseInt(b.pettyCashId), companyId } });
      if (!r) throw new HttpError(400, 'Choose the petty cash it was paid from.');
      if (r.status !== 'ISSUED') throw new HttpError(409, `${r.number} has no money out at the moment.`);
      pettyCashId = r.id; petty = r;
    }
    await assertOpen(companyId, spentAt, 'The expense');

    const by = deps.getActor(req);
    const expense = await prisma.$transaction(async (tx) => {
      if (petty) {
        // Claimed in the same statement that checks it: two spends at once (or a
        // spend racing a settlement) cannot both take the last of the float.
        const took = await tx.$executeRaw`UPDATE petty_cash_requests SET spent_amount = spent_amount + ${amount}
          WHERE id = ${petty.id} AND company_id = ${companyId} AND status = 'ISSUED'
            AND spent_amount + ${amount} <= COALESCE(issued_amount, 0) - returned_amount`;
        if (took !== 1) {
          const now = await tx.pettyCashRequest.findUnique({ where: { id: petty.id } });
          const left = now ? fromCents(toCents(now.issuedAmount) - toCents(now.spentAmount) - toCents(now.returnedAmount)) : 0;
          throw new HttpError(409, now?.status !== 'ISSUED' ? `${petty.number} has no money out at the moment.` : `Only ${left.toLocaleString()} of ${petty.number} is still out.`);
        }
      }
      const n = await nextNumber(tx as any, companyId, 'expense');
      const e = await tx.expense.create({
        data: {
          companyId, number: `EXP-${String(n).padStart(5, '0')}`, categoryId: category.id, expenseCategory: category.name,
          amount, taxAmount, spentAt, expenseDate: spentAt.toISOString().slice(0, 10), paidFrom, paymentMethod: paidFrom.toLowerCase(),
          supplierId: supplier?.id ?? null, payee: String(b.payee || '').trim().slice(0, 150) || null,
          description: String(b.description || '').trim().slice(0, 255) || null, notes: String(b.description || '').trim() || null,
          reference: String(b.reference || '').trim().slice(0, 100) || null, pettyCashId, createdBy: by,
        },
      });
      if (paidFrom === 'CREDIT' && supplier) {
        const bn = await nextNumber(tx as any, companyId, 'bill');
        const bill = await tx.supplierBill.create({
          data: {
            companyId, supplierId: supplier.id, number: `BILL-${String(bn).padStart(5, '0')}`, source: 'EXPENSE', sourceId: e.id,
            supplierRef: e.reference, description: `${category.name}${e.description ? `: ${e.description}` : ''}`.slice(0, 255),
            billDate: spentAt, dueDate: parseDate(b.dueDate), total: amount, createdBy: by,
          },
        });
        return tx.expense.update({ where: { id: e.id }, data: { billId: bill.id } });
      }
      return e;
    });
    deps.audit(req, 'CREATE', 'Expense', expense.id, expense.number || '', `Expense ${expense.number}: ${amount.toLocaleString()} for ${category.name}, ${paidFrom === 'CREDIT' ? `on credit from ${supplier?.name}` : `paid from ${paidFrom.toLowerCase().replace('_', ' ')}`}.`);
    changed(companyId);
    res.status(201).json({ ...expense, amount: num(expense.amount), taxAmount: num(expense.taxAmount) });
  }));

  /** Details change freely; what was paid and how cannot (void it and record it again). */
  app.patch('/api/accounting/expenses/:id', route('expenses', 'edit', async (req, res, companyId) => {
    const e = await prisma.expense.findFirst({ where: { id: parseInt(req.params.id), companyId } });
    if (!e) throw new HttpError(404, 'Expense not found.');
    if (e.status === 'VOID') throw new HttpError(400, 'A voided expense cannot be changed.');
    const b = req.body || {};
    const data: any = {};
    if (b.categoryId !== undefined) {
      const c = await prisma.expenseCategory.findFirst({ where: { id: parseInt(b.categoryId), companyId } });
      if (!c) throw new HttpError(400, 'Choose a category.');
      data.categoryId = c.id; data.expenseCategory = c.name;
    }
    if (b.description !== undefined) { data.description = String(b.description).trim().slice(0, 255) || null; data.notes = data.description; }
    if (b.payee !== undefined) data.payee = String(b.payee).trim().slice(0, 150) || null;
    if (b.reference !== undefined) data.reference = String(b.reference).trim().slice(0, 100) || null;
    if (b.spentAt !== undefined) {
      const d = parseDate(b.spentAt); if (!d) throw new HttpError(400, 'The date is not valid.');
      await assertOpen(companyId, d, 'The new date');
      data.spentAt = d; data.expenseDate = d.toISOString().slice(0, 10);
    }
    await prisma.expense.update({ where: { id: e.id }, data });
    changed(companyId);
    res.json({ ok: true });
  }));

  app.post('/api/accounting/expenses/:id/void', route('expenses', 'delete', async (req, res, companyId) => {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new HttpError(400, 'Say why it is being voided.');
    const e = await prisma.expense.findFirst({ where: { id: parseInt(req.params.id), companyId } });
    if (!e) throw new HttpError(404, 'Expense not found.');
    if (e.status === 'VOID') throw new HttpError(400, 'Already voided.');
    if (e.billId) {
      const bill = await prisma.supplierBill.findUnique({ where: { id: e.billId } });
      if (bill && num(bill.amountPaid) > 0) throw new HttpError(409, `${bill.number} already has payments. Void those first.`);
      if (bill) await prisma.supplierBill.update({ where: { id: bill.id }, data: { status: 'VOID' } });
    }
    await prisma.$transaction(async (tx) => {
      const done = await tx.expense.updateMany({ where: { id: e.id, status: { not: 'VOID' } }, data: { status: 'VOID', voidedAt: new Date(), voidReason: reason.slice(0, 255), voidedBy: deps.getActor(req) } });
      if (done.count !== 1) throw new HttpError(409, 'Already voided.');
      if (e.pettyCashId) await tx.$executeRaw`UPDATE petty_cash_requests SET spent_amount = GREATEST(0, spent_amount - ${num(e.amount)}) WHERE id = ${e.pettyCashId}`;
    });
    deps.audit(req, 'VOID', 'Expense', e.id, e.number || '', `Expense ${e.number} voided: ${reason}.`);
    changed(companyId);
    res.json({ ok: true });
  }));

  app.post('/api/accounting/expenses/:id/attachments', route('expenses', 'create', async (req, res, companyId) => {
    const e = await prisma.expense.findFirst({ where: { id: parseInt(req.params.id), companyId } });
    if (!e) throw new HttpError(404, 'Expense not found.');
    const { fileName, mimeType, data } = req.body || {};
    if (!/^(image\/(png|jpe?g|webp|gif)|application\/pdf)$/.test(String(mimeType))) throw new HttpError(400, 'Attach a photo (PNG, JPG, WebP) or a PDF.');
    const b64 = String(data || '').replace(/^data:[^,]*,/, '');
    const size = Math.floor(b64.length * 3 / 4);
    if (!size) throw new HttpError(400, 'The file is empty.');
    if (size > MAX_ATTACHMENT_BYTES) throw new HttpError(400, 'Keep receipts under 5 MB.');
    const a = await prisma.expenseAttachment.create({
      data: { companyId, expenseId: e.id, fileName: String(fileName || 'receipt').slice(0, 150), mimeType: String(mimeType), size, data: b64, createdBy: deps.getActor(req) },
      select: { id: true, fileName: true, mimeType: true, size: true },
    });
    res.status(201).json(a);
  }));

  app.get('/api/accounting/attachments/:id', route('expenses', 'view', async (req, res, companyId) => {
    const a = await prisma.expenseAttachment.findFirst({ where: { id: parseInt(req.params.id), companyId } });
    if (!a) throw new HttpError(404, 'Attachment not found.');
    res.setHeader('Content-Type', a.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${a.fileName.replace(/[^\w.\- ]/g, '_')}"`);
    res.send(Buffer.from(a.data, 'base64'));
  }));

  app.delete('/api/accounting/attachments/:id', route('expenses', 'edit', async (req, res, companyId) => {
    const a = await prisma.expenseAttachment.findFirst({ where: { id: parseInt(req.params.id), companyId }, select: { id: true } });
    if (!a) throw new HttpError(404, 'Attachment not found.');
    await prisma.expenseAttachment.delete({ where: { id: a.id } });
    res.json({ ok: true });
  }));

  // ── Supplier bills ──

  app.get('/api/accounting/bills', route('expenses', 'view', async (req, res, companyId) => {
    const where: any = { companyId };
    if (req.query.status === 'unpaid') where.status = { in: ['OPEN', 'PART_PAID'] };
    else if (req.query.status) where.status = String(req.query.status);
    const bills = await prisma.supplierBill.findMany({
      where, orderBy: [{ billDate: 'desc' }, { id: 'desc' }], take: 500,
      include: { supplier: { select: { id: true, name: true } }, payments: { where: { voidedAt: null }, orderBy: { paidAt: 'asc' } } },
    });
    res.json(bills.map(b => ({ ...b, total: num(b.total), amountPaid: num(b.amountPaid), balance: round2(num(b.total) - num(b.amountPaid)), payments: b.payments.map(p => ({ ...p, amount: num(p.amount) })) })));
  }));

  app.post('/api/accounting/bills/:id/pay', route('accounting', 'manage', async (req, res, companyId) => {
    const bill = await prisma.supplierBill.findFirst({ where: { id: parseInt(req.params.id), companyId } });
    if (!bill) throw new HttpError(404, 'Bill not found.');
    const requestKey = String(req.body?.requestKey || '').trim().slice(0, 64) || null;
    if (requestKey) {
      // The same request again (a retry, a double click): it was recorded once.
      const seen = await prisma.supplierBillPayment.findFirst({ where: { companyId, requestKey } });
      if (seen) return res.json({ ok: true, repeated: true });
    }
    if (bill.status === 'VOID' || bill.status === 'PAID') throw new HttpError(400, `${bill.number} is ${bill.status === 'VOID' ? 'void' : 'already paid'}.`);
    const owedC = toCents(bill.total) - toCents(bill.amountPaid);
    const amountC = toCents(req.body?.amount) || owedC;
    if (amountC <= 0) throw new HttpError(400, 'Enter the amount paid.');
    const paidFrom = String(req.body?.paidFrom || 'BANK');
    if (!(MONEY_SOURCES as readonly string[]).includes(paidFrom)) throw new HttpError(400, 'Choose where it was paid from.');
    const paidAt = parseDate(req.body?.paidAt) || new Date();
    await assertOpen(companyId, paidAt, 'The payment');
    const amount = fromCents(amountC);
    try {
      await prisma.$transaction(async (tx) => {
        // Claimed in the statement that checks it: two payments at once cannot
        // both fit, and the total paid is added to, never overwritten.
        const took = await tx.$executeRaw`UPDATE supplier_bills
          -- MySQL applies SET left to right: status is decided from amount_paid before it changes.
          SET status = CASE WHEN amount_paid + ${amount} >= total THEN 'PAID' ELSE 'PART_PAID' END,
            amount_paid = amount_paid + ${amount}
          WHERE id = ${bill.id} AND company_id = ${companyId} AND status IN ('OPEN', 'PART_PAID') AND amount_paid + ${amount} <= total`;
        if (took !== 1) {
          const now = await tx.supplierBill.findUnique({ where: { id: bill.id } });
          const left = now ? fromCents(toCents(now.total) - toCents(now.amountPaid)) : 0;
          throw new HttpError(409, left > 0 ? `Only ${left.toLocaleString()} is owed on ${bill.number}.` : `${bill.number} is already paid.`);
        }
        await tx.supplierBillPayment.create({ data: { companyId, billId: bill.id, amount, paidFrom, paidAt, reference: String(req.body?.reference || '').trim().slice(0, 100) || null, createdBy: deps.getActor(req), requestKey } });
      });
    } catch (e: any) {
      if (e?.code === 'P2002' && requestKey) return res.json({ ok: true, repeated: true }); // the same key raced itself
      throw e;
    }
    deps.audit(req, 'PAY', 'SupplierBill', bill.id, bill.number, `Paid ${amount.toLocaleString()} on ${bill.number} from ${paidFrom.toLowerCase().replace('_', ' ')}.`);
    changed(companyId);
    res.json({ ok: true });
  }));

  app.post('/api/accounting/bill-payments/:id/void', route('accounting', 'manage', async (req, res, companyId) => {
    const p = await prisma.supplierBillPayment.findFirst({ where: { id: parseInt(req.params.id), companyId, voidedAt: null } });
    if (!p) throw new HttpError(404, 'Payment not found.');
    await assertOpen(companyId, new Date(), 'Voiding');
    await prisma.$transaction(async (tx) => {
      // Only the first void of a payment counts; the bill is reduced relative to itself.
      const done = await tx.supplierBillPayment.updateMany({ where: { id: p.id, voidedAt: null }, data: { voidedAt: new Date() } });
      if (done.count !== 1) throw new HttpError(409, 'This payment is already voided.');
      await tx.$executeRaw`UPDATE supplier_bills
          SET status = CASE WHEN status = 'VOID' THEN 'VOID' WHEN amount_paid - ${num(p.amount)} <= 0 THEN 'OPEN' ELSE 'PART_PAID' END,
            amount_paid = GREATEST(0, amount_paid - ${num(p.amount)})
        WHERE id = ${p.billId}`;
    });
    changed(companyId);
    res.json({ ok: true });
  }));

  // ── Petty cash ──

  const pettyView = async (companyId: number) => {
    const list = await prisma.pettyCashRequest.findMany({ where: { companyId }, orderBy: { id: 'desc' }, take: 300 });
    const spend = await prisma.expense.groupBy({ by: ['pettyCashId'], where: { companyId, status: 'RECORDED', pettyCashId: { not: null } }, _sum: { amount: true } });
    const spent = new Map(spend.map(s => [s.pettyCashId, num(s._sum.amount)]));
    return list.map(r => {
      const s = num(r.spentAmount) || spent.get(r.id) || 0;
      return { ...r, amount: num(r.amount), approvedAmount: r.approvedAmount === null ? null : num(r.approvedAmount), issuedAmount: r.issuedAmount === null ? null : num(r.issuedAmount), returnedAmount: num(r.returnedAmount), spent: s, left: round2(num(r.issuedAmount) - s - num(r.returnedAmount)) };
    });
  };

  app.get('/api/accounting/petty-cash', route('expenses', 'view', async (_req, res, companyId) => { res.json(await pettyView(companyId)); }));

  app.post('/api/accounting/petty-cash', route('expenses', 'create', async (req, res, companyId) => {
    const amount = round2(num(req.body?.amount));
    const reason = String(req.body?.reason || '').trim();
    if (!(amount > 0)) throw new HttpError(400, 'Enter how much is needed.');
    if (!reason) throw new HttpError(400, 'Say what it is for.');
    const n = await nextNumber(prisma, companyId, 'petty');
    const r = await prisma.pettyCashRequest.create({ data: { companyId, number: `PC-${String(n).padStart(5, '0')}`, requestedBy: deps.getActor(req), reason: reason.slice(0, 255), amount } });
    res.status(201).json(r);
  }));

  const pettyFind = async (companyId: number, id: string) => {
    const r = await prisma.pettyCashRequest.findFirst({ where: { id: parseInt(id), companyId } });
    if (!r) throw new HttpError(404, 'Petty cash request not found.');
    return r;
  };

  app.post('/api/accounting/petty-cash/:id/decide', route('accounting', 'manage', async (req, res, companyId) => {
    const r = await pettyFind(companyId, req.params.id);
    if (r.status !== 'PENDING') throw new HttpError(409, `${r.number} has already been decided.`);
    const approve = !!req.body?.approve;
    const approvedAmount = approve ? round2(num(req.body?.amount) || num(r.amount)) : null;
    if (approve && !(approvedAmount! > 0)) throw new HttpError(400, 'Enter the amount approved.');
    await prisma.pettyCashRequest.update({ where: { id: r.id }, data: { status: approve ? 'APPROVED' : 'DECLINED', approvedAmount, decidedBy: deps.getActor(req), decidedAt: new Date(), decisionNote: String(req.body?.note || '').trim().slice(0, 255) || null } });
    res.json({ ok: true });
  }));

  app.post('/api/accounting/petty-cash/:id/issue', route('accounting', 'manage', async (req, res, companyId) => {
    const r = await pettyFind(companyId, req.params.id);
    if (r.status !== 'APPROVED') throw new HttpError(409, `${r.number} is not approved.`);
    const amount = round2(num(req.body?.amount) || num(r.approvedAmount));
    if (!(amount > 0)) throw new HttpError(400, 'Enter the amount handed over.');
    if (toCents(amount) > toCents(r.approvedAmount)) throw new HttpError(400, `Only ${num(r.approvedAmount).toLocaleString()} was approved for ${r.number}.`);
    const from = String(req.body?.from || 'CASH');
    if (!['CASH', 'BANK', 'MOBILE_MONEY'].includes(from)) throw new HttpError(400, 'Choose where the money came from.');
    const done = await prisma.pettyCashRequest.updateMany({ where: { id: r.id, status: 'APPROVED' }, data: { status: 'ISSUED', issuedAmount: amount, issuedFrom: from, issuedBy: deps.getActor(req), issuedAt: new Date() } });
    if (done.count !== 1) throw new HttpError(409, `${r.number} was changed by someone else. Refresh and try again.`);
    changed(companyId);
    res.json({ ok: true });
  }));

  app.post('/api/accounting/petty-cash/:id/settle', route('accounting', 'manage', async (req, res, companyId) => {
    const r = await pettyFind(companyId, req.params.id);
    if (r.status !== 'ISSUED') throw new HttpError(409, `${r.number} has no money out.`);
    const left = fromCents(toCents(r.issuedAmount) - toCents(r.spentAmount));
    const returned = round2(req.body?.returned === undefined ? left : num(req.body.returned));
    if (returned < 0 || toCents(returned) > toCents(left)) throw new HttpError(400, `Between 0 and ${left.toLocaleString()} can come back.`);
    const into = String(req.body?.into || 'CASH');
    if (!['CASH', 'BANK', 'MOBILE_MONEY'].includes(into)) throw new HttpError(400, 'Choose where the change went.');
    // Anything not spent and not returned is a shortfall: it stays out on the
    // books (in petty cash) rather than being quietly written off.
    // Settled only if nothing was spent from it meanwhile (the spend check runs in the same kind of statement).
    const done = await prisma.$executeRaw`UPDATE petty_cash_requests SET status = 'SETTLED', returned_amount = ${returned},
        returned_into = ${returned > 0 ? into : null}, settled_at = NOW(3)
      WHERE id = ${r.id} AND status = 'ISSUED' AND spent_amount + ${returned} <= COALESCE(issued_amount, 0)`;
    if (done !== 1) throw new HttpError(409, `${r.number} changed while you were settling it. Refresh and try again.`);
    changed(companyId);
    res.json({ ok: true, shortfall: round2(left - returned) });
  }));

  app.post('/api/accounting/petty-cash/:id/cancel', route('expenses', 'create', async (req, res, companyId) => {
    const r = await pettyFind(companyId, req.params.id);
    if (!['PENDING', 'APPROVED'].includes(r.status)) throw new HttpError(409, `${r.number} can no longer be cancelled.`);
    await prisma.pettyCashRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED' } });
    res.json({ ok: true });
  }));

  // ── Chart of accounts ──

  /** Balances per account up to a date (debit minus credit). */
  async function balances(companyId: number, opts: { from?: Date | null; to?: Date | null } = {}) {
    const dateFilter: any = {};
    if (opts.from) dateFilter.gte = opts.from;
    if (opts.to) dateFilter.lte = opts.to;
    const rows = await prisma.journalLine.groupBy({
      by: ['accountId'],
      where: { companyId, entry: { status: 'POSTED', ...(opts.from || opts.to ? { date: dateFilter } : {}) } },
      _sum: { debit: true, credit: true },
    });
    return new Map(rows.map(r => [r.accountId, { debit: num(r._sum.debit), credit: num(r._sum.credit) }]));
  }
  // A date asked for means the whole of that day on the business's clock.
  const fromDay = (v: unknown) => (isDay(v) ? startOfDay(v) : parseDate(v));
  const toDay = (v: unknown) => (isDay(v) ? endOfDay(v) : parseDate(v));

  app.get('/api/accounting/accounts', route('accounting', 'view', async (_req, res, companyId) => {
    await syncLedger(prisma, companyId);
    const [accounts, bal] = await Promise.all([prisma.ledgerAccount.findMany({ where: { companyId }, orderBy: { code: 'asc' } }), balances(companyId)]);
    res.json(accounts.map(a => {
      const b = bal.get(a.id) || { debit: 0, credit: 0 };
      const normal = a.type === 'ASSET' || a.type === 'EXPENSE' ? 1 : -1;
      return { ...a, debit: b.debit, credit: b.credit, balance: round2((b.debit - b.credit) * normal) };
    }));
  }));

  app.post('/api/accounting/accounts', route('accounting', 'manage', async (req, res, companyId) => {
    await ensureBooks(prisma, companyId);
    const code = String(req.body?.code || '').trim().slice(0, 20);
    const name = String(req.body?.name || '').trim().slice(0, 120);
    const type = String(req.body?.type || '');
    if (!code || !name) throw new HttpError(400, 'An account needs a code and a name.');
    if (!ACCOUNT_TYPES.includes(type)) throw new HttpError(400, 'Choose the account type.');
    const a = await prisma.ledgerAccount.create({ data: { companyId, code, name, type, description: String(req.body?.description || '').trim().slice(0, 255) || null } }).catch((e: any) => {
      if (e?.code === 'P2002') throw new HttpError(409, 'That account code is already used.');
      throw e;
    });
    res.status(201).json(a);
  }));

  app.patch('/api/accounting/accounts/:id', route('accounting', 'manage', async (req, res, companyId) => {
    const a = await prisma.ledgerAccount.findFirst({ where: { id: parseInt(req.params.id), companyId } });
    if (!a) throw new HttpError(404, 'Account not found.');
    const data: any = {};
    if (req.body?.name !== undefined) data.name = String(req.body.name).trim().slice(0, 120) || a.name;
    if (req.body?.code !== undefined) data.code = String(req.body.code).trim().slice(0, 20) || a.code;
    if (req.body?.description !== undefined) data.description = String(req.body.description).trim().slice(0, 255) || null;
    if (req.body?.isActive !== undefined) {
      if (a.systemKey && !req.body.isActive) throw new HttpError(400, 'YourHires posts to this account itself, so it cannot be switched off.');
      data.isActive = !!req.body.isActive;
    }
    await prisma.ledgerAccount.update({ where: { id: a.id }, data }).catch((e: any) => {
      if (e?.code === 'P2002') throw new HttpError(409, 'That account code is already used.');
      throw e;
    });
    res.json({ ok: true });
  }));

  // ── Journal ──

  app.get('/api/accounting/journal', route('accounting', 'view', async (req, res, companyId) => {
    await syncLedger(prisma, companyId);
    const where: any = { companyId };
    const from = fromDay(req.query.from), to = toDay(req.query.to);
    if (from || to) where.date = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    if (req.query.sourceType) where.sourceType = String(req.query.sourceType);
    if (req.query.q) where.OR = [{ memo: { contains: String(req.query.q) } }, { reference: { contains: String(req.query.q) } }];
    const entries = await prisma.journalEntry.findMany({
      where, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: 500,
      include: { lines: { include: { account: { select: { code: true, name: true } } } } },
    });
    res.json(entries.map(e => ({ ...e, lines: e.lines.map(l => ({ ...l, debit: num(l.debit), credit: num(l.credit) })), total: round2(e.lines.reduce((s, l) => s + num(l.debit), 0)) })));
  }));

  /**
   * A journal typed in by hand. Opening balances are one too: their difference
   * goes to "Opening balances & owner equity" so they always balance.
   */
  app.post('/api/accounting/journal', route('accounting', 'manage', async (req, res, companyId) => {
    const acc = await ensureBooks(prisma, companyId);
    const opening = !!req.body?.opening;
    const date = parseDate(req.body?.date) || new Date();
    const memo = String(req.body?.memo || (opening ? 'Opening balances' : '')).trim().slice(0, 255);
    if (!memo) throw new HttpError(400, 'Say what the entry is for.');
    const raw: any[] = Array.isArray(req.body?.lines) ? req.body.lines : [];
    const accountIds = new Set((await prisma.ledgerAccount.findMany({ where: { companyId }, select: { id: true } })).map(a => a.id));
    await assertOpen(companyId, date, 'The entry');
    let lines = raw.map(l => ({ accountId: parseInt(l.accountId), debit: fromCents(toCents(l.debit)), credit: fromCents(toCents(l.credit)), memo: String(l.memo || '').trim().slice(0, 255) || null }))
      .filter(l => l.debit || l.credit);
    for (const l of lines) {
      if (!accountIds.has(l.accountId)) throw new HttpError(400, 'Every line needs an account.');
      if (l.debit < 0 || l.credit < 0 || (l.debit && l.credit)) throw new HttpError(400, 'Each line is either a debit or a credit, not both.');
    }
    const drC = lines.reduce((s, l) => s + toCents(l.debit), 0), crC = lines.reduce((s, l) => s + toCents(l.credit), 0);
    if (opening && drC !== crC) {
      const diffC = drC - crC;
      lines.push({ accountId: acc.get('OPENING')!.id, debit: diffC < 0 ? fromCents(-diffC) : 0, credit: diffC > 0 ? fromCents(diffC) : 0, memo: 'Balancing figure' });
    }
    if (lines.length < 2) throw new HttpError(400, 'An entry needs at least two lines.');
    // Exactly equal in whole cents: one cent either way is refused.
    const totalDrC = lines.reduce((s, l) => s + toCents(l.debit), 0), totalCrC = lines.reduce((s, l) => s + toCents(l.credit), 0);
    if (totalDrC !== totalCrC) throw new HttpError(400, `Debits (${fromCents(totalDrC).toLocaleString()}) and credits (${fromCents(totalCrC).toLocaleString()}) must be equal.`);
    const totalDr = fromCents(totalDrC);
    const e = await prisma.$transaction(async (tx) => {
      const created = await tx.journalEntry.create({ data: { companyId, date, memo, reference: String(req.body?.reference || '').trim().slice(0, 100) || null, sourceType: opening ? 'OPENING' : 'MANUAL', createdBy: deps.getActor(req) } });
      await tx.journalLine.createMany({ data: lines.map(l => ({ ...l, companyId, entryId: created.id })) });
      return created;
    });
    deps.audit(req, 'CREATE', 'JournalEntry', e.id, memo, `${opening ? 'Opening balances' : 'Journal entry'} posted: ${totalDr.toLocaleString()} each side.`);
    res.status(201).json(e);
  }));

  /**
   * Voiding a manual journal posts its exact opposite, dated when it is voided.
   * The original stays as posted, so a report for its period reads the same
   * after the void as before it.
   */
  app.post('/api/accounting/journal/:id/void', route('accounting', 'manage', async (req, res, companyId) => {
    const e = await prisma.journalEntry.findFirst({ where: { id: parseInt(req.params.id), companyId }, include: { lines: true } });
    if (!e) throw new HttpError(404, 'Entry not found.');
    if (e.sourceType !== 'MANUAL' && e.sourceType !== 'OPENING') throw new HttpError(400, 'This entry comes from a record. Change or void that record instead.');
    if (e.voidedAt || e.status === 'VOID') throw new HttpError(400, 'Already voided.');
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new HttpError(400, 'Say why it is being voided.');
    const date = parseDate(req.body?.date) || new Date();
    await assertOpen(companyId, date, 'The reversal');
    await prisma.$transaction(async (tx) => {
      const done = await tx.journalEntry.updateMany({ where: { id: e.id, voidedAt: null }, data: { voidedAt: new Date(), voidReason: reason.slice(0, 255) } });
      if (done.count !== 1) throw new HttpError(409, 'Already voided.');
      const rev = await tx.journalEntry.create({
        data: { companyId, date, memo: `Reversal: ${e.memo}`.slice(0, 255), reference: e.reference, sourceType: e.sourceType, sourceKey: e.sourceKey ? `${e.sourceKey}:REV` : null, kind: 'REVERSAL', reversalOfId: e.id, createdBy: deps.getActor(req) },
      });
      await tx.journalLine.createMany({ data: e.lines.map(l => ({ companyId, entryId: rev.id, accountId: l.accountId, debit: l.credit, credit: l.debit, memo: l.memo })) });
    });
    deps.audit(req, 'VOID', 'JournalEntry', e.id, e.memo, `Journal entry reversed: ${reason}.`);
    res.json({ ok: true });
  }));

  // ── Closing a period ──

  app.get('/api/accounting/period-lock', route('accounting', 'view', async (_req, res, companyId) => {
    res.json({ lockedUntil: await lockOf(companyId) });
  }));

  /** Closes the books up to a date (or reopens them with null). */
  app.put('/api/accounting/period-lock', route('accounting', 'manage', async (req, res, companyId) => {
    const raw = req.body?.lockedUntil;
    let until: Date | null = null;
    if (raw) {
      const d = parseDate(raw);
      if (!d) throw new HttpError(400, 'The date is not valid.');
      until = endOfDay(d.toISOString().slice(0, 10));
      if (until.getTime() > Date.now() + 86_400_000) throw new HttpError(400, 'A period can only be closed once it has ended.');
      // Bring the books up to date first, so everything up to the date is in.
      await syncLedger(prisma, companyId);
      // A period whose records are not all posted cannot be closed: its figures
      // would be frozen incomplete. Whatever the sync just reported, check the
      // standing exceptions too (one left from an earlier sync still counts).
      const open = await ledgerExceptions(prisma, companyId);
      if (open.length) {
        throw new HttpError(409, `${open.length} record${open.length === 1 ? '' : 's'} could not be posted (${open.slice(0, 3).map(x => x.sourceKey).join(', ')}${open.length > 3 ? ', …' : ''}). Correct ${open.length === 1 ? 'it' : 'them'} under Close & reconcile, then close the period.`);
      }
    }
    await prisma.company.update({ where: { id: companyId }, data: { booksLockedUntil: until } });
    deps.audit(req, 'PERIOD_LOCK', 'Company', companyId, 'Books', until ? `Books closed up to ${until.toISOString().slice(0, 10)}.` : 'Books reopened.');
    res.json({ lockedUntil: until });
  }));

  // ── Exceptions and receivables reconciliation ──

  app.get('/api/accounting/exceptions', route('accounting', 'view', async (_req, res, companyId) => {
    await syncLedger(prisma, companyId);
    res.json({ ledger: await ledgerExceptions(prisma, companyId), receivables: await receivablesReconciliation(prisma, companyId) });
  }));

  /**
   * Settles a receivables difference from before the books began, deliberately:
   * Dr Opening balances / Cr Receivables for that invoice. Nothing is invented
   * without someone choosing it here.
   */
  app.post('/api/accounting/receivables/:invoiceId/settle-before-books', route('accounting', 'manage', async (req, res, companyId) => {
    const acc = await ensureBooks(prisma, companyId);
    const invoiceId = parseInt(req.params.invoiceId);
    if (!Number.isFinite(invoiceId)) throw new HttpError(404, 'Invoice not found.');
    const note = String(req.body?.note || '').trim();
    if (!note) throw new HttpError(400, 'Say how it was settled (for the record).');
    const lock = await lockOf(companyId);
    // The difference is worked out again inside the transaction, with the
    // invoice row locked, so two requests at once settle it only once: the
    // second waits for the first, then finds nothing left to settle.
    // READ COMMITTED lets it see the first one's entry once the lock is free.
    const { e, row } = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM invoices WHERE id = ${invoiceId} AND company_id = ${companyId} FOR UPDATE`;
      if (!locked.length) throw new HttpError(404, 'Invoice not found.');
      const row = (await receivablesReconciliation(tx, companyId, invoiceId)).find(r => r.invoiceId === invoiceId);
      if (!row) throw new HttpError(409, 'This invoice already agrees with the books.');
      if (row.difference <= 0) throw new HttpError(400, 'The books show less owed than the invoice register; correct the invoice or its payments instead.');
      const date = lock && row.issueDate <= lock ? new Date(lock.getTime() + 1) : row.issueDate;
      const created = await tx.journalEntry.create({
        data: { companyId, date, memo: `Settled before the books began: ${row.referenceNumber} — ${note}`.slice(0, 255), reference: row.referenceNumber, sourceType: 'OPENING', sourceKey: `CUTOVER:${invoiceId}`, createdBy: deps.getActor(req) },
      });
      await tx.journalLine.createMany({ data: [
        { companyId, entryId: created.id, accountId: acc.get('OPENING')!.id, debit: row.difference, credit: 0, memo: row.customerName },
        { companyId, entryId: created.id, accountId: acc.get('AR')!.id, debit: 0, credit: row.difference, memo: row.customerName },
      ] });
      return { e: created, row };
    }, { isolationLevel: 'ReadCommitted' });
    deps.audit(req, 'CUTOVER', 'Invoice', invoiceId, row.referenceNumber, `Receivable of ${row.difference.toLocaleString()} settled as before the books began: ${note}.`);
    res.status(201).json({ ok: true, entryId: e.id });
  }));

  app.post('/api/accounting/sync', route('accounting', 'view', async (_req, res, companyId) => {
    res.json(await syncLedger(prisma, companyId));
  }));

  // ── Reports ──

  const accountRows = async (companyId: number, opts: { from?: Date | null; to?: Date | null }) => {
    const [accounts, bal] = await Promise.all([prisma.ledgerAccount.findMany({ where: { companyId }, orderBy: { code: 'asc' } }), balances(companyId, opts)]);
    return accounts.map(a => {
      const b = bal.get(a.id) || { debit: 0, credit: 0 };
      return { id: a.id, code: a.code, name: a.name, type: a.type, systemKey: a.systemKey, debit: round2(b.debit), credit: round2(b.credit), net: round2(b.debit - b.credit) };
    });
  };

  app.get('/api/accounting/reports/trial-balance', route('accounting', 'view', async (req, res, companyId) => {
    await syncLedger(prisma, companyId);
    const asOf = toDay(req.query.asOf) || new Date();
    const rows = (await accountRows(companyId, { to: asOf })).filter(r => r.debit || r.credit)
      .map(r => ({ ...r, debitBalance: r.net > 0 ? r.net : 0, creditBalance: r.net < 0 ? -r.net : 0 }));
    const tdC = rows.reduce((s, r) => s + toCents(r.debitBalance), 0), tcC = rows.reduce((s, r) => s + toCents(r.creditBalance), 0);
    res.json({ asOf, rows, totalDebit: fromCents(tdC), totalCredit: fromCents(tcC), balanced: tdC === tcC, ...(await completeness(companyId)) });
  }));

  app.get('/api/accounting/reports/profit-loss', route('accounting', 'view', async (req, res, companyId) => {
    await syncLedger(prisma, companyId);
    const now = new Date();
    const from = fromDay(req.query.from) || startOfDay(`${dayOf(now).slice(0, 7)}-01`);
    const to = toDay(req.query.to) || now;
    const rows = await accountRows(companyId, { from, to });
    const income = rows.filter(r => r.type === 'INCOME' && r.net).map(r => ({ ...r, amount: -r.net }));
    const expenses = rows.filter(r => r.type === 'EXPENSE' && r.net).map(r => ({ ...r, amount: r.net }));
    const cogsKeys = new Set(['COGS']);
    const totalIncome = round2(income.reduce((s, r) => s + r.amount, 0));
    const costOfSales = round2(expenses.filter(r => cogsKeys.has(r.systemKey || '')).reduce((s, r) => s + r.amount, 0));
    const operating = expenses.filter(r => !cogsKeys.has(r.systemKey || ''));
    const totalOperating = round2(operating.reduce((s, r) => s + r.amount, 0));
    res.json({
      from, to, income, totalIncome,
      costOfSales: expenses.filter(r => cogsKeys.has(r.systemKey || '')), totalCostOfSales: costOfSales,
      grossProfit: round2(totalIncome - costOfSales),
      expenses: operating, totalExpenses: totalOperating,
      netProfit: round2(totalIncome - costOfSales - totalOperating),
      ...(await completeness(companyId)),
    });
  }));

  app.get('/api/accounting/reports/balance-sheet', route('accounting', 'view', async (req, res, companyId) => {
    await syncLedger(prisma, companyId);
    const asOf = toDay(req.query.asOf) || new Date();
    const rows = await accountRows(companyId, { to: asOf });
    const assets = rows.filter(r => r.type === 'ASSET' && r.net).map(r => ({ ...r, amount: r.net }));
    const liabilities = rows.filter(r => r.type === 'LIABILITY' && r.net).map(r => ({ ...r, amount: -r.net }));
    const equity = rows.filter(r => r.type === 'EQUITY' && r.net).map(r => ({ ...r, amount: -r.net }));
    // Profit not yet closed off: income less expenses, all time to this date.
    const earnings = round2(-rows.filter(r => r.type === 'INCOME' || r.type === 'EXPENSE').reduce((s, r) => s + r.net, 0));
    const totalAssets = round2(assets.reduce((s, r) => s + r.amount, 0));
    const totalLiabilities = round2(liabilities.reduce((s, r) => s + r.amount, 0));
    const totalEquity = round2(equity.reduce((s, r) => s + r.amount, 0) + earnings);
    res.json({ asOf, assets, liabilities, equity, earnings, totalAssets, totalLiabilities, totalEquity, balanced: toCents(totalAssets) === toCents(totalLiabilities) + toCents(totalEquity), ...(await completeness(companyId)) });
  }));

  app.get('/api/accounting/reports/general-ledger', route('accounting', 'view', async (req, res, companyId) => {
    await syncLedger(prisma, companyId);
    const account = await prisma.ledgerAccount.findFirst({ where: { id: parseInt(String(req.query.accountId)), companyId } });
    if (!account) throw new HttpError(404, 'Choose an account.');
    const from = fromDay(req.query.from), to = toDay(req.query.to) || new Date();
    const normal = account.type === 'ASSET' || account.type === 'EXPENSE' ? 1 : -1;
    let opening = 0;
    if (from) {
      const ob = (await balances(companyId, { to: new Date(from.getTime() - 1) })).get(account.id);
      opening = ob ? round2((ob.debit - ob.credit) * normal) : 0;
    }
    const where = { companyId, accountId: account.id, entry: { status: 'POSTED', date: { ...(from ? { gte: from } : {}), lte: to } } };
    // The closing balance comes from every movement in the period, however many.
    const [sum, count] = await Promise.all([prisma.journalLine.aggregate({ where, _sum: { debit: true, credit: true } }), prisma.journalLine.count({ where })]);
    const closing = fromCents(toCents(opening) + (toCents(sum._sum.debit) - toCents(sum._sum.credit)) * normal);
    // The detail is paged in a stable order; each page starts from the balance before it.
    const PAGE = 2000;
    const page = Math.max(0, parseInt(String(req.query.page || '0')) || 0);
    const order = [{ entry: { date: 'asc' as const } }, { entryId: 'asc' as const }, { id: 'asc' as const }];
    let runC = toCents(opening);
    if (page > 0) {
      const before = await prisma.journalLine.findMany({ where, orderBy: order, take: page * PAGE, select: { debit: true, credit: true } });
      runC += before.reduce((s, l) => s + (toCents(l.debit) - toCents(l.credit)) * normal, 0);
    }
    const lines = await prisma.journalLine.findMany({
      where, orderBy: order, skip: page * PAGE, take: PAGE,
      include: { entry: { select: { id: true, date: true, memo: true, reference: true, sourceType: true } } },
    });
    const rows = lines.map(l => {
      runC += (toCents(l.debit) - toCents(l.credit)) * normal;
      return { id: l.id, entryId: l.entry.id, date: l.entry.date, memo: l.memo || l.entry.memo, entryMemo: l.entry.memo, reference: l.entry.reference, sourceType: l.entry.sourceType, debit: num(l.debit), credit: num(l.credit), balance: fromCents(runC) };
    });
    res.json({ account, from, to, opening, closing, rows, page, pages: Math.max(1, Math.ceil(count / PAGE)), lineCount: count, ...(await completeness(companyId)) });
  }));
}
