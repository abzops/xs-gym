// Starter only (1 Jan 2027): Growth and Pro stay visible but grey, with "Not available now" and nothing to
// press or reach by keyboard; Starter is recommended and has the main button. Bigger gyms get one line with
// the contact setting instead of a pay button; the trial line says what Starter doesn't have; pages without
// the feature say it can't be bought now. Phone, tablet and laptop at 100, 130 and 150% text, both languages
// where the page has both. Made-up data only.
//   node tests/ui/starter-only.mjs <playwright-module-path> <base-url> <out-dir>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ENTITLEMENTS, gym, mockApi, state } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);
const home = `${baseUrl}g/${gym.slug}`;
const SIZES = [['phone', 360, 740], ['tablet', 820, 1180], ['laptop', 1366, 800]];
const TEXT = [100, 130, 150];
const CONTACT = 'write-to-us@example.com';
state.starterOnly = true;

const browser = await chromium.launch();
let checks = 0, fails = 0, shots = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log('FAIL ' + m); } };

async function open(ent, { lang = 'en', w = 360, h = 740, text = 100, signedOut = false } = {}) {
  state.entitlements = ent;
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addInitScript((l) => { try { localStorage.setItem('xs-lang', l); } catch { /* blocked */ } }, lang);
  await mockApi(ctx);
  if (signedOut) await ctx.addInitScript(() => { for (const k of Object.keys(localStorage)) if (k.endsWith('-auth-token')) localStorage.removeItem(k); });
  if (text !== 100) await ctx.addInitScript((t) => document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = `html{font-size:${t}%!important}`; document.head.append(s); }), text);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}

/** The plan cards as the person sees them. */
const cards = (page) => page.evaluate(() => [...document.querySelectorAll('.plan-card')].map((c) => ({
  name: c.querySelector('h3')?.textContent, grey: c.classList.contains('unavailable'), featured: c.classList.contains('featured'),
  na: c.querySelector('.plan-na')?.textContent ?? null, recommended: !!c.querySelector('.plan-top .badge'),
  // anything in the card that can be pressed or reached by Tab
  focusable: c.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])').length,
  primary: !!c.querySelector('.btn.primary'),
})));
/** Text that runs out of its box or off the screen, inside the plan cards and the lines around them. */
const cut = (page) => page.evaluate(() => {
  const out = [], vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.push(`page ${document.documentElement.scrollWidth - vw}px too wide`);
  for (const el of document.querySelectorAll('.plan-card *, .plan-fit, [data-testid="trial-only"], [data-testid="not-available"], .pr-faq dd')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    if (r.right > vw + 1) out.push(`off screen: "${el.textContent.trim().slice(0, 30)}"`);
    if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== 'visible') out.push(`cut: "${el.textContent.trim().slice(0, 30)}"`);
  }
  return out;
});
const shot = async (page, name) => { await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true }); shots++; };
const NA = { en: 'Not available now', ml: 'ഇപ്പോൾ ലഭ്യമല്ല' };

// 1. Cards on the pricing page (English only) and the Subscription page (both languages), every size and text size.
for (const [size, w, h] of SIZES) for (const text of TEXT) {
  const tag = `${size} ${text}%`;
  { const { ctx, page, errors } = await open(ENTITLEMENTS.trial, { w, h, text, signedOut: true });
    await page.goto(`${baseUrl}pricing`); await page.locator('.plan-card').first().waitFor(); await page.waitForTimeout(300);
    const c = await cards(page);
    ok(c.map((x) => `${x.name}:${x.grey ? 'grey' : 'open'}`).join() === 'Starter:open,Growth:grey,Pro:grey', `${tag} pricing: all three shown, Growth and Pro grey (${JSON.stringify(c)})`);
    ok(c[0].featured && c[0].recommended && c[0].primary, `${tag} pricing: Starter recommended with the main button`);
    ok(c.slice(1).every((x) => x.na === NA.en && x.focusable === 0 && !x.recommended), `${tag} pricing: Growth and Pro say "${NA.en}", nothing to press or reach`);
    ok(await page.getByText(/Only Starter can be bought at the moment/).count() === 1, `${tag} pricing: "Can I change plans?" fits`);
    ok(await page.getByText(/are not in Starter, the plan you can buy now/).count() === 1, `${tag} pricing: says what the trial has that Starter hasn't`);
    const bad = await cut(page); ok(bad.length === 0, `${tag} pricing: ${bad.join('; ')}`);
    if (text !== 130) await shot(page, `${size}-${text}-pricing`);
    ok(errors.length === 0, `${tag} pricing errors: ${errors}`);
    await ctx.close(); }
  for (const lang of ['en', 'ml']) {
    const { ctx, page, errors } = await open(ENTITLEMENTS.trial, { lang, w, h, text });
    await page.goto(`${home}/billing`); await page.locator('.plan-card').first().waitFor(); await page.waitForTimeout(300);
    const c = await cards(page);
    ok(c.map((x) => x.grey).join() === 'false,true,true', `${tag} ${lang} subscription: Growth and Pro grey`);
    ok(c.slice(1).every((x) => x.na === NA[lang] && x.focusable === 0), `${tag} ${lang} subscription: "${NA[lang]}" and nothing to press`);
    ok(c[0].primary && c[0].featured, `${tag} ${lang} subscription: Starter has the main button`);
    ok(await page.getByTestId('trial-only').count() === 1, `${tag} ${lang} subscription: trial line before paying`);
    // Tab through the page: focus never lands inside a grey card.
    let inGrey = false;
    for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab');
      if (await page.evaluate(() => !!document.activeElement?.closest('.plan-card.unavailable'))) { inGrey = true; break; } }
    ok(!inGrey, `${tag} ${lang} subscription: keyboard never reaches Growth or Pro`);
    const bad = await cut(page); ok(bad.length === 0, `${tag} ${lang} subscription: ${bad.join('; ')}`);
    if (text !== 130) await shot(page, `${size}-${text}-${lang}-subscription`);
    if (size === 'phone') {
      await page.locator('.plan-go').first().click(); await page.locator('.pay-sheet').waitFor(); await page.waitForTimeout(300);
      ok(await page.getByRole('dialog').getByTestId('trial-only').count() === 1, `${tag} ${lang} pay sheet: trial line before paying`);
      const sheetBad = await page.evaluate(() => { const d = document.querySelector('[role="dialog"]'); return d && d.scrollWidth > d.clientWidth + 1; });
      ok(!sheetBad, `${tag} ${lang} pay sheet too wide`);
      if (text !== 130) await shot(page, `${size}-${text}-${lang}-pay-sheet`);
    }
    ok(errors.length === 0, `${tag} ${lang} subscription errors: ${errors}`);
    await ctx.close();
  }
}

// 2. A gym paying for Growth may renew it; Pro stays grey.
{ const { ctx, page } = await open(ENTITLEMENTS.growth);
  await page.goto(`${home}/billing`); await page.locator('.plan-card').first().waitFor(); await page.waitForTimeout(300);
  const c = await cards(page);
  ok(c.map((x) => x.grey).join() === 'false,false,true', `growth gym: Growth open to renew, Pro grey (${JSON.stringify(c)})`);
  ok(await page.getByRole('button', { name: /^Pay for next period · ₹999/ }).count() === 1, 'growth gym: renew button');
  ok(await page.getByRole('button', { name: /Upgrade to Pro/ }).count() === 0, 'growth gym: no upgrade to Pro');
  ok(await page.getByTestId('trial-only').count() === 0, 'growth gym: no trial line');
  await ctx.close(); }

// 3. Bigger than Starter: no pay button, one line with the contact setting (201 members; 3 staff logins).
for (const [k, usage] of [['201 members', { members: 201, staff: 1 }], ['3 staff logins', { members: 20, staff: 3 }]]) {
  for (const lang of ['en', 'ml']) for (const [size, w, h] of SIZES) for (const text of [100, 150]) {
    const { ctx, page } = await open({ ...ENTITLEMENTS.trial, usage }, { lang, w, h, text });
    await page.goto(`${home}/billing`); await page.locator('.plan-card').first().waitFor(); await page.waitForTimeout(300);
    const tag = `${k} ${lang} ${size} ${text}%`;
    ok(await page.locator('.plan-go').count() === 0, `${tag}: no pay button`);
    const line = await page.getByTestId('bigger-gym').innerText().catch(() => '');
    ok(line.includes(CONTACT), `${tag}: one line with the contact (${line})`);
    const bad = await cut(page); ok(bad.length === 0, `${tag}: ${bad.join('; ')}`);
    if (text === 150 && size === 'phone') await shot(page, `bigger-${k.replace(/ /g, '-')}-${lang}`);
    await ctx.close();
  }
}

// 4. Starter gym: Analytics opens on Dues; Overview and Enquiries say they can't be bought now, with no plan button.
{ const { ctx, page } = await open(ENTITLEMENTS.starter);
  await page.goto(`${home}/analytics`);
  await page.getByRole('button', { name: 'Dues', pressed: true }).waitFor();
  ok(true, 'analytics: opens on Dues');
  await page.getByRole('button', { name: 'Overview' }).click();
  await page.getByTestId('not-available').waitFor();
  ok(await page.getByRole('link', { name: 'See plans' }).count() === 0, 'analytics: no "See plans" dead end');
  await page.goto(`${home}/enquiries`); await page.getByTestId('not-available').waitFor();
  ok(await page.getByRole('link', { name: 'See plans' }).count() === 0, 'enquiries: no "See plans" dead end');
  for (const [size, w, h] of SIZES) for (const text of TEXT) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate((t) => { document.documentElement.style.fontSize = `${t}%`; }, text);
    await page.waitForTimeout(150);
    const bad = await cut(page); ok(bad.length === 0, `enquiries ${size} ${text}%: ${bad.join('; ')}`);
  }
  await shot(page, 'enquiries-starter');
  await ctx.close(); }

// 5. Landing page headline.
{ const { ctx, page } = await open(ENTITLEMENTS.trial, { signedOut: true });
  await page.goto(baseUrl); await page.waitForTimeout(800);
  ok(await page.getByText('Check someone in before they reach the counter.').count() === 0, 'landing: old headline gone');
  ok(await page.getByText('Find a member, renew the plan, take the fee.').count() === 1, 'landing: new headline');
  await ctx.close(); }

await browser.close();
assert.equal(fails, 0, `${fails} of ${checks} starter-only checks failed`);
console.log(`STARTER ONLY OK: ${checks} checks, ${shots} screenshots`);
