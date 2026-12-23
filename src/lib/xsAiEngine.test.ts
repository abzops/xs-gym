import { describe, expect, it, vi } from 'vitest';
import { answer, said, type EngineDeps, type Rule } from '../../supabase/functions/_shared/xs-engine/engine';
import { methodIn, minutesIn, normalize, phoneIn, rupeesIn } from '../../supabase/functions/_shared/xs-engine/text';
import { GYM_RULES, explainGym, type GymRuleCtx } from '../../supabase/functions/xs-ai/rules';

describe('engine text (from XS Arena parse.ts)', () => {
  it('normalises spoken numbers, Manglish and Malayalam units', () => {
    expect(normalize('PS 5 number two')).toBe('ps5 number 2');
    expect(normalize('Rahul adachu 1500 GPay')).toBe('rahul paid 1500 upi');
    expect(normalize('രാഹുൽ 1500 ക്യാഷ് അടച്ചു')).toBe('രാഹുൽ 1500 cash അടച്ചു');
    expect(normalize('₹1,500 rs 2k')).toBe('1 500 2000'); // commas split numbers; rules ask instead of guessing
  });
  it('reads hundred, thousand and lakh, and never guesses an amount', () => {
    expect(rupeesIn(normalize('fifteen hundred'))).toBe(1500);
    expect(rupeesIn(normalize('Rahul paid one thousand five hundred cash'))).toBe(1500);
    expect(rupeesIn(normalize('2 thousand and 500 upi'))).toBe(2500);
    expect(rupeesIn(normalize('twelve hundred'))).toBe(1200);
    expect(rupeesIn(normalize('1.5 lakh'))).toBe(150000);
    expect(rupeesIn(normalize('ten thousand rupees'))).toBe(10000);
    expect(rupeesIn(normalize('twenty five hundred'))).toBe(2500);
    expect(rupeesIn(normalize('500 700'))).toBeNull(); // two amounts, no scale word: never added together
    expect(rupeesIn(normalize('hundred rupees'))).toBeNull();
    expect(rupeesIn(normalize('ആയിരത്തി അഞ്ഞൂറ്'))).toBeNull();
  });
  it('reads durations, money, methods and phones', () => {
    expect(minutesIn(normalize('ഒരു മണിക്കൂർ'))).toBe(60);
    expect(minutesIn('half an hour')).toBe(30);
    expect(rupeesIn(normalize('rahul paid 1500 upi'))).toBe(1500);
    expect(rupeesIn(normalize('paid 1.5k'))).toBe(1500);
    expect(rupeesIn('500 and 700')).toBeNull();
    expect(methodIn(normalize('via phonepe'))).toBe('upi');
    expect(methodIn('cash')).toBe('cash');
    expect(phoneIn('Anu +91 98765 43210')).toBe('9876543210');
    expect(phoneIn('call 12345')).toBeNull();
  });
});

describe('engine flow', () => {
  type C = { can: boolean };
  const rules: Rule<C>[] = [
    { name: 'hi', match: (x) => (x.text === 'hi' ? { kind: 'reply', reply: 'Hello' } : null) },
    { name: 'pay', match: (x) => (x.text.startsWith('pay') ? { kind: 'change', tool: 'pay', args: { a: 1 } } : null) },
    { name: 'broken', match: () => { throw new Error('bug'); } },
  ];
  const deps = (over: Partial<EngineDeps<C>> = {}) => {
    const count = vi.fn(async () => {});
    const ai = vi.fn(async () => ({ reply: 'from AI' }));
    const d: EngineDeps<C> = { rules, ctx: { can: true }, allowed: (_t, c) => c.can, prepare: async () => ({ args: { a: 1 }, title: 'Pay', titleMl: 'Pay', lines: ['x'] }),
      ai, count, personal: async () => ({ reply: 'open the screen' }), help: () => 'help', newId: () => 'card-1', ...over };
    return { count, ai, d };
  };
  it('stops a personal message before any rule or AI, in every app', async () => {
    for (const text of ['pay Anu, her birthday is 5 May', 'Save address 12 Rose Villa', 'അനുവിന്റെ വിലാസം മാറ്റൂ']) {
      const { ai, d } = deps();
      expect(await answer(said(text, 'en'), d)).toMatchObject({ source: 'rules', rule: 'personal', reply: 'open the screen' });
      expect(ai).not.toHaveBeenCalled();
    }
  });
  it('answers with a rule and never calls the AI', async () => {
    const { d, ai, count } = deps();
    expect(await answer(said('Hi', 'en'), d)).toEqual({ source: 'rules', rule: 'hi', reply: 'Hello' });
    expect(ai).not.toHaveBeenCalled(); expect(count).toHaveBeenCalledWith('rules');
  });
  it('turns a change into an approval card', async () => {
    const { d } = deps();
    const out = await answer(said('pay now', 'en'), d);
    expect(out.pending).toEqual([{ id: 'card-1', tool: 'pay', args: { a: 1 }, title: 'Pay', titleMl: 'Pay', lines: ['x'] }]);
    expect(out.reply).toBe('Shall I do this?');
  });
  it('never turns a question into a change', async () => {
    const { d, ai } = deps();
    const out = await answer(said('pay now?', 'en'), d);
    expect(out.source).toBe('ai'); expect(ai).toHaveBeenCalledOnce();
  });
  it('refuses a change the person may not make, without preparing it', async () => {
    const prepare = vi.fn(async () => ({ args: {}, title: '', titleMl: '', lines: [] as string[] }));
    const { d } = deps({ ctx: { can: false }, prepare });
    expect((await answer(said('pay now', 'en'), d)).reply).toMatch(/permission/);
    expect(prepare).not.toHaveBeenCalled();
  });
  it('falls back to the AI only when no rule understands, and counts it', async () => {
    const { d, ai, count } = deps();
    expect(await answer(said('something unusual', 'en'), d)).toEqual({ source: 'ai', reply: 'from AI' });
    expect(ai).toHaveBeenCalledOnce(); expect(count).toHaveBeenCalledWith('ai');
  });
  it('shows help when there is no AI set up', async () => {
    const { d } = deps({ ai: async () => null });
    expect((await answer(said('something unusual', 'en'), d)).reply).toBe('help');
  });
});

// ---------- XS Gym rules ----------
const GYM = '22222222-2222-4222-8222-222222222222';
function gym(perms = ['members.read', 'reports.financial', 'reports.operational']) {
  const rest = vi.fn(async (path: string) => {
    if (path.includes('due_paise=gt.0')) return [{ full_name: 'Rahul Krishnan', member_no: 'XS-0001', due_paise: 50000 }, { full_name: 'Anu Thomas', member_no: 'XS-0002', due_paise: 25000 }];
    if (path.includes('valid_until=gte.')) return [{ full_name: 'Sneha Joseph', member_no: 'XS-0007', valid_until: '2026-12-26', plan_name: 'Monthly' }];
    if (path.includes('or=(')) return [{ full_name: 'Rahul Krishnan', member_no: 'XS-0001', plan_name: 'Monthly', valid_until: '2027-01-10', due_paise: 50000 }];
    return [];
  });
  const rpc = vi.fn(async () => ({ active_members: 128, in_grace: 4, financial: { collections_today: 250000, reversals_today: 0, cash_today: 100000, upi_today: 150000, collections_month: 4200000, reversals_month: 0, expenses_month: 900000, expenses_today: 0 } }));
  const ctx: GymRuleCtx = { gym: { id: GYM, name: 'Iron Temple' }, perms: new Set(perms), today: '2026-12-22', rest, rpc };
  const run = async (text: string) => {
    const s = said(text, 'en');
    for (const r of GYM_RULES) { const out = await r.match(s, ctx); if (out) return { rule: r.name, ...out }; }
    return null;
  };
  return { run, rest, rpc };
}

describe('XS Gym rules: answered without AI', () => {
  it.each([
    ['Who has dues?', 'dues'], ['dues', 'dues'], ['show members with pending dues', 'dues'], ['ആർക്കൊക്കെ കുടിശ്ശികയുണ്ട്?', 'dues'],
    ["Today's collection", 'collection'], ['how much did we collect today', 'collection'], ['ഇന്നത്തെ കളക്ഷൻ എത്ര?', 'collection'],
    ['collection this month', 'collection'], ['profit this month', 'collection'], ['expenses this month', 'collection'],
    ['how many active members?', 'member-count'], ['എത്ര മെമ്പർമാർ ഉണ്ട്?', 'member-count'],
    ['who is expiring this week', 'expiring'], ['expiring tomorrow', 'expiring'], ['ഈ ആഴ്ച തീരുന്നവർ', 'expiring'],
    ['hello', 'greeting'], ['ഹലോ', 'greeting'], ['help', 'help'], ['find Rahul', 'find-member'], ['search 98765', 'find-member'],
  ])('%s → %s', async (text, rule) => {
    const out = await gym().run(text);
    expect(out?.rule).toBe(rule);
    expect(out?.kind).toBe('reply');
  });

  it('gives real numbers in the right language', async () => {
    expect((await gym().run('Who has dues?'))).toMatchObject({ reply: '2 members owe ₹750:\nRahul Krishnan (XS-0001): ₹500\nAnu Thomas (XS-0002): ₹250' });
    expect((await gym().run('ഇന്നത്തെ കളക്ഷൻ'))).toMatchObject({ reply: 'ഇന്നത്തെ കളക്ഷൻ ₹2,500 (ക്യാഷ് ₹1,000, UPI ₹1,500).' });
    expect((await gym().run('profit this month'))).toMatchObject({ reply: 'This month: collected ₹42,000, expenses ₹9,000, net ₹33,000.' });
    expect((await gym().run('how many active members?'))).toMatchObject({ reply: '128 active members (4 in grace period).' });
  });

  it('does not answer money questions for staff without that permission (the AI path decides)', async () => {
    expect(await gym(['members.read']).run("Today's collection")).toBeNull();
  });
});

describe('XS Gym rules: changes become approval cards', () => {
  it.each([
    ['Rahul paid 1500 UPI', { tool: 'record_payment', args: { member: 'Rahul', amount: 1500, method: 'upi' } }],
    ['rahul krishnan paid 2000 cash', { tool: 'record_payment', args: { member: 'Rahul Krishnan', amount: 2000, method: 'cash' } }],
    ['1500 cash from Anu', { tool: 'record_payment', args: { member: 'Anu', amount: 1500, method: 'cash' } }],
    ['Rahul adachu 1500 gpay', { tool: 'record_payment', args: { member: 'Rahul', amount: 1500, method: 'upi' } }],
    ['രാഹുൽ 1500 UPI അടച്ചു', { tool: 'record_payment', args: { member: 'രാഹുൽ', amount: 1500, method: 'upi' } }],
    ['Renew Rahul on Monthly', { tool: 'sell_plan', args: { member: 'Rahul', plan: 'Monthly' } }],
    ['rahul renew quarterly', { tool: 'sell_plan', args: { member: 'Rahul', plan: 'Quarterly' } }],
    ['Add member Anu Thomas 98765 43210', { tool: 'add_member', args: { full_name: 'Anu Thomas', phone: '9876543210' } }],
    ['new member Anu, phone +91 9876543210', { tool: 'add_member', args: { full_name: 'Anu', phone: '9876543210' } }],
  ])('%s', async (text, want) => {
    expect(await gym().run(text)).toMatchObject({ kind: 'change', ...want });
  });

  it('asks instead of guessing the payment method', async () => {
    expect(await gym().run('Rahul paid 1500')).toMatchObject({ kind: 'reply', reply: expect.stringContaining('cash or UPI') });
  });

  it('reads "fifteen hundred" as ₹1,500, never ₹15', async () => {
    expect(await gym().run('Rahul paid fifteen hundred cash')).toMatchObject({ kind: 'change', args: { member: 'Rahul', amount: 1500, method: 'cash' } });
    expect(await gym().run('Rahul paid twenty five hundred upi')).toMatchObject({ kind: 'change', args: { member: 'Rahul', amount: 2500, method: 'upi' } });
  });

  it.each(['reverse Rahul payment 1500', 'did Rahul pay 1500?', 'Rahul paid 500 and 700 cash', 'rent paid 5000 cash', 'pause Rahul for 15 days', 'Rahul is travelling, extend his plan',
    'Rahul paid 1500 cash yesterday', 'paid 1500 cash for electricity', 'Rahul hasnt paid 1500 upi', "Rahul hasn't paid 1500 upi", 'Rahul paid 1500 upi for monthly plan',
    'Rahul paid 1500 cash on 5th', 'രാഹുൽ 1500 UPI അടച്ചിട്ടില്ല', 'രാഹുൽ ഇന്നലെ 1500 cash അടച്ചു'])(
    'leaves "%s" to the AI', async (text) => {
      expect(await gym().run(text)).toBeNull();
    });

  it('turns prepare errors into a short question', () => {
    expect(explainGym('more than one member matches "Rahul": Rahul Krishnan (XS-0001), Rahul Menon (XS-0002). Ask which one.', 'en'))
      .toBe('Which Rahul? Rahul Krishnan (XS-0001), Rahul Menon (XS-0002).');
    expect(explainGym('no member matches "Ravi"', 'en')).toBe('I couldn\'t find a member called “Ravi”.');
  });
});
