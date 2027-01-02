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
  // bypassCSP: the app's security rule would block the larger text size (Head of Software, 2 Jan)
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, bypassCSP: true });
  await ctx.addInitScript((l) => { try { localStorage.setItem('xs-lang', l); } catch { /* blocked */ } }, lang);
  await mockApi(ctx);
  if (signedOut) await ctx.addInitScript(() => { for (const k of Object.keys(localStorage)) if (k.endsWith('-auth-token')) localStorage.removeItem(k); });
  if (text !== 100) await ctx.addInitScript((t) => document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = `html{font-size:${t}%!important}`; document.head.append(s); }), text);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const goto = page.goto.bind(page);
  // every page opened here really has that text size
  page.goto = async (...a) => { const r = await goto(...a);
    const px = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)).catch(() => 0);
    ok(Math.abs(px - 16 * text / 100) < 0.5, `text size ${text}%: html is ${px}px on ${a[0]}`); return r; };
  return { ctx, page, errors };
}

/** The plan cards as the person sees them. */
const cards = (page) => page.evaluate(() => [...document.querySelectorAll('.plan-card')].map((c) => ({
  name: c.querySelector('h3')?.textContent, grey: c.classList.contains('unavailable'), featured: c.classList.contains('featured'),
  na: c.querySelector('.plan-na')?.textContent ?? null, recommended: !!c.querySelector('.plan-top .badge'),
  // anything in the card that can be pressed or reached by Tab
  focusable: c.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])').length,
  primary: !!c.querySelector('.btn.primary'),
  // "Not available now" directly under the price; on phones nothing else below it but the price note space
  naUnderPrice: !!c.querySelector('.plan-price + .plan-na'),
  listShown: !!c.querySelector('.plan-feats') && getComputedStyle(c.querySelector('.plan-feats')).display !== 'none',
  trialLine: !!c.querySelector('[data-testid="trial-only"]'),
})));
/** Text that runs out of its box or off the screen, inside the plan cards and the lines around them. */
const cut = (page) => page.evaluate(() => {
  const out = [], vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.push(`page ${document.documentElement.scrollWidth - vw}px too wide`);
  // a card is never wider than its box, and nothing inside it runs past the card (Head of Software, 2 Jan: 3 px at 150%)
  for (const c of document.querySelectorAll('.plan-card')) {
    const g = c.parentElement.getBoundingClientRect(), r = c.getBoundingClientRect();
    if (r.right > g.right + 0.5 || r.left < g.left - 0.5) out.push(`card ${Math.round(r.right - g.right)}px wider than its box`);
    for (const el of c.querySelectorAll('*')) if (el.getClientRects().length && (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline'))
      out.push(`in the card: ${el.className || el.tagName} ${el.scrollWidth - el.clientWidth}px too wide`);
  }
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
    ok(c.slice(1).every((x) => x.na === NA.en && x.focusable === 0 && !x.recommended && x.naUnderPrice), `${tag} pricing: Growth and Pro say "${NA.en}" under the price, nothing to press or reach`);
    ok(c.slice(1).every((x) => x.listShown === (w >= 720)), `${tag} pricing: grey cards show their list only from 720 px`);
    ok(await page.getByText(/Only Starter can be bought at the moment/).count() === 1, `${tag} pricing: "Can I change plans?" fits`);
    ok(await page.getByText('After the trial you can choose Starter. Analytics, Enquiries and XS AI are only in the trial for now.').count() === 1, `${tag} pricing: the line under the cards`);
    const bad = await cut(page); ok(bad.length === 0, `${tag} pricing: ${bad.join('; ')}`);
    if (text !== 130) await shot(page, `${size}-${text}-pricing`);
    ok(errors.length === 0, `${tag} pricing errors: ${errors}`);
    await ctx.close(); }
  for (const lang of ['en', 'ml']) {
    const { ctx, page, errors } = await open(ENTITLEMENTS.trial, { lang, w, h, text });
    await page.goto(`${home}/billing`); await page.locator('.plan-card').first().waitFor(); await page.waitForTimeout(300);
    const c = await cards(page);
    ok(c.map((x) => x.grey).join() === 'false,true,true', `${tag} ${lang} subscription: Growth and Pro grey`);
    ok(c.slice(1).every((x) => x.na === NA[lang] && x.focusable === 0 && x.naUnderPrice), `${tag} ${lang} subscription: "${NA[lang]}" under the price and nothing to press`);
    ok(c[0].primary && c[0].featured, `${tag} ${lang} subscription: Starter has the main button`);
    ok(c[0].trialLine && c.slice(1).every((x) => !x.trialLine), `${tag} ${lang} subscription: trial line in the Starter card, above the button`);
    ok(await page.getByRole('heading', { name: lang === 'ml' ? 'പ്ലാനുകൾ' : 'Plans', exact: true }).count() === 1, `${tag} ${lang} subscription: heading "Plans"`);
    const trialWords = lang === 'ml' ? 'Analytics, Enquiries, XS AI എന്നിവ ട്രയലിൽ മാത്രം. Starter-ൽ ഇവ ഇല്ല. ചേർത്ത വിവരങ്ങൾ ഡിലീറ്റ് ആകില്ല.'
      : 'Only the trial has Analytics, Enquiries and XS AI. Starter does not have them. Nothing you entered is deleted.';
    ok((await page.getByTestId('trial-only').innerText()) === trialWords, `${tag} ${lang} subscription: UI/UX's trial line`);
    // Tab through the page: focus never lands inside a grey card.
    let inGrey = false;
    for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab');
      if (await page.evaluate(() => !!document.activeElement?.closest('.plan-card.unavailable'))) { inGrey = true; break; } }
    ok(!inGrey, `${tag} ${lang} subscription: keyboard never reaches Growth or Pro`);
    const bad = await cut(page); ok(bad.length === 0, `${tag} ${lang} subscription: ${bad.join('; ')}`);
    if (text !== 130) await shot(page, `${size}-${text}-${lang}-subscription`);
    if (size === 'phone') {
      await page.locator('.plan-go').first().click(); await page.locator('.pay-sheet').waitFor(); await page.waitForTimeout(300);
      ok(await page.getByRole('dialog').getByTestId('trial-only').count() === 0, `${tag} ${lang} pay sheet: the trial line is not repeated`);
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
    ok(await page.getByTestId('trial-only').count() === 0, `${tag}: no trial line`);
    const box = page.getByTestId('bigger-gym');
    const line = (await box.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const title = lang === 'ml' ? 'നിങ്ങളുടെ ജിമ്മിന് Starter പോരാ' : 'Your gym needs more than Starter';
    const over = usage.members > 200 ? (lang === 'ml' ? '201 സജീവ അംഗങ്ങൾ' : '201 active members') : (lang === 'ml' ? '3 സ്റ്റാഫ് ലോഗിൻ ഉണ്ട്' : 'You have 3 staff logins.');
    ok(line.includes(title) && line.includes(over) && line.includes(CONTACT), `${tag}: the box names what is over and the address (${line})`);
    ok(await box.getByRole('link').getAttribute('href') === `mailto:${CONTACT}`, `${tag}: "Write to us" opens the address`);
    const bad = await cut(page); ok(bad.length === 0, `${tag}: ${bad.join('; ')}`);
    if (text === 150 && size === 'phone') await shot(page, `bigger-${k.replace(/ /g, '-')}-${lang}`);
    await ctx.close();
  }
}

// 3b. A gym that pays for Starter can always renew it, also with 201 members or 3 staff logins (2 Jan): its pay
//     button stays, nothing tells it to write to us instead, and the popup after its period offers to pay.
for (const [k, usage] of [['201 members', { members: 201, staff: 1 }], ['3 staff logins', { members: 20, staff: 3 }]]) for (const lang of ['en', 'ml']) {
  const { ctx, page } = await open({ ...ENTITLEMENTS.starter, usage }, { lang });
  await page.goto(`${home}/billing`); await page.locator('.plan-card').first().waitFor(); await page.waitForTimeout(300);
  ok(await page.locator('.plan-go').count() === 1 && await page.getByTestId('bigger-gym').count() === 0, `paying Starter, ${k}, ${lang}: pay button, no "write to us"`);
  await ctx.close();
  const END2 = new Date(Date.now() - 3600_000).toISOString(), BY2 = new Date(Date.now() + 36 * 3600_000).toISOString();
  const pastDue = { ...ENTITLEMENTS.starter, usage, effective_state: 'PAST_DUE', current_period_end: END2, today_ist: new Date().toISOString().slice(0, 10),
    end_notice: { kind: 'plan', stage: 'pay_by', ends_at: END2, days_left: null, pay_by: BY2, extra_days: 2 } };
  const o2 = await open(pastDue, { lang });
  await o2.page.goto(home); await o2.page.locator('.end-dialog').waitFor(); await o2.page.waitForTimeout(300);
  const t = await o2.page.locator('.end-dialog').innerText();
  ok(!t.includes(lang === 'ml' ? 'പോരാ' : 'needs more than'), `paying Starter, ${k}, ${lang}: popup asks to pay, not to write`);
  ok((await o2.page.getByTestId('end-banner').innerText().catch(() => '')).length > 0, `paying Starter, ${k}, ${lang}: top line shown`);
  await o2.ctx.close();
}

// 4. Starter gym: Analytics opens on Dues; Overview and Enquiries say they can't be bought now, with no plan button.
{ const { ctx, page } = await open(ENTITLEMENTS.starter);
  await page.goto(`${home}/analytics`);
  await page.getByRole('button', { name: 'Dues', pressed: true }).waitFor();
  ok(true, 'analytics: opens on Dues');
  await page.getByRole('button', { name: 'Overview' }).click();
  await page.getByTestId('not-available').waitFor();
  ok(await page.getByRole('link', { name: 'See plans' }).count() === 0 && await page.getByRole('link', { name: 'Go to Home' }).count() === 1, 'analytics: "Go to Home", no "See plans" dead end');
  ok(await page.getByRole('heading', { name: 'Not available now' }).count() === 1, 'analytics: title "Not available now"');
  ok((await page.getByTestId('not-available').innerText()).startsWith('Analytics is not in your plan, and it is not available now. Nothing you entered is deleted.'), 'analytics: UI/UX text');
  await page.goto(`${home}/enquiries`); await page.getByTestId('not-available').waitFor();
  ok(await page.getByRole('link', { name: 'See plans' }).count() === 0, 'enquiries: no "See plans" dead end');
  ok((await page.getByTestId('not-available').innerText()).startsWith('Enquiries is not in your plan'), 'enquiries: UI/UX text');
  for (const [size, w, h] of SIZES) for (const text of TEXT) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate((t) => { document.documentElement.style.fontSize = `${t}%`; }, text);
    await page.waitForTimeout(150);
    const bad = await cut(page); ok(bad.length === 0, `enquiries ${size} ${text}%: ${bad.join('; ')}`);
  }
  await shot(page, 'enquiries-starter');
  await ctx.close(); }

// 5. After the trial: popup price "Starter is ₹499 a month."; a bigger gym gets "write to us" in the popup,
//    the line at the top and the black card. Both languages.
const END = new Date(Date.now() - 3600_000).toISOString(), BY = new Date(Date.now() + 36 * 3600_000).toISOString();
const ended = (usage) => ({ ...ENTITLEMENTS.trial, usage, trial_ends_at: END, extra_days: 2, today_ist: new Date().toISOString().slice(0, 10),
  end_notice: { kind: 'trial', stage: 'pay_by', ends_at: END, days_left: null, pay_by: BY, extra_days: 2 } });
for (const lang of ['en', 'ml']) {
  { const { ctx, page } = await open(ended({ members: 20, staff: 1 }), { lang });
    await page.goto(home); await page.locator('.end-dialog').waitFor(); await page.waitForTimeout(300);
    const t = await page.locator('.end-dialog').innerText();
    ok(lang === 'ml' ? t.includes('Starter: മാസം ₹499.') : t.includes('Starter is ₹499 a month.'), `${lang} popup: "Starter is ₹499 a month." (${t})`);
    await ctx.close(); }
  { const { ctx, page } = await open(ended({ members: 214, staff: 3 }), { lang });
    await page.goto(home); await page.locator('.end-dialog').waitFor(); await page.waitForTimeout(300);
    const t = await page.locator('.end-dialog').innerText();
    ok(t.includes(lang === 'ml' ? 'നിങ്ങളുടെ ജിമ്മിന് Starter പോരാ. അതിനു മുമ്പ് ഞങ്ങൾക്ക് എഴുതൂ.' : 'Your gym needs more than Starter. Write to us before then.'), `${lang} popup, bigger gym: write to us`);
    ok(t.includes(lang === 'ml' ? 'ഞങ്ങൾക്ക് എഴുതൂ' : 'Write to us'), `${lang} popup, bigger gym: button`);
    await shot(page, `${lang}-popup-bigger`);
    // "Write to us" in the popup opens the Subscription page with the address (no mail link: a phone may have no mail app)
    await page.locator('.end-dialog').getByRole('button', { name: lang === 'ml' ? 'ഞങ്ങൾക്ക് എഴുതൂ' : 'Write to us' }).click();
    await page.waitForURL(/\/billing$/); await page.getByTestId('bigger-gym').waitFor();
    ok((await page.getByTestId('bigger-gym').innerText()).includes(CONTACT), `${lang} popup button: Subscription page with the address`);
    await page.goto(home); await page.waitForTimeout(400);
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    const banner = page.getByTestId('end-banner');
    ok((await banner.innerText()).includes(lang === 'ml' ? 'ട്രയൽ കഴിഞ്ഞു.' : 'Free trial ended. Write to us by'), `${lang} top line, bigger gym`);
    ok(/\/billing$/.test(await banner.getByRole('link').getAttribute('href')), `${lang} top line opens the Subscription page, where the address is`);
    await page.goto(`${home}/billing`); await page.getByTestId('sub-card').waitFor();
    ok((await page.getByTestId('sub-card').innerText()).includes(lang === 'ml' ? '-ന് മുമ്പ് ഞങ്ങൾക്ക് എഴുതൂ. അതുവരെ ആപ്പ് പഴയതുപോലെ ഉപയോഗിക്കാം.' : 'Until then the app works as usual.'), `${lang} black card, bigger gym`);
    ok((await page.getByTestId('sub-card').innerText()).includes(lang === 'ml' ? 'ഞങ്ങൾക്ക് എഴുതൂ' : 'Write to us before'), `${lang} black card says write to us`);
    await ctx.close(); }
}

// 6. Landing page headline.
{ const { ctx, page } = await open(ENTITLEMENTS.trial, { signedOut: true });
  await page.goto(baseUrl); await page.waitForTimeout(800);
  ok(await page.getByText('Check someone in before they reach the counter.').count() === 0, 'landing: old headline gone');
  ok(await page.getByText('Find a member, renew the plan, take the fee.').count() === 1, 'landing: new headline');
  await ctx.close(); }

await browser.close();
assert.equal(fails, 0, `${fails} of ${checks} starter-only checks failed`);
console.log(`STARTER ONLY OK: ${checks} checks, ${shots} screenshots`);
