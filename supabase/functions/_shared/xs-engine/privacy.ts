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

/** Indian mobile (with or without +91/0, spaces or dashes) not inside a longer number or an id. */
export const PHONE_RE = /(?<![\w-])(?:\+?91[\s-]?|0)?[6-9](?:[\s-]?\d){9}(?![\w-])/g;
export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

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
export const maskText = (s: string) => s.replace(EMAIL_RE, '[email hidden]').replace(PHONE_RE, '[phone hidden]');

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
  const swap = (kind: 'phone' | 'email') => (raw: string) => {
    const key = kind === 'phone' ? raw.replace(/\D/g, '').slice(-10) : raw.toLowerCase();
    let ph = seen.get(`${kind}:${key}`);
    if (!ph) { ph = `[${kind} ${[...map.keys()].filter((k) => k.startsWith(`[${kind}`)).length + 1}]`; seen.set(`${kind}:${key}`, ph); map.set(ph, kind === 'phone' ? key : raw); }
    return ph;
  };
  return { map, messages: messages.map((m) => ({ ...m, content: m.content.replace(EMAIL_RE, swap('email')).replace(PHONE_RE, swap('phone')) })) };
}

/** Puts real values back for placeholders (in tool arguments, or the reply shown to the person). */
export function restore<T>(v: T, map: ContactMap): T {
  if (!map.size) return v;
  if (typeof v === 'string') return v.replace(/\[(phone|email) \d+\]/g, (ph) => map.get(ph) ?? ph) as T;
  if (Array.isArray(v)) return v.map((x) => restore(x, map)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, restore(x, map)])) as T;
  return v;
}

/** Last safety net on the exact JSON sent to an AI provider. */
export const maskBody = (body: string) => maskText(body);
