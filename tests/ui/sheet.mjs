// Sheets on a phone: Back closes the open sheet and stays on the page; closing
// with the X leaves no extra history; typing keeps the keyboard when the page
// behind refreshes (from XS Arena, via XS Salon's fix/sheet-back-button).
// Usage: node tests/ui/sheet.mjs <playwright> <base url>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gym, members, mockApi } from './mock.mjs';
const [pw, base] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok   ', name); } catch (e) { failed++; console.log('FAIL ', name, '—', e.message.split('\n')[0]); } };
async function open() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mockApi(ctx);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}
const g = `${base}g/${gym.slug}`;
try {
  await check('phone Back closes the open sheet and stays on the page', async () => {
    const { ctx, page, errors } = await open();
    await page.goto(`${g}/payments`); await page.getByRole('heading', { level: 1 }).first().waitFor();
    await page.goto(`${g}/members`); await page.getByRole('heading', { name: 'Members' }).first().waitFor();
    const sheet = page.getByRole('dialog');
    await page.getByRole('button', { name: 'More' }).tap();
    await sheet.waitFor();
    await page.waitForTimeout(450);
    await page.goBack();
    await sheet.waitFor({ state: 'detached' });
    assert.match(page.url(), /\/members$/);
    // Closing with the X leaves nothing behind: one Back goes to the page before.
    await page.getByRole('button', { name: 'More' }).tap();
    await sheet.waitFor(); await page.waitForTimeout(450);
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await sheet.waitFor({ state: 'detached' });
    await page.waitForTimeout(250);
    await page.goBack();
    await page.waitForURL(/\/payments$/);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  await check('a sheet opened right after another one closes stays open', async () => {
    const { ctx, page, errors } = await open();
    // A slow phone: the browser answers a Back 60 ms late, but goes to the page that was below when it was asked.
    await page.addInitScript(() => {
      let pushes = 0; const push = History.prototype.pushState;
      History.prototype.pushState = function (...a) { pushes++; return push.apply(this, a); };
      History.prototype.back = function () { const at = pushes; setTimeout(() => this.go(-1 - (pushes - at)), 60); };
    });
    await page.goto(`${g}/members`); await page.getByRole('heading', { name: 'Members' }).first().waitFor();
    const sheet = page.getByRole('dialog');
    const more = page.getByRole('button', { name: 'More' });
    for (const gap of [60, 90, 110, 130, 160]) {
      await more.tap(); await sheet.waitFor(); await page.waitForTimeout(450);
      await page.evaluate((ms) => new Promise((done) => {
        const button = [...document.querySelectorAll('nav.tabbar button')].pop();
        new MutationObserver((_, o) => { if (document.querySelector('[role=dialog]')) return; o.disconnect(); setTimeout(() => { button.click(); done(); }, ms); }).observe(document.body, { childList: true, subtree: true });
        document.querySelector('[role=dialog] [data-close]').click();
      }), gap);
      await page.waitForTimeout(900);
      assert.equal(await sheet.count(), 1, `opened ${gap} ms later: closed by itself`);
      assert.match(page.url(), /\/members$/);
      await sheet.getByRole('button', { name: 'Close' }).tap(); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(400);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  await check('typing in a sheet keeps the keyboard when the page behind refreshes', async () => {
    const { ctx, page, errors } = await open();
    await page.goto(`${g}/members/${members[0].id}`);
    // Open it the way Android does: the button that opened the sheet keeps focus underneath.
    const payBtn = page.getByRole('button', { name: 'Payment' });
    await payBtn.focus(); await payBtn.press('Enter');
    await page.waitForTimeout(800);
    const amount = page.getByRole('dialog').getByLabel('Amount received');
    await amount.tap(); await amount.fill('');
    await page.keyboard.type('15');
    const due = members[0].due_paise;
    members[0].due_paise = due + 10000; // the member page behind gets new data
    await page.waitForTimeout(31_000); // data is fresh for 30 s; then a refocus refetches it
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await page.locator('main').getByText('₹600', { exact: true }).waitFor(); // the page behind really re-rendered
    members[0].due_paise = due;
    assert.ok(await amount.evaluate((el) => el === document.activeElement), 'amount field lost focus');
    await page.keyboard.type('00');
    assert.equal(await amount.inputValue(), '1500');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
} finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'ALL SHEET CHECKS OK');
process.exit(failed ? 1 : 0);
