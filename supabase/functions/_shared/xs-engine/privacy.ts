// XS AI privacy filter — shared by XS Gym, XS Arena and XS Salon.
//
// Personal details never leave our server for an outside AI company:
//   1. Read tools return only an allow-list of fields (`pick`). Anything
//      personal (phone, email, gender, birthday, address, emergency contact,
//      payment reference, free-text notes) is dropped by `scrubResult` even if
//      a tool forgets.
//   2. Phone numbers and emails the person types (history included) are swapped
//      for placeholders like "[phone 1]" before the AI call (`hideContacts`) and
//      put back into tool arguments and the reply on our server (`restore`), so
//      "Add member Anu 9876543210" still works.
//   3. Last safety net: `maskBody` hides anything that still looks like a phone
//      number or email in the full request body sent to any AI provider.

type Json = Record<string, unknown>;

// Between digits: spaces (up to 3), and at most one of - – — _ / , . ( ) — so "98765 - 01234",
// "98765, 01234", "98765/01234", "98765   01234", "98765—01234" and "98765_01234" are all one number.
const SEP = String.raw`[\s\u00a0_]{0,3}[-\u2013\u2014_/,.()]?[\s\u00a0_]{0,3}`;
/** Indian mobile: optional +91 / 0091 / 91 / 0, then 10 digits from 6-9, with spaces, dots, dashes or brackets between digits. */
const MOBILE = new RegExp(String.raw`(?:(?:\+|00)?\(?91\)?${SEP}|0${SEP})?\(?[6-9](?:${SEP}\d){9}`, 'g');
/** Indian landline: 0 + area code + number, 10-11 digits in all ("0484 2345678"). */
const LANDLINE = new RegExp(String.raw`\(?0\d{2,4}\)?${SEP}\d(?:${SEP}\d){5,7}`, 'g');
/** International: "+" and 8-15 digits ("+971501234567", "+44 20 7946 0958"). */
const INTL = new RegExp(String.raw`\+${SEP}\d(?:${SEP}\d){7,14}`, 'g');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Malayalam digits ൦-൯ → 0-9, so a number typed in Malayalam is found too. */
const asciiDigits = (s: string) => s.replace(/[\u0d66-\u0d6f]/g, (d) => String(d.charCodeAt(0) - 0x0d66));

/** Every phone number in a text, with where it is (ids and dates are never phones). */
export function findPhones(text: string): { start: number; end: number; digits: string }[] {
  const t = asciiDigits(text).replace(UUID, (u) => 'x'.repeat(u.length)); // same length: positions stay
  const found: { start: number; end: number; digits: string }[] = [];
  const take = (re: RegExp, ok: (d: string, m: string) => boolean) => {
    re.lastIndex = 0;
    for (let m = re.exec(t); m; m = re.exec(t)) {
      let start = m.index, end = start + m[0].length;
      const raw = t.slice(start, end).replace(/[\s\u00a0_.,/\-\u2013\u2014]+$/, ''); end = start + raw.length;
      const d = raw.replace(/\D/g, '');
      // Whole numbers only (not part of a longer digit run), and a real phone shape.
      // A rejected match is searched again from the next character, so "1500 9876501234" still finds the phone.
      if (/\d/.test(t[start - 1] ?? '') || /\d/.test(t[end] ?? '') || !ok(d, raw) || found.some((f) => start < f.end && end > f.start)) {
        re.lastIndex = start + 1; continue;
      }
      found.push({ start, end, digits: d });
      re.lastIndex = end;
    }
  };
  take(INTL, (d, m) => m.trimStart().startsWith('+') && d.length >= 8 && d.length <= 15);
  take(MOBILE, (d) => /^(?:0091|91|0)?[6-9]\d{9}$/.test(d));
  take(LANDLINE, (d) => d.length >= 10 && d.length <= 11 && d.startsWith('0'));
  return found.sort((a, b) => a.start - b.start);
}

/** Field names that are personal or free text: never sent to an AI, whatever the tool returns. */
export const PERSONAL_KEYS = new Set([
  'phone', 'phone_number', 'mobile', 'whatsapp', 'email', 'gender', 'date_of_birth', 'dob', 'birthday', 'address',
  'emergency_contact', 'emergency_phone', 'reference', 'utr', 'notes', 'note', 'remarks', 'comment', 'comments',
  'photo_url', 'avatar_url', 'username', 'login_email', 'id_proof', 'aadhaar',
]);

/** Only these keys of a row. */
export function pick<T extends Json>(row: T, keys: readonly string[]): Json {
  const out: Json = {};
  for (const k of keys) if (k in row) out[k] = row[k];
  return out;
}

/** Hide phone numbers and emails inside free text. */
export function maskText(s: string): string {
  const t = s.replace(EMAIL_RE, '[email hidden]');
  let out = '', at = 0;
  for (const p of findPhones(t)) { out += t.slice(at, p.start) + '[phone hidden]'; at = p.end; }
  return out + t.slice(at);
}

/** Deep copy without personal keys, with phones/emails in any remaining text masked. */
export function scrubResult(v: unknown, depth = 0): unknown {
  if (depth > 8) return null;
  if (typeof v === 'string') return maskText(v);
  if (Array.isArray(v)) return v.map((x) => scrubResult(x, depth + 1));
  if (v && typeof v === 'object') {
    const out: Json = {};
    for (const [k, x] of Object.entries(v as Json)) if (!PERSONAL_KEYS.has(k.toLowerCase())) out[k] = scrubResult(x, depth + 1);
    return out;
  }
  return v;
}

export type ContactMap = Map<string, string>; // placeholder → real value

/** Replaces phones and emails in chat messages with "[phone 1]" / "[email 1]". The same number gets the same placeholder. */
export function hideContacts<M extends { content: string }>(messages: M[]): { messages: M[]; map: ContactMap } {
  const map: ContactMap = new Map();
  const seen = new Map<string, string>();
  let phones = 0, emails = 0;
  const holder = (kind: 'phone' | 'email', key: string, value: string) => {
    let ph = seen.get(`${kind}:${key}`);
    if (!ph) { ph = `[${kind} ${kind === 'phone' ? ++phones : ++emails}]`; seen.set(`${kind}:${key}`, ph); map.set(ph, value); }
    return ph;
  };
  return { map, messages: messages.map((m) => {
    const t = m.content.replace(EMAIL_RE, (e) => holder('email', e.toLowerCase(), e));
    let out = '', at = 0;
    for (const p of findPhones(t)) {
      // An Indian mobile is restored as its 10 digits; anything else as its digits (with + for abroad).
      const mobile = /^(?:0091|91|0)?([6-9]\d{9})$/.exec(p.digits)?.[1];
      const value = mobile ?? (t.slice(p.start, p.end).includes('+') ? `+${p.digits}` : p.digits);
      out += t.slice(at, p.start) + holder('phone', value, value); at = p.end;
    }
    return { ...m, content: out + t.slice(at) };
  }) };
}

/** Puts real values back for placeholders (in tool arguments, or the reply shown to the person). */
export function restore<T>(v: T, map: ContactMap): T {
  if (!map.size) return v;
  if (typeof v === 'string') return v.replace(/\[(phone|email) \d+\]/g, (ph) => map.get(ph) ?? ph) as T;
  if (Array.isArray(v)) return v.map((x) => restore(x, map)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, restore(x, map)])) as T;
  return v;
}

/** Last safety net: every string in the request sent to an AI provider, masked before it becomes JSON
 *  (so a number after a line break is caught and the JSON stays valid). Numbers are left alone. */
export function maskDeep<T>(v: T, depth = 0): T {
  if (depth > 12) return v;
  if (typeof v === 'string') return maskText(v) as T;
  if (Array.isArray(v)) return v.map((x) => maskDeep(x, depth + 1)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, maskDeep(x, depth + 1)])) as T;
  return v;
}
export const maskBody = (payload: unknown) => JSON.stringify(maskDeep(payload));

// ---------- personal messages ----------
const PERSONAL_WORDS = /\b(birthdays?|birth ?days?|bday|birth ?date|date[- ]of[- ]birth|d\.?o\.?b\.?|born|address(es)?|adress|lives at|living at|stays at|emergency (contact|number|phone)|in an emergency|in case of emergency|gender|janmadinam|vilasam)(?![a-z])|ജന്മദിന|ജനന|ജനിച്ച|താമസ|മേൽവിലാസ|ബർത്ത്ഡേ|അടിയന്തര|വീട്|പിറന്നാൾ|വിലാസ|അഡ്രസ്സ?|എമർജൻസി|അത്യാവശ്യ|ലിംഗ/iu;

/** A message about birthday, address, emergency contact or gender: never goes to an AI, now or later as history. */
// "email address" is removed first, so it can't hide a home address in the same message.
export const isPersonalMessage = (text: string) => PERSONAL_WORDS.test(text.replace(/\be-?mail\s+address(es)?\b/gi, ' '));

/** Earlier messages the AI must not see: each personal message, and the reply that followed it. */
export function withoutPersonalHistory<M extends { role: string; content: string }>(messages: M[]): M[] {
  const out: M[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'user' && isPersonalMessage(messages[i].content)) { if (messages[i + 1]?.role === 'assistant') i++; continue; }
    out.push(messages[i]);
  }
  return out;
}
