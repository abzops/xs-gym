// One end date on every screen (QA, 24 Dec: the Subscription page said one day late). For the same gym
// and the same end, the Subscription page, pay sheet, receipt, banner and popup must show the same day,
// for an end at 23:59:59, one in the middle of a day and one at midnight, in English and Malayalam.
//   node tests/ui/end-dates.mjs <playwright-module-path> <base-url> <out-dir>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ENTITLEMENTS, gym, invoice, mockApi, state } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);
const home = `${baseUrl}g/${gym.slug}`;
const TZ = 'Asia/Kolkata';
const EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ML = ['ജനുവരി', 'ഫെബ്രുവരി', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗസ്റ്റ്', 'സെപ്റ്റംബർ', 'ഒക്ടോബർ', 'നവംബർ', 'ഡിസംബർ'];
const ist = (ms) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric' })
  .formatToParts(new Date(ms)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
// Written independently of the app: the last covered day is the India date one second before the end;
// the next period's first day is the India date one second after it.
const dayText = (ms, lang) => { const p = ist(ms); return lang === 'ml' ? `${p.year} ${ML[p.month - 1]} ${p.day}` : `${p.day} ${EN[p.month - 1]} ${p.year}`; };
const lastDay = (iso, lang) => dayText(Date.parse(iso) - 1000, lang);
const firstDay = (iso, lang) => dayText(Date.parse(iso) + 1000, lang);
const norm = (t) => t.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const monthBefore = (iso) => { const d = new Date(Date.parse(iso)); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString(); };

const ENDS = { '23:59:59': '2026-12-31T23:59:59+05:30', 'mid-day': '2027-01-15T14:30:00+05:30', midnight: '2027-01-15T00:00:00+05:30' };
const TODAY = '2026-12-24';

const browser = await chromium.launch();
let checks = 0, fails = 0, shots = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log('FAIL ' + m); } };
async function page(ent, lang, path) {
  state.entitlements = ent;
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
  // The page's clock is the same day as the server's fixtures (TODAY), whatever day the test runs.
  await ctx.clock.setFixedTime(new Date(`${TODAY}T12:00:00+05:30`));
  await ctx.addInitScript((l) => { localStorage.setItem('xs-lang', l); }, lang);
  await mockApi(ctx);
  const p = await ctx.newPage();
  await p.goto(`${home}${path}`, { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  return { ctx, p };
}
const textOf = async (p, sel) => norm(await p.locator(sel).first().innerText());

for (const lang of ['en', 'ml']) for (const [kind, end] of Object.entries(ENDS)) {
  const tag = `${lang} ${kind}`;
  const want = lastDay(end, lang);
  // Paid plan: Subscription card and receipt.
  { const ent = { ...ENTITLEMENTS.growth, current_period_start: monthBefore(end), current_period_end: end, today_ist: TODAY };
    Object.assign(invoice, { period_start: monthBefore(end), period_end: end });
    const { ctx, p } = await page(ent, lang, '/billing');
    const card = await textOf(p, '[data-testid="sub-card"]');
    ok(card.includes(want), `${tag} Subscription, paid: "${want}" in "${card.slice(0, 140)}"`);
    if (kind === '23:59:59') { await p.screenshot({ path: `${outDir}/${lang}-subscription-paid.png` }); shots++; }
    // Pay sheet: the next period starts right after it.
    state.quote = { plan_version_id: 'v', kind: 'renewal', list_price_paise: 99900, credit_paise: 0, amount_paise: 99900, tax_paise: 0, months: 1, provisional: false,
      period_start: end, period_end: new Date(Date.parse(end) + 31 * 86400_000).toISOString(), starts_at_payment: false, carry_paise: 0, bonus_days: 0, quote_valid_until: null };
    await p.reload(); await p.locator('.plan-go').first().waitFor();
    await p.locator('.plan-go').nth(1).click(); await p.locator('.pay-sheet').waitFor(); await p.waitForTimeout(300);
    const sheet = await textOf(p, '[data-testid="paid-period"]');
    ok(sheet.includes(firstDay(end, lang)), `${tag} pay sheet starts "${firstDay(end, lang)}" right after "${want}": "${sheet}"`);
    if (kind === '23:59:59') { await p.screenshot({ path: `${outDir}/${lang}-pay-sheet.png` }); shots++; }
    state.quote = null;
    await p.goto(`${home}/billing/invoice/inv1`, { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
    const rc = await textOf(p, '.invoice table');
    ok(rc.includes(want), `${tag} receipt period ends "${want}": "${rc.slice(0, 160)}"`);
    if (kind === '23:59:59') { await p.screenshot({ path: `${outDir}/${lang}-receipt.png`, fullPage: true }); shots++; }
    await ctx.close(); }
  // Trial, cancelled trial and free access: the Subscription card says the same last day.
  for (const [what, ent] of [
    ['trial', { ...ENTITLEMENTS.trial, trial_ends_at: end, today_ist: TODAY }],
    ['cancelled', { ...ENTITLEMENTS.growth, state: 'CANCELED', effective_state: 'CANCELED', cancel_effective_at: end, current_period_end: end, today_ist: TODAY }],
    ['free access', { ...ENTITLEMENTS.growth, complimentary_until: end, today_ist: TODAY }]]) {
    const { ctx, p } = await page(ent, lang, '/billing');
    const card = await textOf(p, '[data-testid="sub-card"]');
    ok(card.includes(want), `${tag} Subscription, ${what}: "${want}" in "${card.slice(0, 160)}"`);
    if (what === 'trial') {
      // Days left: the Subscription card and the banner count the same days.
      const n = Math.round((Date.parse(`${new Date(Date.parse(end) - 1000 + 5.5 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse(`${TODAY}T00:00:00Z`)) / 86400_000);
      ok(lang === 'en' ? card.includes(`${n} day${n === 1 ? '' : 's'} left`) : card.includes(`${n} ദിവസം കൂടി`), `${tag} trial: ${n} days left on the card`);
      await p.goto(home, { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
      if (n <= 7) {
        const banner = norm(await p.locator('main .notice').first().innerText());
        ok(lang === 'en' ? banner.includes(`${n} day`) : banner.includes(`${n} ദിവസ`), `${tag} trial banner counts ${n} days: "${banner}"`);
      }
      if (kind === '23:59:59') { await p.goto(`${home}/billing`); await p.waitForTimeout(400); await p.screenshot({ path: `${outDir}/${lang}-subscription-trial.png` }); shots++; }
    }
    await ctx.close();
  }
  // Ended, in the 2 days: popup, banner and Subscription card name the same pay-by day.
  { const p0 = ist(Date.parse(end) - 1000);
    const payBy = new Date(Date.UTC(p0.year, p0.month - 1, p0.day + 2, 18, 29, 59)).toISOString();   // 23:59:59 India time, 2 days later
    const ent = { ...ENTITLEMENTS.trial, trial_ends_at: end, today_ist: TODAY, extra_days: 2,
      end_notice: { kind: 'trial', stage: 'pay_by', ends_at: end, days_left: null, pay_by: payBy, extra_days: 2 } };
    const { ctx, p } = await page(ent, lang, '');
    await p.locator('.end-dialog').waitFor();
    const popup = norm(await p.locator('.end-dialog').innerText());
    const banner = norm(await p.locator('[data-testid="end-banner"]').innerText());
    const date = /(\d{1,2} [A-Z][a-z]{2})|([ഀ-ൿ]+ \d{1,2})/.exec(banner)?.[0];
    ok(!!date && popup.includes(date), `${tag} popup and banner name the same pay-by day (${date})`);
    if (kind === '23:59:59') { await p.screenshot({ path: `${outDir}/${lang}-popup.png` }); shots++; }
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await p.goto(`${home}/billing`, { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
    const card = await textOf(p, '[data-testid="sub-card"]');
    ok(!!date && card.includes(date), `${tag} Subscription names the same pay-by day (${date}): "${card.slice(0, 160)}"`);
    await ctx.close(); }
}
await browser.close();
assert.equal(fails, 0, `${fails} of ${checks} end-date checks failed`);
console.log(`END DATES OK: ${checks} checks, ${shots} screenshots`);
