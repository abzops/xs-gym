// Business dates come from the database as 'YYYY-MM-DD' strings in the gym's
// timezone. Format them without converting through Date to avoid UTC shifts.

import { getLang } from './lang';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_ML = ['ജനു', 'ഫെബ്രു', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗ', 'സെപ്', 'ഒക്ടോ', 'നവം', 'ഡിസം'];
const ml = () => getLang() === 'ml';
/** '7:42 pm' in English; 'രാത്രി 7:42' style in Malayalam. */
function clock(iso: string, timeZone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const h = Number(p.hour), m = p.minute, h12 = h % 12 || 12;
  if (!ml()) return `${h12}:${m} ${h < 12 ? 'am' : 'pm'}`;
  const part = h < 5 ? 'പുലർച്ചെ' : h < 12 ? 'രാവിലെ' : h < 16 ? 'ഉച്ചയ്ക്ക്' : h < 19 ? 'വൈകിട്ട്' : 'രാത്രി';
  return `${part} ${h12}:${m}`;
}

export const GYM_TZ = 'Asia/Kolkata';

/** '2027-02-14' → '14 Feb 2027' */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '—';
  return ml() ? `${d} ${MONTHS_ML[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]} ${y}`;
}

/** ISO timestamp → '5 Nov 2026, 7:42 pm' in the gym's timezone. */
export function formatDateTime(iso: string | null | undefined, timeZone = GYM_TZ): string {
  if (!iso) return '—';
  if (ml()) return `${formatDate(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(iso)))}, ${clock(iso, timeZone)}`;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone,
  }).format(new Date(iso));
}

export function formatTime(iso: string, timeZone = GYM_TZ): string {
  if (ml()) return clock(iso, timeZone);
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(iso));
}

/** Today's date in the gym's timezone as 'YYYY-MM-DD' (display/defaults only; the server decides). */
export function todayInGym(timeZone = GYM_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both 'YYYY-MM-DD'). */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(...(from.split('-').map(Number) as [number, number, number]));
  const b = Date.UTC(...(to.split('-').map(Number) as [number, number, number]));
  return Math.round((b - a) / 86_400_000) + 0;
}

/** Last valid day of a plan starting on `start` — same rule as the database
 * (private.membership_end_date): N months − 1 day, clamped to month end. */
export function membershipEndDate(start: string, unit: 'day' | 'month', count: number): string {
  if (unit === 'day') return addDays(start, count - 1);
  const [y, m, d] = start.split('-').map(Number);
  const lastOfTarget = new Date(Date.UTC(y, m - 1 + count + 1, 0)).getUTCDate();
  if (d > lastOfTarget) return new Date(Date.UTC(y, m - 1 + count, lastOfTarget)).toISOString().slice(0, 10);
  return addDays(new Date(Date.UTC(y, m - 1 + count, d)).toISOString().slice(0, 10), -1);
}
