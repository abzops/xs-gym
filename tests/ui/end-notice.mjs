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

async function open({ size, large, staff = false, ent, clock, lang }) {
  const [, width, height] = size;
  const ctx = await browser.newContext({ bypassCSP: !!large, viewport: { width, height }, isMobile: width < 1024, hasTouch: width < 1024, deviceScaleFactor: 1 });
  state.staff = staff; state.entitlements = ent;
  if (lang) await ctx.addInitScript((l) => { try { localStorage.setItem('xs-lang', l); } catch { /* ignore */ } }, lang);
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
    // Every visible button: its words sit inside it with room above and below (Malayalam letters
    // must never touch the edge), and never wider than it. Popup buttons stay on one line.
    for (const el of document.querySelectorAll('.btn, .lang-switch button, .end-banner-pay')) {
      if (!visible(el) || !el.textContent.trim()) continue;
      const bx = el.getBoundingClientRect();
      if (bx.bottom < 0 || bx.top > vh) continue;
      const r = document.createRange(); r.selectNodeContents(el);
      const rects = [...r.getClientRects()].filter((x) => x.width > 0 && x.height > 0);
      if (!rects.length) continue;
      const top = Math.min(...rects.map((x) => x.top)), bottom = Math.max(...rects.map((x) => x.bottom));
      const left = Math.min(...rects.map((x) => x.left)), right = Math.max(...rects.map((x) => x.right));
      const name = (el.textContent ?? '').trim().slice(0, 30);
      if (top < bx.top + 2 || bottom > bx.bottom - 2) out.push(`button "${name}": text touches its top or bottom edge`);
      if (left < bx.left - 1 || right > bx.right + 1) out.push(`button "${name}": text wider than the button`);
      if (el.closest('.end-actions, .view-only-actions, .lang-switch')) {
        const lh = parseFloat(getComputedStyle(el).lineHeight) || 24;
        if (bottom - top > lh * 1.5) out.push(`button "${name}": breaks into two lines`);
      }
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
const norm = (t) => t.replace(/\u00a0/g, ' ');
/** The popup's text area must not need scrolling (it did at 130% text on 360 × 740 before). */
async function bodyFits(page, label) {
  const r = await page.getByTestId('end-body').evaluate((el) => [el.scrollHeight, el.clientHeight]);
  assert.ok(r[0] <= r[1] + 1, `${label}: popup text needs scrolling (${r[0]} > ${r[1]})`); checks++;
}
const shot = async (page, name) => { await page.screenshot({ path: `${outDir}/${name}.png` }); shots++; };

for (const size of SIZES) for (const large of [false, true]) {
  const tag = `${size[0]}${large ? '-large' : ''}`;

  // Before the end: banner only, in the one app language (English by default), with Pay for the owner.
  for (const [k, en, ml, n] of [['dec29', 'Your free trial ends in 2 days', 'ഫ്രീ ട്രയൽ 2 ദിവസം കൂടി മാത്രം', '01a'],
    ['dec30', 'Your free trial ends tomorrow', 'ഫ്രീ ട്രയൽ നാളെ തീരും', '01b'], ['dec31', 'Your free trial ends today', 'ഫ്രീ ട്രയൽ ഇന്ന് തീരും', '01c']]) {
    for (const staff of [false, true]) {
      const lang = staff ? 'ml' : undefined;   // owner: nobody chose → English; staff: chose Malayalam
      const { ctx, page, errors } = await open({ size, large, staff, ent: S[k], lang });
      ok(await popup(page).count() === 0, `${tag} ${k}: no popup before the end`);
      const b = norm(await banner(page).innerText());
      ok(staff ? b.includes(ml) && !b.includes(en) : b.includes(en) && !b.includes(ml), `${tag} ${k}: one language only, "${staff ? ml : en}"`);
      ok(await banner(page).getByRole('link', { name: /Pay/ }).count() === (staff ? 0 : 1), `${tag} ${k} ${staff ? 'staff: no Pay' : 'owner: Pay'}`);
      await layout(page, `${tag} ${k} ${staff ? 'staff' : 'owner'}`);
      await shot(page, `${tag}-01-${n}-${k}-banner-${staff ? 'staff' : 'owner'}`);
      ok(errors.length === 0, `${tag} ${k} errors: ${errors}`); await ctx.close();
    }
  }

  // 1 Jan, owner: popup starts in English (nobody chose); Malayalam after the switch; price from the pricing data.
  { const { ctx, page, errors } = await open({ size, large, ent: S.jan1 });
    await popup(page).waitFor();
    let t = norm(await popup(page).innerText());
    ok(t.includes('Your free trial has ended') && t.includes('The app works as usual until 2 Jan, 11:59 pm.')
      && t.includes('Pay before then to keep using it. From ₹499 a month.')
      && t.includes("If you don't pay, you can only view and download. Nothing is deleted."), `${tag} jan1 owner: English first, with price`);
    ok(!t.includes('ഫ്രീ ട്രയൽ'), `${tag} jan1 owner: one language at a time`);
    ok(!/urgent|immediately|warning|lose|penalty|hurry/i.test(t), `${tag} jan1: no fear or pressure words`);
    ok(await page.getByRole('button', { name: 'Pay', exact: true }).count() === 1 && await page.getByRole('button', { name: 'Later' }).count() === 1, `${tag} jan1 owner: Pay and Later`);
    await bodyFits(page, `${tag} jan1 owner en`);
    await layout(page, `${tag} jan1 owner popup en`);
    await shot(page, `${tag}-02-jan1-owner-popup-en`);
    await page.getByRole('button', { name: 'മലയാളം' }).click();
    t = norm(await popup(page).innerText());
    ok(t.includes('ഫ്രീ ട്രയൽ കഴിഞ്ഞു') && t.includes('ജനുവരി 2, രാത്രി 11:59 വരെ ആപ്പ് പഴയതുപോലെ ഉപയോഗിക്കാം.')
      && t.includes('മാസം ₹499 മുതൽ.') && t.includes('ഒന്നും ഡിലീറ്റ് ആകില്ല.'), `${tag} jan1 owner: Malayalam after the switch`);
    ok(!t.includes('The app works'), `${tag} jan1 owner ml: one language`);
    const bml = norm(await banner(page).innerText());
    ok(bml.includes('ട്രയൽ കഴിഞ്ഞു') && !bml.includes('Free trial ended'), `${tag} jan1: the switch changes the banner too (one setting)`);
    await bodyFits(page, `${tag} jan1 owner ml`);
    await layout(page, `${tag}-03-jan1-owner-popup-ml`);
    await shot(page, `${tag}-03-jan1-owner-popup-ml`);
    await page.getByRole('button', { name: 'English' }).click();
    // Pay opens Subscription: no banner, no XS AI button, and a price with its button on the first screen.
    await page.getByRole('button', { name: 'Pay', exact: true }).click();
    await page.waitForURL(/\/billing$/); await page.getByRole('heading', { name: 'Choose a plan' }).waitFor(); await page.waitForTimeout(500);
    ok(await banner(page).count() === 0, `${tag} Subscription: no banner (its own card says it)`);
    const h1 = await page.locator('.billing-head h1').evaluate((el) => [el.scrollWidth, el.clientWidth]);
    ok(h1[0] <= h1[1] + 1, `${tag} Subscription: title not cut (${h1})`);
    ok(await page.locator('.xsai-floating-launcher').count() === 0, `${tag} Subscription: no XS AI button`);
    const card = norm(await page.getByTestId('sub-card').innerText());
    ok(card.includes('Free trial ended') && card.includes('Pay before 2 Jan, 11:59 pm') && !card.includes('Pro'), `${tag} Subscription card: what happened, no plan name`);
    const first = await page.locator('.plan-go').first().boundingBox();
    if (!large) ok(first && first.y + first.height <= size[2], `${tag} Subscription: first plan button on the first screen (${first && Math.round(first.y + first.height)} of ${size[2]})`);
    ok(/Choose Starter · ₹499/.test(await page.locator('.plan-go').first().innerText()), `${tag} plan button says the price`);
    await shot(page, `${tag}-04-subscription-from-popup-en`);
    await page.getByRole('button', { name: 'മലയാളം' }).first().click(); await page.waitForTimeout(200);
    ok(norm(await page.getByTestId('sub-card').innerText()).includes('ഫ്രീ ട്രയൽ കഴിഞ്ഞു'), `${tag} Subscription follows the language`);
    const h1ml = await page.locator('.billing-head h1').evaluate((el) => { const r = el.getBoundingClientRect(), s2 = el.parentElement.querySelector('.lang-switch').getBoundingClientRect();
      return [el.scrollWidth, el.clientWidth, r.right <= s2.left + 1 || r.bottom <= s2.top + 1 || s2.bottom <= r.top + 1]; });
    ok(h1ml[0] <= h1ml[1] + 1 && h1ml[2], `${tag} Subscription ml: title not cut or covered by the switch (QA 11)`);
    await layout(page, `${tag}-04-subscription-from-popup-ml`);
    await shot(page, `${tag}-04-subscription-from-popup-ml`);
    await page.getByRole('button', { name: 'English' }).first().click(); await page.waitForTimeout(200);
    await page.goto(home); await page.locator('.main').waitFor(); await page.waitForTimeout(1200);
    ok(await popup(page).count() === 0 && await banner(page).count() === 1, `${tag} jan1: second opening the same day, banner only`);
    const b = norm(await banner(page).innerText());
    ok(b.includes('Free trial ended. Pay by 2 Jan, 11:59 pm') && !b.includes('ട്രയൽ'), `${tag} jan1 owner: banner words, English only`);
    ok(await banner(page).getByRole('link', { name: /Pay/ }).count() === 1, `${tag} jan1 owner: banner has Pay`);
    await layout(page, `${tag} jan1 owner banner`);
    await shot(page, `${tag}-05-jan1-owner-banner`);
    ok(errors.length === 0, `${tag} jan1 errors: ${errors}`); await ctx.close(); }

  // 1 Jan, staff: "Please tell the owner" and OK, no Pay anywhere.
  { const { ctx, page, errors } = await open({ size, large, staff: true, ent: S.jan1, lang: 'ml' });
    await popup(page).waitFor();
    let t = norm(await popup(page).innerText());
    ok(t.includes('തുടർന്നും ഉപയോഗിക്കാൻ അതിനു മുമ്പ് ഉടമ പണം അടയ്ക്കണം.') && t.includes('ദയവായി ഉടമയോട് പറയൂ.') && !t.includes('₹'), `${tag} jan1 staff ml`);
    await bodyFits(page, `${tag} jan1 staff ml`);
    await layout(page, `${tag}-06-jan1-staff-popup-ml`);
    await shot(page, `${tag}-06-jan1-staff-popup-ml`);
    await page.getByRole('button', { name: 'English' }).click();
    t = norm(await popup(page).innerText());
    ok(t.includes('The owner must pay before then to keep using it.') && t.includes('Please tell the owner.'), `${tag} jan1 staff en`);
    ok(await page.getByRole('button', { name: /^Pay/ }).count() === 0 && await page.getByRole('button', { name: 'OK' }).count() === 1, `${tag} jan1 staff: OK, no Pay`);
    await layout(page, `${tag} jan1 staff popup`);
    await shot(page, `${tag}-07-jan1-staff-popup-en`);
    await page.getByRole('button', { name: 'OK' }).click();
    await popup(page).waitFor({ state: 'detached' });
    const b = norm(await banner(page).innerText());
    ok(b.includes('Please tell the owner') && !b.includes('ഉടമയോട് പറയൂ') && await banner(page).getByRole('link', { name: /Pay/ }).count() === 0, `${tag} jan1 staff: banner without Pay`);
    await layout(page, `${tag} jan1 staff banner`);
    await shot(page, `${tag}-08-jan1-staff-banner`);
    ok(errors.length === 0, `${tag} staff errors: ${errors}`); await ctx.close(); }

  // 2 Jan, 23:58: last day, owner and staff (the longest text: must fit at 130% on a phone).
  for (const staff of [false, true]) {
    const who = staff ? 'staff' : 'owner';
    const { ctx, page, errors } = await open({ size, large, staff, ent: S.jan2, lang: 'ml' });
    await popup(page).waitFor();
    let t = norm(await popup(page).innerText());
    ok(t.includes('പണം അടയ്ക്കാൻ ഇന്നാണ് അവസാന ദിവസം.') && t.includes('ഇന്ന് രാത്രി 11:59 വരെ ആപ്പ് ഉപയോഗിക്കാം.'), `${tag} jan2 ${who} ml`);
    await bodyFits(page, `${tag} jan2 ${who} ml`);
    await layout(page, `${tag}-09-jan2-last-day-popup-${who}-ml`);
    await shot(page, `${tag}-09-jan2-last-day-popup-${who}-ml`);
    await page.getByRole('button', { name: 'English' }).click();
    t = norm(await popup(page).innerText());
    ok(t.includes('Today is the last day to pay. The app works until 11:59 pm tonight.')
      && t.includes(staff ? 'The owner must pay today to keep using it.' : 'Pay today to keep using it.'), `${tag} jan2 ${who} en`);
    await bodyFits(page, `${tag} jan2 ${who} en`);
    await layout(page, `${tag} jan2 ${who} popup`);
    await shot(page, `${tag}-10-jan2-last-day-popup-${who}-en`);
    await page.keyboard.press('Escape');
    await popup(page).waitFor({ state: 'detached' });
    const b = norm(await banner(page).innerText());
    ok(b.includes('Last day to pay: today until 11:59 pm') && !b.includes('പണം'), `${tag} jan2 ${who}: banner in English after the switch`);
    await layout(page, `${tag} jan2 ${who} banner`);
    await shot(page, `${tag}-11-jan2-last-day-banner-${who}`);
    ok(errors.length === 0, `${tag} jan2 errors: ${errors}`); await ctx.close();
  }

  // 3 Jan: view only. No popup; banner with the reason and the next step.
  for (const staff of [false, true]) {
    const who = staff ? 'staff' : 'owner';
    const { ctx, page, errors } = await open({ size, large, staff, ent: S.jan3, lang: staff ? 'ml' : undefined });
    await page.waitForTimeout(800);
    ok(await popup(page).count() === 0, `${tag} jan3 ${who}: no popup`);
    const b = norm(await banner(page).innerText());
    ok(staff ? !b.includes('View only') && b.includes('ഇപ്പോൾ കാണാൻ മാത്രം. പണം അടച്ചിട്ടില്ല. ഉടമയോട് പറയൂ') && await banner(page).getByRole('link').count() === 0
      : b.includes('View only. Pay to add or change again') && !b.includes('ഇപ്പോൾ') && await banner(page).getByRole('link', { name: /Pay/ }).count() === 1, `${tag} jan3 ${who}: banner words`);
    await layout(page, `${tag} jan3 ${who}`);
    await shot(page, `${tag}-12-jan3-view-only-banner-${who}`);
    ok(errors.length === 0, `${tag} jan3 errors: ${errors}`); await ctx.close();
  }

  // View only: write buttons stay but grey; a tap opens "View only for now", never the form (fixes 15, 16).
  for (const staff of [false, true]) {
    const who = staff ? 'staff' : 'owner';
    const { ctx, page, errors } = await open({ size, large, staff, ent: S.jan3, lang: 'ml' });
    ok(await page.evaluate(() => document.body.classList.contains('view-only')), `${tag} view only ${who}: grey write buttons`);
    const sheet = page.getByTestId('view-only-sheet');
    await page.locator('a.q.primary[data-write]').click();
    await sheet.waitFor();
    ok(page.url() === home, `${tag} view only ${who}: Add member did not open the form`);
    let t = norm(await sheet.innerText());
    ok(staff ? t.includes('ജിമ്മിന്റെ പ്ലാൻ കഴിഞ്ഞു. ദയവായി ഉടമയോട് പറയൂ.') : t.includes('നിങ്ങളുടെ വിവരങ്ങളെല്ലാം ഇവിടെത്തന്നെ ഉണ്ട്.'), `${tag} view only ${who}: Malayalam words`);
    ok(await sheet.getByRole('button', { name: staff ? 'ശരി' : 'പണം അടയ്ക്കാം' }).count() === 1, `${tag} view only ${who}: buttons`);
    await page.waitForTimeout(800);   // the sheet finishes sliding up
    await layout(page, `${tag} view only sheet ${who} ml`);
    await shot(page, `${tag}-17-view-only-sheet-${who}-ml`);
    await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' });
    await page.evaluate(() => { localStorage.setItem('xs-lang', 'en'); window.dispatchEvent(new CustomEvent('xs-lang-change')); });
    await page.locator('a.q[data-write]').nth(1).click();          // Expense
    await sheet.waitFor();
    t = norm(await sheet.innerText());
    ok(norm(await page.getByRole('dialog').innerText()).includes('View only for now') && (staff ? t.includes("The gym's plan has ended. Please tell the owner.") : t.includes('Your plan has ended. Pay to add or change anything.')), `${tag} view only ${who}: English words`);
    await layout(page, `${tag} view only sheet ${who}`);
    await page.waitForTimeout(800);   // the sheet finishes sliding up
    await shot(page, `${tag}-18-view-only-sheet-${who}-en`);
    await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(300);
    await page.goto(`${home}/members/new`);
    await sheet.waitFor();
    ok(page.url().endsWith('/members'), `${tag} view only ${who}: /members/new shows the list with the sheet`);
    await page.waitForTimeout(800);   // the sheet finishes sliding up
    await shot(page, `${tag}-19-view-only-add-member-direct-${who}`);
    await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(300);
    await shot(page, `${tag}-20-view-only-members-${who}`);
    await page.goto(`${home}/expenses`); await page.locator('button[data-write]').first().click();
    await sheet.waitFor();
    ok(await page.getByRole('dialog').count() === 1, `${tag} view only ${who}: Add expense opens only the sheet`);
    await page.waitForTimeout(800);   // the sheet finishes sliding up
    await shot(page, `${tag}-21-view-only-expense-${who}`);
    await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(300);
    // QA small point 3: Import, Add enquiry and Add staff open the same sheet, never their forms.
    for (const [path, sel, what] of [['/members', 'a[aria-label="Import"]', 'Import'], ['/enquiries', 'button[aria-label="Add enquiry"]', 'Add enquiry'], ['/settings', 'button:has-text("Add staff")', 'Add staff']]) {
      await page.goto(`${home}${path}`); await page.waitForTimeout(500);
      const btn = page.locator(sel).first();
      if (!(await btn.count())) continue;   // not shown to this role
      await btn.click(); await sheet.waitFor();
      ok(page.url().endsWith(path) && await page.getByRole('dialog').count() === 1, `${tag} view only ${who}: ${what} opens only the sheet`);
      await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(300);
    }
    ok(errors.length === 0, `${tag} view only errors: ${errors}`); await ctx.close();
  }

  // Back from Razorpay (owner): not confirmed, cancelled, paid. Nothing to pay above the message (fix 13).
  for (const [k, check] of [['not-confirmed', { status: 'created' }], ['cancelled', { status: 'expired' }],
    ['paid', { status: 'paid', grants_access: true, paid_until: '2027-01-31T18:29:59Z', invoice: 'XSG/2026-27/0007' }]]) {
    for (const lang of ['ml', 'en']) {
      state.check = check;
      const { ctx, page, errors } = await open({ size, large, ent: S.jan1, lang });
      await page.goto(`${home}/billing?billing=sp9`);
      const box = page.getByTestId('return-state');
      await box.waitFor();
      await page.waitForTimeout(600);
      ok(await popup(page).count() === 0, `${tag} return ${k} ${lang}: no popup over the message (QA 7)`);
      const t = norm(await box.innerText());
      if (k === 'not-confirmed') {
        ok(lang === 'en' ? t.includes('We have not received the payment yet.') && t.includes("don't pay again") : t.includes('പണം ഇതുവരെ കിട്ടിയിട്ടില്ല.'), `${tag} return ${k} ${lang}: words`);
        const b = await box.boundingBox();
        const above = await page.evaluate((y) => [...document.querySelectorAll('main button, main a.btn')]
          .filter((el) => /Pay|Choose|അടയ്ക്ക|എടുക്കാം/.test(el.textContent ?? '') && el.getBoundingClientRect().bottom <= y).length, b.y);
        ok(above === 0, `${tag} return ${k} ${lang}: no Pay button above the message`);
        ok(await box.getByRole('button', { name: lang === 'en' ? /Check again/ : /വീണ്ടും നോക്കൂ/ }).count() === 1, `${tag} return ${k}: Check again`);
      } else if (k === 'cancelled') {
        ok(lang === 'en' ? t.includes('The payment was not completed. Choose a plan below and try again.') : t.includes('പേയ്‌മെന്റ് പൂർത്തിയായില്ല.'), `${tag} return ${k} ${lang}: words`);
      } else {
        await page.getByRole('dialog').waitFor();
        const d = norm(await page.getByRole('dialog').innerText());
        ok(lang === 'en' ? d.includes('Payment received') && d.includes('₹499 paid') && d.includes('Works until 31 January 2027')
          : d.includes('പണം കിട്ടി') && d.includes('2027 ജനുവരി 31 വരെ ഉപയോഗിക്കാം'), `${tag} return ${k} ${lang}: receipt words and the same end date`);
      }
      await layout(page, `${tag} return ${k} ${lang}`);
      await shot(page, `${tag}-22-return-${k}-${lang}`);
      ok(errors.length === 0, `${tag} return ${k} errors: ${errors}`); await ctx.close();
      state.check = null;
    }
  }

  // Pay sheet, both languages: three rows, Pay fixed at the bottom (and on release B the refund text and tick).
  for (const lang of ['ml', 'en']) {
    const { ctx, page, errors } = await open({ size, large, ent: S.jan1, lang });
    await page.evaluate((id) => localStorage.setItem(`xs-end-notice:${id}`, '2027-01-01'), gym.id);
    state.quote = { plan_id: 'starter', plan_name: 'Starter', cycle: 'monthly', months: 1, kind: 'new', provisional: false, list_price_paise: 49900, credit_paise: 0,
      amount_paise: 49900, tax_paise: 0, period_start: TRIAL_END, period_end: '2027-01-31T23:59:59+05:30', gst_status: 'not_registered', prices_include_gst: true, starts_at_payment: false };
    await page.goto(`${home}/billing`); await page.locator('.plan-go').first().click();
    const rows = page.getByTestId('paid-period'); await rows.waitFor(); await page.waitForTimeout(900);
    const r = norm(await rows.innerText());
    ok(lang === 'en' ? r.includes('To pay') && r.includes('₹499') && r.includes('1 January 2027') && r.includes('31 January 2027')
      : r.includes('അടയ്ക്കേണ്ടത്') && r.includes('2027 ജനുവരി 1'), `${tag} pay sheet ${lang}: rows`);
    const pay = await page.locator('.pay-go').boundingBox();
    ok(pay && pay.y + pay.height <= size[2] + 1, `${tag} pay sheet ${lang}: Pay button on screen`);
    await layout(page, `${tag} pay sheet ${lang}`);
    await shot(page, `${tag}-24-pay-sheet-${lang}`);
    const agree = page.locator('.agree');
    if (await agree.count()) {
      await agree.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
      await shot(page, `${tag}-25-pay-sheet-tick-${lang}`);
    }
    state.quote = null;
    ok(errors.length === 0, `${tag} pay sheet errors: ${errors}`); await ctx.close();
  }

  // A paid plan that ended: its own price.
  { const { ctx, page, errors } = await open({ size, large, ent: S.plan1 });
    await popup(page).waitFor();
    const t = norm(await popup(page).innerText());
    ok(t.includes('Your plan has ended') && t.includes('Your Growth plan is ₹999 a month.'), `${tag} paid plan: popup words and its own price`);
    await bodyFits(page, `${tag} paid plan`);
    await layout(page, `${tag} paid plan popup`);
    await shot(page, `${tag}-13-paid-plan-ended-popup-en`);
    // QA 12: the Malayalam popup for an ended paid plan, large text: the last line is not hidden behind the buttons.
    await page.getByRole('button', { name: 'മലയാളം' }).click();
    await bodyFits(page, `${tag} paid plan ml`);
    const hid = await page.evaluate(() => { const ps = [...document.querySelectorAll('[data-testid="end-body"] p')], last = ps[ps.length - 1].getBoundingClientRect(),
      acts = document.querySelector('.end-actions').getBoundingClientRect(); return last.bottom <= acts.top + 1; });
    ok(hid, `${tag} paid plan ml: last line above the buttons (QA 12)`);
    await layout(page, `${tag} paid plan popup ml`);
    await shot(page, `${tag}-13b-paid-plan-ended-popup-ml`);
    ok(errors.length === 0, `${tag} plan errors: ${errors}`); await ctx.close(); }

  for (const [name, ent, n] of [['paid', S.paid, '14-after-payment'], ['other gym', S.other, '15-other-gym'], ['complimentary', S.pilot, '16-complimentary']]) {
    const { ctx, page, errors } = await open({ size, large, ent });
    await page.waitForTimeout(800);
    ok(await popup(page).count() === 0 && await banner(page).count() === 0, `${tag} ${name}: nothing shows`);
    await shot(page, `${tag}-${n}`);
    ok(errors.length === 0, `${tag} ${name} errors: ${errors}`); await ctx.close();
  }
}

// QA 8: paid early for a smaller plan: the Subscription page names it, with its start date; every plan says its price.
{ const ent = { ...S.paid, upcoming: { plan_id: 'starter', plan_name: 'Starter', cycle: 'monthly', starts_at: '2027-03-01T00:00:00+05:30' } };
  const { ctx, page, errors } = await open({ size: ALL_SIZES[0], large: true, ent });
  await page.goto(`${home}/billing`); await page.getByTestId('upcoming').waitFor();
  ok(norm(await page.getByTestId('upcoming').innerText()).includes('Next: Starter · monthly, from 1 March 2027'), 'QA 8: upcoming Starter named on the Subscription page');
  const labels = await page.locator('.plan-go').allInnerTexts();
  ok(labels.every((l) => /₹/.test(l)) && !labels.some((l) => /period end|Switch/.test(l)), `QA 8, 9, small 2: every plan button has its price, none "switch at period end": ${labels.join(' | ')}`);
  await layout(page, 'phone-large upcoming');
  await shot(page, 'phone-large-26-upcoming-plan');
  ok(errors.length === 0, `upcoming errors: ${errors}`); await ctx.close(); }

// ---- behaviour checks (phone size) -------------------------------------------------------
const phone = ALL_SIZES[0];
if (process.env.BEHAVIOUR !== '0') {

// Back closes the popup and stays on the page; Pay opens Subscription.
{ const { ctx, page } = await open({ size: phone, large: false, ent: S.jan1, lang: 'en' });
  await popup(page).waitFor();
  const url = page.url();
  await page.goBack();
  await popup(page).waitFor({ state: 'detached' });
  ok(page.url() === url, 'Back closes the popup and stays on the same screen');
  await page.evaluate((id) => localStorage.removeItem(`xs-end-notice:${id}`), gym.id);
  await page.reload(); await popup(page).waitFor();
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await page.waitForURL(/\/billing$/);
  ok(await popup(page).count() === 0, 'Pay opens Subscription');
  state.quote = { plan_id: 'starter', plan_name: 'Starter', cycle: 'monthly', months: 1, kind: 'new', provisional: false, list_price_paise: 49900, credit_paise: 0,
    amount_paise: 49900, tax_paise: 0, period_start: TRIAL_END, period_end: '2027-01-31T23:59:59+05:30', gst_status: 'not_registered', prices_include_gst: true };
  await page.getByRole('button', { name: /Choose Starter/ }).click();
  const period = await page.getByTestId('paid-period').innerText();
  ok(norm(period).includes('1 January 2027') && norm(period).includes('31 January 2027') && !/12:00|11:59/.test(period), `pay page shows the server's dates, no clock at midnight: ${period}`);
  await page.waitForTimeout(900);
  await shot(page, 'phone-13-pay-sheet-dates');
  await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' }); await page.waitForTimeout(300);
  state.quote = { ...state.quote, starts_at_payment: true, period_start: '2027-01-05T10:00:00+05:30', period_end: '2027-02-05T10:00:00+05:30' };
  await page.getByRole('button', { name: /Choose Growth/ }).click();
  { const p = norm(await page.getByTestId('paid-period').innerText());
    ok(p.includes('Today, when you pay') && p.includes('5 February 2027'), `pay page: starts when you pay, with the real end date: ${p}`); }
  await page.waitForTimeout(900);
  await shot(page, 'phone-14-pay-sheet-starts-when-you-pay');
  await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' }); await page.waitForTimeout(300);
  // QA 10: paid after view-only (2 used days taken off) and with extra days: the real end date, never "1 month after you pay".
  { const start = new Date(Date.now() - 2 * 86400_000), end = new Date(start.getTime() + 71 * 86400_000);
    state.quote = { ...state.quote, starts_at_payment: true, period_start: start.toISOString(), period_end: end.toISOString(), carry_paise: 99800, bonus_days: 40 };
    await page.reload(); await page.locator('.plan-go').first().waitFor();   // a fresh quote, not the one kept from before
    await page.getByRole('button', { name: /Choose Growth/ }).click();
    const p = norm(await page.getByTestId('paid-period').innerText());
    const want = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }).format(end);
    ok(p.includes(want) && !/after you pay/.test(p), `QA 10: real end date ${want} shown: ${p}`);
    ok(norm(await page.getByTestId('used-days').innerText()).includes('2 extra days you already used'), 'QA 10: says why it starts 2 days back');
    await page.waitForTimeout(900);
    await shot(page, 'phone-14b-pay-sheet-view-only-real-end');
    await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' }); await page.waitForTimeout(300); }
  // QA 13: credit line in Malayalam: no English, and the minus sign stays with its amount.
  await page.evaluate(() => { localStorage.setItem('xs-lang', 'ml'); window.dispatchEvent(new CustomEvent('xs-lang-change')); });
  await page.waitForTimeout(200);
  state.quote = { ...state.quote, starts_at_payment: true, kind: 'upgrade', list_price_paise: 199900, credit_paise: 48338, amount_paise: 151562,
    period_start: new Date().toISOString(), period_end: new Date(Date.now() + 31 * 86400_000).toISOString(), carry_paise: 0, bonus_days: 0 };
  await page.reload(); await page.locator('.plan-go').first().waitFor();
  await page.getByRole('button', { name: 'മലയാളം' }).first().click(); await page.waitForTimeout(200);   // the page's switch: the one setting
  await page.locator('.plan-go').last().click();
  await page.getByTestId('credit-amt').waitFor();
  { const c = await page.getByTestId('credit-amt').evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el);
      return [el.textContent, new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size]; });
    ok(c[0].startsWith('−₹483.38') && c[1] === 1, `QA 13: minus sign on the same line as ₹483.38 (${c})`);
    const sheetText = norm(await page.locator('.pay-sheet').innerText());
    ok(!/Credit for unused|GST\b/.test(sheetText), `QA 13: no English in the Malayalam credit line: ${sheetText}`); }
  await page.waitForTimeout(900);
  await layout(page, 'phone QA 13 credit ml');
  await shot(page, 'phone-14c-pay-sheet-credit-ml');
  await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' }); await page.waitForTimeout(300);
  await page.evaluate(() => { localStorage.setItem('xs-lang', 'en'); window.dispatchEvent(new CustomEvent('xs-lang-change')); });
  state.quote = null;
  // The sheet springs closed, then removes its history entry; wait for both before pressing Back.
  await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' }); await page.waitForTimeout(300);
  await page.goBack(); await page.waitForTimeout(400);
  ok(await popup(page).count() === 0 && !page.url().endsWith('/billing'), `Back from Subscription does not bring the popup back: ${page.url()} popup=${await popup(page).count()} sheet=${await page.locator('.sheet').count()}`);
  await ctx.close(); }

// Popup and sheets one after the other: phone Back always closes the top one and stays on the screen.
{ const { ctx, page } = await open({ size: phone, large: false, ent: S.jan1, lang: 'en' });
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
  const { ctx, page } = await open({ size: phone, large: false, ent: S.dec31, lang: 'en' });
  const url = page.url();
  await page.locator('.tabbar button', { hasText: 'More' }).click();
  await page.locator('.sheet').waitFor();
  state.entitlements = S.jan1;                     // the trial ends while the sheet is open
  await page.waitForTimeout(31_000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText(/Pay by 2.Jan, 11:59.pm/).waitFor({ timeout: 10_000 });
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

// A save the server refuses because the plan ended opens the same sheet (fix 16).
{ const { ctx, page } = await open({ size: phone, large: false, ent: S.other, lang: 'en' });
  state.refuse = { create_member: "XS402: This gym's subscription has ended. Data is read-only; renew to continue." };
  await page.goto(`${home}/members/new`);
  await page.locator('main input').first().fill('Refused Member');
  await page.locator('main input[type="tel"]').first().fill('9000011111');
  await page.getByRole('button', { name: 'Add member' }).last().click();
  await page.getByTestId('view-only-sheet').waitFor({ timeout: 5000 });
  ok(norm(await page.getByRole('dialog').last().innerText()).includes('View only for now'), 'server refused a save: "View only for now" sheet');
  await page.waitForTimeout(800);
  await shot(page, 'phone-23-save-refused-sheet');
  state.refuse = null;
  await ctx.close(); }

// A wrong phone clock (months behind, or days ahead) changes nothing: dates and "today" come from the server.
for (const clock of ['2026-06-01T09:00:00+05:30', '2027-01-09T09:00:00+05:30']) {
  const { ctx, page } = await open({ size: phone, large: false, ent: S.jan1, clock, lang: 'en' });
  await popup(page).waitFor();
  ok(norm(await popup(page).innerText()).includes('until 2 Jan, 11:59 pm'), `phone clock ${clock}: server pay-by date shown`);
  await page.getByRole('button', { name: 'Later' }).click();
  ok(norm(await banner(page).innerText()).includes('Pay by 2 Jan, 11:59 pm'), `phone clock ${clock}: banner from server`);
  await page.clock.setSystemTime(new Date('2027-02-01T09:00:00+05:30'));   // phone moves to another day; server still says 1 Jan
  await page.reload(); await page.locator('.main').waitFor(); await page.waitForTimeout(1500);
  ok(await popup(page).count() === 0, `phone clock ${clock}: same server day, no second popup`);
  await ctx.close();
}

// Never over a half-filled form: the trial ends while someone is adding a member.
{ const { ctx, page } = await open({ size: phone, large: false, ent: S.dec31, lang: 'en' });
  await page.goto(`${home}/members/new`);
  const name = page.locator('main input').first();
  await name.waitFor();
  await name.fill('Half Filled Member');
  await name.blur();
  state.entitlements = S.jan1;                     // server moves past the trial end
  await page.waitForTimeout(31_000);               // data is fresh for 30 s, then refreshes on focus
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await page.getByText(/Pay by 2.Jan, 11:59.pm/).waitFor({ timeout: 10_000 });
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
