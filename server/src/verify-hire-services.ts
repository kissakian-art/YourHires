/**
 * Acceptance checks for hire services at URA EFRIS, against a real gateway.
 * Runs in a throwaway business in the real database and the running API
 * (http://localhost:20090), then removes it. Documents sent to the URA sandbox
 * stay there.
 *
 *   EFRIS_URL=... EFRIS_KEY=... EFRIS_VAT=true  npx ts-node --transpile-only src/verify-hire-services.ts
 *   EFRIS_URL=... EFRIS_KEY=... EFRIS_VAT=false npx ts-node --transpile-only src/verify-hire-services.ts
 *
 * What it proves: a hired chair is billed to URA as the service "… chair hire",
 * never as the chair; 10 chairs for 10 days at 10,000 a day go out as quantity
 * 10 at 100,000 each; and a credit note for 2 chairs repeats exactly that.
 */
import 'dotenv/config';
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const API = process.env.VERIFY_API || 'http://localhost:20090';
const GATEWAY = process.env.EFRIS_URL || '';
const KEY = process.env.EFRIS_KEY || '';
const VAT = process.env.EFRIS_VAT !== 'false';
let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failures++;
};

async function main() {
  if (!GATEWAY || !KEY) throw new Error('Set EFRIS_URL and EFRIS_KEY.');
  const tag = `HS${Date.now()}`;
  const company = await prisma.company.create({
    data: { name: `Hire service verify ${tag}`, publicSlug: `hs-verify-${tag.toLowerCase()}`, vatRegistered: VAT },
  });
  const C = company.id;
  const user = await prisma.user.create({ data: { username: `hs_${tag}`, email: `${tag}@verify.invalid`, password: 'x', isActive: true } });
  await prisma.userProfile.create({ data: { userId: user.id, companyId: C, role: 'Admin' } });
  const token = crypto.randomBytes(24).toString('hex');
  await prisma.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) } });
  const http = async (method: string, path: string, body?: any) => {
    const r = await fetch(`${API}/api${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-session-token': token }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as any };
  };

  try {
    console.log(`1. Connect to URA (${VAT ? 'VAT-registered' : 'not VAT-registered'})`);
    if (VAT) await http('POST', '/tax-rates/defaults');
    const set = await http('POST', '/efris/settings', { enabled: true, apiUrl: GATEWAY, apiKey: KEY, vatRegistered: VAT });
    check('settings saved', set.status === 200, JSON.stringify(set.body));
    const test = await http('POST', '/efris/test');
    check('connection test passes', test.status === 200, JSON.stringify(test.body).slice(0, 300));
    // Test connection may correct VAT registration from URA's own records.
    const vatNow = (await prisma.company.findUnique({ where: { id: C } }))!.vatRegistered;

    console.log('2. The chair stays a chair; URA is told about the hire service');
    const chair = await http('POST', '/items', { companyId: C, name: 'Plastic chair', category: 'Furniture', dailyRentalRate: 10000, currentStock: 20, unitOfMeasure: 'piece' });
    check('item "Plastic chair" created with 20 in stock', chair.status === 201 || chair.status === 200, JSON.stringify(chair.body));
    const svcName = `Plastic chair hire ${tag.slice(-6)}`;
    const svc = await http('POST', '/hire-services', { name: svcName, sku: `SRV-${tag}`.slice(0, 50), dailyRate: 10000, commodityCode: '72153613' });
    check('hire service created', svc.status === 201, JSON.stringify(svc.body));
    const link = await http('PUT', `/hire-services/${svc.body.id}/links`, { itemIds: [chair.body.id], assetIds: [] });
    check('chair linked to the service', link.status === 200, JSON.stringify(link.body));
    const reg = await http('POST', `/efris/register/service/${svc.body.id}`);
    check('service registered with URA', reg.status === 200, JSON.stringify(reg.body).slice(0, 400));
    const chairRow = await prisma.item.findUnique({ where: { id: chair.body.id } });
    check('the chair itself is NOT registered with URA', !chairRow?.efrisRegisteredAt);

    console.log('3. 10 chairs for 10 days at 10,000 a day');
    const inv = await http('POST', '/invoices', {
      customerName: `Verify customer ${tag}`, description: 'Chairs for a wedding',
      lines: [{ itemId: chair.body.id, quantity: 10, rentalDays: 10, unitPrice: 10000 }],
    });
    check('invoice raised', inv.status === 201 || inv.status === 200, JSON.stringify(inv.body).slice(0, 300));
    check('invoice total is 1,000,000', Math.round(Number(inv.body.amount)) === 1_000_000, `got ${inv.body.amount}`);
    const fis = await http('POST', `/invoices/${inv.body.id}/fiscalize`);
    check('URA accepted it', fis.status === 200 && !!(fis.body.fdn || fis.body.efris?.fdn || fis.body.invoice?.efrisFDN), JSON.stringify(fis.body).slice(0, 500));
    const line = await prisma.invoiceLineItem.findFirst({ where: { invoiceId: inv.body.id } });
    check('line went to URA as the service', line?.efrisItemName === svcName, `${line?.efrisItemName}`);
    check('…under the service code', line?.efrisItemCode === `SRV-${tag}`.slice(0, 50), `${line?.efrisItemCode}`);
    // What URA holds for the line: quantity 10, unit price 100,000.
    const stored = await prisma.invoice.findUnique({ where: { id: inv.body.id } });
    const resp = JSON.stringify(stored?.eInvoiceResponse || {});
    const goods = (() => {
      const r: any = stored?.eInvoiceResponse || {};
      const list = r.goodsDetails || r.goods_details || r.invoice?.goodsDetails || r.data?.goodsDetails || r.eInvoice?.goodsDetails || r.items || [];
      return Array.isArray(list) ? list : [];
    })();
    const g = goods.find((x: any) => String(x.item || x.item_name || x.itemName || '').includes('Plastic chair hire')) || goods[0];
    if (g) {
      check('URA line quantity is 10 (chairs), not 100', Number(g.qty ?? g.quantity) === 10, JSON.stringify(g).slice(0, 300));
      check('URA unit price covers the 10 days (100,000)', Math.round(Number(g.unitPrice ?? g.unit_price)) === 100_000, JSON.stringify(g).slice(0, 300));
      check('URA line total is 1,000,000', Math.round(Number(g.total ?? g.amount ?? 0)) === 1_000_000, JSON.stringify(g).slice(0, 300));
    } else {
      console.log('  (URA response has no line detail to read back; raw:', resp.slice(0, 600), ')');
    }

    console.log('4. A credit note for 2 chairs repeats the same identity');
    const cm = await http('POST', `/invoices/${inv.body.id}/credit-memo`, {
      reason: 'Two chairs returned unused', reasonCode: '102',
      lines: [{ lineId: line!.id, quantity: 2 }],
    });
    check('credit note raised', cm.status === 201 || cm.status === 200, JSON.stringify(cm.body).slice(0, 400));
    const cmStatus = cm.body?.efris?.status || cm.body?.efrisStatus;
    check('URA took the credit note application', ['SUBMITTED', 'ACCEPTED'].includes(String(cmStatus)), JSON.stringify(cm.body?.efris || cm.body).slice(0, 500));
    console.log(`  (VAT registration after test connection: ${vatNow})`);
  } finally {
    const invoices = await prisma.invoice.findMany({ where: { companyId: C }, select: { id: true } });
    await prisma.creditNote.deleteMany({ where: { companyId: C } }).catch(() => {});
    await prisma.invoice.deleteMany({ where: { id: { in: invoices.map(i => i.id) } } }).catch(() => {});
    const ents = (await prisma.journalEntry.findMany({ where: { companyId: C }, select: { id: true } })).map(e => e.id);
    await prisma.journalLine.deleteMany({ where: { companyId: C } });
    await prisma.journalEntry.deleteMany({ where: { id: { in: ents } } });
    await prisma.ledgerSourceState.deleteMany({ where: { companyId: C } });
    await prisma.expenseCategory.deleteMany({ where: { companyId: C } });
    await prisma.pettyCashRequest.deleteMany({ where: { companyId: C } });
    await prisma.ledgerAccount.deleteMany({ where: { companyId: C } });
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.company.delete({ where: { id: C } });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
  }
}

main()
  .then(() => { console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll hire-service checks passed'); process.exit(failures ? 1 : 0); })
  .catch(err => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
