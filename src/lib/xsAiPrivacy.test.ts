import { describe, expect, it, vi } from 'vitest';
import { runAgent, type AgentEnv } from '../../supabase/functions/xs-ai/agent';
import { hideContacts, maskBody, maskText, pick, restore, scrubResult } from '../../supabase/functions/_shared/xs-engine/engine';

// Privacy: every read tool runs on rows filled with marker values. Every request
// to every AI provider is captured; no marker may appear in any of them.
const GYM = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';
const OWNER = ['members.read', 'members.write', 'payments.read', 'payments.record', 'reports.financial', 'reports.operational', 'plans.read', 'expenses.read', 'staff.read'];

const MARK = {
  memberPhone: '9123400001', memberEmail: 'marker.member@leak.test', gender: 'MARKERGENDER', birthday: '1911-11-11', address: 'MARKER ADDRESS LANE',
  emergency: 'MARKER EMERGENCY 9123400002', reference: 'MARKERREF-UTR', paymentNote: 'MARKER PAYMENT NOTE', expenseNote: 'MARKER EXPENSE NOTE',
  enquiryPhone: '+91 91234 00003', enquiryNote: 'MARKER ENQUIRY NOTE', enquiryInterest: 'MARKER INTEREST', staffEmail: 'marker.staff@leak.test',
  memberNote: 'MARKER MEMBER NOTE', typedPhone: '9876543210', typedEmail: 'anu.typed@leak.test', historyPhone: '98470 11223',
};
const MEMBER = {
  id: '33333333-3333-4333-8333-333333333331', gym_id: GYM, full_name: 'Rahul Krishnan', member_no: 'XS-0001', status: 'active', membership_status: 'active',
  plan_name: 'Monthly', valid_until: '2026-12-31', due_paise: 50000, credit_paise: 0, join_date: '2026-01-02',
  phone: MARK.memberPhone, email: MARK.memberEmail, gender: MARK.gender, date_of_birth: MARK.birthday, address: MARK.address,
  emergency_contact: MARK.emergency, notes: MARK.memberNote,
};
const PAYMENT = { id: '44444444-4444-4444-8444-444444444441', amount_paise: 150000, method: 'upi', received_at: '2026-11-14T10:00:00+05:30', reference: MARK.reference, notes: MARK.paymentNote, members: { full_name: 'Rahul Krishnan', member_no: 'XS-0001', phone: MARK.memberPhone }, payment_reversals: [] };
const ENQUIRY = { id: '55555555-5555-4555-8555-555555555551', full_name: 'Neha', phone: MARK.enquiryPhone, source: 'walk_in', interest: MARK.enquiryInterest, status: 'new', follow_up_date: '2026-11-20', notes: MARK.enquiryNote };
const STAFF = { display_name: 'Front Desk', email: MARK.staffEmail, role: 'reception', status: 'active' };
const EXPENSE = { id: '66666666-6666-4666-8666-666666666661', amount_paise: 90000, expense_date: '2026-11-03', method: 'cash', description: MARK.expenseNote, expense_categories: { name: 'Rent' }, expense_reversals: [] };

const READ_CALLS: [string, Record<string, unknown>][] = [
  ['get_overview', {}], ['find_members', { query: 'Rahul' }], ['find_members', { query: '91234' }], ['get_member', { member: 'Rahul' }],
  ['list_plans', {}], ['list_payments', { date: '2026-11-14' }], ['report', { from: '2026-11-01', to: '2026-11-14' }], ['get_analytics', { months: 3 }],
  ['list_expenses', { month: '2026-11' }], ['list_enquiries', {}], ['list_staff', {}], ['open_screen', { screen: 'member', member_id: MEMBER.id }],
];

function harness(model: (n: number, body: { messages: { role: string; content: string }[] }) => unknown, gymName = 'Iron Temple') {
  const sent: string[] = []; // every request body sent to an AI provider, exactly as sent
  const rpc: { fn: string; args: Record<string, unknown> }[] = [];
  const rest: string[] = [];
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/auth/v1/user')) return json({ id: USER });
    if (url.includes('/chat/completions')) { sent.push(String(init?.body)); return json({ choices: [{ message: model(sent.length, JSON.parse(String(init?.body))) }] }); }
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1]; rpc.push({ fn, args: JSON.parse(String(init?.body)) });
      if (fn === 'dashboard_summary') return json({ active_members: 12, financial: { collections_today: 1000 } });
      if (fn === 'daily_report') return json([{ collections_paise: 150000, reversals_paise: 0, expenses_paise: 90000, new_members: 1 }]);
      if (fn === 'gym_analytics') return json({ months: [], by_plan: [], by_method: [], expense_by_category: [], dues_aging: {}, renewal: {}, members: {}, last_30_revenue_paise: 0, enquiries: {} });
      return json({});
    }
    rest.push(decodeURIComponent(url));
    if (url.includes('/rest/v1/gyms')) return json([{ id: GYM, name: gymName, slug: 'iron', timezone: 'Asia/Kolkata', grace_days: 3 }]);
    if (url.includes('/rest/v1/gym_staff') && url.includes('user_id')) return json([{ role: 'owner', status: 'active' }]);
    if (url.includes('/rest/v1/gym_staff')) return json([STAFF]);
    if (url.includes('/rest/v1/role_permissions')) return json(OWNER.map((permission) => ({ permission })));
    if (url.includes('/rest/v1/member_overview')) return json([MEMBER]);
    if (url.includes('/rest/v1/payments')) return json([PAYMENT]);
    if (url.includes('/rest/v1/charges')) return json([{ id: 'c1', description: 'Monthly', net_paise: 50000, status: 'open' }]);
    if (url.includes('/rest/v1/membership_plans')) return json([{ id: 'p1', name: 'Monthly', duration_unit: 'month', duration_count: 1, price_paise: 100000, description: 'Gym floor' }]);
    if (url.includes('/rest/v1/expenses')) return json([EXPENSE]);
    if (url.includes('/rest/v1/enquiries')) return json([ENQUIRY]);
    return json([]);
  });
  const env: AgentEnv = { supabaseUrl: 'https://db.test', anonKey: 'anon', userToken: 'jwt', fetch: fetcher as typeof fetch,
    // Two providers, the first one slow: the backup gets the same request, and both are captured.
    providers: [{ name: 'Slow', baseUrl: 'https://llm-a.test/v1', apiKey: 'k', model: 'a' }, { name: 'Backup', baseUrl: 'https://llm-b.test/v1', apiKey: 'k', model: 'b' }],
    now: () => new Date('2026-11-14T10:00:00Z') };
  return { env, sent, rpc, rest };
}
const calls = (list: [string, Record<string, unknown>][]) => ({ role: 'assistant', content: '', tool_calls: list.map(([name, args], i) => ({ id: `call_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) });
const digits = (s: string) => s.replace(/\D/g, '').slice(-10);

function expectNoMarkers(sent: string[]) {
  expect(sent.length).toBeGreaterThan(0);
  const all = sent.join('\n');
  const allDigits = all.replace(/[^\d]/g, ' ');
  for (const [name, value] of Object.entries(MARK)) {
    expect(all, `${name} leaked to the AI`).not.toContain(value);
    if (/\d{10}/.test(value.replace(/\D/g, ''))) expect(allDigits, `${name} digits leaked`).not.toContain(digits(value));
  }
}

describe('shared engine privacy filter (used by Gym, Arena, Salon)', () => {
  it('drops personal fields and masks phones and emails anywhere', () => {
    expect(scrubResult({ name: 'A', phone: '9123400001', nested: [{ email: 'x@y.co', note: 'n', text: 'call 91234 00001 or x@y.co' }] }))
      .toEqual({ name: 'A', nested: [{ text: 'call [phone hidden] or [email hidden]' }] });
    expect(maskBody('{"id":"33333333-3333-4333-8333-333333333331","amount":9123400001}')).toContain('33333333-3333-4333-8333-333333333331');
  });
  it('placeholders round-trip and the same number keeps its placeholder', () => {
    const { messages, map } = hideContacts([{ content: 'ring 98765 43210 or +919876543210, mail a@b.in' }]);
    expect(messages[0].content).toBe('ring [phone 1] or [phone 1], mail [email 1]');
    expect(restore({ phone: '[phone 1]', list: ['[email 1]'] }, map)).toEqual({ phone: '9876543210', list: ['a@b.in'] });
  });
  it('pick keeps only the allow-list', () => expect(pick({ a: 1, phone: 2 }, ['a'])).toEqual({ a: 1 }));
});

describe('XS AI privacy: nothing personal goes to an AI provider', () => {
  it('every read tool, on rows full of personal details', async () => {
    const h = harness((n) => (n === 1 ? calls(READ_CALLS) : { role: 'assistant', content: 'Here you go.' }));
    const out = await runAgent({ gym_id: GYM, lang: 'en', messages: [
      { role: 'user', content: `Earlier I said call me on ${MARK.historyPhone}` }, { role: 'assistant', content: 'Noted.' },
      { role: 'user', content: 'Tell me everything about Rahul, his payments, our enquiries, staff and expenses' }] }, h.env);
    expect(out.reply).toBe('Here you go.');
    // every read tool really ran against the database
    expect(h.rest.some((u) => u.includes('enquiries'))).toBe(true);
    expect(h.rest.some((u) => u.includes('gym_staff?select=display_name'))).toBe(true);
    expect(h.rest.some((u) => u.includes('expenses'))).toBe(true);
    expect(h.rpc.map((r) => r.fn)).toEqual(expect.arrayContaining(['dashboard_summary', 'daily_report', 'gym_analytics']));
    expectNoMarkers(h.sent);
  });

  it('finding a member by phone digits still works inside our server', async () => {
    const h = harness((n) => (n === 1 ? calls([['find_members', { query: '[phone 1]' }]]) : { role: 'assistant', content: 'Found Rahul Krishnan (XS-0001).' }));
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: `who has the number ${MARK.memberPhone}?` }] }, h.env);
    expect(h.rest.some((u) => u.includes(`phone.ilike.*${MARK.memberPhone}*`))).toBe(true);
    expect(out.reply).toContain('Rahul Krishnan');
    expectNoMarkers(h.sent);
  });

  it('a typed phone and email reach the card on our server, never the AI', async () => {
    const h = harness((n, body) => {
      const last = body.messages.filter((m) => m.role === 'user').at(-1)!.content;
      expect(last).toContain('[phone 1]'); expect(last).toContain('[email 1]');
      return n === 1 ? calls([['add_member', { full_name: 'Anu Thomas', phone: '[phone 1]', email: '[email 1]' }]]) : { role: 'assistant', content: 'ok' };
    });
    // Worded so the fixed rules don't take it: this is the AI path.
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: `please register Anu Thomas, number ${MARK.typedPhone}, mail ${MARK.typedEmail}` }] }, h.env);
    expect(out.pending?.[0].args).toMatchObject({ full_name: 'Anu Thomas', phone: MARK.typedPhone, email: MARK.typedEmail });
    expectNoMarkers(h.sent);
  });

  it('the last safety net masks a phone or email that slips into the request', async () => {
    // A gym named with a phone number and email reaches the system prompt.
    const h = harness(() => ({ role: 'assistant', content: 'ok' }), 'Iron Temple 9123499999 owner@leak.test');
    await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'hello there friend' }] }, h.env);
    expect(h.sent.join('')).not.toMatch(/9123499999|owner@leak\.test/);
    expect(h.sent.join('')).toContain('Iron Temple [phone hidden] [email hidden]');
  });
});

describe('phone formats (review 23 Dec)', () => {
  it.each([
    ['(98765) 43210'], ['98765.43210'], ['Anu-9876543210'], ['phone9876543210'], ['0484 2345678'], ['+971501234567'], ['+91 98765-43210'],
    ['൯൮൭൬൫൪൩൨൧൦'], ['ring\n9876543210'], ['tab\t9876543210'], ['0091 98765 43210'],
  ])('masks %s', (raw) => {
    expect(maskText(raw)).toContain('[phone hidden]');
    expect(maskText(raw).replace(/\D/g, '')).toBe('');
  });
  it('leaves amounts, dates, times and ids alone', () => {
    const keep = '₹1,500 · 150000 · 2026-11-14T10:00:00+05:30 · 14/11/2026 · 33333333-3333-4333-8333-333333333331 · XS-0001 · ₹19,99,990 · 20261114';
    expect(maskText(keep)).toBe(keep);
  });
  it('a phone after a line break in history never reaches the AI, and the JSON stays valid', async () => {
    const h = harness(() => ({ role: 'assistant', content: 'ok' }));
    await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'call\n9876543210 and\t(98765) 43210, 0484 2345678, +971501234567, ൯൮൭൬൫൪൩൨൧൦' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'thanks, any news' }] }, h.env);
    for (const b of h.sent) { expect(() => JSON.parse(b)).not.toThrow(); expect(b).not.toMatch(/9876543210|98765|43210|2345678|501234567/); }
  });
  it('typed numbers in any format still reach the card on our server', async () => {
    const h = harness((n) => (n === 1 ? calls([['add_member', { full_name: 'Anu', phone: '[phone 1]' }]]) : { role: 'assistant', content: 'ok' }));
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'please register Anu, (98765) 43210' }] }, h.env);
    expect(out.pending?.[0].args).toMatchObject({ phone: '9876543210' });
    expect(h.sent.join('')).not.toMatch(/98765|43210/);
  });
});

describe('birthday, address, emergency contact and gender stay on the member screen', () => {
  it.each([
    ["Change Rahul's birthday to 1990-01-02", 'en'], ['update Rahul address to MG Road Kochi', 'en'], ['Rahul emergency contact is his father 9123400009', 'en'],
    ['set Rahul gender to male', 'en'], ['Rahul was born on 2 Jan 1990', 'en'], ['Rahul lives at 12 Rose Villa Aluva', 'en'], ['in an emergency call Rahul father', 'en'], ['രാഹുലിന്റെ വിലാസം മാറ്റണം', 'ml'], ['രാഹുൽ ജനിച്ചത് 1990 മാർച്ച് 5', 'ml'], ['രാഹുൽ താമസിക്കുന്നത് ആലുവയിൽ', 'ml'], ['രാഹുലിന്റെ മേൽവിലാസം മാറ്റണം', 'ml'], ['Rahul ന്റെ ജന്മദിനം 2 ജനുവരി', 'ml'],
  ])('%s → member edit screen, no AI call', async (text, lang) => {
    const h = harness(() => { throw new Error('the AI must not be called'); });
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: text }] }, h.env);
    expect(h.sent).toHaveLength(0);
    expect(out.navigate).toBe(`members/${MEMBER.id}?edit=1`);
    expect(out.reply).toMatch(lang === 'ml' ? /വിവരങ്ങൾ തുറന്നു/ : /Opened Rahul Krishnan's details/);
  });
  it('the AI tools cannot take those fields at all', async () => {
    const h = harness(() => ({ role: 'assistant', content: 'ok' }));
    await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'what can you change for a member' }] }, h.env);
    const tools = JSON.parse(h.sent[0]).tools as { function: { name: string; parameters: { properties: Record<string, unknown> } } }[];
    for (const name of ['add_member', 'update_member']) {
      const props = Object.keys(tools.find((t) => t.function.name === name)!.function.parameters.properties);
      expect(props).not.toEqual(expect.arrayContaining(['gender']));
      for (const f of ['gender', 'date_of_birth', 'address', 'emergency_contact']) expect(props).not.toContain(f);
    }
  });
});

describe('personal messages never reach the AI later as history', () => {
  it('two messages in a row: the address one is stopped, then the next ordinary one carries no trace of it', async () => {
    const h = harness(() => ({ role: 'assistant', content: 'Rahul owes ₹500.' }));
    const first = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'Set Rahul address to 12 Rose Villa Aluva' }] }, h.env);
    expect(h.sent).toHaveLength(0);
    // The app sends the conversation back as history with the next message (typed or the text of a voice message).
    const out = await runAgent({ gym_id: GYM, messages: [
      { role: 'user', content: 'Set Rahul address to 12 Rose Villa Aluva' }, { role: 'assistant', content: first.reply },
      { role: 'user', content: 'Rahul was born on 1911-11-11' }, { role: 'assistant', content: 'Opened Rahul Krishnan\'s details.' },
      { role: 'user', content: 'how much does Rahul owe?' }] }, h.env);
    expect(out.reply).toBe('Rahul owes ₹500.');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).not.toMatch(/Rose Villa|Aluva|1911-11-11/i);
    const chat = (JSON.parse(h.sent[0]).messages as { role: string; content: string }[]).filter((m) => m.role !== 'system');
    expect(chat).toEqual([{ role: 'user', content: 'how much does Rahul owe?' }]);
  });
});

describe('QA G7 (23 Dec): every QA sentence', () => {
  it.each([
    ['Anu paid 1500 9876501234', '9876501234'], ['XS-0010 98765 01234', '9876501234'], ['98765 - 01234', '9876501234'], ['98765, 01234', '9876501234'],
    ['98765/01234', '9876501234'], ['98765   01234', '9876501234'], ['98765—01234', '9876501234'], ['98765–01234', '9876501234'], ['98765_01234', '9876501234'],
    ['paid 2000 cash, call 98765 01234 later', '9876501234'], ['₹1,500 then 9876501234', '9876501234'],
  ])('hides the phone in "%s"', (text, digits) => {
    const out = maskText(text);
    expect(out).toContain('[phone hidden]');
    expect(out.replace(/\D/g, '')).not.toContain(digits);
  });
  it('keeps the amount and the code next to a hidden phone', () => {
    expect(maskText('Anu paid 1500 9876501234')).toBe('Anu paid 1500 [phone hidden]');
    expect(maskText('XS-0010 98765 01234')).toBe('XS-0010 [phone hidden]');
  });
  it('leaves amounts, dates and ids as they are', () => {
    const keep = '₹1,500, ₹2,000 and ₹9,999 on 2026/11/14 · 14/11/2026 · 2026-11-14T10:00:00+05:30 · 33333333-3333-4333-8333-333333333331 · XS-0001 · 1500 2000 · ₹19,99,990 · 9000, 8000, 7000';
    expect(maskText(keep)).toBe(keep);
  });
  it('typed numbers in the new formats still reach the card', async () => {
    const h = harness((n) => (n === 1 ? calls([['add_member', { full_name: 'Anu', phone: '[phone 1]' }]]) : { role: 'assistant', content: 'ok' }));
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'please register Anu who paid 1500, number 98765 - 01234' }] }, h.env);
    expect(out.pending?.[0].args).toMatchObject({ phone: '9876501234' });
    expect(h.sent.join('')).not.toMatch(/98765|01234/);
  });
  it.each([
    "Rahul birth date is 2 March 1990", 'Rahul birthdate 1990-03-02', 'Rahul D.O.B 02/03/1990', 'Rahul date-of-birth 2 Mar 1990', 'Rahul emergency phone 9123400009',
    "change Rahul's email address to rahul@x.in and his address is 12 Rose Villa Aluva", "Rahul's birthdays", 'Rahul bday March 2', 'update Rahul addresses',
    'Rahul adress Aluva', 'രാഹുൽ ബർത്ത്ഡേ മാർച്ച് 2', 'രാഹുലിന്റെ അടിയന്തര നമ്പർ', 'രാഹുലിന്റെ വീട് ആലുവയിൽ', 'Rahul janmadinam March 2', 'Rahul vilasam Aluva',
  ])('"%s" stays on the member screen, no AI call', async (text) => {
    const h = harness(() => { throw new Error('the AI must not be called'); });
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: text }] }, h.env);
    expect(h.sent).toHaveLength(0);
    expect(out.navigate).toMatch(/^members/);
  });
  it('an email change alone still goes to the AI (as a placeholder)', async () => {
    const h = harness(() => ({ role: 'assistant', content: 'ok' }));
    await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: "change Rahul's email address to rahul@x.in" }] }, h.env);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).not.toContain('rahul@x.in');
  });

  it('a birthday with an English month still opens the right member', async () => {
    const h = harness(() => ({ role: 'assistant', content: 'should not be called' }));
    const out = await runAgent({ gym_id: GYM, lang: 'en', messages: [{ role: 'user', content: "Rahul Krishnan's birthday is 5 May 1995" }] }, h.env);
    expect(h.sent).toHaveLength(0);
    expect(out.navigate).toBe(`members/${MEMBER.id}?edit=1`);
    expect(h.rest.some((u) => u.includes('member_overview') && /may/i.test(u))).toBe(false);
  });
});
