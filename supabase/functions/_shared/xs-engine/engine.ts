// XS AI engine — shared by XS Gym, XS Arena and XS Salon.
//
//   1. Free rules first. Each app gives its own list of rules. A rule that
//      understands the message answers it, or names one change it wants.
//      No AI model is called, so it costs nothing.
//   2. The AI model second, only when no rule understands the message.
//   3. Every change goes through the app's own prepare step and comes back as
//      an approval card. Nothing changes until a person taps Approve.
//   4. Each answer is counted per gym/centre/salon per month (rules and AI
//      apart), so AI cost is known.
//
// The engine knows nothing about members, tables or bookings: apps bring their
// own rules and tools. See README.md.
import { MALAYALAM, isQuestion, normalize } from './text.ts';
// Privacy filter: every app's AI path must use it (see README.md).
export { PERSONAL_KEYS, hideContacts, isPersonalMessage, maskBody, maskText, pick, restore, scrubResult, withoutPersonalHistory } from './privacy.ts';
export { ApiError, requestLlmWithFailover, type LlmProvider } from './model.ts';
import { isPersonalMessage } from './privacy.ts';

export type Lang = 'en' | 'ml';
export type Json = Record<string, unknown>;

/** What the person said, ready for rules. */
export type Said = {
  raw: string;           // exactly as typed or heard
  text: string;          // normalize(raw): lower case, numbers as digits, Manglish/Malayalam units mapped
  lang: Lang;            // reply language
  question: boolean;     // a question never becomes a change
};

/** What a rule decided. */
export type RuleOutcome =
  | { kind: 'reply'; reply: string }                                   // answered (or a short question back)
  | { kind: 'change'; tool: string; args: Json };                       // one change → approval card

export type Rule<C> = {
  name: string;
  /** null = "not mine"; the next rule (and finally the AI) gets the message. */
  match: (s: Said, ctx: C) => RuleOutcome | null | Promise<RuleOutcome | null>;
};

export type Card = { id: string; tool: string; args: Json; title: string; titleMl: string; lines: string[]; danger?: boolean };
export type EngineAnswer = {
  source: 'rules' | 'ai';
  rule?: string;
  reply: string;
  pending?: Card[];
  /** Anything else the AI path returns (navigate, actions, …) is passed through untouched. */
  extra?: Json;
};

export type UsageKind = 'rules' | 'ai';

export type EngineDeps<C> = {
  rules: Rule<C>[];
  ctx: C;
  /** The app's own prepare step for a change: validates and returns the card text. Throws a readable Error when it can't. */
  prepare: (tool: string, args: Json, ctx: C) => Promise<Omit<Card, 'id' | 'tool'>>;
  /** Whether the signed-in person may make this change at all (checked before preparing). */
  allowed: (tool: string, ctx: C) => boolean;
  /** The AI path, used only when no rule understood the message. Returns null when no AI is set up. */
  ai: () => Promise<Omit<EngineAnswer, 'source'> | null>;
  /** Answers a message about birthday, address, emergency contact or gender: open the person's screen in the app.
   *  Required: the engine never gives such a message to the AI. */
  personal: () => Promise<Omit<EngineAnswer, 'source'>>;
  /** Counts one answer for this tenant and month. Must never throw (counting must not block an answer). */
  count: (kind: UsageKind) => Promise<void>;
  /** Shown when no rule matches and there is no AI. */
  help: (lang: Lang) => string;
  /** Turns a prepare error ("more than one member matches …") into a short question for the person. */
  explain?: (message: string, lang: Lang) => string;
  /** True when a prepare error means the rule probably misread the message (e.g. no member or plan with that
   *  name): the AI gets the message instead. Without AI, `explain` answers as before. */
  retry?: (message: string) => boolean;
  newId?: () => string;
};

export function said(raw: string, lang: Lang): Said {
  const text = normalize(raw);
  const l: Lang = MALAYALAM.test(raw) ? 'ml' : /[a-z]/i.test(raw) ? 'en' : lang;
  return { raw: raw.trim(), text, lang: l, question: isQuestion(raw, text) };
}

const ask = (lang: Lang, n: number) =>
  lang === 'ml' ? (n > 1 ? 'ഇവ ചെയ്യട്ടെ? Approve അമർത്തൂ.' : 'ഇത് ചെയ്യട്ടെ? Approve അമർത്തൂ.') : (n > 1 ? 'Shall I do these?' : 'Shall I do this?');

/** Runs one message through the rules, then (only if needed) the AI. */
export async function answer<C>(s: Said, d: EngineDeps<C>): Promise<EngineAnswer> {
  // Before anything else, so neither a rule nor the AI ever sees a personal message.
  if (isPersonalMessage(s.raw)) {
    await d.count('rules');
    return { source: 'rules', rule: 'personal', ...(await d.personal()) };
  }
  for (const rule of d.rules) {
    let out: RuleOutcome | null;
    try { out = await rule.match(s, d.ctx); } catch { out = null; } // a broken rule never blocks the AI path
    if (!out) continue;
    if (out.kind === 'reply') {
      await d.count('rules');
      return { source: 'rules', rule: rule.name, reply: out.reply };
    }
    // A question is never turned into a change, whatever a rule says.
    if (s.question) continue;
    if (!d.allowed(out.tool, d.ctx)) {
      await d.count('rules');
      return { source: 'rules', rule: rule.name, reply: s.lang === 'ml' ? 'ഇത് ചെയ്യാൻ നിങ്ങൾക്ക് അനുമതിയില്ല.' : "You don't have permission to do that." };
    }
    try {
      const card = await d.prepare(out.tool, out.args, d.ctx);
      await d.count('rules');
      return { source: 'rules', rule: rule.name, reply: ask(s.lang, 1), pending: [{ id: (d.newId ?? (() => crypto.randomUUID()))(), tool: out.tool, ...card }] };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (d.retry?.(msg)) {
        const ai = await d.ai();
        if (ai) { await d.count('ai'); return { source: 'ai', ...ai }; }
      }
      await d.count('rules');
      return { source: 'rules', rule: rule.name, reply: d.explain ? d.explain(msg, s.lang) : msg };
    }
  }
  const ai = await d.ai();
  if (!ai) {
    await d.count('rules');
    return { source: 'rules', rule: 'help', reply: d.help(s.lang) };
  }
  await d.count('ai');
  return { source: 'ai', ...ai };
}
