// Business dates come from the database as 'YYYY-MM-DD' strings in the gym's
// timezone. Format them without converting through Date to avoid UTC shifts.

import { getLang } from './lang';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_ML = ['ജനു', 'ഫെബ്രു', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗ', 'സെപ്', 'ഒക്ടോ', 'നവം', 'ഡിസം'];
const ml = () => getLang() === 'ml';
const MONTHS_ML_LONG = ['ജനുവരി', 'ഫെബ്രുവരി', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗസ്റ്റ്', 'സെപ്റ്റംബർ', 'ഒക്ടോബർ', 'നവംബർ', 'ഡിസംബർ'];
const DAYS_ML = ['ഞായർ', 'തിങ്കൾ', 'ചൊവ്വ', 'ബുധൻ', 'വ്യാഴം', 'വെള്ളി', 'ശനി'];
/** 'Thursday, 5 November' / 'വ്യാഴം, 5 നവംബർ' for a YYYY-MM-DD day. */
export function formatWeekday(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  if (ml()) return `${DAYS_ML[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS_ML_LONG[d.getUTCMonth()]}`;
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d);
}
/** 'November 2026' / 'നവംബർ 2026' for a YYYY-MM(-DD) month. */
export function formatMonthYear(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (ml()) return `${MONTHS_ML_LONG[m - 1]} ${y}`;
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
}
/** Short month name ('Nov' / 'നവം') for a 1-12 month. */
export function monthShort(m: number): string { return (ml() ? MONTHS_ML : MONTHS)[m - 1]; }

/** Dates written by the server inside a text ('Monthly · 20 Oct 2026 – 19 Nov 2026') in the chosen language. */
export function localDates(text: string): string {
  if (!ml()) return text;
  if (text === 'Admission fee') return 'അഡ്മിഷൻ ഫീസ്';   // the one fixed charge name the server writes
  return text.replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})\b/g,
    (_, d: string, m: string, y: string) => `${d} ${MONTHS_ML[MONTHS.indexOf(m)]} ${y}`);
}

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
