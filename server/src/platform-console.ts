/**
 * The platform console: the operator's view across every business on this
 * installation. Laid out like the YourBooks POS console (Overview, Customers,
 * Payments, Announcements, Health, Account), but served by this same server: the
 * POS needs a separate app because its tills hold their own data, while every
 * YourHires business already lives in this database.
 *
 * Auth is separate from the tenant app's. A console session is an
 * `x-admin-token` issued at login to a superuser and stored in the database, so a
 * restart or redeploy does not sign operators out. Superusers carry a console
 * role: OWNER (everything) or STAFF (customers, payments, notes; not
 * announcements, console accounts, voiding payments or installation backups).
 */
import type { Express, Request, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { getLastBackup, getBackupConfig } from './backup';
import { usingRealSmtp } from './email';

export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const DAY = 86_400_000;

export type ConsoleRole = 'OWNER' | 'STAFF';
export interface ConsoleAdmin { userId: number; username: string; fullName: string; email: string; role: ConsoleRole }

export interface ConsoleDeps {
  prisma: PrismaClient;
  hashPassword: (pw: string) => string;
  passwordMatches: (plain: string, stored: string) => boolean;
  makeToken: () => string;
  logAudit: (companyId: number, username: string, action: string, modelName: string, objectId: number | null, objectRepr: string, message: string) => Promise<unknown>;
  getCompanyId: (req: any) => number;
  canSignLicenses: () => boolean;
  signLicense: (opts: { fp: string; days: number; plan?: string; licensee?: string }) => string;
}

/** A superuser's console role. Null predates roles, and every superuser then was an owner. */
export const roleOf = (u: { consoleRole?: string | null }): ConsoleRole => (u.consoleRole === 'STAFF' ? 'STAFF' : 'OWNER');

// ── Access: trial, paid, expired, suspended ─────────────────────────────────

export type AccessState = 'SUSPENDED' | 'PAID' | 'TRIAL' | 'EXPIRED' | 'UNMETERED';

/**
 * Where a business stands. Paid access (from a recorded payment) outranks the
 * trial. A business with neither a trial end nor a paid date predates both and is
 * left alone (UNMETERED) rather than locked out by a rule it never had.
 */
export function accessOf(c: { isActive: boolean; paidUntil?: Date | null; trialEndsAt?: Date | null }, now = Date.now()) {
  const paid = c.paidUntil ? new Date(c.paidUntil).getTime() : 0;
  const trial = c.trialEndsAt ? new Date(c.trialEndsAt).getTime() : 0;
  let state: AccessState;
  if (!c.isActive) state = 'SUSPENDED';
  else if (paid > now) state = 'PAID';
  else if (trial > now) state = 'TRIAL';
  else if (!paid && !trial) state = 'UNMETERED';
  else state = 'EXPIRED';
  const until = state === 'PAID' ? paid : state === 'TRIAL' ? trial : 0;
  return { state, daysLeft: until ? Math.max(0, Math.ceil((until - now) / DAY)) : 0 };
}

/**
 * Whether trials and paid periods limit what a business can do. On for the hosted
 * web version. Off on a desktop install, whose own licence key governs it (every
 * registration starts a 30-day trial date, which would otherwise lock a licensed
 * desktop a month after setup). SUBSCRIPTIONS_ENFORCED=true|false overrides.
 */
export const SUBSCRIPTIONS_ENFORCED = process.env.SUBSCRIPTIONS_ENFORCED
  ? process.env.SUBSCRIPTIONS_ENFORCED === 'true'
  : !(process.env.EMBEDDED_DB === 'true' || process.env.LICENSE_ENFORCED === 'true');

/** accessOf, as the business itself experiences it on this installation. */
export function effectiveAccess(c: { isActive: boolean; paidUntil?: Date | null; trialEndsAt?: Date | null }) {
  const a = accessOf(c);
  // Suspension always applies; the rest only where subscriptions are enforced.
  if (!SUBSCRIPTIONS_ENFORCED && a.state !== 'SUSPENDED') return { state: 'UNMETERED' as AccessState, daysLeft: 0 };
  return a;
}

// Every request checks its business's access, so the answer is kept briefly.
// The console clears an entry the moment it changes that business.
const accessCache = new Map<number, { state: AccessState; daysLeft: number; at: number }>();
const ACCESS_TTL_MS = 60_000;

export async function companyAccess(prisma: PrismaClient, companyId: number) {
  const hit = accessCache.get(companyId);
  if (hit && Date.now() - hit.at < ACCESS_TTL_MS) return hit;
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { isActive: true, paidUntil: true, trialEndsAt: true } });
  const a = c ? effectiveAccess(c) : { state: 'UNMETERED' as AccessState, daysLeft: 0 };
  const entry = { ...a, at: Date.now() };
  accessCache.set(companyId, entry);
  return entry;
}
export const forgetAccess = (companyId: number) => { accessCache.delete(companyId); };

/** Changes an expired business may still make: buying its way back in. */
const EXPIRED_WRITE_ALLOW = ['/api/companies/subscription/upgrade'];

/**
 * Server-side enforcement, called once the request's business is known. A
 * suspended business can do nothing; an expired one can read (its records stay
 * reachable) but not change anything. Returns true when the request was refused.
 */
export async function refuseByAccess(prisma: PrismaClient, companyId: number, req: Request, res: Response): Promise<boolean> {
  const a = await companyAccess(prisma, companyId);
  if (a.state === 'SUSPENDED') {
    res.status(403).json({ code: 'ACCOUNT_SUSPENDED', error: "Your organization's account has been suspended. Please contact support." });
    return true;
  }
  if (a.state === 'EXPIRED' && req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS'
      && !EXPIRED_WRITE_ALLOW.some(p => req.path.startsWith(p))) {
    res.status(402).json({ code: 'SUBSCRIPTION_EXPIRED', error: 'Your subscription has ended, so changes cannot be saved. Your records are still here to view. Renew to carry on working.' });
    return true;
  }
  return false;
}

// ── Sessions ────────────────────────────────────────────────────────────────

export async function issueAdminSession(deps: ConsoleDeps, userId: number): Promise<string> {
  const token = deps.makeToken();
  await deps.prisma.adminSession.create({ data: { token, userId, expiresAt: new Date(Date.now() + ADMIN_SESSION_TTL_MS) } });
  // Expired sessions are swept as new ones are made; there are few operators.
  deps.prisma.adminSession.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});
  return token;
}

/** The signed-in console operator, or null. */
export async function currentConsoleAdmin(prisma: PrismaClient, req: any): Promise<ConsoleAdmin | null> {
  const token = req.headers?.['x-admin-token'];
  if (typeof token !== 'string' || !token) return null;
  const sess = await prisma.adminSession.findUnique({ where: { token } });
  if (!sess) return null;
  if (sess.expiresAt < new Date()) { prisma.adminSession.delete({ where: { token } }).catch(() => {}); return null; }
  const u = await prisma.user.findUnique({ where: { id: sess.userId } });
  if (!u || !u.isActive || !u.isSuperuser) { prisma.adminSession.delete({ where: { token } }).catch(() => {}); return null; }
  return {
    userId: u.id, username: u.username, email: u.email,
    fullName: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username,
    role: roleOf(u),
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const num = (v: unknown) => Number(v) || 0;
const addMonths = (from: Date, months: number) => { const d = new Date(from); d.setMonth(d.getMonth() + months); return d; };
const PAY_METHODS = ['CASH', 'MOBILE_MONEY', 'BANK', 'CARD', 'OTHER'];
const LEVELS = ['INFO', 'WARNING', 'CRITICAL'];
const AUDIENCES = ['ALL', 'TRIAL', 'PAID'];

/** Kampala midnight (UTC+3, no daylight saving) today, as a Date. */
function kampalaToday(now = Date.now()) {
  const k = new Date(now + 3 * 3_600_000);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - 3 * 3_600_000);
}
function monthStart(offset = 0, now = new Date()) {
  const k = new Date(now.getTime() + 3 * 3_600_000);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth() + offset, 1) - 3 * 3_600_000);
}

export function mountPlatformConsole(app: Express, deps: ConsoleDeps) {
  const { prisma } = deps;

  /** Wraps a handler: signed-in operator required, OWNER when asked for. */
  const guard = (ownerOnly: boolean, fn: (req: Request, res: Response, admin: ConsoleAdmin) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      const admin = await currentConsoleAdmin(prisma, req);
      if (!admin) return res.status(401).json({ error: 'Your console session has ended. Sign in again.' });
      if (ownerOnly && admin.role !== 'OWNER') return res.status(403).json({ error: 'Only a console owner can do this.' });
      try { await fn(req, res, admin); }
      catch (err: any) {
        console.error('[Console]', req.method, req.path, err?.message);
        if (!res.headersSent) res.status(500).json({ error: err?.message || 'Something went wrong.' });
      }
    };

  /** Last time anyone in each business did anything (their audit trail). */
  async function lastActivityByCompany(): Promise<Map<number, Date>> {
    const rows = await prisma.auditLog.groupBy({ by: ['companyId'], _max: { createdAt: true } });
    return new Map(rows.filter(r => r._max.createdAt).map(r => [r.companyId, r._max.createdAt as Date]));
  }

  /** Each business's first administrator: who to call. */
  async function ownersByCompany(): Promise<Map<number, { name: string; email: string; username: string }>> {
    const profiles = await prisma.userProfile.findMany({
      where: { companyId: { not: null }, OR: [{ role: 'Admin' }, { companyRole: { isSystemAdmin: true } }] },
      orderBy: { id: 'asc' },
      select: { companyId: true, user: { select: { username: true, email: true, firstName: true, lastName: true } } },
    });
    const map = new Map<number, { name: string; email: string; username: string }>();
    for (const p of profiles) {
      if (p.companyId == null || map.has(p.companyId)) continue;
      map.set(p.companyId, {
        name: [p.user.firstName, p.user.lastName].filter(Boolean).join(' ') || p.user.username,
        email: p.user.email, username: p.user.username,
      });
    }
    return map;
  }

  // ── Account ──

  app.get('/api/admin/me', guard(false, async (req, res, admin) => {
    const u = await prisma.user.findUnique({ where: { id: admin.userId }, select: { lastLoginAt: true, createdAt: true } });
    res.json({ ...admin, lastLoginAt: u?.lastLoginAt ?? null, bootstrapStillSet: !!process.env.PLATFORM_ADMIN_PASSWORD });
  }));

  app.post('/api/admin/logout', async (req, res) => {
    const token = req.headers['x-admin-token'];
    if (typeof token === 'string' && token) await prisma.adminSession.deleteMany({ where: { token } }).catch(() => {});
    res.json({ ok: true });
  });

  app.post('/api/admin/password', guard(false, async (req, res, admin) => {
    const { current, next } = req.body || {};
    const u = await prisma.user.findUnique({ where: { id: admin.userId } });
    if (!u || !deps.passwordMatches(String(current || ''), u.password)) return res.status(400).json({ error: 'Your current password is not right.' });
    if (typeof next !== 'string' || next.length < 12) return res.status(400).json({ error: 'Use at least 12 characters for a console password.' });
    if (next === current) return res.status(400).json({ error: 'The new password is the same as the old one.' });
    await prisma.user.update({ where: { id: u.id }, data: { password: deps.hashPassword(next) } });
    // Every other console session of this operator ends; this one carries on.
    await prisma.adminSession.deleteMany({ where: { userId: u.id, NOT: { token: String(req.headers['x-admin-token']) } } });
    await prisma.session.deleteMany({ where: { userId: u.id } });
    res.json({ ok: true, message: 'Password changed. Your other sign-ins were ended.' });
  }));

  // ── Console accounts (owners only) ──

  app.get('/api/admin/staff', guard(true, async (_req, res) => {
    const users = await prisma.user.findMany({ where: { isSuperuser: true }, orderBy: { id: 'asc' } });
    res.json(users.map(u => ({
      id: u.id, username: u.username, email: u.email,
      fullName: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username,
      role: roleOf(u), isActive: u.isActive, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
    })));
  }));

  app.post('/api/admin/staff', guard(true, async (req, res, admin) => {
    const { username, email, firstName, lastName, password, role } = req.body || {};
    const uname = String(username || '').trim();
    const mail = String(email || '').trim().toLowerCase();
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(uname)) return res.status(400).json({ error: 'Username: 3–40 letters, numbers, dots, dashes or underscores.' });
    if (!/^\S+@\S+\.\S+$/.test(mail)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (typeof password !== 'string' || password.length < 12) return res.status(400).json({ error: 'Use at least 12 characters for a console password.' });
    const clash = await prisma.user.findFirst({ where: { OR: [{ username: uname }, { email: mail }] } });
    if (clash) return res.status(409).json({ error: 'That username or email is already in use.' });
    const u = await prisma.user.create({
      data: {
        username: uname, email: mail, password: deps.hashPassword(password),
        firstName: String(firstName || '').trim() || null, lastName: String(lastName || '').trim() || null,
        isActive: true, isSuperuser: true, emailVerified: true,
        consoleRole: role === 'OWNER' ? 'OWNER' : 'STAFF',
      },
    });
    console.log(`[Console] ${admin.username} added console account ${uname} (${roleOf(u)}).`);
    res.status(201).json({ ok: true, id: u.id });
  }));

  app.patch('/api/admin/staff/:id', guard(true, async (req, res, admin) => {
    const id = parseInt(req.params.id);
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target || !target.isSuperuser) return res.status(404).json({ error: 'Console account not found.' });
    const { role, isActive, password } = req.body || {};
    const data: any = {};
    if (role === 'OWNER' || role === 'STAFF') data.consoleRole = role;
    if (typeof isActive === 'boolean') data.isActive = isActive;
    if (password !== undefined) {
      if (typeof password !== 'string' || password.length < 12) return res.status(400).json({ error: 'Use at least 12 characters for a console password.' });
      data.password = deps.hashPassword(password);
    }
    if (!Object.keys(data).length) return res.status(400).json({ error: 'Nothing to change.' });
    if (id === admin.userId && (data.isActive === false || data.consoleRole === 'STAFF')) {
      return res.status(400).json({ error: 'You cannot switch off or demote your own account.' });
    }
    // There must always be an active owner, or nobody could manage the console.
    const losingOwner = roleOf(target) === 'OWNER' && target.isActive && (data.isActive === false || data.consoleRole === 'STAFF');
    if (losingOwner) {
      const owners = (await prisma.user.findMany({ where: { isSuperuser: true, isActive: true } })).filter(u => roleOf(u) === 'OWNER');
      if (owners.length <= 1) return res.status(400).json({ error: 'This is the last active owner. Make someone else an owner first.' });
    }
    await prisma.user.update({ where: { id }, data });
    // A switched-off account, or a changed password, ends its sign-ins now.
    if (data.isActive === false || data.password) await prisma.adminSession.deleteMany({ where: { userId: id } });
    console.log(`[Console] ${admin.username} changed console account ${target.username}: ${Object.keys(data).filter(k => k !== 'password').concat(data.password ? ['password'] : []).join(', ')}.`);
    res.json({ ok: true });
  }));

  // ── Overview ──

  app.get('/api/admin/overview', guard(false, async (_req, res) => {
    const now = Date.now();
    const today = kampalaToday(now);
    const [companies, activity, owners, payments, users] = await Promise.all([
      prisma.company.findMany({ select: { id: true, name: true, email: true, phone: true, createdAt: true, isActive: true, trialEndsAt: true, paidUntil: true } }),
      lastActivityByCompany(),
      ownersByCompany(),
      prisma.platformPayment.findMany({ where: { voidedAt: null, paidAt: { gte: monthStart(-11) } }, select: { amount: true, currency: true, paidAt: true } }),
      prisma.user.count({ where: { isSuperuser: false } }),
    ]);
    const states = companies.map(c => ({ c, a: accessOf(c, now) }));
    const count = (s: AccessState) => states.filter(x => x.a.state === s).length;
    const contact = (c: typeof companies[number]) => ({
      id: c.id, name: c.name, email: owners.get(c.id)?.email || c.email, phone: c.phone, owner: owners.get(c.id)?.name || null,
    });
    const since = (days: number) => companies.filter(c => c.createdAt.getTime() >= now - days * DAY).length;
    const trialsEnding = states.filter(x => x.a.state === 'TRIAL' && x.c.trialEndsAt && x.c.trialEndsAt.getTime() - now <= 7 * DAY)
      .map(x => ({ ...contact(x.c), endsAt: x.c.trialEndsAt, lastActivityAt: activity.get(x.c.id) ?? null }))
      .sort((a, b) => +new Date(a.endsAt!) - +new Date(b.endsAt!));
    const trialsEnded = states.filter(x => x.a.state === 'EXPIRED' && !x.c.paidUntil && x.c.trialEndsAt && now - x.c.trialEndsAt.getTime() <= 30 * DAY)
      .map(x => ({ ...contact(x.c), endedAt: x.c.trialEndsAt, lastActivityAt: activity.get(x.c.id) ?? null }));
    const renewals = companies.filter(c => c.paidUntil && Math.abs(c.paidUntil.getTime() - now) <= 30 * DAY)
      .map(c => ({ ...contact(c), paidUntil: c.paidUntil }))
      .sort((a, b) => +new Date(a.paidUntil!) - +new Date(b.paidUntil!));
    const live = companies.filter(c => c.isActive);
    const activeToday = live.filter(c => (activity.get(c.id)?.getTime() ?? 0) >= today.getTime()).length;
    const quiet = live.filter(c => (activity.get(c.id)?.getTime() ?? 0) < now - 14 * DAY).length;
    // Income in UGX only: other currencies are listed per payment, never added in.
    const ugx = payments.filter(p => p.currency === 'UGX');
    const sumFrom = (from: Date, to?: Date) => ugx.filter(p => p.paidAt >= from && (!to || p.paidAt < to)).reduce((s, p) => s + num(p.amount), 0);
    res.json({
      totals: {
        companies: companies.length, users,
        paid: count('PAID'), trial: count('TRIAL'), expired: count('EXPIRED'), suspended: count('SUSPENDED'), unmetered: count('UNMETERED'),
      },
      signups: { week: since(7), month: since(30) },
      activity: { today: activeToday, quiet14: quiet },
      received: { thisMonth: sumFrom(monthStart(0)), lastMonth: sumFrom(monthStart(-1), monthStart(0)) },
      trialsEnding, trialsEnded, renewals,
    });
  }));

  // ── Customers (businesses) ──

  app.get('/api/admin/companies', guard(false, async (_req, res) => {
    const [companies, activity, owners] = await Promise.all([
      prisma.company.findMany({
        orderBy: { createdAt: 'desc' },
        include: { plan: true, _count: { select: { users: true, customers: true, bookings: true, invoices: true } } },
      }),
      lastActivityByCompany(),
      ownersByCompany(),
    ]);
    res.json(companies.map(c => ({
      id: c.id, name: c.name, email: c.email, phone: c.phone, createdAt: c.createdAt,
      isActive: c.isActive, suspendReason: c.suspendReason,
      plan: c.plan ? { id: c.plan.id, name: c.plan.name, priceMonthly: num(c.plan.priceMonthly) } : null,
      paymentApprovalStatus: c.paymentApprovalStatus,
      trialEndsAt: c.trialEndsAt, paidUntil: c.paidUntil, access: accessOf(c),
      owner: owners.get(c.id) || null,
      counts: c._count,
      lastActivityAt: activity.get(c.id) ?? null,
      efris: c.efrisEnabled ? (c.vatRegistered ? 'VAT' : 'NON_VAT') : null,
    })));
  }));

  app.get('/api/admin/companies/:id', guard(false, async (req, res) => {
    const id = parseInt(req.params.id);
    const c = await prisma.company.findUnique({
      where: { id },
      include: { plan: true, _count: { select: { users: true, customers: true, bookings: true, invoices: true, items: true, serializedAssets: true } } },
    });
    if (!c) return res.status(404).json({ error: 'Business not found.' });
    const since30 = new Date(Date.now() - 30 * DAY);
    const [users, payments, notes, recent, invoiced30, fiscalized, efrisProblems, lastAct] = await Promise.all([
      prisma.userProfile.findMany({
        where: { companyId: id },
        select: { role: true, companyRole: { select: { name: true } }, user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, isActive: true, lastLoginAt: true } } },
      }),
      prisma.platformPayment.findMany({ where: { companyId: id }, orderBy: { paidAt: 'desc' } }),
      prisma.companyNote.findMany({ where: { companyId: id }, orderBy: { createdAt: 'desc' } }),
      prisma.auditLog.findMany({ where: { companyId: id }, orderBy: { createdAt: 'desc' }, take: 25, select: { id: true, username: true, action: true, objectRepr: true, additionalInfo: true, createdAt: true } }),
      prisma.invoice.aggregate({ where: { companyId: id, createdAt: { gte: since30 } }, _sum: { amount: true }, _count: { _all: true } }),
      prisma.invoice.count({ where: { companyId: id, efrisFDN: { not: null } } }),
      prisma.invoice.count({ where: { companyId: id, efrisStatus: { in: ['FAILED', 'UNCERTAIN'] } } }),
      prisma.auditLog.findFirst({ where: { companyId: id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    ]);
    res.json({
      id: c.id, name: c.name, email: c.email, phone: c.phone, address: c.address, createdAt: c.createdAt,
      currency: c.currency, country: c.country, industry: c.industry,
      isActive: c.isActive, suspendReason: c.suspendReason,
      plan: c.plan ? { id: c.plan.id, name: c.plan.name, priceMonthly: num(c.plan.priceMonthly) } : null,
      paymentApprovalStatus: c.paymentApprovalStatus,
      trialEndsAt: c.trialEndsAt, paidUntil: c.paidUntil, access: accessOf(c),
      counts: c._count,
      lastActivityAt: lastAct?.createdAt ?? null,
      usage: { invoices30: invoiced30._count._all, invoiced30: num(invoiced30._sum.amount) },
      efris: {
        enabled: c.efrisEnabled, configured: !!c.efrisApiKey?.trim(), vatRegistered: c.vatRegistered,
        tin: c.efrisTin, fiscalized, problems: efrisProblems,
      },
      users: users.map(p => ({
        id: p.user.id, username: p.user.username, email: p.user.email,
        name: [p.user.firstName, p.user.lastName].filter(Boolean).join(' ') || p.user.username,
        role: p.companyRole?.name || (p.role === 'Admin' ? 'Administrator' : 'Staff'),
        isActive: p.user.isActive, lastLoginAt: p.user.lastLoginAt,
      })),
      payments: payments.map(p => ({ ...p, amount: num(p.amount) })),
      notes,
      recentActivity: recent,
    });
  }));

  app.patch('/api/admin/companies/:id', guard(false, async (req, res, admin) => {
    const id = parseInt(req.params.id);
    const existing = await prisma.company.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Business not found.' });
    const { isActive, suspendReason, planId, paymentApprovalStatus } = req.body || {};
    const data: any = {};
    const changes: string[] = [];
    if (typeof isActive === 'boolean' && isActive !== existing.isActive) {
      if (!isActive && !String(suspendReason || '').trim()) return res.status(400).json({ error: 'Say why the business is being suspended.' });
      data.isActive = isActive;
      data.suspendReason = isActive ? null : String(suspendReason).trim().slice(0, 255);
      changes.push(isActive ? 'reactivated' : `suspended (${data.suspendReason})`);
    }
    if (planId !== undefined) {
      data.planId = planId === null || planId === '' ? null : parseInt(planId);
      const plan = data.planId ? await prisma.subscriptionPlan.findUnique({ where: { id: data.planId } }) : null;
      if (data.planId && !plan) return res.status(400).json({ error: 'That plan does not exist.' });
      changes.push(`plan → ${plan?.name || 'none'}`);
    }
    if (typeof paymentApprovalStatus === 'string') { data.paymentApprovalStatus = paymentApprovalStatus; changes.push(`billing → ${paymentApprovalStatus}`); }
    if (!Object.keys(data).length) return res.status(400).json({ error: 'Nothing to change.' });
    await prisma.company.update({ where: { id }, data });
    forgetAccess(id);
    // Suspending ends the business's sign-ins now, not at their next login.
    if (data.isActive === false) {
      const ids = (await prisma.userProfile.findMany({ where: { companyId: id }, select: { userId: true } })).map(p => p.userId);
      await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    }
    await deps.logAudit(id, admin.username, 'PLATFORM_ADMIN', 'Company', id, existing.name, `Platform console (${admin.username}): ${changes.join(', ')}.`);
    res.json({ ok: true });
  }));

  /** A longer trial: from its end, or from today if it has already ended. */
  app.post('/api/admin/companies/:id/trial', guard(false, async (req, res, admin) => {
    const id = parseInt(req.params.id);
    const days = parseInt(req.body?.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) return res.status(400).json({ error: 'Extend by 1 to 365 days.' });
    const c = await prisma.company.findUnique({ where: { id } });
    if (!c) return res.status(404).json({ error: 'Business not found.' });
    const from = Math.max(Date.now(), c.trialEndsAt ? c.trialEndsAt.getTime() : 0);
    const trialEndsAt = new Date(from + days * DAY);
    await prisma.company.update({ where: { id }, data: { trialEndsAt, trialActive: true } });
    forgetAccess(id);
    await deps.logAudit(id, admin.username, 'TRIAL_EXTENDED', 'Company', id, c.name,
      `Platform console (${admin.username}): trial extended by ${days} day(s), to ${trialEndsAt.toISOString().slice(0, 10)}.`);
    res.json({ ok: true, trialEndsAt });
  }));

  app.post('/api/admin/companies/:id/notes', guard(false, async (req, res, admin) => {
    const id = parseInt(req.params.id);
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'Write the note first.' });
    if (!(await prisma.company.findUnique({ where: { id }, select: { id: true } }))) return res.status(404).json({ error: 'Business not found.' });
    const note = await prisma.companyNote.create({ data: { companyId: id, body: body.slice(0, 5000), author: admin.username } });
    res.status(201).json(note);
  }));

  app.delete('/api/admin/companies/:id/notes/:noteId', guard(false, async (req, res, admin) => {
    const note = await prisma.companyNote.findFirst({ where: { id: parseInt(req.params.noteId), companyId: parseInt(req.params.id) } });
    if (!note) return res.status(404).json({ error: 'Note not found.' });
    if (note.author !== admin.username && admin.role !== 'OWNER') return res.status(403).json({ error: 'Only its author or an owner can remove a note.' });
    await prisma.companyNote.delete({ where: { id: note.id } });
    res.json({ ok: true });
  }));

  app.get('/api/admin/plans', guard(false, async (_req, res) => {
    const plans = await prisma.subscriptionPlan.findMany({ orderBy: { priceMonthly: 'asc' } });
    res.json(plans.map(p => ({ id: p.id, name: p.name, planType: p.planType, priceMonthly: num(p.priceMonthly), isActive: p.isActive })));
  }));

  // ── Payments ──

  /** paidUntil follows the newest payment still standing that bought a period. */
  async function rederivePaidUntil(companyId: number) {
    const latest = await prisma.platformPayment.findFirst({
      where: { companyId, voidedAt: null, coversUntil: { not: null } },
      orderBy: { coversUntil: 'desc' },
    });
    await prisma.company.update({ where: { id: companyId }, data: { paidUntil: latest?.coversUntil ?? null } });
    forgetAccess(companyId);
  }

  async function nextReceiptNo(paidAt: Date) {
    const year = paidAt.getFullYear();
    const prefix = `YH-${year}-`;
    const last = await prisma.platformPayment.findFirst({ where: { receiptNo: { startsWith: prefix } }, orderBy: { id: 'desc' } });
    const n = last ? parseInt(last.receiptNo.slice(prefix.length)) + 1 : 1;
    return `${prefix}${String(n).padStart(4, '0')}`;
  }

  app.get('/api/admin/payments', guard(false, async (_req, res) => {
    const payments = await prisma.platformPayment.findMany({ orderBy: { paidAt: 'desc' }, take: 500, include: { company: { select: { name: true } } } });
    // Income by month for the last 12 months, UGX only (other currencies are not added in).
    const months: { month: string; total: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const from = monthStart(-i), to = monthStart(-i + 1);
      const total = payments.filter(p => !p.voidedAt && p.currency === 'UGX' && p.paidAt >= from && p.paidAt < to).reduce((s, p) => s + num(p.amount), 0);
      const k = new Date(from.getTime() + 3 * 3_600_000);
      months.push({ month: `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, '0')}`, total });
    }
    res.json({
      payments: payments.map(p => ({ ...p, amount: num(p.amount), companyName: p.company.name, company: undefined })),
      months,
    });
  }));

  app.get('/api/admin/payments/:id', guard(false, async (req, res) => {
    const p = await prisma.platformPayment.findUnique({ where: { id: parseInt(req.params.id) }, include: { company: true } });
    if (!p) return res.status(404).json({ error: 'Payment not found.' });
    res.json({
      ...p, amount: num(p.amount),
      company: { id: p.company.id, name: p.company.name, email: p.company.email, phone: p.company.phone, address: p.company.address },
    });
  }));

  app.post('/api/admin/payments', guard(false, async (req, res, admin) => {
    const { companyId, amount, currency, method, reference, description, months, paidAt, note } = req.body || {};
    const company = await prisma.company.findUnique({ where: { id: parseInt(companyId) } });
    if (!company) return res.status(400).json({ error: 'Choose the business that paid.' });
    const value = Number(amount);
    if (!(value > 0)) return res.status(400).json({ error: 'Enter the amount received.' });
    if (!PAY_METHODS.includes(method)) return res.status(400).json({ error: 'Choose how it was paid.' });
    const span = Math.max(0, Math.min(60, parseInt(months) || 0));
    const when = paidAt ? new Date(paidAt) : new Date();
    if (isNaN(when.getTime()) || when.getTime() > Date.now() + DAY) return res.status(400).json({ error: 'The payment date is not valid.' });
    const what = String(description || '').trim() || (span ? `${company.name}: ${span} month(s) of YourHires` : 'YourHires subscription');
    // A period runs on from the current paid date, or from today if that has passed.
    const coversUntil = span ? addMonths(new Date(Math.max(Date.now(), company.paidUntil?.getTime() ?? 0)), span) : null;
    const created = await prisma.$transaction(async (tx) => {
      const receiptNo = await nextReceiptNo(when);
      const p = await tx.platformPayment.create({
        data: {
          companyId: company.id, receiptNo, amount: value, currency: String(currency || 'UGX').slice(0, 10),
          method, reference: String(reference || '').trim().slice(0, 120) || null, description: what.slice(0, 255),
          months: span, coversUntil, paidAt: when, note: String(note || '').trim().slice(0, 500) || null, recordedBy: admin.username,
        },
      });
      if (coversUntil) await tx.company.update({ where: { id: company.id }, data: { paidUntil: coversUntil } });
      return p;
    });
    forgetAccess(company.id);
    await deps.logAudit(company.id, admin.username, 'PLATFORM_PAYMENT', 'PlatformPayment', created.id, created.receiptNo,
      `Payment ${created.receiptNo} recorded: ${created.currency} ${value.toLocaleString()} by ${method}${coversUntil ? `, paid to ${coversUntil.toISOString().slice(0, 10)}` : ''}.`);
    res.status(201).json({ ...created, amount: value });
  }));

  app.post('/api/admin/payments/:id/void', guard(true, async (req, res, admin) => {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'Say why the payment is being voided.' });
    const p = await prisma.platformPayment.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!p) return res.status(404).json({ error: 'Payment not found.' });
    if (p.voidedAt) return res.status(400).json({ error: 'This payment is already voided.' });
    await prisma.platformPayment.update({ where: { id: p.id }, data: { voidedAt: new Date(), voidReason: reason.slice(0, 255), voidedBy: admin.username } });
    if (p.coversUntil) await rederivePaidUntil(p.companyId);
    await deps.logAudit(p.companyId, admin.username, 'PLATFORM_PAYMENT_VOID', 'PlatformPayment', p.id, p.receiptNo, `Payment ${p.receiptNo} voided: ${reason}.`);
    res.json({ ok: true });
  }));

  // ── Announcements ──

  app.get('/api/admin/announcements', guard(false, async (_req, res) => {
    res.json(await prisma.platformAnnouncement.findMany({ orderBy: { startsAt: 'desc' }, take: 100 }));
  }));

  app.post('/api/admin/announcements', guard(true, async (req, res, admin) => {
    const { title, body, level, audience, startsAt, endsAt } = req.body || {};
    const t = String(title || '').trim(), b = String(body || '').trim();
    if (!t || !b) return res.status(400).json({ error: 'An announcement needs a title and a message.' });
    const from = startsAt ? new Date(startsAt) : new Date();
    const to = endsAt ? new Date(endsAt) : new Date(from.getTime() + 7 * DAY);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from) return res.status(400).json({ error: 'It must end after it starts.' });
    const a = await prisma.platformAnnouncement.create({
      data: {
        title: t.slice(0, 150), body: b.slice(0, 2000),
        level: LEVELS.includes(level) ? level : 'INFO', audience: AUDIENCES.includes(audience) ? audience : 'ALL',
        startsAt: from, endsAt: to, createdBy: admin.username,
      },
    });
    res.status(201).json(a);
  }));

  app.post('/api/admin/announcements/:id/withdraw', guard(true, async (req, res) => {
    const a = await prisma.platformAnnouncement.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!a) return res.status(404).json({ error: 'Announcement not found.' });
    if (!a.withdrawnAt) await prisma.platformAnnouncement.update({ where: { id: a.id }, data: { withdrawnAt: new Date() } });
    res.json({ ok: true });
  }));

  /**
   * The signed-in business's standing, fresh (not cached): the lock screen's
   * "check again" after a payment or trial extension, without signing out.
   */
  app.get('/api/company/access', async (req, res) => {
    try {
      const companyId = deps.getCompanyId(req);
      forgetAccess(companyId);
      const c = await prisma.company.findUnique({ where: { id: companyId }, select: { isActive: true, paidUntil: true, trialEndsAt: true } });
      if (!c) return res.status(404).json({ error: 'Business not found.' });
      const a = effectiveAccess(c);
      res.json({
        accessState: a.state,
        trialActive: a.state === 'TRIAL',
        trialDaysLeft: a.state === 'TRIAL' ? a.daysLeft : 0,
        paidDaysLeft: a.state === 'PAID' ? a.daysLeft : 0,
        paidUntil: c.paidUntil, trialEndsAt: c.trialEndsAt,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  /** What a signed-in business sees: live announcements for its audience. */
  app.get('/api/announcements/active', async (req, res) => {
    try {
      const companyId = deps.getCompanyId(req);
      const c = await prisma.company.findUnique({ where: { id: companyId }, select: { isActive: true, trialEndsAt: true, paidUntil: true } });
      const state = c ? accessOf(c).state : 'UNMETERED';
      const audiences = ['ALL', ...(state === 'TRIAL' || state === 'EXPIRED' ? ['TRIAL'] : []), ...(state === 'PAID' ? ['PAID'] : [])];
      const now = new Date();
      const list = await prisma.platformAnnouncement.findMany({
        where: { withdrawnAt: null, startsAt: { lte: now }, endsAt: { gte: now }, audience: { in: audiences } },
        orderBy: { startsAt: 'desc' },
        select: { id: true, title: true, body: true, level: true, endsAt: true },
      });
      res.json(list);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Health ──

  app.get('/api/admin/health', guard(false, async (_req, res) => {
    const t0 = Date.now();
    let db: { ok: boolean; ms: number; error?: string };
    try { await prisma.$queryRawUnsafe('SELECT 1'); db = { ok: true, ms: Date.now() - t0 }; }
    catch (err: any) { db = { ok: false, ms: Date.now() - t0, error: err.message }; }

    const since = new Date(Date.now() - DAY);
    const [efrisFailed, efrisUncertain, efrisDone, signIns, incidents, gatewayRows, commodities] = await Promise.all([
      // Invoices URA refused and nobody has resent yet (the row keeps no change date).
      prisma.invoice.count({ where: { efrisStatus: 'FAILED' } }).catch(() => null),
      prisma.invoice.count({ where: { efrisStatus: 'UNCERTAIN' } }).catch(() => null),
      prisma.invoice.count({ where: { efrisFiscalizedAt: { gte: since } } }).catch(() => null),
      prisma.user.count({ where: { lastLoginAt: { gte: since }, isSuperuser: false } }),
      prisma.systemIncident.count({ where: { resolvedAt: null } }).catch(() => 0),
      prisma.company.findMany({ where: { efrisEnabled: true }, select: { efrisApiUrl: true } }),
      prisma.efrisDictionaryState.findUnique({ where: { key: 'commodities' } }).catch(() => null),
    ]);

    // Can this server reach each EFRIS gateway the businesses use? Any HTTP
    // answer counts as reachable; only a timeout or network error does not.
    const urls = [...new Set(gatewayRows.map(r => (r.efrisApiUrl || '').trim()).filter(Boolean))];
    const gateways = await Promise.all(urls.map(async (url) => {
      const s = Date.now();
      try {
        const r = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(6000) });
        return { url, ok: true, status: r.status, ms: Date.now() - s };
      } catch (err: any) {
        return { url, ok: false, status: 0, ms: Date.now() - s, error: err?.name === 'TimeoutError' ? 'No answer in 6 seconds' : (err?.message || 'Unreachable') };
      }
    }));

    const last = getLastBackup();
    const cfg = getBackupConfig();
    const backupAgeHours = last ? Math.round((Date.now() - new Date(last.createdAt).getTime()) / 3_600_000) : null;
    const mem = process.memoryUsage();
    res.json({
      server: {
        uptimeSeconds: Math.round(process.uptime()), node: process.version, platform: process.platform,
        memoryMb: Math.round(mem.rss / 1048576), heapMb: Math.round(mem.heapUsed / 1048576),
        version: process.env.npm_package_version || null, startedAt: new Date(Date.now() - process.uptime() * 1000),
      },
      database: db,
      backups: {
        enabled: cfg.enabled, hour: cfg.hour, retention: cfg.retention,
        last: last ? { name: last.name, createdAt: last.createdAt, sizeMb: Math.round(last.size / 104857.6) / 10, kind: last.kind } : null,
        ageHours: backupAgeHours,
        // Daily backups: more than a day and a half without one is worth a look.
        stale: !last || (backupAgeHours ?? 0) > 36,
      },
      email: { realSmtp: usingRealSmtp },
      licensing: { canSign: deps.canSignLicenses() },
      efris: { fiscalized24h: efrisDone, failed: efrisFailed, uncertain: efrisUncertain, gateways, commodityList: commodities ? { count: commodities.count, loadedAt: commodities.loadedAt } : null },
      usage: { signIns24h: signIns },
      openIncidents: incidents,
    });
  }));

  // ── Desktop licences (the vendor tool, unchanged) ──

  app.post('/api/admin/licenses/generate', guard(false, async (req, res, admin) => {
    const { fingerprint, days, plan, licensee } = req.body || {};
    if (!fingerprint || typeof fingerprint !== 'string') return res.status(400).json({ error: 'A machine fingerprint is required.' });
    const key = deps.signLicense({ fp: fingerprint, days: days ? parseInt(days) : 0, plan, licensee });
    console.log(`[Console] ${admin.username} issued a desktop licence for ${licensee || fingerprint}${days ? ` (${days} days)` : ' (perpetual)'}.`);
    res.json({ key, fingerprint, days: days ? parseInt(days) : 0, plan: plan || null, licensee: licensee || null });
  }));
}
