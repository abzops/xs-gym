// XS AI's places (claude/xs-ai-screen-spec.md, section 2), made-up data only:
//   phone   – middle tab of five (Home, Members, XS AI, Payments, More), Analytics in More, bar 62 px,
//             labels not cut (normal and large text), Home row "Ask XS AI" 48 px, nothing floats;
//   tablet  – side menu third item 64 × 56 with its label; laptop – third item, 42 px row;
//   no XS AI in the plan – hidden everywhere, the next item takes the tab (no gap).
// A tap opens the XS AI sheet. Saves pictures of Home, Members, Expenses and Payments at each size.
//   node tests/ui/xs-ai-place.mjs <playwright-module-path> <base-url> <out-dir>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ENTITLEMENTS, gym, mockApi, state } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);
const home = `${baseUrl}g/${gym.slug}`;
const browser = await chromium.launch();
let checks = 0, fails = 0, shots = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log('FAIL ' + m); } };

async function open(size, large, ent) {
  state.entitlements = ent;
  const ctx = await browser.newContext({ viewport: { width: size[1], height: size[2] }, bypassCSP: true });
  await mockApi(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (large) await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = 'html{font-size:130%!important}'; document.head.append(s); }));
  await page.goto(home, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  return { ctx, page, errors };
}
/** Anything fixed or floating over the page other than the bars (the old XS AI button floated). */
const floating = (page) => page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => {
  const cs = getComputedStyle(el);
  if (cs.position !== 'fixed' || cs.display === 'none' || !el.getClientRects().length) return false;
  return !el.closest('.tabbar, .topbar, .toasts, .overlay, [role="dialog"], .end-banner, .view-transition');
}).map((el) => el.className || el.tagName));

for (const size of [['phone', 360, 740], ['tablet', 820, 1180], ['laptop', 1366, 800]]) for (const large of [false, true]) {
  const tag = `${size[0]}${large ? '-large' : ''}`;
  const { ctx, page, errors } = await open(size, large, ENTITLEMENTS.growth);   // Growth has XS AI
  ok((await floating(page)).length === 0, `${tag}: nothing floats over the page (${await floating(page)})`);
  if (size[0] === 'phone') {
    const tabs = await page.locator('.tabbar > a, .tabbar > button').allInnerTexts();
    ok(JSON.stringify(tabs.map((t) => t.trim())) === JSON.stringify(['Home', 'Members', 'XS AI', 'Payments', 'More']), `${tag}: tabs ${tabs.join(' | ')}`);
    const bar = await page.locator('.tabbar').boundingBox();
    ok(Math.round(bar.height) === 62, `${tag}: bar 62 px high (${bar.height})`);
    const cut = await page.evaluate(() => [...document.querySelectorAll('.tabbar a > span, .tabbar button > span:not(.xs-orb)')].filter((s) => s.textContent.trim() && s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent));
    ok(cut.length === 0, `${tag}: no tab label cut (${cut})`);
    const orb = await page.locator('.tabbar .xsai-tab .xs-orb').boundingBox();
    ok(orb && Math.round(orb.width) === 24, `${tag}: tab orb 24 px`);
    const row = await page.locator('.ask-ai').boundingBox();
    ok(row && row.height >= 47.5 && row.width > 300, `${tag}: Home row "Ask XS AI" full width, 48 px (${row?.height})`);
    if (!large) {
      await page.getByRole('button', { name: 'More' }).click(); await page.waitForTimeout(300);
      ok(await page.getByRole('dialog').getByText('Analytics').count() >= 1, `${tag}: Analytics is in More`);
      await page.keyboard.press('Escape'); await page.waitForTimeout(300);
      await page.locator('.tabbar .xsai-tab').click();
      ok(await page.getByRole('dialog', { name: 'XS AI' }).waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag}: the XS AI tab opens the chat`);
      await page.keyboard.press('Escape'); await page.waitForTimeout(400);
      await page.locator('.ask-ai').click();
      ok(await page.getByRole('dialog', { name: 'XS AI' }).waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag}: the Home row opens the chat`);
      await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    }
  } else {
    ok(await page.locator('.ask-ai').isHidden(), `${tag}: no Home row (the side menu shows XS AI)`);
    const third = await page.locator('.sidebar > a, .sidebar > button.xsai-nav').nth(2).getAttribute('class');
    ok(/xsai-nav/.test(third ?? ''), `${tag}: XS AI is the third side-menu item`);
    const box = await page.locator('.sidebar .xsai-nav').boundingBox();
    if (size[0] === 'tablet') ok(Math.round(box.width) === 64 && Math.round(box.height) === 56, `${tag}: item 64 × 56 (${box.width} × ${box.height})`);
    else ok(Math.round(box.height) === 42, `${tag}: item 42 px row (${box.height})`);
    ok(await page.locator('.sidebar .xsai-nav .xsai-label').isVisible(), `${tag}: label "XS AI" shown`);
    const menu = await page.evaluate(() => { const s = document.querySelector('.sidebar'); return [s.scrollHeight, innerHeight]; });
    ok(menu[0] <= menu[1] + 1, `${tag}: side menu fits the screen (${menu})`);
    await page.locator('.sidebar .xsai-nav').click();
    ok(await page.getByRole('dialog', { name: 'XS AI' }).waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag}: the side-menu item opens the chat`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  }
  if (!large) for (const [name, path] of [['home', ''], ['members', '/members'], ['expenses', '/expenses'], ['payments', '/payments']]) {
    await page.goto(`${home}${path}`, { waitUntil: 'networkidle' }); await page.waitForTimeout(400);
    ok((await floating(page)).length === 0, `${tag} ${name}: nothing floats over the page`);
    await page.screenshot({ path: `${outDir}/${size[0]}-${name}.png` }); shots++;
  }
  ok(errors.length === 0, `${tag}: page errors ${errors}`);
  await ctx.close();
}

// Plan without XS AI (Starter): hidden everywhere, the next allowed item takes the tab.
for (const size of [['phone', 360, 740], ['laptop', 1366, 800]]) {
  const { ctx, page } = await open(size, false, ENTITLEMENTS.starter);
  ok(await page.locator('.xsai-tab, .xsai-nav, .ask-ai, .xs-orb').count() === 0, `${size[0]} Starter: no XS AI anywhere`);
  if (size[0] === 'phone') {
    const tabs = (await page.locator('.tabbar > a, .tabbar > button').allInnerTexts()).map((t) => t.trim());
    ok(JSON.stringify(tabs) === JSON.stringify(['Home', 'Members', 'Payments', 'Analytics', 'More']), `phone Starter: no gap, tabs ${tabs.join(' | ')}`);
  }
  await ctx.close();
}
await browser.close();
assert.equal(fails, 0, `${fails} of ${checks} XS AI place checks failed`);
console.log(`XS AI PLACE OK: ${checks} checks, ${shots} screenshots`);
