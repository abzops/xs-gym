// XS Gym's own fixed command rules for the shared XS AI engine
// (supabase/functions/_shared/xs-engine). These answer the everyday questions
// and prepare the everyday changes with no AI model, so they cost nothing.
// Anything they don't understand goes to the AI model unchanged.
//
// Changes are only *named* here (tool + args). The engine runs the same
// prepare step the AI uses, so the approval card is identical either way.
import type { Lang, Rule, RuleOutcome, Said } from '../_shared/xs-engine/engine.ts';
import { has, leftover, methodIn, phoneIn, rupeesIn } from '../_shared/xs-engine/text.ts';

type Json = Record<string, unknown>;
export type GymRuleCtx = {
  gym: { id: string; name: string };
  perms: Set<string>; today: string;
  rest: (path: string) => Promise<unknown>;
  rpc: (fn: string, args: Json) => Promise<unknown>;
};

const rupees = (paise: unknown) => `₹${(Number(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const s = (v: unknown, max = 100) => String(v ?? '').slice(0, max);
const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
/** "rahul k" → "Rahul K" (names were lower-cased by normalize; Malayalam is left as it is). */
const nameCase = (t: string) => t.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const reply = (r: string): RuleOutcome => ({ kind: 'reply', reply: r });
const ml = (x: Said, en: string, mlText: string) => (x.lang === 'ml' ? mlText : en);

/** Every word in the text is one of these: the message is only the question, with no name or extra detail. */
const only = (t: string, words: string[]) => {
  let rest = ` ${t} `;
  for (const w of [...words].sort((a, b) => b.length - a.length)) while (rest.includes(` ${w} `)) rest = rest.replace(` ${w} `, ' ');
  return rest.trim() === '';
};
const FILLER = ['who', 'whos', 'who is', 'who are', 'has', 'have', 'got', 'with', 'show', 'list', 'me', 'all', 'the', 'any', 'members', 'member', 'people', 'are', 'is', 'there', 'of', 'in', 'this', 'now', 'today', 'please', 'pls', 'give', 'tell', 'what', 'how', 'much', 'many', 'our', 'my', 'gym', 'total', 'so', 'far', 'did', 'we', 'i', 'a',
  'ആർക്കൊക്കെ', 'ആർക്കാണ്', 'ആരൊക്കെ', 'ആരാണ്', 'ഉണ്ട്', 'ഉണ്ടോ', 'ഇന്ന്', 'ഇന്നത്തെ', 'എത്ര', 'എത്രയാണ്', 'ആണ്', 'ഈ', 'മെമ്പർമാർ', 'മെമ്പേഴ്സ്', 'കാണിക്കൂ', 'പറയൂ'];

const GREETINGS = ['hello', 'hi', 'hey', 'hai', 'hello xs', 'hi xs', 'hey xs', 'good morning', 'good evening', 'namaskaram', 'ഹലോ', 'ഹായ്', 'നമസ്കാരം'];

export function gymHelp(lang: Lang): string {
  return lang === 'ml'
    ? 'ഇങ്ങനെ പറയാം: “ആർക്കൊക്കെ കുടിശ്ശിക?”, “ഇന്നത്തെ കളക്ഷൻ”, “ഈ ആഴ്ച തീരുന്നവർ”, “Rahul 1500 UPI അടച്ചു”, “Renew Rahul on Monthly”, “Add member Anu 9876543210”, “Find Rahul”.'
    : 'Try: “Who has dues?”, “Today’s collection”, “Who expires this week?”, “Rahul paid 1500 UPI”, “Renew Rahul on Monthly”, “Add member Anu 9876543210”, “Find Rahul”.';
}

/** A prepare error that means the rule probably misread the message: the AI should try instead. */
export const retryGym = (message: string) => /^no member matches|^no plan named|member not found|plan not found/.test(message);

/** Turns a prepare error into a short question or note for the person. */
export function explainGym(message: string, lang: Lang): string {
  const many = message.match(/^more than one member matches "([^"]+)": (.+?)\. Ask which one\.$/);
  if (many) return lang === 'ml' ? `ഏത് ${many[1]}? ${many[2]}` : `Which ${many[1]}? ${many[2]}.`;
  const none = message.match(/^no member matches "([^"]+)"/);
  if (none) return lang === 'ml' ? `“${none[1]}” എന്ന മെമ്പറെ കണ്ടില്ല. പേര് ഇംഗ്ലീഷിൽ പറയാമോ?` : `I couldn't find a member called “${none[1]}”.`;
  return message.charAt(0).toUpperCase() + message.slice(1).replace(/\.?$/, '.');
}

export const GYM_RULES: Rule<GymRuleCtx>[] = [
  { name: 'greeting', match: (x) => (GREETINGS.includes(x.text) ? reply(ml(x, 'Hi! What can I do for your gym?', 'ഹലോ! പറയൂ, എന്ത് സഹായം വേണം?')) : null) },

  { name: 'help', match: (x) => (/^(help|what can you do|what can i ask|commands)$/.test(x.text) || x.text === 'സഹായം' ? reply(gymHelp(x.lang)) : null) },

  { name: 'dues', async match(x, c) {
    if (!has(x.text, 'dues', 'due', 'pending', 'balance', 'unpaid', 'owe', 'owes', 'കുടിശ്ശിക', 'കുടിശിക', 'ബാക്കി')) return null;
    if (!only(x.text, [...FILLER, 'dues', 'due', 'pending', 'balance', 'unpaid', 'owe', 'owes', 'payment', 'payments', 'fees', 'കുടിശ്ശിക', 'കുടിശിക', 'ബാക്കി', 'കുടിശ്ശികയുണ്ട്', 'ഉള്ളവർ'])) return null; // "Rahul's dues" → AI
    if (!c.perms.has('members.read')) return null;
    const rows = (await c.rest(`member_overview?select=full_name,member_no,due_paise&gym_id=eq.${c.gym.id}&status=eq.active&due_paise=gt.0&order=due_paise.desc&limit=25`)) as Json[];
    const total = rows.reduce((n, m) => n + Number(m.due_paise), 0);
    if (!rows.length) return reply(ml(x, 'Nobody has dues right now.', 'ആർക്കും കുടിശ്ശികയില്ല 👍'));
    const lines = rows.map((m) => `${s(m.full_name)} (${s(m.member_no, 30)}): ${rupees(m.due_paise)}`);
    return reply([ml(x, `${rows.length} members owe ${rupees(total)}:`, `${rows.length} പേർക്ക് കുടിശ്ശിക, ആകെ ${rupees(total)}:`), ...lines].join('\n'));
  } },

  { name: 'collection', async match(x, c) {
    const money = has(x.text, 'collection', 'collections', 'collected', 'collect', 'income', 'revenue', 'sales', 'earned', 'കളക്ഷൻ', 'വരുമാനം', 'കിട്ടി', 'പണം');
    const spent = has(x.text, 'expense', 'expenses', 'spent', 'ചെലവ്', 'ചിലവ്');
    const profit = has(x.text, 'profit', 'net', 'ലാഭം');
    if (!money && !spent && !profit) return null;
    if (!only(x.text, [...FILLER, 'collection', 'collections', 'collected', 'collect', 'income', 'revenue', 'sales', 'earned', 'expense', 'expenses', 'spent', 'profit', 'net', 'month', 'this month', 'monthly', 'so far', 'till now', 'rupees', 'money',
      'കളക്ഷൻ', 'കളക്ഷൻ', 'വരുമാനം', 'കിട്ടി', 'പണം', 'രൂപ', 'ചെലവ്', 'ചിലവ്', 'ലാഭം', 'മാസം', 'മാസത്തെ', 'ഈ മാസം'])) return null;
    if (!c.perms.has('reports.financial')) return null;
    const fin = ((await c.rpc('dashboard_summary', { p_gym: c.gym.id })) as Json)?.financial as Json | null;
    if (!fin) return null;
    const month = has(x.text, 'month', 'monthly', 'മാസ');
    if (profit || (spent && !money)) {
      const inn = Number(fin.collections_month ?? 0) - Number(fin.reversals_month ?? 0);
      const out = Number(fin.expenses_month ?? 0);
      return profit
        ? reply(ml(x, `This month: collected ${rupees(inn)}, expenses ${rupees(out)}, net ${rupees(inn - out)}.`, `ഈ മാസം: കളക്ഷൻ ${rupees(inn)}, ചെലവ് ${rupees(out)}, ബാക്കി ${rupees(inn - out)}.`))
        : reply(month || !has(x.text, 'today', 'ഇന്ന്') ? ml(x, `Expenses this month: ${rupees(out)}.`, `ഈ മാസത്തെ ചെലവ് ${rupees(out)}.`)
          : ml(x, `Expenses today: ${rupees(fin.expenses_today ?? 0)}.`, `ഇന്നത്തെ ചെലവ് ${rupees(fin.expenses_today ?? 0)}.`));
    }
    if (month) {
      const net = Number(fin.collections_month ?? 0) - Number(fin.reversals_month ?? 0);
      return reply(ml(x, `This month's collection is ${rupees(net)}.`, `ഈ മാസത്തെ കളക്ഷൻ ${rupees(net)}.`));
    }
    const net = Number(fin.collections_today ?? 0) - Number(fin.reversals_today ?? 0);
    return reply(ml(x, `Today's collection is ${rupees(net)} (cash ${rupees(fin.cash_today ?? 0)}, UPI ${rupees(fin.upi_today ?? 0)}).`,
      `ഇന്നത്തെ കളക്ഷൻ ${rupees(net)} (ക്യാഷ് ${rupees(fin.cash_today ?? 0)}, UPI ${rupees(fin.upi_today ?? 0)}).`));
  } },

  { name: 'member-count', async match(x, c) {
    if (!x.question || !has(x.text, 'members', 'member', 'active', 'മെമ്പർ', 'മെമ്പർമാർ', 'അംഗങ്ങൾ')) return null;
    if (!has(x.text, 'how many', 'count', 'number of', 'എത്ര')) return null;
    if (!only(x.text, [...FILLER, 'active', 'count', 'number', 'how many', 'number of', 'അംഗങ്ങൾ', 'ആക്ടീവ്', 'മെമ്പർ', 'ഉണ്ട്'])) return null;
    if (!c.perms.has('reports.operational')) return null;
    const d = (await c.rpc('dashboard_summary', { p_gym: c.gym.id })) as Json;
    return reply(ml(x, `${d.active_members} active members${Number(d.in_grace) ? ` (${d.in_grace} in grace period)` : ''}.`,
      `${d.active_members} ആക്ടീവ് മെമ്പർമാർ${Number(d.in_grace) ? ` (${d.in_grace} പേർ grace period-ൽ)` : ''}.`));
  } },

  { name: 'expiring', async match(x, c) {
    if (!has(x.text, 'expiring', 'expire', 'expires', 'expiry', 'ending', 'renewal due', 'renewals', 'തീരുന്ന', 'തീരും', 'കാലാവധി')) return null;
    if (!only(x.text, [...FILLER, 'expiring', 'expire', 'expires', 'expiry', 'ending', 'renewal due', 'renewals', 'renewal', 'due', 'soon', 'week', 'this week', 'next 7 days', '7 days', 'tomorrow',
      'തീരുന്ന', 'തീരുന്നവർ', 'തീരും', 'കാലാവധി', 'ആഴ്ച', 'ഈ ആഴ്ച', 'നാളെ'])) return null;
    if (!c.perms.has('members.read')) return null;
    const until = addDays(c.today, has(x.text, 'today', 'ഇന്ന്') ? 0 : has(x.text, 'tomorrow', 'നാളെ') ? 1 : 6);
    const rows = (await c.rest(`member_overview?select=full_name,member_no,valid_until,plan_name&gym_id=eq.${c.gym.id}&status=eq.active&valid_until=gte.${c.today}&valid_until=lte.${until}&order=valid_until.asc&limit=25`)) as Json[];
    if (!rows.length) return reply(ml(x, 'No plans end in that time.', 'ആ സമയത്ത് ആരുടെയും പ്ലാൻ തീരുന്നില്ല.'));
    const lines = rows.map((m) => `${s(m.full_name)} (${s(m.member_no, 30)}): ${s(m.plan_name, 40) || 'plan'} ends ${s(m.valid_until, 10)}`);
    return reply([ml(x, `${rows.length} plans end by ${until}:`, `${until} വരെ ${rows.length} പേരുടെ പ്ലാൻ തീരും:`), ...lines].join('\n'));
  } },

  // "Rahul paid 1500 UPI", "1500 cash from Rahul", "Rahul 1500 GPay അടച്ചു", "Rahul adachu 1500 cash"
  { name: 'record-payment', match(x) {
    if (x.question) return null;
    if (!has(x.text, 'paid', 'pays', 'payment', 'received', 'got', 'അടച്ചു', 'തന്നു', 'കൊടുത്തു', 'അടച്ചിട്ടുണ്ട്') && !(methodIn(x.text) && has(x.text, 'from'))) return null;
    if (has(x.text, 'reverse', 'undo', 'cancel', 'refund', 'delete', 'wrong', 'expense', 'salary', 'rent', 'bill', 'not')) return null;
    // Negative ("hasnt paid"), dated ("yesterday", "on 5th"), or for something ("for electricity", "for monthly plan"): the AI reads these.
    if (/\b(hasnt|havent|didnt|doesnt|dont|wont|never|yet|no)\b|ഇല്ല|ഇല്ലാ/u.test(x.text)) return null;
    if (has(x.text, 'yesterday', 'ago', 'last', 'tomorrow', 'on', 'date', 'week', 'month', 'for', 'plan', 'advance', 'balance', 'partial', 'ഇന്നലെ', 'മുമ്പ്') && !has(x.text, 'for today')) return null;
    if (/\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}[/-]\d{1,2}\b/.test(x.text)) return null;
    const amount = rupeesIn(x.text);
    if (!amount) return null;
    const method = methodIn(x.text);
    const name = leftover(x.text, /\b\d+(?:\.\d+)?\b/g, /\b(paid|pays|payment|received|got|record|recorded|add|from|by|via|in|of|for|rupees|rs|cash|upi|card|bank|online|qr|transfer|neft|imps|has|have|just|today|now|fees?|amount)\b/g,
      /അടച്ചു|തന്നു|കൊടുത്തു|അടച്ചിട്ടുണ്ട്|ഫീസ്/gu);
    if (name.length < 2 || name.split(' ').length > 4) return null;
    if (!method) return reply(x.lang === 'ml' ? `${rupees(amount * 100)} എങ്ങനെയാണ് അടച്ചത്: ക്യാഷ് അതോ UPI? ഉദാ: “${nameCase(name)} ${amount} UPI അടച്ചു”` : `How was the ${rupees(amount * 100)} paid: cash or UPI? Say for example “${nameCase(name)} paid ${amount} UPI”.`);
    return { kind: 'change', tool: 'record_payment', args: { member: nameCase(name), amount, method } };
  } },

  // "Renew Rahul on Monthly", "Rahul renew quarterly", "Rahul Monthly പുതുക്കൂ"
  { name: 'renew', match(x) {
    if (x.question || !has(x.text, 'renew', 'renewal', 'പുതുക്ക', 'പുതുക്കൂ')) return null;
    const m = x.text.match(/^renew (.+?) (?:on|with|for|to|plan) (.+)$/) ?? x.text.match(/^(.+?) renew(?:al)? (?:on |with |for |to )?(.+)$/);
    if (m) {
      const plan = m[2].replace(/\bplan\b/g, '').trim();
      // "renew Rahul on Monthly and take 500 cash" is two jobs: the AI handles it.
      if (/\d{3,}|\b(and|also|then|take|paid|cash|upi)\b/.test(plan) || plan.split(' ').length > 3) return null;
      if (m[1].trim().length >= 2 && plan.length >= 2) return { kind: 'change', tool: 'sell_plan', args: { member: nameCase(m[1].trim()), plan: nameCase(plan) } };
    }
    const ml1 = x.raw.trim().match(/^(.+?)\s+(\S+)\s+(?:പ്ലാൻ\s+)?പുതുക്ക\S*$/u);
    if (ml1) return { kind: 'change', tool: 'sell_plan', args: { member: ml1[1].trim(), plan: ml1[2].trim() } };
    return null;
  } },

  // "Add member Anu Thomas 9876543210", "New member Anu, phone 98765 43210"
  { name: 'add-member', match(x) {
    if (x.question || !/^(add|new|register|join)( a)?( new)? member\b|^(പുതിയ മെമ്പർ|മെമ്പറെ ചേർക്ക)/u.test(x.text)) return null;
    const phone = phoneIn(x.raw);
    if (!phone) return reply(ml(x, 'Say the name and 10-digit phone number, e.g. “Add member Anu Thomas 9876543210”.', 'പേരും 10 അക്ക ഫോൺ നമ്പറും പറയൂ. ഉദാ: “Add member Anu Thomas 9876543210”.'));
    const name = x.raw.replace(/^\s*(add|new|register|join)( a)?( new)? member\b|^\s*(പുതിയ മെമ്പർ|മെമ്പറെ ചേർക്കൂ?)/iu, '')
      .replace(/(\+?91[\s-]*)?[6-9](?:[\s-]*\d){9}/, '').replace(/\b(phone|mobile|number|ph|no)\b[:.]?/gi, '').replace(/[,:;]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (name.length < 2) return reply(ml(x, 'What is the new member’s name?', 'പുതിയ മെമ്പറുടെ പേര് എന്താണ്?'));
    return { kind: 'change', tool: 'add_member', args: { full_name: name, phone } };
  } },

  // "Find Rahul", "Search 98765", "Show XS-0012"
  { name: 'find-member', async match(x, c) {
    const m = x.text.match(/^(?:find|search|search for|look up|show|open|details of|check) (?:member )?(.+?)(?: details)?$/);
    if (!m || !c.perms.has('members.read')) return null;
    const term = m[1].replace(/[^a-z0-9\- \p{Script=Malayalam}]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (term.length < 2 || has(term, 'dues', 'due', 'expiring', 'collection', 'members', 'payments', 'plans', 'expenses', 'staff', 'report', 'today')) return null;
    const d = term.replace(/\D/g, '');
    const parts = [`full_name.ilike.*${term}*`, `member_no.ilike.*${term}*`]; if (d.length >= 3) parts.push(`phone.ilike.*${d}*`);
    const rows = (await c.rest(`member_overview?select=full_name,member_no,phone,plan_name,valid_until,due_paise,membership_status&gym_id=eq.${c.gym.id}&status=eq.active&or=(${encodeURIComponent(parts.join(','))})&order=full_name.asc&limit=6`)) as Json[];
    if (!rows.length) return null; // maybe a Malayalam name or a nickname: the AI can try harder
    const lines = rows.slice(0, 5).map((r) => `${s(r.full_name)} (${s(r.member_no, 30)}) · ${s(r.plan_name, 40) || 'no plan'}${r.valid_until ? ` until ${s(r.valid_until, 10)}` : ''}${Number(r.due_paise) > 0 ? ` · due ${rupees(r.due_paise)}` : ''}`);
    return reply(lines.join('\n'));
  } },
];
