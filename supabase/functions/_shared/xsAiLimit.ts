// XS AI limit card words (UI/UX, claude/xs-ai-screen-spec.md 7a), shared by the XS AI function (the whole
// sentence for an older open app) and the app (the card, built in the app's language).
export type LimitKind = 'person_hour' | 'person_day' | 'gym_hour' | 'gym_day';
export type LimitLang = 'en' | 'ml';
const LIMIT_TITLES: Record<LimitKind, Record<LimitLang, string>> = {
  person_day: { en: "Today's XS AI limit is reached", ml: 'ഇന്നത്തെ XS AI പരിധി കഴിഞ്ഞു' },
  person_hour: { en: 'XS AI limit reached for this hour', ml: 'ഈ മണിക്കൂറിലെ XS AI പരിധി കഴിഞ്ഞു' },
  gym_day: { en: "Your gym has reached today's XS AI limit", ml: 'ജിമ്മിന്റെ ഇന്നത്തെ XS AI പരിധി കഴിഞ്ഞു' },
  gym_hour: { en: 'Your gym has reached the XS AI limit for this hour', ml: 'ജിമ്മിന്റെ ഈ മണിക്കൂറിലെ XS AI പരിധി കഴിഞ്ഞു' },
};
/** Said only right after the refused message, never when XS AI is opened again later. */
const NOT_DONE: Record<LimitLang, string> = { en: 'Your last message was not done.', ml: 'അവസാനം പറഞ്ഞത് ചെയ്തിട്ടില്ല.' };
const AGAIN: Record<LimitLang, string> = {
  en: 'You can ask again {time}. Everything else in the app works as usual.',
  ml: '{time} വീണ്ടും ചോദിക്കാം. ആപ്പിലെ ബാക്കിയെല്ലാം സാധാരണ പോലെ ഉപയോഗിക്കാം.',
};
export const isLimitKind = (k: unknown): k is LimitKind => typeof k === 'string' && k in LIMIT_TITLES;
export const limitKind = (scope: unknown, period: unknown): LimitKind => `${scope === 'gym' ? 'gym' : 'person'}_${period === 'day' ? 'day' : 'hour'}` as LimitKind;

/** When XS AI is free again, in the gym's time, rounded up to the next 5 minutes so nobody comes back too early. */
export function limitTime(retryAt: string, lang: LimitLang, timeZone: string, now = new Date()): string {
  const at = new Date(retryAt);
  if (Number.isNaN(at.getTime())) return lang === 'ml' ? 'കുറച്ച് കഴിഞ്ഞ്' : 'a little later';
  const up = new Date(Math.ceil(at.getTime() / 300_000) * 300_000);
  const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((p) => [p.type, p.value]));
  const p = parts(up), n = parts(now);
  const day = (x: Record<string, string>) => Date.UTC(+x.year, +x.month - 1, +x.day);
  const tomorrow = (day(p) - day(n)) / 86_400_000 >= 1;
  const h = +p.hour, m = p.minute;
  if (tomorrow && h === 0 && m === '00') return lang === 'ml' ? 'നാളെ' : 'tomorrow';   // the count starts again at midnight
  const h12 = h % 12 || 12;
  if (lang === 'ml') {
    const part = h >= 4 && h < 12 ? 'രാവിലെ' : h >= 12 && h < 15 ? 'ഉച്ചയ്ക്ക്' : h >= 15 && h < 19 ? 'വൈകുന്നേരം' : 'രാത്രി';
    return `${tomorrow ? 'നാളെ ' : ''}${part} ${h12}:${m} മുതൽ`;
  }
  return `${tomorrow ? 'tomorrow ' : ''}at ${h12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

/** The card's words. `fresh`: right after the refused message, so "Your last message was not done." is said. */
export function limitWords(kind: LimitKind, retryAt: string, lang: LimitLang, timeZone: string, fresh: boolean, now = new Date()) {
  const time = limitTime(retryAt, lang, timeZone, now);
  const title = LIMIT_TITLES[kind][lang];
  const text = `${fresh ? NOT_DONE[lang] + ' ' : ''}${AGAIN[lang]}`;
  return { title, text, time, sentence: `${title}. ${text.replace('{time}', time)}` };
}
