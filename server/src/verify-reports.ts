/**
 * Acceptance checks for reporting, one per finding in REPORTS_AUDIT.md, plus who
 * may read what. Runs against throwaway businesses in the real database and the
 * running API (http://localhost:20090), then removes them.
 *
 *   npm run verify:reports
 *
 * Exits non-zero if any check fails.
 */
import 'dotenv/config';
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import { agingBucket, dayOf, endOfDay, moneyColumn, startOfDay } from './business-rules';

const prisma = new PrismaClient();
const API = process.env.VERIFY_API || 'http://localhost:20090';
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok ? '' : `  ${JSON.stringify(detail).slice(0, 400)}`}`);
  if (!ok) failures++;
};
const today = dayOf(new Date());
const inDays = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const companies: number[] = [];
const users: number[] = [];

async function business(tag: string) {
  const c = await prisma.company.create({ data: { name: `Report verify ${tag}`, publicSlug: `rv-${tag.toLowerCase()}` } });
  companies.push(c.id);
  return c.id;
}

/** A signed-in user; `permissions` null means administrator. */
async function login(companyId: number, name: string, permissions: Record<string, Record<string, boolean>> | null) {
  const u = await prisma.user.create({ data: { username: name, email: `${name}@verify.invalid`, password: 'x', isActive: true } });
  users.push(u.id);
  const role = permissions ? await prisma.companyRole.create({ data: { companyId, name, permissions } }) : null;
  await prisma.userProfile.create({ data: { userId: u.id, companyId, role: role ? 'Staff' : 'Admin', companyRoleId: role?.id } });
  const token = crypto.randomBytes(24).toString('hex');
  await prisma.session.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3_600_000) } });
  return async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${API}${path.startsWith('/api') || path.startsWith('/API') ? '' : '/api'}${path}`, {
      method, headers: { 'Content-Type': 'application/json', 'x-session-token': token }, body: body ? JSON.stringify(body) : undefined,
    });
    const json = (r.headers.get('content-type') || '').includes('json');
    return { status: r.status, body: (json ? await r.json() : await r.text()) as any };
  };
}

async function main() {
  const tag = `RV${Date.now()}`;
  const C = await business(tag);
  const admin = await login(C, `${tag}_admin`, null);
  const nobody = await login(C, `${tag}_none`, { dashboard: { view: true } });
  const clerk = await login(C, `${tag}_clerk`, { dashboard: { view: true }, bookings: { view: true }, dispatches: { view: true }, events: { view: true } });

  console.log('Shared rules');
  const boundaries = [[0, 'current'], [-1, 'd30'], [-30, 'd30'], [-31, 'd60'], [-60, 'd60'], [-61, 'd90'], [-90, 'd90'], [-91, 'older']] as const;
  check('aging buckets at every boundary', boundaries.every(([n, b]) => agingBucket(new Date(inDays(n)), today) === b));
  check('a day runs from local midnight to the next', startOfDay('2026-11-29').toISOString() === '2026-11-28T21:00:00.000Z'
    && endOfDay('2026-11-29').toISOString() === '2026-11-29T20:59:59.999Z' && dayOf('2026-11-30T20:59:00Z') === '2026-11-30' && dayOf('2026-11-30T21:00:00Z') === '2026-12-01');
  check('unknown methods are not cash', moneyColumn('other') === 'other' && moneyColumn('cash') === 'cash' && moneyColumn('mobile_money') === 'mobile' && moneyColumn('bank_transfer') === 'bank');

  console.log('Who may read what');
  const closed = ['/reports/invoice-aging', '/export/income', '/income', '/invoices', '/expenses', '/payroll-periods', '/purchase-orders', '/suppliers', '/credit-notes', '/customer-accounts',
    '/export/customers', '/export/employees', '/employees', '/customers', '/bookings', '/rental-orders', '/reports/site-activity', '/audit-logs', '/company/users', '/functions'];
  const leaks: string[] = [];
  for (const path of closed) if ((await nobody('GET', path)).status !== 403) leaks.push(path);
  check('a role with only the dashboard is refused every money and people list', leaks.length === 0, leaks);
  const blocked: string[] = [];
  for (const path of [...closed, '/invoices']) if ((await admin('GET', path)).status !== 200) blocked.push(path);
  check('an administrator reads them all', blocked.length === 0, blocked);
  for (const path of ['/bookings', '/rental-orders', '/customers', '/employees']) {
    check(`a booking clerk still reads ${path}`, (await clerk('GET', path)).status === 200);
  }
  const respelt: [string, number][] = [];
  for (const path of ['/api/Income', '/API/income', '/api/income/', '/api/Invoices', '/api/invoices/']) {
    const r = await nobody('GET', path);
    if (r.status < 400) respelt.push([path, r.status]);
  }
  check('a respelt address gets nothing', respelt.length === 0, respelt);
  check('…and the server is still up', (await fetch(`${API}/api/health`)).ok);
  const anon = await fetch(`${API}/API/companies/${C}/settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"currency":"USD"}' });
  const after = await prisma.company.findUnique({ where: { id: C } });
  check('signed out cannot change settings through a respelt address', anon.status === 404 && after?.currency !== 'USD', [anon.status, after?.currency]);

  await prisma.employee.create({ data: { companyId: C, name: 'Paid Pat', payRate: 999 } });
  check('pay is hidden from those who only need names', (await clerk('GET', '/employees')).body[0].payRate === undefined);
  check('…and shown to an administrator', Number((await admin('GET', '/employees')).body[0].payRate) === 999);

  console.log('Money is dated when it was paid');
  const inv = await admin('POST', '/invoices', { customerName: 'Late Entry', description: 'x', lines: [{ description: 'x', quantity: 1, rentalDays: 1, unitPrice: 1000 }] });
  await admin('POST', `/invoices/${inv.body.id}/pay`, { amount: 100, paymentMethod: 'cash', paymentDate: inDays(-40), paymentKey: tag });
  await admin('POST', '/income', { amount: 55, paymentMethod: 'mobile_money', paymentDate: inDays(-40), description: 'Backdated by hand' });
  const income = await prisma.income.findMany({ where: { companyId: C }, orderBy: { id: 'asc' } });
  check('a backdated invoice receipt keeps its date', dayOf(income[0].paymentDate) === inDays(-40), income[0].paymentDate);
  check('a backdated manual receipt keeps its date', dayOf(income[1].paymentDate) === inDays(-40), income[1].paymentDate);
  const then = await admin('GET', `/reports/business/money-received?from=${inDays(-40)}&to=${inDays(-40)}`);
  const figure = (r: any, label: string) => r.body.summary.find((s: any) => s.label === label)?.value;
  check('…and both show on that day', figure(then, 'Net received') === 155 && figure(then, 'Cash') === 100 && figure(then, 'Mobile money') === 55, then.body.summary);

  await admin('POST', '/income', { amount: 50, paymentMethod: 'other', description: 'Other method' });
  const now = await admin('GET', `/reports/business/money-received?from=${today}&to=${today}`);
  check('"other" has its own column, not the cash one', figure(now, 'Cash') === 0 && figure(now, 'Other methods') === 50 && figure(now, 'Net received') === 50, now.body.summary);

  console.log('The two aging views agree');
  for (const [offset, bucket] of [[0, 'current'], [-1, 'd30'], [-31, 'd60'], [-91, 'older']] as const) {
    await prisma.invoice.update({ where: { id: inv.body.id }, data: { dueDate: new Date(inDays(offset)) } });
    const a = (await admin('GET', '/reports/invoice-aging')).body;
    const b = (await admin('GET', '/reports/business/balances')).body.tables[0].rows[0];
    const dash = { current: a.current, d30: a.overdue1to30, d60: a.overdue31to60, d90: a.overdue61to90, older: a.overdue90Plus };
    check(`due ${offset} days: both say ${bucket}`, dash[bucket] === 900 && b[bucket] === 900, [dash, b]);
  }

  console.log('Dashboard and equipment');
  const customer = (await prisma.customer.findFirst({ where: { companyId: C } }))!;
  const chair = await prisma.item.create({ data: { companyId: C, name: 'Chair', category: 'Chairs', dailyRentalRate: 10, currentStock: 0 } });
  await prisma.item.create({ data: { companyId: C, name: 'Unused tent', category: 'Tents', dailyRentalRate: 10, currentStock: 3 } });
  const order = (number: string, status: string, checkout: Date, line?: object, back?: Date) => prisma.rentalOrder.create({
    data: {
      companyId: C, customerId: customer.id, customerName: customer.name, companyOrderNumber: `${tag}-${number}`, status, estimatedTotal: 100,
      checkoutDate: checkout, expectedReturnDate: new Date(checkout.getTime() + 2 * 86_400_000), actualReturnDate: back,
      lineItems: line ? { create: [line as any] } : undefined,
    },
  });
  await order('back', 'Returned', new Date(`${today}T09:00:00Z`));
  const tiles = async (q = '') => (await admin('GET', `/reports/dashboard-stats${q}`)).body;
  check('a returned order is not value out', (await tiles()).activeRentalIncome === 0);
  // Ten out at 10 a day for 2 days; 3 back good, 1 damaged, 1 lost: 5 still out.
  await order('part', 'Overdue', new Date(`${today}T12:00:00Z`), { itemType: 'item', itemId: chair.id, quantity: 10, dailyRate: 10, rentedQty: 10, returnedQty: 3, damagedQty: 1, lostQty: 1 });
  const t = await tiles();
  check('value out counts only the units still out', t.activeRentalIncome === 100, t.activeRentalIncome);
  check('an end date includes that whole day', (await tiles(`?startDate=${today}&endDate=${today}`)).activeRentalIncome === 100);
  check('a category filter takes only its own lines', (await tiles('?category=tents')).activeRentalIncome === 0);
  const out = (await admin('GET', '/reports/business/equipment-out')).body;
  check('dashboard and report agree that 5 are out', t.utilizationChart.find((u: any) => u.name === 'Chair').rented === 5 && out.tables[0].totals.qty === 5, [t.utilizationChart, out.tables[0].totals]);
  const hidden = (await clerk('GET', '/reports/dashboard-stats')).body;
  check('money tiles are not sent to someone without the right', hidden.activeRentalIncome === null && hidden.depositsCollected === null && hidden.outstandingInvoices === null && Array.isArray(hidden.utilizationChart), hidden);

  const idle = async (from: string, to: string) => (await admin('GET', `/reports/business/earnings?from=${from}&to=${to}`)).body;
  const rowOf = (r: any, name: string) => r.tables[0].rows.find((x: any) => x.name === name);
  const nowUse = await idle(today, today);
  check('equipment that went out is not idle, invoiced or not', rowOf(nowUse, 'Chair').outs === 1 && rowOf(nowUse, 'Unused tent').outs === 0
    && nowUse.summary.find((s: any) => s.label.startsWith('Idle')).value === 1, nowUse.summary);
  check('still out next month counts in next month', rowOf(await idle(inDays(35), inDays(40)), 'Chair').outs === 1);
  check('…but not before it left', rowOf(await idle(inDays(-40), inDays(-35)), 'Chair').outs === 0);

  // Two lines out 1 Nov: the chairs back 3 Nov (in two lots), the tent 25 Nov.
  console.log('A part return ends only what came back');
  const stool = await prisma.item.create({ data: { companyId: C, name: 'Stool', category: 'Chairs', dailyRentalRate: 10, currentStock: 0 } });
  const marquee = await prisma.item.create({ data: { companyId: C, name: 'Marquee', category: 'Tents', dailyRentalRate: 10, currentStock: 0 } });
  const split = await prisma.rentalOrder.create({
    data: {
      companyId: C, customerId: customer.id, customerName: customer.name, companyOrderNumber: `${tag}-split`, status: 'Active', estimatedTotal: 30,
      checkoutDate: new Date('2020-11-01T09:00:00Z'), expectedReturnDate: new Date('2020-11-28'),
      lineItems: { create: [{ itemType: 'item', itemId: stool.id, quantity: 2, dailyRate: 10, rentedQty: 2 }, { itemType: 'item', itemId: marquee.id, quantity: 1, dailyRate: 10, rentedQty: 1 }] },
    },
    include: { lineItems: true },
  });
  const lineOf = (itemId: number) => split.lineItems.find(l => l.itemId === itemId)!.id;
  /** Records a return through the app, then dates it as if it happened then. */
  const giveBack = async (stools: number, marquees: number, when: string) => {
    const r = await admin('POST', `/rental-orders/${split.id}/return`, {
      lines: [{ lineItemId: lineOf(stool.id), returnedQty: stools }, { lineItemId: lineOf(marquee.id), returnedQty: marquees }],
    });
    if (r.status >= 300) throw new Error(`return failed: ${JSON.stringify(r.body)}`);
    const event = (await prisma.returnEvent.findFirst({ where: { rentalOrderId: split.id }, orderBy: { sequence: 'desc' } }))!;
    await prisma.returnEvent.update({ where: { id: event.id }, data: { createdAt: new Date(when) } });
  };
  const outsOn = async (date: string) => {
    const r = await idle(date, date);
    return [rowOf(r, 'Stool').outs, rowOf(r, 'Marquee').outs].join(',');
  };
  await giveBack(1, 0, '2020-11-02T09:00:00Z');
  check('a line with a unit still out stays out', await outsOn('2020-11-20') === '1,1');
  await giveBack(1, 0, '2020-11-03T09:00:00Z');
  check('returned chairs stop counting while the tent is still out', await outsOn('2020-11-20') === '0,1', await outsOn('2020-11-20'));
  check('…and count on the day the last one came back', await outsOn('2020-11-03') === '1,1');
  await giveBack(0, 1, '2020-11-25T09:00:00Z');
  await prisma.rentalOrder.update({ where: { id: split.id }, data: { actualReturnDate: new Date('2020-11-25T09:00:00Z') } });
  check('the same after the order closes', await outsOn('2020-11-20') === '0,1', await outsOn('2020-11-20'));
  await prisma.returnEvent.deleteMany({ where: { rentalOrderId: split.id } });
  check('an old order without return records uses its closing date', await outsOn('2020-11-20') === '1,1' && await outsOn('2020-11-26') === '0,0');

  console.log('Search');
  const found = (await nobody('GET', '/search?q=Late')).body;
  check('search shows nothing the role cannot open', found.total === 0, found);
  check('…and finds it for an administrator', (await admin('GET', '/search?q=Late')).body.total > 0);
}

main()
  .catch(err => { console.error(err); failures++; })
  .finally(async () => {
    for (const id of companies) {
      await prisma.journalLine.deleteMany({ where: { entry: { companyId: id } } }).catch(() => {});
      await prisma.company.delete({ where: { id } }).catch(e => console.log('cleanup:', e.message.slice(-160)));
    }
    await prisma.user.deleteMany({ where: { id: { in: users } } }).catch(() => {});
    await prisma.$disconnect();
    console.log(failures ? `\n${failures} reporting check(s) FAILED` : '\nAll reporting checks passed');
    process.exit(failures ? 1 : 0);
  });
