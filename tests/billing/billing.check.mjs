// xs-billing and xs-billing-webhook contracts. No live Supabase or Razorpay:
// fetch is scripted. Runs with Node's TypeScript stripping:
//   node --experimental-strip-types tests/billing/billing.check.mjs
import { createHmac } from 'node:crypto';

let handler;
const ENV = {
  SUPABASE_URL: 'http://sb.local', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service',
  RAZORPAY_KEY_ID: 'rzp_test_abc', RAZORPAY_KEY_SECRET: 'rzp-secret', RAZORPAY_WEBHOOK_SECRET: 'whsec-1',
};
globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (fn) => { handler = fn; } };

let calls = [];
let script = {};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const call = { url: u, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined };
  calls.push(call);
  for (const [k, fn] of Object.entries(script)) if (u.includes(k) && (!fn.method || fn.method === call.method)) return fn(call);
  throw new Error('Unexpected request ' + call.method + ' ' + u);
};
for (const k of ['log', 'warn', 'error']) console[k] = () => {};
const out = (...a) => process.stdout.write(a.join(' ') + '\n');
let failures = 0;
const check = (label, ok) => { if (!ok) failures++; out((ok ? 'ok   ' : 'FAIL ') + label); };

const GYM = '11111111-1111-4111-8111-111111111111';
const PAY = '22222222-2222-4222-8222-222222222222';
const VER = '33333333-3333-4333-8333-333333333333';
const prepared = {
  gym_id: GYM, gym_name: 'Iron Temple', gym_phone: '+919876500001', slug: 'iron', user_id: '44444444-4444-4444-8444-444444444444',
  email: 'owner@iron.test', price_code: 'monthly', label: 'Growth monthly', months: 1, amount_paise: 99900,
  plan_id: 'growth', plan_name: 'Growth', plan_version_id: VER, provisional: true, cycle: 'monthly', kind: 'new',
  list_price_paise: 99900, credit_paise: 0,
};

// ============================================================ xs-billing
await import('../../supabase/functions/xs-billing/index.ts');
const billing = handler;
const post = (body, token = 'owner-jwt') => billing(new Request('https://x.invalid/functions/v1/xs-billing', {
  method: 'POST', headers: { origin: 'https://gym.xelorsoft.com', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
}));
const { LEGAL } = await import('../../supabase/functions/_shared/legal.ts');
// Terms point 8 is the 2-day rule of 24 Dec (legal drafts point 8), not the old 3 extra days.
check('Terms point 8: the 2-day rule, also after cancelling', LEGAL.terms.includes('After the end you have 2 more days to pay')
  && LEGAL.terms.includes('less the 2 days you already used') && LEGAL.terms.includes('This is the same if you cancelled.') && !/3 extra days/.test(LEGAL.terms));
const start = { action: 'start', gym_id: GYM, plan: 'growth', cycle: 'monthly', return_url: 'https://gym.xelorsoft.com/g/iron/settings', terms_version: LEGAL.version };
const ACCEPT = '55555555-5555-4555-8555-555555555555';

calls = []; script = {
  'rpc/accept_saas_terms': () => reply(200, ACCEPT),
  'rpc/prepare_saas_checkout': () => reply(200, prepared),
  '/rest/v1/saas_payments': (c) => c.method === 'POST' ? reply(201, [{ id: PAY }]) : new Response(null, { status: 204 }),
  'api.razorpay.com/v1/payment_links': () => reply(200, { id: 'plink_1', short_url: 'https://rzp.io/i/abc' }),
};
// Terms: no payment without the current version ticked
let res = await post({ ...start, terms_version: undefined });
check('start: refused without accepting the Terms, nothing recorded or linked', res.status === 400 && /accept the current Terms/.test((await res.json()).error) && calls.length === 0);
calls = []; res = await post({ ...start, terms_version: 'old-version' });
check('start: refused for an old Terms version', res.status === 400 && calls.length === 0);
calls = [];
res = await post(start);
let body = await res.json();
check('start: returns the Razorpay link', res.status === 200 && body.url === 'https://rzp.io/i/abc' && body.payment_id === PAY);
check('start: acceptance recorded after the price and dates hold, before the payment row, as the owner, with the current version',
  calls[1].url.endsWith('/rest/v1/rpc/accept_saas_terms') && calls[1].headers.authorization === 'Bearer owner-jwt' && calls[1].body.p_version === LEGAL.version
  && calls.findIndex((c) => c.url.endsWith('/rest/v1/saas_payments')) > 1);
check('start: payment row points at the acceptance', calls.find((c) => c.url.endsWith('/rest/v1/saas_payments'))?.body.terms_acceptance_id === ACCEPT);
check('start: price decided by the database as the owner, first', calls[0].url.endsWith('/rest/v1/rpc/prepare_saas_checkout')
  && calls[0].headers.authorization === 'Bearer owner-jwt' && calls[0].headers.apikey === 'anon' && calls[0].body.p_plan === 'growth');
const ins = calls.find((c) => c.url.endsWith('/rest/v1/saas_payments') && c.method === 'POST');
check('start: payment recorded with the service key, test mode, plan version and kind', ins?.headers.authorization === 'Bearer service'
  && ins.body.mode === 'test' && ins.body.plan_version_id === VER && ins.body.kind === 'new' && ins.body.amount_paise === 99900);
const lk = calls.find((c) => c.url.endsWith('/payment_links'));
check('start: link amount equals the database price', lk?.body.amount === 99900 && lk.body.currency === 'INR' && lk.body.accept_partial === false);
check('start: link tagged for XS Gym and this payment', lk?.body.notes.product === 'xs-gym' && lk.body.notes.saas_payment_id === PAY);
check('start: returns to the app with the payment id', new URL(lk?.body.callback_url).searchParams.get('billing') === PAY);
check('start: Razorpay called with key id and secret (Basic auth)', lk?.headers.authorization === 'Basic ' + Buffer.from('rzp_test_abc:rzp-secret').toString('base64'));
check('start: never cached', res.headers.get('cache-control') === 'no-store');

ENV.RAZORPAY_KEY_ID = 'rzp_live_abc'; calls = [];
res = await post(start); body = await res.json();
check('start: provisional prices refused with LIVE keys', res.status === 503 && /not final/.test(body.error));
check('start: nothing recorded or linked when refused', !calls.some((c) => c.url.includes('saas_payments') || c.url.includes('razorpay')));
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false });
calls = [];
res = await post(start);
check('start: approved prices allowed with LIVE keys', res.status === 200 && calls.find((c) => c.url.endsWith('/rest/v1/saas_payments'))?.body.mode === 'live');
ENV.RAZORPAY_KEY_ID = 'rzp_test_abc';

// ---- the pay page's dates and amount must still hold when the link is made ------------------------
const linkAmount = () => calls.find((c) => c.url.endsWith('/payment_links'))?.body.amount;
const recorded = () => calls.find((c) => c.url.endsWith('/rest/v1/saas_payments') && c.method === 'POST')?.body;
const FIXED = '2026-12-31T18:29:59Z', NEXT = '2027-01-01T04:00:00Z';
// 1. A view-only gym pays: the period starts at payment, so the start time is not compared.
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, starts_at_payment: true, period_start: new Date().toISOString() });
calls = []; res = await post({ ...start, expect_start: '2027-01-05T09:00:00Z', expect_amount: 99900, expect_starts_at_payment: true });
check('dates: view-only gym (starts when you pay) can pay', res.status === 200 && linkAmount() === 99900);
// 2. Upgrade while the plan runs: starts at payment, credit shrank by 3 paise since the page opened.
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, kind: 'upgrade', starts_at_payment: true,
  period_start: new Date().toISOString(), amount_paise: 50003, credit_paise: 49897 });
calls = []; res = await post({ ...start, expect_start: '2027-01-05T09:00:00Z', expect_amount: 50000, expect_starts_at_payment: true });
check('dates: upgrade while running can pay; charged exactly the amount the page showed', res.status === 200 && linkAmount() === 50000
  && recorded()?.amount_paise === 50000 && recorded()?.credit_paise === 49900);
calls = []; res = await post({ ...start, expect_amount: 49800, expect_starts_at_payment: true });
check('dates: upgrade amount off by more than Rs 1 is refused', res.status === 409);
// 3. Page open across midnight: the quote had a fixed start, now the period starts at payment.
calls = []; res = await post({ ...start, expect_start: FIXED, expect_amount: 99900, expect_starts_at_payment: false });
check('dates: page open across a deadline is refused once', res.status === 409 && /changed since this page opened/.test((await res.json()).error)
  && !calls.some((c) => c.url.includes('payment_links') || c.url.includes('accept_saas_terms') || (c.url.endsWith('/rest/v1/saas_payments') && c.method === 'POST')));
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, starts_at_payment: false, period_start: NEXT });
calls = []; res = await post({ ...start, expect_start: FIXED, expect_amount: 99900, expect_starts_at_payment: false });
check('dates: a fixed start that moved is refused', res.status === 409);
calls = []; res = await post({ ...start, expect_start: NEXT, expect_amount: 99900, expect_starts_at_payment: false });
check('dates: with the new dates it works', res.status === 200 && linkAmount() === 99900);
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, starts_at_payment: false, period_start: FIXED, amount_paise: 99900 });
calls = []; res = await post({ ...start, expect_start: FIXED, expect_amount: 99901, expect_starts_at_payment: false });
check('dates: a fixed-start amount must match exactly', res.status === 409);
calls = []; res = await post({ ...start, terms_version: undefined, expect_start: FIXED, expect_amount: 99900, expect_starts_at_payment: false });
check('dates and Terms: right dates but no Terms tick is refused before anything', res.status === 400 && calls.length === 0);
script['rpc/prepare_saas_checkout'] = () => reply(200, prepared);

// ---- the link closes when the shown dates stop holding; extra days are stored (QA G4) --------------
const linkBody = () => calls.find((c) => c.url.endsWith('/payment_links'))?.body;
const nowS = () => Math.floor(Date.now() / 1000);
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, quote_valid_until: new Date(Date.now() + 30 * 60e3).toISOString() });
calls = []; res = await post(start);
check('link: closes at the end of the last extra day (30 min away)', res.status === 200 && Math.abs(linkBody().expire_by - (nowS() + 30 * 60)) <= 5);
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, quote_valid_until: new Date(Date.now() + 5 * 60e3).toISOString() });
calls = []; res = await post(start);
check('link: Razorpay minimum of 16 minutes near midnight', res.status === 200 && Math.abs(linkBody().expire_by - (nowS() + 16 * 60)) <= 5);
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, quote_valid_until: null, bonus_seconds: 4924800, kind: 'upgrade', starts_at_payment: true });
calls = []; res = await post(start);
check('link: an hour when the period starts at payment; extra days stored with the payment', res.status === 200
  && Math.abs(linkBody().expire_by - (nowS() + 3600)) <= 5 && recorded()?.bonus_seconds === 4924800);
script['rpc/prepare_saas_checkout'] = () => reply(200, { ...prepared, provisional: false, quote_valid_until: null, kind: 'upgrade', starts_at_payment: true,
  credit_from: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] });
calls = []; res = await post(start);
check('upgrade: the paid periods it was quoted against are stored with the payment', res.status === 200
  && JSON.stringify(recorded()?.credit_from) === JSON.stringify(['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']));
script['rpc/prepare_saas_checkout'] = () => reply(200, prepared);

calls = []; res = await post({ ...start, return_url: 'https://evil.example/steal' });
check('start: return address must be an XS Gym origin', res.status === 400 && calls.length === 0);
calls = []; script['rpc/prepare_saas_checkout'] = () => reply(403, { message: 'XS403: only the gym owner can pay for XS Gym' });
res = await post(start);
check('start: non-owner refused by the database, no link made', res.status === 403 && !calls.some((c) => c.url.includes('razorpay')));
script['rpc/prepare_saas_checkout'] = () => reply(200, prepared);
const keep = ENV.RAZORPAY_KEY_SECRET; delete ENV.RAZORPAY_KEY_SECRET; calls = [];
res = await post(start); body = await res.json();
check('start: without Razorpay keys says it is not set up (no fake checkout)', res.status === 503 && /not set up/.test(body.error) && calls.length === 0);
ENV.RAZORPAY_KEY_SECRET = keep;
res = await post(start, null);
check('start: sign-in required', res.status === 401);

// legacy body from older app builds: refused (no plan and no Terms tick), with a clear message
calls = []; script['rpc/prepare_saas_payment'] = () => reply(200, { ...prepared, plan_id: undefined, provisional: undefined, kind: undefined, label: 'Monthly' });
res = await post({ action: 'start', gym_id: GYM, price: 'monthly', return_url: start.return_url });
const oldMsg = await res.text();
check('start: an old app build that sends only price is refused', res.status === 426 && /refresh the app/.test(oldMsg)
  && !calls.some((c) => c.url.endsWith('/rest/v1/saas_payments') || c.url.includes('payment_links') || c.url.includes('accept_saas_terms')));

// check: only Razorpay's word counts
calls = []; script = {
  '/rest/v1/saas_payments?id=eq.': () => reply(200, [{ id: PAY, status: 'created', link_id: 'plink_1', amount_paise: 99900, period_end: null }]),
  'api.razorpay.com/v1/payment_links/plink_1': () => reply(200, { status: 'paid', amount_paid: 99900, payments: [{ payment_id: 'pay_1', status: 'captured', amount: 99900 }] }),
  'rpc/apply_saas_payment': () => reply(200, { paid_until: '2026-12-19T00:00:00Z', invoice: 'TEST/2026-27/0001', grants_access: true }),
};
res = await post({ action: 'check', gym_id: GYM, payment_id: PAY }); body = await res.json();
check('check: reads the payment as the owner (RLS)', calls[0].headers.authorization === 'Bearer owner-jwt');
const ap = calls.find((c) => c.url.endsWith('rpc/apply_saas_payment'));
check('check: applies with the service key and Razorpay\'s amount', ap?.headers.authorization === 'Bearer service' && ap.body.p_amount_paise === 99900 && ap.body.p_payment_id === 'pay_1');
check('check: returns paid, period and invoice', body.status === 'paid' && body.invoice === 'TEST/2026-27/0001');
calls = []; script['api.razorpay.com/v1/payment_links/plink_1'] = () => reply(200, { status: 'created', amount_paid: 0, payments: [] });
res = await post({ action: 'check', gym_id: GYM, payment_id: PAY }); body = await res.json();
check('check: unpaid link changes nothing', body.status === 'created' && !calls.some((c) => c.url.includes('apply_saas_payment')));

// reconcile and tick are for Xelorsoft admins only
calls = []; script = { 'rpc/is_platform_admin': () => reply(200, null) };
res = await post({ action: 'reconcile' });
check('reconcile: refused for gym owners', res.status === 403 && calls.length === 1);
calls = []; script = {
  'rpc/is_platform_admin': () => reply(200, 'admin'),
  '/rest/v1/saas_payments?status=eq.created': () => reply(200, [{ id: PAY, link_id: 'plink_1' }, { id: VER, link_id: 'plink_2' }]),
  'payment_links/plink_1': () => reply(200, { status: 'paid', amount_paid: 99900, payments: [{ payment_id: 'pay_1', status: 'captured' }] }),
  'payment_links/plink_2': () => reply(200, { status: 'expired' }),
  'rpc/apply_saas_payment': () => reply(200, { paid_until: 'x' }),
  [`/rest/v1/saas_payments?id=eq.${VER}`]: () => new Response(null, { status: 204 }),
};
res = await post({ action: 'reconcile' }); body = await res.json();
check('reconcile: applies paid links and closes expired ones', body.checked === 2 && body.applied === 1 && body.expired === 1);
calls = []; script = { 'rpc/is_platform_admin': () => reply(200, 'viewer') };
res = await post({ action: 'tick' });
check('tick: viewers cannot run the billing clock', res.status === 403);

// ============================================================ webhook
handler = null;
await import('../../supabase/functions/xs-billing-webhook/index.ts');
const hook = handler;
const sign = (raw, secret = 'whsec-1') => createHmac('sha256', secret).update(raw).digest('hex');
const event = { entity: 'event', event: 'payment_link.paid', created_at: 1795100000, payload: { payment_link: { entity: { id: 'plink_1', amount_paid: 99900, notes: { product: 'xs-gym' } } }, payment: { entity: { id: 'pay_1', amount: 99900 } } } };
const raw = JSON.stringify(event);
const send = (body, headers) => hook(new Request('https://x.invalid/functions/v1/xs-billing-webhook', { method: 'POST', headers, body }));

calls = []; script = { 'rpc/ingest_gateway_event': () => reply(200, { status: 'processed', applied: true }) };
res = await send(raw, { 'x-razorpay-signature': sign(raw), 'x-razorpay-event-id': 'evt_ABC123' });
const ing = calls[0];
check('webhook: valid signature is stored with the event id', res.status === 200 && ing?.body.p_event_id === 'evt_ABC123' && ing.body.p_event === 'payment_link.paid');
check('webhook: ingested with the service key', ing?.headers.authorization === 'Bearer service');
check('webhook: event time passed for ordering', ing?.body.p_created_at === new Date(1795100000 * 1000).toISOString());
calls = [];
res = await send(raw, { 'x-razorpay-signature': sign(raw, 'wrong-secret'), 'x-razorpay-event-id': 'evt_ABC123' });
check('webhook: bad signature refused, nothing stored', res.status === 401 && calls.length === 0);
calls = [];
res = await send(raw.replace('99900', '1'), { 'x-razorpay-signature': sign(raw), 'x-razorpay-event-id': 'evt_ABC124' });
check('webhook: tampered body refused', res.status === 401 && calls.length === 0);
res = await send(raw, { 'x-razorpay-event-id': 'evt_ABC125' });
check('webhook: missing signature refused', res.status === 401);
calls = [];
res = await send(raw, { 'x-razorpay-signature': sign(raw) });
check('webhook: without an event id header, a body hash is the id', res.status === 200 && /^sha256:[0-9a-f]{64}$/.test(calls[0]?.body.p_event_id));
script = { 'rpc/ingest_gateway_event': () => reply(200, { duplicate: true, status: 'processed' }) };
res = await send(raw, { 'x-razorpay-signature': sign(raw), 'x-razorpay-event-id': 'evt_ABC123' }); body = await res.json();
check('webhook: duplicate acknowledged (200) so Razorpay stops retrying', res.status === 200 && body.status === 'duplicate');
script = { 'rpc/ingest_gateway_event': () => reply(200, { status: 'failed', error: 'XS409' }) };
res = await send(raw, { 'x-razorpay-signature': sign(raw), 'x-razorpay-event-id': 'evt_ABC126' });
check('webhook: processing failure returns 500 so Razorpay retries', res.status === 500);
script = { 'rpc/ingest_gateway_event': () => reply(500, { message: 'db down' }) };
res = await send(raw, { 'x-razorpay-signature': sign(raw), 'x-razorpay-event-id': 'evt_ABC127' });
check('webhook: database outage returns 500 (retry)', res.status === 500);
ENV.RAZORPAY_WEBHOOK_SECRET = 'whsec-2'; ENV.RAZORPAY_WEBHOOK_SECRET_OLD = 'whsec-1';
script = { 'rpc/ingest_gateway_event': () => reply(200, { status: 'processed' }) };
res = await send(raw, { 'x-razorpay-signature': sign(raw, 'whsec-1'), 'x-razorpay-event-id': 'evt_ABC128' });
check('webhook: old secret accepted during rotation', res.status === 200);
delete ENV.RAZORPAY_WEBHOOK_SECRET; delete ENV.RAZORPAY_WEBHOOK_SECRET_OLD;
res = await send(raw, { 'x-razorpay-signature': sign(raw) });
check('webhook: no secret configured → 503, never accepts unsigned', res.status === 503);
res = await hook(new Request('https://x.invalid/', { method: 'GET' }));
check('webhook: POST only', res.status === 405);

out(failures ? `${failures} FAILED` : 'ALL BILLING FUNCTION CHECKS PASSED');
process.exit(failures ? 1 : 0);
