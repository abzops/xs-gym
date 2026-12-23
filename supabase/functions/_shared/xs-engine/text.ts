// XS AI engine — text helpers shared by every Xelorsoft app (Gym, Arena, Salon).
// Ported from XS Arena's src/features/ai/parse.ts (rule-based, no AI tokens):
// English, Malayalam script and Manglish are normalised to one simple form so
// product rules can match words, numbers, money and durations.
// Nothing here knows about gyms, tables or salons.

export const MALAYALAM = /[\u0d00-\u0d7f]/u;

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
  'ഒന്ന്': 1, 'ഒരു': 1, 'രണ്ട്': 2, 'രണ്ടു': 2, 'മൂന്ന്': 3, 'നാല്': 4, 'അഞ്ച്': 5, 'ആറ്': 6, 'ഏഴ്': 7, 'എട്ട്': 8, 'ഒമ്പത്': 9, 'പത്ത്': 10,
  'പതിനഞ്ച്': 15, 'ഇരുപത്': 20, 'മുപ്പത്': 30,
};

// Malayalam-script words for units and payment methods → the English word rules look for.
const ML_WORDS: [RegExp, string][] = [
  [/മിനിറ്റ്|മിനുട്ട്/gu, 'min'], [/ക്യാഷ്|കാഷ്|പണമായി/gu, 'cash'], [/യുപിഐ|ജിപേ|ഗൂഗിൾ പേ|ഫോൺപേ/gu, 'upi'],
  [/കാർഡ്/gu, 'card'], [/രൂപ/gu, 'rupees'],
];
// Manglish (Malayalam in English letters) action words
const MANGLISH: [RegExp, string][] = [
  [/\b(koode|kootu|kooti|kootti|kootanam|extend cheyyu|extend aakku)\b/g, 'extend'],
  [/\b(thudangu|thudanguka|start aakku|start cheyyu)\b/g, 'start'],
  [/\b(nirthu|nirthuka|stop aakku|theernnu)\b/g, 'stop'],
  [/\b(adachu|adachittund|koduthu|thannu)\b/g, 'paid'],
  [/\b(puthukku|puthukki|renew cheyyu|renew aakku)\b/g, 'renew'],
  [/\b(minute|minit|minut)\b/g, 'min'], [/\b(manikkoor|mani)\b/g, 'hour'],
  [/\b(gpay|google pay|phonepe|phone pe|paytm|bhim)\b/g, 'upi'],
];

const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, k: 1000, lakh: 100000, lakhs: 100000, lac: 100000, 'നൂറ്': 100, 'ആയിരം': 1000, 'ലക്ഷം': 100000 };

/** "15 hundred" → 1500, "1 thousand 5 hundred" → 1500, "2 thousand and 500" → 2500, "1.5 lakh" → 150000.
 *  Only a run that has a scale word is combined, so "500 700" stays two numbers (rules then ask or leave it). */
function combineScales(t: string): string {
  const tok = t.split(' ');
  const out: string[] = [];
  for (let i = 0; i < tok.length;) {
    let j = i, total = 0, cur = 0, scaled = false, used = false;
    while (j < tok.length) {
      const w = tok[j];
      if (/^\d+(?:\.\d+)?$/.test(w)) { cur += Number(w); used = true; j++; continue; }
      if (w in SCALE && used) { const m = SCALE[w]; if (m === 100) cur *= 100; else { total += cur * m; cur = 0; } scaled = true; j++; continue; }
      if (w === 'and' && scaled && /^\d/.test(tok[j + 1] ?? '')) { j++; continue; }
      break;
    }
    if (scaled) { out.push(String(Math.round(total + cur))); i = j; }
    else { out.push(tok[i]); i++; }
  }
  return out.join(' ');
}

/** Lower-case; spoken number words → digits; "#", commas and full stops removed; "ps 5" → "ps5". */
export function normalize(text: string): string {
  let t = ` ${text.normalize('NFC').toLowerCase().replace(/[#,!?।؟]/gu, ' ').replace(/(\D)\.|\.(\D)/gu, '$1 $2').replace(/\s+/g, ' ')} `;
  for (const [re, w] of ML_WORDS) t = t.replace(re, ` ${w} `);
  for (const [re, w] of MANGLISH) t = t.replace(re, w);
  for (const [w, n] of Object.entries(NUM_WORDS)) t = t.replaceAll(` ${w} `, ` ${n} `).replaceAll(` ${w} `, ` ${n} `);
  t = t.replace(/['’]s\b/g, '').replace(/['’]/g, '').replace(/₹\s*/g, ' ').replace(/\brs\.?\s*/g, ' ')
    .replace(/(\d+(?:\.\d+)?)\s*k\b/g, (_m, n: string) => String(Math.round(Number(n) * 1000)));
  t = combineScales(t.replace(/\s+/g, ' ').trim());
  t = t.replace(/\bps\s*(\d)\b/g, 'ps$1').replace(/(\d)\s*(hrs?|hours?|mins?|minutes?)\b/g, '$1 $2');
  return t.replace(/\s+/g, ' ').trim();
}

/** True when any of the words or phrases is in the text (whole words for English, substring for Malayalam). */
export const has = (t: string, ...words: string[]) =>
  words.some((w) => (/^[a-z0-9 ]+$/.test(w) ? new RegExp(`\\b${w}\\b`).test(t) : t.includes(w)));

/** A question, not an order: never turned into a change. */
export function isQuestion(raw: string, t: string): boolean {
  return /\?\s*$/.test(raw.trim())
    || /^(what|whats|how|who|which|when|where|show|tell|list|is|are|did|do|does|give me|any)\b/.test(t)
    || has(t, 'എത്ര', 'ആര്', 'ആരൊക്കെ', 'ആർക്ക', 'ഏത്', 'എന്ത്', 'ഉണ്ടോ');
}

/** Minutes from "30 min", "1 hour", "1.5 hours", "half an hour", "അര മണിക്കൂർ", "ഒരു മണിക്കൂർ". */
export function minutesIn(text: string): number | null {
  if (/half (an )?h(ou)?r|അര മണിക്കൂ/u.test(text)) return 30;
  text = text.replace(/\b(\d+(?:\.\d+)?) (?:more|extra) /g, '$1 ');
  let m = text.match(/(\d+(?:\.\d+)?)\s*(?:hrs?|hours?|h|മണിക്കൂ\S*)\b/u) ?? text.match(/(\d+(?:\.\d+)?)\s*മണിക്കൂ/u);
  if (m) return Math.round(parseFloat(m[1]) * 60);
  m = text.match(/(\d+)\s*(?:mins?|minutes?|m|മിനിറ്റ്\S*|മിനുട്ട്\S*)(?:\s|$)/u);
  if (m) return parseInt(m[1], 10);
  if (/\b(?:an|one) hour\b|മണിക്കൂർ/u.test(text)) return 60;
  return null;
}

/** Rupees said in the text: "1500", "1,500", "₹1500", "rs 1500", "1.5k", "fifteen hundred".
 *  Phone numbers (10 digits) are ignored. A scale word that wasn't combined means the amount isn't clear: null. */
export function rupeesIn(t: string): number | null {
  if (/\b(hundred|thousand|lakhs?|lac|crore)\b|നൂറ്|ആയിരം|ലക്ഷം/u.test(t)) return null;
  const nums = [...t.matchAll(/(?<![\d+])(\d{1,7}(?:\.\d{1,2})?)(?!\d)/g)].map((m) => Number(m[1]));
  const ok = nums.filter((n) => n > 0 && n < 1_000_000);
  return ok.length === 1 ? ok[0] : null; // two different amounts: let the person or the model decide
}

export type PayMethod = 'cash' | 'upi' | 'card' | 'bank';
export function methodIn(t: string): PayMethod | null {
  if (has(t, 'upi', 'online', 'qr')) return 'upi';
  if (has(t, 'cash')) return 'cash';
  if (has(t, 'card', 'debit card', 'credit card')) return 'card';
  if (has(t, 'bank', 'neft', 'imps', 'transfer')) return 'bank';
  return null;
}

/** A 10-digit Indian mobile number, with or without +91 / spaces. */
export function phoneIn(raw: string): string | null {
  const m = raw.replace(/[\s-]/g, '').match(/(?:\+?91)?([6-9]\d{9})(?!\d)/);
  return m ? m[1] : null;
}

/** Strip the words a rule already used, leaving what is probably a name. */
export function leftover(t: string, ...remove: (string | RegExp)[]): string {
  let s = ` ${t} `;
  for (const r of remove) s = typeof r === 'string' ? s.replaceAll(` ${r} `, ' ') : s.replace(r, ' ');
  return s.replace(/\s+/g, ' ').trim();
}
