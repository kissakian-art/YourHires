/**
 * The rules every screen and report shares, so two of them can't disagree:
 * which calendar day a moment falls on, how old a debt is, how many units are
 * still out, and which till a payment went into.
 */

/** One clock for the whole business, whoever is looking and wherever the server is. */
export const BUSINESS_TZ = process.env.BUSINESS_TZ || 'Africa/Kampala';

const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function wallClock(at: Date) {
  const p = Object.fromEntries(parts.formatToParts(at).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, asUtc: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) };
}

/** The business's calendar day of a moment, "YYYY-MM-DD" ('' for none). */
export function dayOf(d: Date | string | null | undefined): string {
  if (!d) return '';
  const at = new Date(d);
  return isNaN(at.getTime()) ? '' : wallClock(at).day;
}

export const isDay = (v: unknown): v is string => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !isNaN(Date.parse(String(v)));

/** The first instant of a business day. */
export function startOfDay(day: string): Date {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const offset = wallClock(new Date(guess)).asUtc - guess;
  return new Date(guess - offset);
}

/** The last instant of a business day (so "to the 29th" includes all of the 29th). */
export function endOfDay(day: string): Date {
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return new Date(startOfDay(next).getTime() - 1);
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export type AgingBucket = 'current' | 'd30' | 'd60' | 'd90' | 'older';
/** How old a debt is. Something due today is not yet late. */
export function agingBucket(due: Date | string, today = dayOf(new Date())): AgingBucket {
  const late = daysBetween(dayOf(due), today);
  return late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'older';
}

/** Units of a hire line still with the customer: what went out less what is accounted for. */
export function outstandingQty(line: { itemType?: string; rentedQty: number; returnedQty: number; damagedQty: number; lostQty: number }): number {
  if (line.itemType === 'consumable') return 0;
  return Math.max(0, line.rentedQty - line.returnedQty - line.damagedQty - line.lostQty);
}

export type MoneyColumn = 'cash' | 'mobile' | 'bank' | 'other';
/** Which till a payment went into. Anything unrecognised is kept out of the tills. */
export function moneyColumn(method: string | null | undefined): MoneyColumn {
  const m = String(method || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (/mobile|momo|airtel|mtn/.test(m)) return 'mobile';
  if (/bank|transfer|cheque|check|card|stripe|eft|rtgs/.test(m)) return 'bank';
  if (/^(cash|petty|petty_cash)$/.test(m)) return 'cash';
  return 'other';
}
