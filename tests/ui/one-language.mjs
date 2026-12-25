// One language, never both (Abhinand, 24 Dec): with Malayalam chosen, the Subscription page, plan cards,
// pay sheet, receipt, back-from-Razorpay messages, plan-end popup, banners and the view-only sheet show
// no English words. Allowed: plan names, brand and product names, the gym's own name, e-mail addresses,
// receipt numbers and anything marked lang="en" (legal text and the server's line descriptions, until
// the lawyer gives Malayalam). With English chosen, no Malayalam appears on the same screens.
//   node tests/ui/one-language.mjs <playwright-module-path> <base-url> <out-dir>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ENTITLEMENTS, gym, mockApi, state } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);
const home = `${baseUrl}g/${gym.slug}`;

const TRIAL_END = '2026-12-31T23:59:59+05:30', LAST = '2027-01-02T23:59:59+05:30';
const notice = (stage, over = {}) => ({ kind: 'trial', stage, ends_at: TRIAL_END, days_left: null, pay_by: LAST, extra_days: 2, ...over });
const trial = (over) => ({ ...ENTITLEMENTS.trial, trial_started_at: '2026-12-17T23:59:59+05:30', trial_ends_at: TRIAL_END, extra_days: 2, ...over });
const S = {
  trial: trial({}),
  ending: trial({ end_notice: notice('ending', { days_left: 1 }) }),
  jan1: trial({ end_notice: notice('pay_by') }),
  jan3: { ...ENTITLEMENTS.expired, trial_ends_at: TRIAL_END, extra_days: 2, end_notice: notice('view_only') },
  growth: { ...ENTITLEMENTS.growth, current_period_end: '2027-03-01T00:00:00+05:30' },
  starter: { ...ENTITLEMENTS.starter, current_period_end: '2027-03-01T00:00:00+05:30',
    upcoming: { plan_id: 'growth', plan_name: 'Growth', cycle: 'annual', starts_at: '2027-03-01T00:00:00+05:30' } },
  plan1: { ...ENTITLEMENTS.pastdue, current_period_end: TRIAL_END, grace_ends_at: LAST, extra_days: 2, end_notice: notice('pay_by', { kind: 'plan' }) },
  cancelled: { ...ENTITLEMENTS.growth, state: 'CANCELED', effective_state: 'CANCELED', cancel_effective_at: '2027-02-01T00:00:00+05:30', current_period_end: '2027-02-01T00:00:00+05:30' },
  pilot: { ...ENTITLEMENTS.pilot },
  comp: { ...ENTITLEMENTS.growth, complimentary_until: '2027-06-30T00:00:00+05:30' },
  expired: { ...ENTITLEMENTS.expired },
};

// English words a Malayalam screen may still show.
const ALLOWED = new Set(['XS', 'Gym', 'AI', 'Starter', 'Growth', 'Pro', 'Pilot', 'Launch', 'Razorpay', 'UPI', 'WhatsApp', 'Excel', 'CSV', 'PDF',
  'GSTIN', 'Xelorsoft', 'Iron', 'Temple', 'Kozhikode', 'TEST', 'XSG', 'OTP', 'Abhinand', 'Shiva',   // people's names (contact phones)
  'Bill', 'Staff', 'GST', 'QR', 'ID', 'IST', 'Google', 'UTR', 'English',
  // the gym's own data in the made-up test gym (names, plans, notes, categories): typed by the owner, not app words
  'Rahul', 'Krishnan', 'Anjali', 'Menon', 'Mohammed', 'Shafi', 'Priya', 'Nair', 'Arjun', 'Das', 'Sneha', 'Pillai', 'Jazeel', 'Desk',
  'Monthly', 'Quarterly', 'Yearly', 'Save', 'Maintenance', 'Weight', 'loss', 'Evenings', 'only', 'Wrong', 'member']);

/** Words of the other language in the given parts of the page (lang="en" parts skipped when checking Malayalam). */
async function stray(page, roots, lang) {
  return page.evaluate(({ roots, lang }) => {
    const out = [];
    for (const sel of roots) for (const root of document.querySelectorAll(sel)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        // (the page itself is <html lang="en">: only a lang="en" inside the checked part counts as legal text)
        const en = el && el.closest('[lang="en"]');
        if (!el || (en && en !== document.documentElement && root.contains(en)) || el.closest('.lang-switch, script, style, [aria-hidden="true"]')) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) continue;
        const t = n.textContent.replace(/\S+@\S+\.\S+/g, ' ').replace(/\b[A-Z]+\/\d{4}-\d{2}\/\d+\b/g, ' ');
        if (lang === 'ml') for (const w of t.match(/[A-Za-z][A-Za-z']+/g) ?? []) out.push(w);
        else if (/[\u0D00-\u0D7F]/.test(t)) out.push(t.trim().slice(0, 30));
      }
      for (const el of root.querySelectorAll('[aria-label], [placeholder], [title]')) {
        const en2 = el.closest('[lang="en"]');
        if ((en2 && en2 !== document.documentElement && root.contains(en2)) || el.closest('.lang-switch')) continue;
        for (const a of ['aria-label', 'placeholder', 'title']) {
          const v = el.getAttribute(a);
          if (!v || (a === 'placeholder' && /\d/.test(v))) continue;   // a format example (GSTIN), not words
          if (lang === 'ml') for (const w of v.match(/[A-Za-z][A-Za-z']+/g) ?? []) out.push(`${a}:${w}`);
        }
      }
    }
    return out;
  }, { roots, lang }).then((ws) => [...new Set(ws.filter((w) => !ALLOWED.has(w.replace(/^[a-z-]+:/, ''))))]);
}

const browser = await chromium.launch();
let checks = 0, shots = 0, fails = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log('FAIL ' + msg); } };
async function open(ent, lang, { staff = false, large = false, signedOut = false } = {}) {
  state.entitlements = ent; state.staff = staff;
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, bypassCSP: true });
  await ctx.addInitScript((l) => { try { localStorage.setItem('xs-lang', l); } catch { /* blocked */ } }, lang);
  await mockApi(ctx);
  if (signedOut) await ctx.addInitScript(() => { for (const k of Object.keys(localStorage)) if (k.endsWith('-auth-token')) localStorage.removeItem(k); });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (large) await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = 'html{font-size:130%!important}'; document.head.append(s); }));
  return { ctx, page, errors };
}
const shot = async (page, name) => { await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true }); shots++; };

for (const lang of process.env.SCREENS || process.env.SCREENS_ONLY ? [] : ['ml', 'en']) {
  // Subscription page for every kind of state, both cycles, and the pay sheet.
  for (const [k, ent] of Object.entries(S)) {
    const { ctx, page, errors } = await open(ent, lang);
    await page.goto(`${home}/billing`); await page.getByTestId('sub-card').waitFor();
    await page.waitForTimeout(400);
    let bad = await stray(page, ['main'], lang);
    ok(bad.length === 0, `${lang} Subscription (${k}): ${bad.join(', ')}`);
    if (await page.locator('.cycle-switch').count()) {
      await page.locator('.cycle-switch button').last().click(); await page.waitForTimeout(250);
      bad = await stray(page, ['main'], lang);
      ok(bad.length === 0, `${lang} Subscription yearly (${k}): ${bad.join(', ')}`);
      if (['trial', 'growth', 'starter'].includes(k)) await shot(page, `${lang}-subscription-${k}-yearly`);
      await page.locator('.cycle-switch button').first().click(); await page.waitForTimeout(250);
    }
    if (['trial', 'growth', 'starter', 'jan1'].includes(k) && await page.locator('.plan-go').count()) {
      await page.locator('.plan-go').last().click();
      await page.locator('.pay-sheet').waitFor();
      await page.waitForTimeout(300);
      bad = await stray(page, ['[role="dialog"]'], lang);
      ok(bad.length === 0, `${lang} pay sheet (${k}): ${bad.join(', ')}`);
      await shot(page, `${lang}-pay-sheet-${k}`);
      await page.keyboard.press('Escape'); await page.locator('.sheet').waitFor({ state: 'detached' });
    }
    if (k === 'growth') {
      // Cancel sheet
      const c = page.locator('.btn.danger').first();
      if (await c.count()) { await c.click(); await page.waitForTimeout(300);
        bad = await stray(page, ['[role="dialog"]'], lang); ok(bad.length === 0, `${lang} cancel sheet: ${bad.join(', ')}`);
        await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
    }
    if (k === 'trial') await shot(page, `${lang}-subscription-trial`);
    ok(errors.length === 0, `${lang} ${k} errors: ${errors}`);
    await ctx.close();
  }

  // Receipt / invoice page.
  { const { ctx, page } = await open(S.growth, lang);
    await page.goto(`${home}/billing/invoice/inv1`); await page.locator('.invoice').waitFor(); await page.waitForTimeout(300);
    const bad = await stray(page, ['main'], lang);
    ok(bad.length === 0, `${lang} receipt page: ${bad.join(', ')}`);
    await shot(page, `${lang}-receipt`);
    await ctx.close(); }

  // Back from Razorpay: not confirmed, not completed, paid (with the receipt sheet).
  for (const [k, check] of [['not-confirmed', { status: 'created' }], ['cancelled', { status: 'expired' }],
    ['paid', { status: 'paid', grants_access: true, paid_until: '2027-01-31T18:29:59Z', invoice: 'XSG/2026-27/0007' }]]) {
    state.check = check;
    const { ctx, page } = await open(S.jan1, lang);
    await page.goto(`${home}/billing?billing=sp9`); await page.getByTestId('return-state').waitFor(); await page.waitForTimeout(800);
    const bad = await stray(page, ['main', '[role="dialog"]'], lang);
    ok(bad.length === 0, `${lang} back from Razorpay (${k}): ${bad.join(', ')}`);
    await shot(page, `${lang}-return-${k}`);
    state.check = null; await ctx.close();
  }

  // Popup and banner (owner and staff), and the view-only sheet.
  for (const [k, ent] of [['ending', S.ending], ['jan1', S.jan1], ['plan1', S.plan1], ['jan3', S.jan3]]) {
    for (const staff of [false, true]) {
      const { ctx, page } = await open(ent, lang, { staff });
      await page.goto(home); await page.waitForTimeout(900);
      let bad = await stray(page, ['.end-dialog', '[data-testid="end-banner"]'], lang);
      ok(bad.length === 0, `${lang} ${staff ? 'staff' : 'owner'} popup/banner (${k}): ${bad.join(', ')}`);
      if (k === 'jan3') {
        const btn = page.locator('[data-write]').first();
        if (await btn.count()) { await btn.click(); await page.waitForTimeout(400);
          bad = await stray(page, ['[role="dialog"]'], lang);
          ok(bad.length === 0, `${lang} ${staff ? 'staff' : 'owner'} view-only sheet: ${bad.join(', ')}`);
          await shot(page, `${lang}-${staff ? 'staff' : 'owner'}-view-only-sheet`); }
      } else if (!staff) await shot(page, `${lang}-popup-${k}`);
      await ctx.close();
    }
  }
}
// The everyday screens (Malayalam task, 24 Dec): menu and each page, at phone size, with the menu sheet open
// once. SCREENS=home,members,... limits the list while screens are being done.
const SCREENS = [
  ['home', ''], ['members', '/members'], ['member', '/members/33333333-3333-4333-8333-333333333331'], ['add-member', '/members/new'],
  ['payments', '/payments'], ['analytics', '/analytics'], ['enquiries', '/enquiries'], ['plans', '/plans'], ['expenses', '/expenses'],
  ['settings', '/settings'], ['import', '/members/import'], ['receipt', '/receipts/py1'], ['sign-in', null]];
// Screens done so far (25 Dec: menu, Home, Members, member page, add member); SCREENS=... picks others.
const only = (process.env.SCREENS || 'home,members,member,add-member,import').split(',');
for (const lang of ['ml', 'en']) for (const [k, path] of SCREENS) {
  if (only && !only.includes(k)) continue;
  for (const [w, h] of [[360, 740], [1366, 800]]) {
    const { ctx, page, errors } = await open(S.growth, lang, { signedOut: path === null });
    await page.setViewportSize({ width: w, height: h });
    if (path === null) await page.goto(`${baseUrl}login`);
    else await page.goto(home + path);
    await page.waitForTimeout(1200);
    const roots = path === null ? ['body'] : process.env.MENU_ONLY ? ['nav'] : ['main', 'nav'];
    let bad = await stray(page, roots, lang);
    ok(bad.length === 0, `${lang} ${k} ${w}: ${bad.join(', ')}`);
    if (w === 360) await shot(page, `${lang}-screen-${k}`);
    // Every sheet the page opens (add, record, edit, pause, WhatsApp…), checked once at phone size.
    if (w === 360 && path !== null) {
      const n = await page.locator('main button[data-write], main .btn.wa, main button.btn.primary').count();
      for (let i = 0; i < Math.min(n, 14); i++) {
        const b = page.locator('main button[data-write], main .btn.wa, main button.btn.primary').nth(i);
        if (!(await b.isVisible().catch(() => false)) || await b.isDisabled()) continue;
        const name = (await b.getAttribute('aria-label')) || (await b.innerText()).trim().slice(0, 24);
        await b.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(450);
        if (await page.locator('[role="dialog"]').count()) {
          bad = await stray(page, ['[role="dialog"]'], lang);
          ok(bad.length === 0, `${lang} ${k} sheet "${name}": ${bad.join(', ')}`);
          if (lang === 'ml') await shot(page, `${lang}-sheet-${k}-${i}`);
          await page.keyboard.press('Escape'); await page.waitForTimeout(450);
        }
        if (!page.url().startsWith(home + path)) { await page.goto(home + path); await page.waitForTimeout(900); }
      }
    }
    if (k === 'home' && w === 360) {
      const more = page.locator('.tabbar button, .tabbar a').last();
      if (await more.count()) { await more.click(); await page.waitForTimeout(400);
        bad = await stray(page, ['[role="dialog"]'], lang); ok(bad.length === 0, `${lang} menu sheet: ${bad.join(', ')}`);
        await shot(page, `${lang}-menu-sheet`); }
    }
    ok(errors.length === 0, `${lang} ${k} errors: ${errors}`);
    await ctx.close();
  }
}
await browser.close();
assert.equal(fails, 0, `${fails} of ${checks} one-language checks failed`);
console.log(`ONE LANGUAGE OK: ${checks} checks, ${shots} screenshots`);
