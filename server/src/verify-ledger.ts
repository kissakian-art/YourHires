/**
 * Acceptance checks for the general ledger, one per finding in
 * GENERAL_LEDGER_AUDIT.md. Runs against a throwaway business in the real
 * database and the running API (http://localhost:20090), then removes it.
 *
 *   npx ts-node --transpile-only src/verify-ledger.ts
 *
 * Exits non-zero if any check fails.
 */
import 'dotenv/config';
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import { syncLedger, ensureBooks } from './ledger';

const prisma = new PrismaClient();
const API = process.env.VERIFY_API || 'http://localhost:20090';
let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failures++;
};
const day = (s: string) => new Date(`${s}T10:00:00Z`);

async function main() {
  const tag = `LV${Date.now()}`;
  const company = await prisma.company.create({
    data: { name: `Ledger verify ${tag}`, publicSlug: `ledger-verify-${tag.toLowerCase()}`, ledgerStartedAt: day('2026-01-01'), vatRegistered: true },
  });
  const C = company.id;
  const user = await prisma.user.create({ data: { username: `lv_${tag}`, email: `${tag}@verify.invalid`, password: 'x', isActive: true } });
  await prisma.userProfile.create({ data: { userId: user.id, companyId: C, role: 'Admin' } });
  const token = crypto.randomBytes(24).toString('hex');
  await prisma.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) } });
  const http = async (method: string, path: string, body?: any) => {
    const r = await fetch(`${API}/api/accounting${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-session-token': token }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as any };
  };
  const acc = await ensureBooks(prisma, C);
  const id = (k: string) => acc.get(k)!.id;
  /** Account balance (debit − credit) of posted lines up to a date. */
  const bal = async (key: string, upTo?: Date) => {
    const s = await prisma.journalLine.aggregate({ where: { companyId: C, accountId: id(key), entry: { status: 'POSTED', ...(upTo ? { date: { lte: upTo } } : {}) } }, _sum: { debit: true, credit: true } });
    return Math.round((Number(s._sum.debit || 0) - Number(s._sum.credit || 0)) * 100) / 100;
  };
  const sync = () => syncLedger(prisma, C);

  try {
    const customer = await prisma.customer.create({ data: { companyId: C, name: 'Verify Customer', contactInfo: '-' } });
    const supplier = await prisma.supplier.create({ data: { companyId: C, name: 'Verify Supplier' } });
    const cons = await prisma.consumable.create({ data: { companyId: C, name: 'Verify Water', costPrice: 40, unitPrice: 100, stockQty: 10 } as any });

    console.log('1. A consumable sale posts its cost once and leaves cash alone');
    const inv = await prisma.invoice.create({
      data: {
        companyId: C, referenceNumber: `${tag}-INV1`, customerId: customer.id, customerName: customer.name, invoiceType: 'MANUAL',
        subtotal: 100, taxTotal: 0, amount: 100, issueDate: day('2026-11-05'), dueDate: day('2026-12-05'), description: 'Sale on account',
        lineItems: { create: [{ itemType: 'consumable', consumableId: cons.id, description: 'Water', quantity: 1, unitPrice: 100, lineNet: 100, lineTax: 0, lineTotal: 100 }] },
      },
    });
    await prisma.consumableLog.create({ data: { consumableId: cons.id, action: 'use', quantity: 1, operator: 'verify', notes: `Sold on invoice ${inv.referenceNumber}.` } });
    // What dispatch used to write alongside: an "internal" expense for the same cost.
    await prisma.expense.create({ data: { companyId: C, amount: 40, expenseCategory: 'Cost of Goods Sold', expenseDate: '2026-11-05', paymentMethod: 'internal', notes: 'COGS (old dispatch row)' } });
    await sync();
    check('cost of sales is 40', (await bal('COGS')) === 40, `got ${await bal('COGS')}`);
    check('stock is reduced by 40', (await bal('INVENTORY')) === -40, `got ${await bal('INVENTORY')}`);
    check('cash is untouched', (await bal('CASH')) === 0, `got ${await bal('CASH')}`);
    check('no second cost in general expenses', (await bal('GENERAL_EXPENSE')) === 0, `got ${await bal('GENERAL_EXPENSE')}`);

    console.log('2. A later cost change does not re-price the sale');
    await prisma.consumable.update({ where: { id: cons.id }, data: { costPrice: 60 } });
    const r2 = await sync();
    check('cost of sales still 40', (await bal('COGS')) === 40, `got ${await bal('COGS')}`);
    check('nothing re-posted', r2.posted === 0 && r2.corrected === 0 && r2.reversed === 0, JSON.stringify(r2));

    console.log('3. A record that stops adding up keeps its last good entry');
    const before = await prisma.ledgerSourceState.findUnique({ where: { companyId_sourceKey: { companyId: C, sourceKey: `INVOICE:${inv.id}` } } });
    await prisma.invoice.update({ where: { id: inv.id }, data: { amount: 105 } });
    const r3 = await sync();
    const after = await prisma.ledgerSourceState.findUnique({ where: { companyId_sourceKey: { companyId: C, sourceKey: `INVOICE:${inv.id}` } } });
    const entryStill = before?.currentEntryId ? await prisma.journalEntry.findUnique({ where: { id: before.currentEntryId } }) : null;
    check('it is reported as not posted', r3.invalid.some(x => x.sourceKey === `INVOICE:${inv.id}`), JSON.stringify(r3.invalid));
    check('its earlier entry is still there', !!entryStill && after?.currentEntryId === before?.currentEntryId && after?.status === 'INVALID');
    check('receivables still 100', (await bal('AR')) === 100, `got ${await bal('AR')}`);
    const tb3 = await http('GET', '/reports/trial-balance');
    check('the trial balance says incomplete', tb3.body.complete === false, JSON.stringify({ status: tb3.status, complete: tb3.body.complete }));
    await prisma.invoice.update({ where: { id: inv.id }, data: { amount: 100 } });
    const r3b = await sync();
    check('fixed again: back to OK without re-posting', r3b.posted === 0 && r3b.corrected === 0 && (await prisma.ledgerSourceState.findUnique({ where: { id: after!.id } }))?.status === 'OK', JSON.stringify(r3b));

    console.log('4. A void in a later period leaves the earlier period as reported');
    const j = await http('POST', '/journal', { date: '2026-11-15', memo: 'Owner put money in', lines: [{ accountId: id('BANK'), debit: 500 }, { accountId: id('OPENING'), credit: 500 }] });
    check('manual journal posted', j.status === 201, JSON.stringify(j.body));
    const novBank = await bal('BANK', day('2026-11-30'));
    const v = await http('POST', `/journal/${j.body.id}/void`, { reason: 'verify', date: '2026-12-05' });
    check('void accepted', v.status === 200, JSON.stringify(v.body));
    check('November bank unchanged after a December void', (await bal('BANK', day('2026-11-30'))) === novBank, `before ${novBank} after ${await bal('BANK', day('2026-11-30'))}`);
    check('December shows the reversal', (await bal('BANK', day('2026-12-31'))) === novBank - 500);
    const orig = await prisma.journalEntry.findUnique({ where: { id: j.body.id } });
    check('the original stays posted', orig?.status === 'POSTED' && !!orig?.voidedAt);

    console.log('5. Old paid invoices are not settled by invention');
    const legacy = await prisma.invoice.create({
      data: { companyId: C, referenceNumber: `${tag}-OLD`, customerName: customer.name, invoiceType: 'MANUAL', amount: 200, subtotal: 200, amountPaid: 0, status: 'Paid',
        issueDate: day('2025-06-01'), dueDate: day('2025-07-01'), description: 'Old paid invoice' },
    });
    const part = await prisma.invoice.create({
      data: { companyId: C, referenceNumber: `${tag}-PART`, customerName: customer.name, invoiceType: 'MANUAL', amount: 300, subtotal: 300, amountPaid: 250, status: 'Part Paid',
        paymentDate: day('2025-08-01'), paymentMethod: 'Cash', issueDate: day('2025-07-15'), dueDate: day('2025-08-15'), description: 'Old part payment then a new one',
        payments: { create: [{ companyId: C, amount: 100, paymentMethod: 'Bank Transfer', paymentDate: day('2026-11-20'), paymentKey: `${tag}-p1` }] } },
    });
    await sync();
    check('no deposit invented for a manual invoice', (await bal('DEPOSITS')) === 0, `got ${await bal('DEPOSITS')}`);
    let rec = await http('GET', '/exceptions');
    const recRows = rec.body.receivables || [];
    check('the paid-with-no-record invoice is listed', recRows.some((r: any) => r.invoiceId === legacy.id && r.difference === 200), JSON.stringify(recRows));
    check('the old part payment is listed, not guessed', recRows.some((r: any) => r.invoiceId === part.id && r.difference === 150), JSON.stringify(recRows));
    const st = await http('POST', `/receivables/${legacy.id}/settle-before-books`, { note: 'cash, old book' });
    check('settling it deliberately is accepted', st.status === 201, JSON.stringify(st.body));
    rec = await http('GET', '/exceptions');
    check('…and it no longer differs', !(rec.body.receivables || []).some((r: any) => r.invoiceId === legacy.id));
    const undo = await http('POST', `/journal/${st.body.entryId}/void`, { reason: 'settled by mistake' });
    check('reversing that settlement is accepted', undo.status === 200, JSON.stringify(undo.body));
    rec = await http('GET', '/exceptions');
    const back = (rec.body.receivables || []).find((r: any) => r.invoiceId === legacy.id);
    check('…and the invoice is owed 200 again (not −200)', back?.books === 200 && back?.difference === 200, JSON.stringify(back));
    const twice = await Promise.all([1, 2].map(() => http('POST', `/receivables/${legacy.id}/settle-before-books`, { note: 'cash, old book' })));
    const arId = (await prisma.ledgerAccount.findFirst({ where: { companyId: C, systemKey: 'AR' } }))!.id;
    const cutLines = await prisma.journalLine.findMany({ where: { companyId: C, accountId: arId, entry: { sourceKey: { in: [`CUTOVER:${legacy.id}`, `CUTOVER:${legacy.id}:REV`] } } } });
    const arCredit = cutLines.reduce((s, l) => s + Number(l.credit) - Number(l.debit), 0);
    check('two settlements at once: exactly one is accepted', twice.filter(r => r.status === 201).length === 1, twice.map(r => r.status).join(','));
    check('…and receivables are credited 200 once, not 400', Math.round(arCredit * 100) === 20000, `net AR credit ${arCredit}`);

    console.log('6. Two payments at once cannot overpay a bill');
    const cat = (await prisma.expenseCategory.findFirst({ where: { companyId: C, name: 'General' } }))!;
    const exp = await http('POST', '/expenses', { categoryId: cat.id, amount: 100, paidFrom: 'CREDIT', supplierId: supplier.id, spentAt: '2026-11-10', description: 'On credit' });
    check('expense on credit recorded', exp.status === 201, JSON.stringify(exp.body));
    const bill = await prisma.supplierBill.findFirst({ where: { companyId: C, source: 'EXPENSE' } });
    const keyA = crypto.randomUUID(), keyB = crypto.randomUUID();
    const [pa, pb] = await Promise.all([
      http('POST', `/bills/${bill!.id}/pay`, { amount: 60, paidFrom: 'BANK', paidAt: '2026-11-20', requestKey: keyA }),
      http('POST', `/bills/${bill!.id}/pay`, { amount: 60, paidFrom: 'BANK', paidAt: '2026-11-20', requestKey: keyB }),
    ]);
    const okCount = [pa, pb].filter(x => x.status === 200).length;
    check('exactly one of the two went through', okCount === 1, `${pa.status} / ${pb.status}`);
    const winner = pa.status === 200 ? keyA : keyB;
    const replay = await http('POST', `/bills/${bill!.id}/pay`, { amount: 60, paidFrom: 'BANK', paidAt: '2026-11-20', requestKey: winner });
    check('replaying the accepted request records nothing new', replay.status === 200 && replay.body.repeated === true, JSON.stringify(replay.body));
    const b2 = await prisma.supplierBill.findUnique({ where: { id: bill!.id }, include: { payments: true } });
    check('bill shows 60 paid, one payment row', Number(b2!.amountPaid) === 60 && b2!.payments.length === 1, `${b2!.amountPaid} / ${b2!.payments.length}`);
    await sync();
    check('payables 40, bank 500−60 from journal and payment', (await bal('AP')) === -40, `AP ${await bal('AP')}`);

    console.log('7. A one-cent imbalance is refused, either way');
    const c1 = await http('POST', '/journal', { memo: 'cents', lines: [{ accountId: id('BANK'), debit: 2.01 }, { accountId: id('OPENING'), credit: 2.00 }] });
    const c2 = await http('POST', '/journal', { memo: 'cents', lines: [{ accountId: id('BANK'), debit: 2.00 }, { accountId: id('OPENING'), credit: 2.01 }] });
    const c3 = await http('POST', '/journal', { memo: 'cents', lines: [{ accountId: id('BANK'), debit: 2.01 }, { accountId: id('OPENING'), credit: 2.01 }] });
    check('2.01 / 2.00 refused', c1.status === 400, String(c1.status));
    check('2.00 / 2.01 refused', c2.status === 400, String(c2.status));
    check('2.01 / 2.01 accepted', c3.status === 201, String(c3.status));

    console.log('8. A purchase order received gets its bill with the receipt, across the cut-over');
    const po = await prisma.purchaseOrder.create({
      data: { companyId: C, supplierId: supplier.id, poNumber: `${tag}-PO`, orderDate: '2025-12-20', status: 'Ordered', totalAmount: 100, createdAt: day('2025-12-20'),
        lineItems: { create: [{ companyId: C, consumableId: cons.id, description: 'Water', quantity: 2, unitCost: 50, totalCost: 100 }] } },
    });
    const rr = await fetch(`${API}/api/purchase-orders/${po.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-session-token': token }, body: JSON.stringify({ status: 'Received' }) });
    const rb = await rr.json() as any;
    check('receipt accepted with its bill in the reply', rr.status === 200 && !!rb.bill?.number, JSON.stringify(rb));
    const poNow = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    check('receipt time recorded', !!poNow?.receivedAt);
    await sync();
    check('ordered before the books, received after: owed (payables up by 100)', (await bal('AP')) === -140, `AP ${await bal('AP')}`);
    const openBills = await prisma.supplierBill.findMany({ where: { companyId: C, status: { in: ['OPEN', 'PART_PAID'] } } });
    const owed = openBills.reduce((s, b) => s + Number(b.total) - Number(b.amountPaid), 0);
    check('payables equal the open bills', owed === -(await bal('AP')), `bills ${owed} vs AP ${-(await bal('AP'))}`);
    const pay60 = await prisma.supplierBillPayment.findFirst({ where: { companyId: C, billId: bill!.id, voidedAt: null } });
    const vp = await http('POST', `/bill-payments/${pay60!.id}/void`);
    const billAfterVoid = await prisma.supplierBill.findUnique({ where: { id: bill!.id } });
    check('voiding the payment puts the bill back to unpaid', vp.status === 200 && billAfterVoid?.status === 'OPEN' && Number(billAfterVoid.amountPaid) === 0, `${vp.status} ${billAfterVoid?.status} ${billAfterVoid?.amountPaid}`);
    await sync();
    const payEntries = await prisma.journalEntry.findMany({ where: { companyId: C, sourceKey: { in: [`BILL_PAYMENT:${pay60!.id}`, `BILL_PAYMENT_VOID:${pay60!.id}`] } } });
    check('the payment keeps its entry and gets a reversal', payEntries.length === 2, `${payEntries.length} entries`);

    console.log('9. The general ledger closing balance covers every line');
    const many = await prisma.journalEntry.create({ data: { companyId: C, date: day('2026-11-25'), memo: 'Many small receipts', sourceType: 'MANUAL', createdBy: 'verify' } });
    await prisma.journalLine.createMany({ data: [
      ...Array.from({ length: 5000 }, () => ({ companyId: C, entryId: many.id, accountId: id('CASH'), debit: 1, credit: 0 })),
      { companyId: C, entryId: many.id, accountId: id('OPENING'), debit: 0, credit: 5000 },
    ] });
    const gl = await http('GET', `/reports/general-ledger?accountId=${id('CASH')}&from=2026-01-01&to=2026-12-31`);
    const tbCash = (await http('GET', '/reports/trial-balance?asOf=2026-12-31')).body.rows.find((r: any) => r.id === id('CASH'));
    const tbCashBal = tbCash ? tbCash.debitBalance - tbCash.creditBalance : 0;
    check(`over ${gl.body.lineCount} lines, closing equals the trial balance`, gl.body.lineCount >= 5000 && gl.body.closing === tbCashBal, `GL ${gl.body.closing} TB ${tbCashBal} pages ${gl.body.pages}`);

    console.log('10. Petty cash: approval bounds hand-outs; spending and settling cannot both take the float');
    const pr = await http('POST', '/petty-cash', { amount: 100, reason: 'verify' });
    await http('POST', `/petty-cash/${pr.body.id}/decide`, { approve: true, amount: 100 });
    const over = await http('POST', `/petty-cash/${pr.body.id}/issue`, { amount: 150, from: 'CASH' });
    check('handing out more than approved is refused', over.status === 400, String(over.status));
    const iss = await http('POST', `/petty-cash/${pr.body.id}/issue`, { amount: 100, from: 'CASH' });
    check('handing out the approved amount works', iss.status === 200, JSON.stringify(iss.body));
    const [sp, se] = await Promise.all([
      http('POST', '/expenses', { categoryId: cat.id, amount: 100, paidFrom: 'PETTY_CASH', pettyCashId: pr.body.id, description: 'spend' }),
      http('POST', `/petty-cash/${pr.body.id}/settle`, { returned: 100, into: 'CASH' }),
    ]);
    const float = await prisma.pettyCashRequest.findUnique({ where: { id: pr.body.id } });
    const used = Number(float!.spentAmount) + Number(float!.returnedAmount);
    check('only one of spend / settle took the money', [sp.status, se.status].filter(s => s === 200 || s === 201).length === 1 && used <= 100, `spend ${sp.status} settle ${se.status} used ${used}`);

    console.log('12. Cost is captured when the sale or stock movement is written, before any sync');
    const cons2 = await prisma.consumable.create({ data: { companyId: C, name: 'Verify Ice', costPrice: 40, unitPrice: 100, stockQty: 5 } as any });
    await sync();
    const cogsBefore = await bal('COGS'), usedBefore = await bal('STOCK_USED');
    const saleRes = await fetch(`${API}/api/invoices`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify({ customerId: customer.id, customerName: customer.name, description: 'Ice sale', dueDate: '2026-12-31', lines: [{ consumableId: cons2.id, quantity: 1, unitPrice: 100 }] }) });
    const sale = await saleRes.json() as any;
    const useRes = await fetch(`${API}/api/consumables/${cons2.id}/use`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': token }, body: JSON.stringify({ quantity: 1, notes: 'Used at the office' }) });
    // The catalogue cost changes before the books have synced either movement.
    await prisma.consumable.update({ where: { id: cons2.id }, data: { costPrice: 60 } });
    const line = await prisma.invoiceLineItem.findFirst({ where: { invoiceId: sale.id, consumableId: cons2.id } });
    const useLog = await prisma.consumableLog.findFirst({ where: { consumableId: cons2.id, action: 'use', notes: 'Used at the office' } });
    check('sale accepted and its line already carries the cost (40)', saleRes.status === 201 && Number(line?.costSnapshot) === 40, `${saleRes.status} ${line?.costSnapshot}`);
    check('stock use accepted and already carries the cost (40)', useRes.status === 200 && Number(useLog?.unitCost) === 40, `${useRes.status} ${useLog?.unitCost}`);
    await sync();
    check('cost of sales rose by 40, not 60', (await bal('COGS')) - cogsBefore === 40, `+${(await bal('COGS')) - cogsBefore}`);
    check('consumables used rose by 40, not 60', (await bal('STOCK_USED')) - usedBefore === 40, `+${(await bal('STOCK_USED')) - usedBefore}`);

    console.log('13. A period cannot be closed while records are unposted');
    await prisma.invoice.update({ where: { id: inv.id }, data: { amount: 105 } });
    await sync();
    const closeBad = await http('PUT', '/period-lock', { lockedUntil: '2026-11-25' });
    check('closing is refused while a record is unposted', closeBad.status === 409, `${closeBad.status} ${JSON.stringify(closeBad.body)}`);
    check('…and the lock was not saved', !(await prisma.company.findUnique({ where: { id: C } }))?.booksLockedUntil);
    await prisma.invoice.update({ where: { id: inv.id }, data: { amount: 100 } });
    const closeOk = await http('PUT', '/period-lock', { lockedUntil: '2026-11-25' });
    check('once corrected, it closes', closeOk.status === 200, `${closeOk.status} ${JSON.stringify(closeOk.body)}`);
    const lateJ = await http('POST', '/journal', { date: '2026-11-20', memo: 'into a closed period', lines: [{ accountId: id('BANK'), debit: 1 }, { accountId: id('OPENING'), credit: 1 }] });
    check('posting into the closed period is refused', lateJ.status === 409, String(lateJ.status));
    await http('PUT', '/period-lock', { lockedUntil: null });

    console.log('14. Two syncs in a row change nothing; the books balance');
    await sync();
    const again = await sync();
    check('second sync posts nothing', again.posted === 0 && again.corrected === 0 && again.reversed === 0, JSON.stringify(again));
    const tb = await http('GET', '/reports/trial-balance');
    const bs = await http('GET', '/reports/balance-sheet');
    check('trial balance balances', tb.body.balanced === true, `${tb.body.totalDebit} / ${tb.body.totalCredit}`);
    check('balance sheet balances', bs.body.balanced === true, `${bs.body.totalAssets} vs ${bs.body.totalLiabilities} + ${bs.body.totalEquity}`);
    const dupes = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT COUNT(*) AS n FROM (SELECT source_key FROM journal_entries WHERE company_id = ${C} AND kind = 'ORIGINAL' AND source_key IS NOT NULL AND source_type NOT IN ('MANUAL','OPENING') GROUP BY source_key HAVING COUNT(*) > 1) d`);
    check('no record was posted twice (API and script synced side by side)', Number(dupes[0].n) === 0, `${dupes[0].n} duplicated`);
  } finally {
    // Remove the throwaway business completely.
    const ents = (await prisma.journalEntry.findMany({ where: { companyId: C }, select: { id: true } })).map(e => e.id);
    await prisma.journalLine.deleteMany({ where: { companyId: C } });
    await prisma.journalEntry.deleteMany({ where: { id: { in: ents } } });
    await prisma.ledgerSourceState.deleteMany({ where: { companyId: C } });
    await prisma.supplierBillPayment.deleteMany({ where: { companyId: C } });
    await prisma.supplierBill.deleteMany({ where: { companyId: C } });
    await prisma.expenseAttachment.deleteMany({ where: { companyId: C } });
    await prisma.expense.deleteMany({ where: { companyId: C } });
    await prisma.expenseCategory.deleteMany({ where: { companyId: C } });
    await prisma.ledgerAccount.deleteMany({ where: { companyId: C } });
    await prisma.pettyCashRequest.deleteMany({ where: { companyId: C } });
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.company.delete({ where: { id: C } });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
  }
}

main()
  .then(() => { console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll ledger checks passed'); process.exit(failures ? 1 : 0); })
  .catch(err => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
