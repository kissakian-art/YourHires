/**
 * One-off repair. Invoice receipts used to be dated with the day they were typed
 * in, not the payment date. This puts the payment date back where the payment
 * can be identified for certain, and lists everything it is unsure of.
 *
 *   npm run repair:receipt-dates              shows what would change
 *   npm run repair:receipt-dates -- --apply   makes the changes (back up first)
 *
 * Money recorded by hand (and event revenue) can't be repaired: the date typed
 * into the form was never stored anywhere.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { dayOf } from './business-rules';

const prisma = new PrismaClient();

async function main() {
  const apply = process.argv.includes('--apply');
  const [receipts, payments] = await Promise.all([
    prisma.income.findMany({ where: { incomeSource: 'invoice_payment', description: { startsWith: 'Invoice Payment - ' } }, orderBy: { id: 'asc' } }),
    prisma.invoicePayment.findMany({ include: { invoice: { select: { referenceNumber: true } } } }),
  ]);
  // A receipt and its payment were written together: same invoice, amount, method and moment.
  const matches = receipts.map(r => ({
    r,
    found: payments.filter(p => p.companyId === r.companyId && p.invoice.referenceNumber === r.referenceNumber
      && Number(p.amount) === Number(r.amount) && p.paymentMethod === r.paymentMethod
      && Math.abs(p.createdAt.getTime() - r.createdAt.getTime()) < 10_000),
  }));
  const claims = new Map<number, number>();
  for (const m of matches) for (const p of m.found) claims.set(p.id, (claims.get(p.id) || 0) + 1);

  let right = 0, fixed = 0;
  const unsure: string[] = [];
  for (const { r, found } of matches) {
    const certain = found.length === 1 && claims.get(found[0].id) === 1;
    if (!certain) {
      unsure.push(`business ${r.companyId}, receipt ${r.id}: ${r.referenceNumber} ${Number(r.amount)} on ${dayOf(r.paymentDate)} (${found.length ? 'more than one payment fits' : 'no payment fits'})`);
      continue;
    }
    const p = found[0];
    if (dayOf(p.paymentDate) === dayOf(r.paymentDate)) { right++; continue; }
    console.log(`${apply ? 'moved' : 'would move'}: business ${r.companyId}, ${r.referenceNumber} ${Number(r.amount)}  ${dayOf(r.paymentDate)} -> ${dayOf(p.paymentDate)}`);
    if (apply) await prisma.income.update({ where: { id: r.id }, data: { paymentDate: p.paymentDate } });
    fixed++;
  }
  console.log(`\n${receipts.length} invoice receipt(s): ${right} already right, ${fixed} ${apply ? 'corrected' : 'to correct'}, ${unsure.length} unclear.`);
  if (unsure.length) console.log(`Unclear, left alone:\n  ${unsure.join('\n  ')}`);
  if (!apply && fixed) console.log('\nNothing was changed. Run again with --apply to make these changes.');
}

main().finally(() => prisma.$disconnect());
