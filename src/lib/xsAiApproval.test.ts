import { describe, expect, it, vi } from 'vitest';
import { limitWords } from '../../supabase/functions/_shared/xsAiLimit';
import { countFailedText, limitCard, limitTime, nameSkeleton, runAgent, tidy, type AgentEnv } from '../../supabase/functions/xs-ai/agent';

// A fake Supabase + fake model. Every database write goes through /rpc/<name>,
// so `rpcCalls` shows exactly what would have changed.
const GYM = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';
const RAHUL = { id: '33333333-3333-4333-8333-333333333331', full_name: 'Rahul Krishnan', member_no: 'XS-0001', status: 'active', due_paise: 50000, phone: '+919876500011' };
const RAHUL2 = { ...RAHUL, id: '33333333-3333-4333-8333-333333333332', full_name: 'Rahul Menon', member_no: 'XS-0002', due_paise: 0 };
const OWNER = ['members.read', 'members.write', 'payments.read', 'payments.record', 'payments.reverse', 'reports.financial', 'reports.operational'];

function harness(opts: { perms?: string[]; members?: unknown[]; model?: (body: { messages: { role: string; content: string }[] }) => unknown; signedIn?: boolean; plan?: unknown; take?: unknown; takeFails?: boolean; staff?: unknown[] } = {}) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const modelCalls: unknown[] = [];
  const takeCalls: unknown[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/auth/v1/user')) return opts.signedIn === false ? json({}, 401) : json({ id: USER });
    if (url.includes('/chat/completions')) {
      const body = JSON.parse(String(init?.body));
      modelCalls.push(body);
      return json({ choices: [{ message: opts.model?.(body) ?? { role: 'assistant', content: 'ok' } }] });
    }
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1];
      const args = JSON.parse(String(init?.body));
      // The plan check is a read; only commands count as changes.
      if (fn === 'gym_entitlements') return json(opts.plan ?? { features: { xs_ai: true } });
      if (fn === 'xs_ai_take') {
        takeCalls.push(args);
        if (opts.takeFails) return json({ code: '57014', message: 'canceling statement due to statement timeout' }, 500);
        return json(opts.take ?? { ok: true });
      }
      rpcCalls.push({ fn, args });
      if (fn === 'record_payment') return json({ id: '44444444-4444-4444-8444-444444444444', amount_paise: args.p_amount_paise, method: args.p_method });
      if (fn === 'dashboard_summary') return json({ financial: { collections_today: 250000, reversals_today: 0, cash_today: 100000, upi_today: 150000 } });
      return json({});
    }
    if (url.includes('/rest/v1/gyms')) return json([{ id: GYM, name: 'Iron Temple', slug: 'iron', timezone: 'Asia/Kolkata', grace_days: 3 }]);
    if (url.includes('/rest/v1/gym_staff')) return json(opts.staff ?? [{ role: 'owner', status: 'active' }]);
    if (url.includes('/rest/v1/role_permissions')) return json((opts.perms ?? OWNER).map((permission) => ({ permission })));
    if (url.includes('/rest/v1/member_overview')) return json(opts.members ?? [RAHUL]);
    return json([]);
  });
  const env: AgentEnv = { supabaseUrl: 'https://db.test', anonKey: 'anon', userToken: 'user-jwt', fetch: fetcher as typeof fetch,
    providers: [{ name: 'Fake', baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'fake' }], now: () => new Date('2026-11-14T10:00:00Z') };
  return { env, rpcCalls, modelCalls, fetcher, takeCalls };
}
const toolCall = (name: string, args: unknown, id = 'call_1') => ({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

describe('XS AI approval flow', () => {
  it('turns a payment request into an approval card without changing anything', async () => {
    const h = harness({ model: () => toolCall('record_payment', { member: 'Rahul', amount: 1500, method: 'upi' }) });
    const out = await runAgent({ gym_id: GYM, lang: 'en', messages: [{ role: 'user', content: 'Rahul paid 1500 by UPI' }] }, h.env);
    expect(out.pending).toHaveLength(1);
    expect(out.pending![0].tool).toBe('record_payment');
    expect(out.pending![0].lines).toContain('Rahul Krishnan · XS-0001');
    expect(out.pending![0].lines).toContain('₹1,500 · UPI');
    expect(h.rpcCalls.filter((c) => c.fn === 'record_payment')).toHaveLength(0);
    expect(h.modelCalls).toHaveLength(1); // no second model round trip
  });

  it('records the payment only on approve, with the card id as idempotency key', async () => {
    const h = harness({ model: () => toolCall('record_payment', { member: 'Rahul', amount: 1500, method: 'upi' }) });
    const first = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'Rahul paid 1500 by UPI' }] }, h.env);
    const card = first.pending![0];
    const out = await runAgent({ gym_id: GYM, lang: 'en', approve: [{ id: card.id, tool: card.tool, args: card.args }] }, h.env);
    const pay = h.rpcCalls.find((c) => c.fn === 'record_payment')!;
    expect(pay.args).toMatchObject({ p_gym: GYM, p_member: RAHUL.id, p_amount_paise: 150000, p_method: 'upi', p_idempotency_key: card.id });
    expect(out.actions[0]).toMatchObject({ ok: true, tool: 'record_payment' });
    expect(out.actions[0].undo?.rpc).toBe('reverse_payment');
    expect(out.reply).toMatch(/^Done ✓/);
    expect(h.modelCalls).toHaveLength(1); // approval itself never calls the model
  });

  it('refuses an approved action the role is not allowed to do', async () => {
    const h = harness({ perms: ['members.read'] });
    const out = await runAgent({ gym_id: GYM, approve: [{ id: crypto.randomUUID(), tool: 'record_payment', args: { member_id: RAHUL.id, amount_paise: 100, method: 'cash' } }] }, h.env);
    expect(out.actions[0].ok).toBe(false);
    expect(h.rpcCalls).toHaveLength(0);
  });

  it('rejects unknown or read-only tools sent as approvals', async () => {
    const h = harness();
    const out = await runAgent({ gym_id: GYM, approve: [{ id: crypto.randomUUID(), tool: 'find_members', args: {} }] }, h.env);
    expect(out.actions[0].ok).toBe(false);
    expect(h.rpcCalls).toHaveLength(0);
  });

  it('asks which member when a name matches two people, and shows no card', async () => {
    let n = 0;
    const h = harness({ members: [RAHUL, RAHUL2], model: (body) => {
      n++;
      if (n === 1) return toolCall('record_payment', { member: 'Rahul', amount: 1000, method: 'cash' });
      expect(body.messages.at(-1)!.content).toContain('more than one member');
      return { role: 'assistant', content: 'Which Rahul: Rahul Krishnan or Rahul Menon?' };
    } });
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'Rahul paid 1000 cash' }] }, h.env);
    expect(out.pending).toBeUndefined();
    expect(out.reply).toContain('Which Rahul');
    expect(h.rpcCalls).toHaveLength(0);
  });

  it('transcribes voice after sign-in and answers common questions without the model', async () => {
    const h = harness();
    const transcribe = vi.fn(async () => 'ഇന്നത്തെ കളക്ഷൻ');
    const out = await runAgent({ gym_id: GYM, lang: 'ml', messages: [], audio: { data: 'AAAA', mime: 'audio/webm' } }, { ...h.env, transcribe });
    expect(transcribe).toHaveBeenCalledOnce();
    expect(out.heard).toBe('ഇന്നത്തെ കളക്ഷൻ');
    expect(out.reply).toContain('₹2,500');
    expect(h.modelCalls).toHaveLength(0);
  });

  it('never sends audio to speech-to-text for a signed-out caller', async () => {
    const h = harness({ signedIn: false });
    const transcribe = vi.fn(async () => 'hello');
    await expect(runAgent({ gym_id: GYM, messages: [], audio: { data: 'AAAA', mime: 'audio/webm' } }, { ...h.env, transcribe })).rejects.toThrow('not signed in');
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('picks the right member when the full spoken name matches only one of two', async () => {
    const h = harness({ members: [RAHUL, RAHUL2], model: () => toolCall('record_payment', { member: 'Rahul Menon', amount: 700, method: 'cash' }) });
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'Rahul Menon paid 700 cash' }] }, h.env);
    expect(out.pending?.[0].lines[0]).toBe('Rahul Menon · XS-0002');
  });

  it('prepares a pause with the new plan end date and resumes on approval undo', async () => {
    const running = { ...RAHUL, membership_status: 'active', end_date: '2026-12-10', paused_until: null };
    const h = harness({ perms: [...OWNER, 'memberships.pause'], members: [running], model: () => toolCall('pause_membership', { member: 'Rahul', days: 15, reason: 'Travelling' }) });
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'pause Rahul for 15 days, he is travelling' }] }, h.env);
    expect(out.pending?.[0].lines).toContain('Plan end 2026-12-10 → 2026-12-25');
    expect(h.rpcCalls).toHaveLength(0);
    const card = out.pending![0];
    const done = await runAgent({ gym_id: GYM, approve: [{ id: card.id, tool: card.tool, args: card.args }] }, h.env);
    const call = h.rpcCalls.find((c) => c.fn === 'pause_membership')!;
    expect(call.args).toMatchObject({ p_member: RAHUL.id, p_days: 15, p_reason: 'Travelling', p_start_date: '2026-11-14' });
    expect(done.actions[0].undo?.rpc).toBe('resume_membership');
  });

  it('keeps replies plain', () => {
    expect(tidy('**Done**\n* Rahul - ₹500\n- Anju ₹200 रिवीजनReminder')).toBe('Done\n• Rahul - ₹500\n• Anju ₹200');
  });

  it('matches Malayalam spoken names to English spellings', () => {
    const same = (ml: string, en: string) => expect(ml.split(' ').map(nameSkeleton)).toEqual(en.split(' ').map(nameSkeleton));
    same('നന്ദന ചന്ദ്രൻ', 'Nandana Chandran'); same('രാഹുൽ', 'Rahul'); same('ശ്രീജിത്ത്', 'Sreejith');
    same('സ്നേഹ ജോസഫ്', 'Sneha Joseph'); same('മുഹമ്മദ് ഷാഫി', 'Mohammed Shafi'); same('അനൂപ് വർഗീസ്', 'Anoop Varghese');
    expect(nameSkeleton('നന്ദന')).not.toEqual(nameSkeleton('Joseph'));
  });

  it('finds a member said in Malayalam script', async () => {
    const h = harness({ members: [], model: () => toolCall('record_payment', { member: 'രാഹുൽ മേനോൻ', amount: 500, method: 'upi' }) });
    const fetcher = h.env.fetch!;
    h.env.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/members?')) return new Response(JSON.stringify([RAHUL, RAHUL2].map((m) => ({ id: m.id, full_name: m.full_name }))), { status: 200 });
      if (url.includes('/rest/v1/member_overview') && url.includes('id=in.')) return new Response(JSON.stringify([RAHUL2]), { status: 200 });
      return fetcher(input, init);
    }) as typeof fetch;
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'രാഹുൽ മേനോൻ 500 UPI അടച്ചു' }] }, h.env);
    expect(out.pending?.[0].lines[0]).toBe('Rahul Menon · XS-0002');
  });

  it('prepares a backdated membership with the plan end date recalculated', async () => {
    const running = { ...RAHUL, membership_id: '55555555-5555-4555-8555-555555555555', membership_status: 'active', paused_until: null };
    const h = harness({ perms: [...OWNER, 'memberships.edit_dates'], members: [running], model: () => toolCall('change_membership_dates', { member: 'Rahul', start_date: '2026-11-02', reason: 'Paid late on 12 Nov' }) });
    const base = h.env.fetch!;
    h.env.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes('/rest/v1/member_memberships')
      ? new Response(JSON.stringify([{ id: running.membership_id, plan_name: 'Monthly', start_date: '2026-11-12', end_date: '2026-12-11', status: 'active', membership_plans: { duration_unit: 'month', duration_count: 1 } }]), { status: 200 })
      : base(input, init)) as typeof fetch;
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'Rahul paid late, start his plan from 2 Nov' }] }, h.env);
    expect(out.pending?.[0].lines).toContain('→ 2026-11-02 – 2026-12-01');
    expect(h.rpcCalls).toHaveLength(0);
  });
  it('refuses XS AI when the gym plan does not include it, before calling the model', async () => {
    const h = harness({ plan: { features: { xs_ai: false } } });
    await expect(runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'who has dues?' }] }, h.env)).rejects.toMatchObject({ status: 402 });
    expect(h.modelCalls).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });

  it('counts each question once in the database, and not the approval', async () => {
    const h = harness({ model: () => toolCall('record_payment', { member: 'Rahul', amount: 1500, method: 'upi' }) });
    const out = await runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'Rahul paid 1500 by UPI' }] }, h.env);
    expect(h.takeCalls).toEqual([{ p_gym: GYM }]);
    await runAgent({ gym_id: GYM, approve: out.pending!.map((p) => ({ id: p.id, tool: p.tool, args: p.args })) }, h.env);
    expect(h.takeCalls).toHaveLength(1);
  });

  it('stops at a limit before the AI is asked, and says when to ask again', async () => {
    const h = harness({ take: { ok: false, scope: 'person', period: 'hour', limit: 40, retry_at: '2026-11-14T11:00:00Z' } });
    await expect(runAgent({ gym_id: GYM, messages: [{ role: 'user', content: 'how is Rahul doing?' }] }, h.env))
      .rejects.toMatchObject({ status: 429, message: expect.stringMatching(/^XS AI limit reached for this hour\. Your last message was not done\. You can ask again (tomorrow )?at \d+:\d\d [ap]m\./), details: { limit: { kind: 'person_hour', retry_at: '2026-11-14T11:00:00Z' } } });
    expect(h.modelCalls).toHaveLength(0);
    expect(h.rpcCalls).toHaveLength(0);
  });

  it('uses the words of the limit card, in both languages (spec 7a)', () => {
    const now = new Date('2026-11-14T10:00:00Z');   // 3:30 pm in India
    expect(limitCard({ scope: 'gym', period: 'day', retry_at: '2026-11-14T18:30:00Z' }, 'en', 'Asia/Kolkata', now).sentence)
      .toBe("Your gym has reached today's XS AI limit. Your last message was not done. You can ask again tomorrow. Everything else in the app works as usual.");
    expect(limitCard({ scope: 'person', period: 'hour', retry_at: '2026-11-14T11:00:00Z' }, 'ml', 'Asia/Kolkata', now).sentence)
      .toBe('ഈ മണിക്കൂറിലെ XS AI പരിധി കഴിഞ്ഞു. അവസാനം പറഞ്ഞത് ചെയ്തിട്ടില്ല. വൈകുന്നേരം 4:30 മുതൽ വീണ്ടും ചോദിക്കാം. ആപ്പിലെ ബാക്കിയെല്ലാം സാധാരണ പോലെ ഉപയോഗിക്കാം.');
    expect(limitCard({ scope: 'person', period: 'day' }, 'en', 'Asia/Kolkata', now).kind).toBe('person_day');
    expect(limitCard({ scope: 'gym', period: 'hour' }, 'ml', 'Asia/Kolkata', now).title).toBe('ജിമ്മിന്റെ ഈ മണിക്കൂറിലെ XS AI പരിധി കഴിഞ്ഞു');
  });

  it('says the time in India time, rounded up to 5 minutes, with the part of the day in Malayalam', () => {
    const now = new Date('2026-11-14T03:00:00Z');   // 8:30 am
    expect(limitTime('2026-11-14T10:47:10Z', 'en', 'Asia/Kolkata', now)).toBe('at 4:20 pm');
    expect(limitTime('2026-11-14T10:47:10Z', 'ml', 'Asia/Kolkata', now)).toBe('വൈകുന്നേരം 4:20 മുതൽ');
    expect(limitTime('2026-11-15T03:41:00Z', 'en', 'Asia/Kolkata', now)).toBe('tomorrow at 9:15 am');
    expect(limitTime('2026-11-15T03:41:00Z', 'ml', 'Asia/Kolkata', now)).toBe('നാളെ രാവിലെ 9:15 മുതൽ');
    expect(limitTime('2026-11-14T18:30:00Z', 'ml', 'Asia/Kolkata', now)).toBe('നാളെ');
    expect(limitTime('2026-11-14T07:00:00Z', 'ml', 'Asia/Kolkata', now)).toBe('ഉച്ചയ്ക്ക് 12:30 മുതൽ');
    expect(limitTime('2026-11-14T15:30:00Z', 'ml', 'Asia/Kolkata', now)).toBe('രാത്രി 9:00 മുതൽ');
    expect(limitTime('2026-11-14T22:30:00Z', 'ml', 'Asia/Kolkata', now)).toBe('നാളെ രാവിലെ 4:00 മുതൽ');
  });

  const OVER = { ok: false, scope: 'gym', period: 'day', limit: 600, retry_at: '2026-11-14T18:30:00Z' };
  const voice = { gym_id: GYM, messages: [], audio: { data: 'AAAA', mime: 'audio/webm' } };
  it.each([
    ['over the limit', { take: OVER }, 429],
    ['plan without XS AI', { plan: { features: { xs_ai: false } } }, 402],
    ['not staff in the gym', { staff: [] }, 403],
    ['the count cannot be taken', { takeFails: true }, 503],
  ])('sends no voice to speech when %s', async (_, opts, status) => {
    const h = harness(opts);
    const transcribe = vi.fn(async () => 'hello');
    await expect(runAgent(voice, { ...h.env, transcribe })).rejects.toMatchObject({ status });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('counts a spoken message once, before speech', async () => {
    const h = harness();
    const order: string[] = [];
    const transcribe = vi.fn(async () => { order.push(`speech after ${h.takeCalls.length} count`); return 'dues'; });
    await runAgent(voice, { ...h.env, transcribe });
    expect(order).toEqual(['speech after 1 count']);
    expect(h.takeCalls).toHaveLength(1);
  });

  it('does not count ready answers that need no AI', async () => {
    const h = harness();
    for (const content of ['hello', 'who has dues?', 'today collection', 'ഇന്നത്തെ കളക്ഷൻ'])
      await runAgent({ gym_id: GYM, messages: [{ role: 'user', content }] }, h.env);
    expect(h.takeCalls).toHaveLength(0);
    expect(h.modelCalls).toHaveLength(0);
  });

  it('shows a short message when the count cannot be taken, not the database text', async () => {
    for (const lang of ['en', 'ml'] as const) {
      const h = harness({ takeFails: true });
      const err = await runAgent({ gym_id: GYM, lang, messages: [{ role: 'user', content: lang === 'ml' ? 'ഇന്നത്തെ വിവരം പറയൂ' : 'tell me about today' }] }, h.env).catch((e) => e);
      expect(err).toMatchObject({ status: 503, message: countFailedText(lang) });
      expect(String(err.message)).not.toMatch(/canceling|statement|timeout/);
      expect(h.modelCalls).toHaveLength(0);
    }
  });

  it('says "not done" only right after the refused message, in the app\'s language', () => {
    const now = new Date('2026-11-14T10:00:00Z');
    expect(limitWords('person_day', '2026-11-14T18:30:00Z', 'en', 'Asia/Kolkata', false, now).text)
      .toBe('You can ask again {time}. Everything else in the app works as usual.');
    expect(limitWords('person_day', '2026-11-14T18:30:00Z', 'ml', 'Asia/Kolkata', true, now).sentence)
      .toBe('ഇന്നത്തെ XS AI പരിധി കഴിഞ്ഞു. അവസാനം പറഞ്ഞത് ചെയ്തിട്ടില്ല. നാളെ വീണ്ടും ചോദിക്കാം. ആപ്പിലെ ബാക്കിയെല്ലാം സാധാരണ പോലെ ഉപയോഗിക്കാം.');
  });
});
