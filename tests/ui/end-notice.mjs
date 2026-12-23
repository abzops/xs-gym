// Plan-end banner and popup (same rule for every gym) in a real browser against the production
// build, with the Supabase API mocked (made-up data; no request leaves the machine).
// Owner and staff; 29, 30 and 31 Dec 23:58 (before the end), 1 Jan, 2 Jan 23:58, 3 Jan, a paid plan,
// after payment, second opening the same day, a wrong phone clock, a half-filled form, another
// gym and a complimentary gym. Every state is checked
// and photographed at 360x740, 820x1180 and 1366x800, normal and large text.
//   node tests/ui/trial-notice.mjs <playwright-module-path> <base-url> <out-dir>
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ENTITLEMENTS, gym, mockApi, state } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const home = `${baseUrl}g/${gym.slug}`;

const TRIAL_END = '2026-12-31T23:59:59+05:30';
const LAST = '2027-01-02T23:59:59+05:30';   // end + 2 extra days, as the server sends it
const notice = (stage, over = {}) => ({ kind: 'trial', stage, ends_at: TRIAL_END, days_left: null, pay_by: LAST, extra_days: 2, ...over });
const trial = (over) => ({ ...ENTITLEMENTS.trial, trial_started_at: '2026-12-17T23:59:59+05:30', trial_ends_at: TRIAL_END, extra_days: 2, ...over });
const S = {
  dec29: trial({ end_notice: notice('ending', { days_left: 2 }), server_now: '2026-12-29T10:00:00+05:30', today_ist: '2026-12-29' }),
  dec30: trial({ end_notice: notice('ending', { days_left: 1 }), server_now: '2026-12-30T10:00:00+05:30', today_ist: '2026-12-30' }),
  dec31: trial({ end_notice: notice('ending', { days_left: 0 }), server_now: '2026-12-31T23:58:00+05:30', today_ist: '2026-12-31' }),
  jan1: trial({ end_notice: notice('pay_by'), server_now: '2027-01-01T10:00:00+05:30', today_ist: '2027-01-01' }),
  jan2: trial({ end_notice: notice('last_day'), server_now: '2027-01-02T23:58:00+05:30', today_ist: '2027-01-02' }),
  jan3: { ...ENTITLEMENTS.expired, trial_ends_at: TRIAL_END, extra_days: 2, end_notice: notice('view_only'), server_now: '2027-01-03T09:00:00+05:30', today_ist: '2027-01-03' },
  plan1: { ...ENTITLEMENTS.pastdue, current_period_end: TRIAL_END, grace_ends_at: LAST, extra_days: 2,
    end_notice: notice('pay_by', { kind: 'plan' }), server_now: '2027-01-01T10:00:00+05:30', today_ist: '2027-01-01' },
  paid: { ...ENTITLEMENTS.starter, trial_ends_at: TRIAL_END, end_notice: null, current_period_start: TRIAL_END,
    current_period_end: '2027-01-31T23:59:59+05:30', server_now: '2027-01-01T10:05:00+05:30', today_ist: '2027-01-01' },
  other: { ...ENTITLEMENTS.growth, end_notice: null, current_period_end: '2027-03-01T00:00:00+05:30', server_now: '2027-01-01T10:00:00+05:30', today_ist: '2027-01-01' },
  pilot: { ...ENTITLEMENTS.pilot, end_notice: null, server_now: '2027-01-01T10:00:00+05:30', today_ist: '2027-01-01' },
};

const ALL_SIZES = [['phone', 360, 740], ['tablet', 820, 1180], ['laptop', 1366, 800]];
// ONLY=phone|tablet|laptop runs one size (CI runs all three); BEHAVIOUR=0 skips the phone behaviour checks.
const SIZES = process.env.ONLY ? ALL_SIZES.filter((x) => x[0] === process.env.ONLY) : ALL_SIZES;
let shots = 0;
let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

async function open({ size, large, staff = false, ent, clock }) {
  const [, width, height] = size;
  const ctx = await browser.newContext({ bypassCSP: !!large, viewport: { width, height }, isMobile: width < 1024, hasTouch: width < 1024, deviceScaleFactor: 1 });
  state.staff = staff; state.entitlements = ent;
  await mockApi(ctx);
  const page = await ctx.newPage();
  // Large text: the phone's font size at 130% (every size in the app is in rem).
  if (large) page.on('domcontentloaded', () => { page.addStyleTag({ content: 'html { font-size: 130% !important; }' }).catch(() => {}); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (clock) await page.clock.install({ time: new Date(clock) });
  await page.goto(home);
  await page.locator('.main').waitFor();
  if (large) await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
  await page.waitForTimeout(600);
  if (large) ok(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize) === '20.8px', 'large text applied');
  return { ctx, page, errors };
}

const popup = (page) => page.locator('.end-dialog');
const banner = (page) => page.getByTestId('end-banner');

/** Every visible element of the popup and banner fits the screen; nothing covers the tab bar, XS AI or a save button. */
async function layout(page, label) {
  const r = await page.evaluate(() => {
    const out = [];
    const vw = innerWidth, vh = innerHeight;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${vw})`);
    const visible = (el) => { const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
    for (const el of document.querySelectorAll('.end-dialog, .end-dialog *, .end-banner, .end-banner *')) {
      if (!visible(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.left < -1 || b.right > vw + 1) out.push(`${el.className || el.tagName} outside the screen sideways`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'auto') out.push(`${el.className || el.tagName} text cut off`);
    }
    for (const b of document.querySelectorAll('.end-actions .btn')) {
      const x = b.getBoundingClientRect();
      if (x.top < 0 || x.bottom > vh + 1) out.push(`popup button "${b.textContent}" is off screen`);
    }
    const ban = document.querySelector('.end-banner');
    if (ban && !document.querySelector('.end-dialog')) {
      const a = ban.getBoundingClientRect();
      const hit = (b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      for (const sel of ['.tabbar', '.xsai-floating-launcher', 'button[type="submit"]', '.page-head .btn', '.topbar']) {
        for (const el of document.querySelectorAll(sel)) if (visible(el) && hit(el.getBoundingClientRect())) out.push(`banner covers ${sel}`);
      }
    }
    return out;
  });
  assert.deepEqual(r, [], `${label}: ${r.join('; ')}`);
  checks++;
}
const shot = async (page, name) => { await page.screenshot({ path: `${outDir}/${name}.png` }); shots++; };

for (const size of SIZES) for (const large of [false, true]) {
  const tag = `${size[0]}${large ? '-large' : ''}`;

  // Before the end: banner only, with Pay for the owner.
  for (const [k, text, n] of [['dec29', 'Your free trial ends in 2 days', '01a'], ['dec30', 'Your free trial ends tomorrow', '01b'], ['dec31', 'Your free trial ends today', '01c']]) {
    for (const staff of [false, true]) {
      const { ctx, page, errors } = await open({ size, large, staff, ent: S[k] });
      ok(await popup(page).count() === 0, `${tag} ${k}: no popup before the end`);
      ok((await banner(page).innerText()).includes(text), `${tag} ${k}: "${text}"`);
      ok(await banner(page).getByRole('link', { name: /Pay/ }).count() === (staff ? 0 : 1), `${tag} ${k} ${staff ? 'staff: no Pay' : 'owner: Pay'}`);
      await layout(page, `${tag} ${k} ${staff ? 'staff' : 'owner'}`);
      await shot(page, `${tag}-${n}-${k}-ending-${staff ? 'staff' : 'owner'}`);
      ok(errors.length === 0, `${tag} ${k} errors: ${errors}`); await ctx.close();
    }
  }

  // 1 Jan, owner: popup, Later, banner with Pay; second opening the same day shows no popup.
  { const { ctx, page, errors } = await open({ size, large, ent: S.jan1 });
    await popup(page).waitFor();
    const t = await popup(page).innerText();
    ok(t.includes('Your free trial has ended') && t.includes('Pay by 2 Jan, 11:59 pm to keep adding members and payments.')
      && t.includes('After that you can only view and download. Nothing is deleted.'), `${tag} jan1 owner: English text`);
    ok(t.includes('നിങ്ങളുടെ സൗജന്യ ട്രയൽ കഴിഞ്ഞു') && t.includes('ജനുവരി 2, രാത്രി 11:59'), `${tag} jan1 owner: Malayalam text`);
    ok(!/urgent|immediately|warning|lose|penalty|hurry/i.test(t), `${tag} jan1: no fear or pressure words`);
    ok(await page.getByRole('button', { name: /^Pay/ }).count() === 1 && await page.getByRole('button', { name: /^Later/ }).count() === 1, `${tag} jan1 owner: Pay and Later`);
    ok(!t.includes('Please tell the owner'), `${tag} jan1 owner: no staff line`);
    await layout(page, `${tag} jan1 owner popup`);
    await shot(page, `${tag}-02-jan1-owner-popup`);
    await page.getByRole('button', { name: /^Later/ }).click();
    await popup(page).waitFor({ state: 'detached' });
    ok((await banner(page).innerText()).includes('Pay by 2 Jan, 11:59 pm'), `${tag} jan1 owner: banner text`);
    ok(await banner(page).getByRole('link', { name: /Pay/ }).count() === 1, `${tag} jan1 owner: banner has Pay`);
    await layout(page, `${tag} jan1 owner banner`);
    await shot(page, `${tag}-03-jan1-owner-banner`);
    await page.reload(); await page.locator('.main').waitFor(); await page.waitForTimeout(1500);
    ok(await popup(page).count() === 0 && await banner(page).count() === 1, `${tag} jan1: second opening the same day, banner only`);
    await page.goto(`${home}/members`); await page.waitForTimeout(400);
    ok(await banner(page).count() === 1, `${tag} jan1: banner stays on other screens`);
    await layout(page, `${tag} jan1 members banner`);
    await shot(page, `${tag}-04-jan1-banner-members`);
    ok(errors.length === 0, `${tag} jan1 errors: ${errors}`); await ctx.close(); }

  // 1 Jan, staff: "Please tell the owner" and OK, no Pay anywhere.
  { const { ctx, page, errors } = await open({ size, large, staff: true, ent: S.jan1 });
    await popup(page).waitFor();
    const t = await popup(page).innerText();
    ok(t.includes('Please tell the owner.') && t.includes('ദയവായി ഉടമയെ അറിയിക്കുക.'), `${tag} jan1 staff: tell the owner`);
    ok(await page.getByRole('button', { name: /^Pay/ }).count() === 0 && await page.getByRole('button', { name: /^OK/ }).count() === 1, `${tag} jan1 staff: OK, no Pay`);
    await layout(page, `${tag} jan1 staff popup`);
    await shot(page, `${tag}-05-jan1-staff-popup`);
    await page.getByRole('button', { name: /^OK/ }).click();
    await popup(page).waitFor({ state: 'detached' });
    ok(await banner(page).getByRole('link', { name: /Pay/ }).count() === 0, `${tag} jan1 staff: banner without Pay`);
    await layout(page, `${tag} jan1 staff banner`);
    await shot(page, `${tag}-06-jan1-staff-banner`);
    ok(errors.length === 0, `${tag} staff errors: ${errors}`); await ctx.close(); }

  // 2 Jan, 23:58: last day.
  { const { ctx, page, errors } = await open({ size, large, ent: S.jan2 });
    await popup(page).waitFor();
    const t = await popup(page).innerText();
    ok(t.includes('Today is the last day to pay.') && t.includes('പണം അടയ്ക്കാൻ ഇന്ന് അവസാന ദിവസമാണ്.'), `${tag} jan2: last day line`);
    await layout(page, `${tag} jan2 popup`);
    await shot(page, `${tag}-07-jan2-last-day-popup`);
    await page.keyboard.press('Escape');
    await popup(page).waitFor({ state: 'detached' });
    ok((await banner(page).innerText()).includes('Last day to pay'), `${tag} jan2: banner says last day`);
    await layout(page, `${tag} jan2 banner`);
    await shot(page, `${tag}-08-jan2-last-day-banner`);
    ok(errors.length === 0, `${tag} jan2 errors: ${errors}`); await ctx.close(); }

  // 3 Jan: view only. No popup; banner "View only" with Pay (owner) or "Please tell the owner" (staff).
  for (const staff of [false, true]) {
    const who = staff ? 'staff' : 'owner';
    const { ctx, page, errors } = await open({ size, large, staff, ent: S.jan3 });
    await page.waitForTimeout(800);
    ok(await popup(page).count() === 0, `${tag} jan3 ${who}: no popup`);
    const b = await banner(page).innerText();
    ok(b.includes('View only'), `${tag} jan3 ${who}: View only`);
    ok(staff ? b.includes('Please tell the owner') && await banner(page).getByRole('link').count() === 0
      : await banner(page).getByRole('link', { name: /Pay/ }).count() === 1, `${tag} jan3 ${who}: right action`);
    await layout(page, `${tag} jan3 ${who}`);
    await shot(page, `${tag}-09-jan3-view-only-${who}`);
    ok(errors.length === 0, `${tag} jan3 errors: ${errors}`); await ctx.close();
  }

  // A paid plan that ended; after payment, another gym and a complimentary gym: nothing shows.
  { const { ctx, page, errors } = await open({ size, large, ent: S.plan1 });
    await popup(page).waitFor();
    const t = await popup(page).innerText();
    ok(t.includes('Your plan has ended') && t.includes('നിങ്ങളുടെ പ്ലാൻ കഴിഞ്ഞു') && t.includes('Pay by 2 Jan, 11:59 pm'), `${tag} paid plan: popup words`);
    await layout(page, `${tag} paid plan popup`);
    await shot(page, `${tag}-09b-paid-plan-ended-popup`);
    ok(errors.length === 0, `${tag} plan errors: ${errors}`); await ctx.close(); }

  for (const [name, ent, n] of [['paid', S.paid, '10-after-payment'], ['other gym', S.other, '11-other-gym'], ['complimentary', S.pilot, '11b-complimentary']]) {
    const { ctx, page, errors } = await open({ size, large, ent });
    await page.waitForTimeout(800);
    ok(await popup(page).count() === 0 && await banner(page).count() === 0, `${tag} ${name}: nothing shows`);
    await shot(page, `${tag}-${n}`);
    ok(errors.length === 0, `${tag} ${name} errors: ${errors}`); await ctx.close();
  }
}

// ---- behaviour checks (phone size) -------------------------------------------------------
const phone = ALL_SIZES[0];
if (process.env.BEHAVIOUR !== '0') {

// Back closes the popup and stays on the page; Pay opens Subscription.
{ const { ctx, page } = await open({ size: phone, large: false, ent: S.jan1 });
  await popup(page).waitFor();
  const url = page.url();
  await page.goBack();
  await popup(page).waitFor({ state: 'detached' });
  ok(page.url() === url, 'Back closes the popup and stays on the same screen');
  await page.evaluate((id) => localStorage.removeItem(`xs-end-notice:${id}`), gym.id);
  await page.reload(); await popup(page).waitFor();
  await page.getByRole('button', { name: /^Pay/ }).click();
  await page.waitForURL(/\/billing$/);
  ok(await popup(page).count() === 0, 'Pay opens Subscription');
  state.quote = { plan_id: 'starter', plan_name: 'Starter', cycle: 'monthly', months: 1, kind: 'new', provisional: false, list_price_paise: 49900, credit_paise: 0,
    amount_paise: 49900, tax_paise: 0, period_start: TRIAL_END, period_end: '2027-01-31T23:59:59+05:30', gst_status: 'not_registered', prices_include_gst: true };
  await page.getByRole('button', { name: 'Choose Starter' }).click();
  const period = await page.getByTestId('paid-period').innerText();
  ok(period.includes('1 Jan 2027, 12:00 am') && period.includes('31 Jan 2027, 11:59 pm'), `pay page shows the server's exact dates: ${period}`);
  await page.waitForTimeout(900);
  await shot(page, 'phone-13-pay-sheet-dates');
  await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' }); await page.waitForTimeout(300);
  state.quote = { ...state.quote, starts_at_payment: true, period_start: '2027-01-05T10:00:00+05:30', period_end: '2027-02-05T10:00:00+05:30' };
  await page.getByRole('button', { name: 'Choose Growth' }).click();
  ok((await page.getByTestId('paid-period').innerText()).includes('starts when you pay'), 'pay page: "starts when you pay" when the period starts at payment');
  await page.waitForTimeout(900);
  await shot(page, 'phone-14-pay-sheet-starts-when-you-pay');
  state.quote = null;
  // The sheet springs closed, then removes its history entry; wait for both before pressing Back.
  await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' }); await page.waitForTimeout(300);
  await page.goBack(); await page.waitForTimeout(400);
  ok(await popup(page).count() === 0 && !page.url().endsWith('/billing'), `Back from Subscription does not bring the popup back: ${page.url()} popup=${await popup(page).count()} sheet=${await page.locator('.sheet').count()}`);
  await ctx.close(); }

// Popup and sheets one after the other: phone Back always closes the top one and stays on the screen.
{ const { ctx, page } = await open({ size: phone, large: false, ent: S.jan1 });
  await popup(page).waitFor();
  const url = page.url();
  await page.goBack(); await popup(page).waitFor({ state: 'detached' });
  await page.locator('.tabbar button', { hasText: 'More' }).click();
  await page.locator('.sheet').waitFor();
  await page.goBack(); await page.locator('.sheet').waitFor({ state: 'detached' });
  ok(page.url() === url && await popup(page).count() === 0, 'popup, then a sheet: Back closes each, same screen');
  await shot(page, 'phone-15-after-popup-then-sheet');
  await ctx.close(); }
for (const how of ['Back', 'X']) {
  const { ctx, page } = await open({ size: phone, large: false, ent: S.dec31 });
  const url = page.url();
  await page.locator('.tabbar button', { hasText: 'More' }).click();
  await page.locator('.sheet').waitFor();
  state.entitlements = S.jan1;                     // the trial ends while the sheet is open
  await page.waitForTimeout(31_000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('Pay by 2 Jan, 11:59 pm').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  ok(await popup(page).count() === 0, `sheet open: popup waits (${how})`);
  if (how === 'Back') await page.goBack(); else await page.locator('.sheet [data-close]').click();
  await page.locator('.sheet').waitFor({ state: 'detached' });
  await popup(page).waitFor({ timeout: 5000 });
  await page.waitForTimeout(1500);
  ok(await popup(page).count() === 1, `sheet closed with ${how}: popup opens and stays`);
  await shot(page, `phone-16-sheet-then-popup-${how}`);
  await page.goBack(); await popup(page).waitFor({ state: 'detached' });
  ok(page.url() === url, `sheet then popup (${how}): Back closes the popup, same screen`);
  await ctx.close();
}

// A wrong phone clock (months behind, or days ahead) changes nothing: dates and "today" come from the server.
for (const clock of ['2026-06-01T09:00:00+05:30', '2027-01-09T09:00:00+05:30']) {
  const { ctx, page } = await open({ size: phone, large: false, ent: S.jan1, clock });
  await popup(page).waitFor();
  ok((await popup(page).innerText()).includes('Pay by 2 Jan, 11:59 pm'), `phone clock ${clock}: server pay-by date shown`);
  await page.getByRole('button', { name: /^Later/ }).click();
  ok((await banner(page).innerText()).includes('Pay by 2 Jan, 11:59 pm'), `phone clock ${clock}: banner from server`);
  await page.clock.setSystemTime(new Date('2027-02-01T09:00:00+05:30'));   // phone moves to another day; server still says 1 Jan
  await page.reload(); await page.locator('.main').waitFor(); await page.waitForTimeout(1500);
  ok(await popup(page).count() === 0, `phone clock ${clock}: same server day, no second popup`);
  await ctx.close();
}

// Never over a half-filled form: the trial ends while someone is adding a member.
{ const { ctx, page } = await open({ size: phone, large: false, ent: S.dec31 });
  await page.goto(`${home}/members/new`);
  const name = page.locator('main input').first();
  await name.waitFor();
  await name.fill('Half Filled Member');
  await name.blur();
  state.entitlements = S.jan1;                     // server moves past the trial end
  await page.waitForTimeout(31_000);               // data is fresh for 30 s, then refreshes on focus
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('Pay by 2 Jan, 11:59 pm').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(2500);
  ok(await popup(page).count() === 0, 'popup waits while a form is half-filled');
  await shot(page, 'phone-12-half-filled-form-no-popup');
  await page.locator('.tabbar a').first().click();     // leaves the form
  await popup(page).waitFor({ timeout: 5000 });
  ok(true, 'popup shows once the form is left');
  await ctx.close(); }

}
await browser.close();
console.log(`END NOTICE UI OK: ${checks} checks, ${shots} screenshots`);
