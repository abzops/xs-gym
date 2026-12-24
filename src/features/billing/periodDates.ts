// Start and end of a paid period, in India time. One function for every screen and the receipt,
// so the pay sheet, the Subscription card, the "payment received" message and the receipt agree.
// A period that starts at 23:59:59 starts on the next day; one that ends at 23:59:59 ends that day.
// A clock time is shown only when the start is not at midnight (for example "starts when you pay").
import type { Lang } from '../../lib/lang';

const TZ = 'Asia/Kolkata';
const EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ML = ['ജനുവരി', 'ഫെബ്രുവരി', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗസ്റ്റ്', 'സെപ്റ്റംബർ', 'ഒക്ടോബർ', 'നവംബർ', 'ഡിസംബർ'];
const NB = '\u00a0';

const parts = (ms: number) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  .formatToParts(new Date(ms)).map((p) => [p.type, Number(p.value)]));

/** The moment to show: the start rounded up past 23:59:59, the end pulled back to 23:59:59. */
const shown = (iso: string, edge: 'start' | 'end') => Date.parse(iso) + (edge === 'start' ? 1000 : -1000);
const atMidnight = (iso: string) => { const p = parts(shown(iso, 'start')); return p.hour === 0 && p.minute === 0; };

function label(ms: number, lang: Lang, clock: boolean): string {
  const p = parts(Math.floor(ms / 60000) * 60000);
  const date = lang === 'ml' ? `${p.year} ${ML[p.month - 1]}${NB}${p.day}` : `${p.day}${NB}${EN[p.month - 1]} ${p.year}`;
  if (!clock) return date;
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12, mm = String(p.minute).padStart(2, '0');
  return lang === 'ml'
    ? `${date}, ${p.hour < 12 ? 'രാവിലെ' : p.hour < 16 ? 'ഉച്ചയ്ക്ക്' : p.hour < 19 ? 'വൈകുന്നേരം' : 'രാത്രി'}${NB}${h12}:${mm}`
    : `${date}, ${h12}:${mm}${NB}${p.hour < 12 ? 'am' : 'pm'}`;
}

/** "1 January 2027" / "2027 ജനുവരി 1" (with a clock time only when the period does not start at midnight). */
export function periodStart(start: string, lang: Lang = 'en'): string { return label(shown(start, 'start'), lang, !atMidnight(start)); }
/** Last moment of the period, same rule; pass the start so both show a clock time or neither does. */
export function periodEnd(end: string, start: string | null | undefined, lang: Lang = 'en'): string {
  const clock = start ? !atMidnight(start) : !(parts(shown(end, 'end')).hour === 23 && parts(shown(end, 'end')).minute === 59);
  return label(shown(end, 'end'), lang, clock);
}

/** Day only ("3 February 2027"): for a period that starts when the customer pays, whose clock time moves with the payment. */
export function periodDay(iso: string, edge: 'start' | 'end', lang: Lang = 'en'): string { return label(shown(iso, edge), lang, false); }

/** Last day of a plan, trial or free access ("31 December 2026"): an end at 23:59:59 or at 00:00 of the
 *  next day both show that day; an end in the middle of a day shows that day. Used on every screen. */
export function endDay(end: string, lang: Lang = 'en'): string { return label(shown(end, 'end'), lang, false); }
/** The day something happened (a receipt's date). */
export function dayOf(iso: string, lang: Lang = 'en'): string { return label(Date.parse(iso), lang, false); }
/** India date (YYYY-MM-DD) of the last day covered by an end. */
export function lastDayIst(end: string): string {
  const p = parts(shown(end, 'end'));
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
/** Whole days from today (India date) to the last covered day: 0 on the last day. Same count as the
 *  server's notice ("ends in 7 days"). */
export function daysLeftTo(end: string, todayIst?: string): number {
  const today = todayIst ?? lastDayIst(new Date(Date.now() + 1000).toISOString());
  return Math.max(0, Math.round((Date.parse(`${lastDayIst(end)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000));
}
