// Sheets on a phone: Back closes the open sheet and stays on the page; closing
// with the X leaves no extra history; typing keeps the keyboard when the page
// behind refreshes (from XS Arena, via XS Salon's fix/sheet-back-button).
// Usage: node tests/ui/sheet.mjs <playwright> <base url>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gym, members, mockApi, state } from './mock.mjs';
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
  // A form opened by a link must not come back after Back (QA, 25 Dec): the owner could sell a plan twice.
  const sizes = { phone: { width: 360, height: 740 }, tablet: { width: 820, height: 1180 }, laptop: { width: 1366, height: 800 } };
  for (const [size, viewport] of Object.entries(sizes)) {
    const start = async () => {
      const ctx = await browser.newContext({ viewport });
      await mockApi(ctx);
      const answer = (fn, data) => ctx.route(`**/rest/v1/rpc/${fn}`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) }));
      await answer('create_member', { id: members[0].id });
      await answer('sell_membership', { id: 'mm1', plan_name: 'Monthly', start_date: '2026-11-20', end_date: '2026-12-19' });
      await answer('record_payment', { id: 'py1', amount_paise: 100000, method: 'cash' });
      const page = await ctx.newPage(); page.setDefaultTimeout(8000);
      const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      return { ctx, page, errors, sheet: page.getByRole('dialog') };
    };
    const noSheet = async (page, sheet, what) => { await page.waitForTimeout(900); assert.equal(await sheet.count(), 0, what); };
    const addMember = async (page) => {
      await page.goto(`${g}/members`); await page.getByRole('link', { name: /Add member/ }).first().click();
      await page.getByLabel('Full name').fill('Test Person'); await page.getByLabel('Mobile number').fill('98765 00099');
      await page.locator('main button.btn.primary').click();
      await page.getByRole('dialog').getByRole('radio').first().waitFor();
      assert.match(page.url(), /\/members\/[0-9a-f-]{36}$/, 'the link is used once and leaves the address');
    };
    await check(`${size}: new member, sale, payment, receipt, Back: no form opens again`, async () => {
      const { ctx, page, errors, sheet } = await start();
      await addMember(page);
      await sheet.getByRole('radio').first().click();
      await sheet.getByRole('button', { name: /Confirm (sale|renewal)/ }).click();
      await sheet.getByLabel('Amount received').fill('1000');
      await sheet.getByRole('button', { name: /^Record ₹/ }).click();
      await page.waitForURL(/\/receipts\/py1$/); await noSheet(page, sheet, 'a form over the receipt');
      await page.goBack(); await page.waitForURL(/\/members\/[0-9a-f-]{36}$/);
      await noSheet(page, sheet, 'a form opened again after Back');
      await page.goBack(); await page.waitForURL(/\/members$/); await noSheet(page, sheet, 'a form on Members');
      assert.deepEqual(errors, []); await ctx.close();
    });
    await check(`${size}: new member, close the sale form, other page, Back`, async () => {
      const { ctx, page, errors, sheet } = await start();
      await addMember(page);
      await sheet.getByRole('button', { name: 'Close' }).click(); await sheet.waitFor({ state: 'detached' });
      await page.locator('a[href$="/payments"]:visible').first().click(); await page.waitForURL(/\/payments$/);
      await page.goBack(); await page.waitForURL(/\/members\/[0-9a-f-]{36}$/);
      await noSheet(page, sheet, 'the sale form opened again after Back');
      await page.reload(); await noSheet(page, sheet, 'the sale form opened again after reload');
      assert.deepEqual(errors, []); await ctx.close();
    });
    await check(`${size}: Edit member from a link opens once`, async () => {
      const { ctx, page, errors, sheet } = await start();
      await page.goto(`${g}/members/${members[0].id}?edit=1`);
      await sheet.getByLabel('Full name').waitFor(); assert.doesNotMatch(page.url(), /edit=/);
      await sheet.getByRole('button', { name: 'Close' }).click(); await sheet.waitFor({ state: 'detached' });
      await page.locator('a[href$="/payments"]:visible').first().click(); await page.waitForURL(/\/payments$/);
      await page.goBack(); await page.waitForURL(/\/members\//); await noSheet(page, sheet, 'Edit member opened again after Back');
      assert.deepEqual(errors, []); await ctx.close();
    });
    await check(`${size}: Home, Expense, X, other page, Back`, async () => {
      const { ctx, page, errors, sheet } = await start();
      await page.goto(g); await page.locator('a[href$="/expenses?new=1"]').click();
      await sheet.waitFor(); assert.match(page.url(), /\/expenses$/);
      await sheet.getByRole('button', { name: 'Close' }).click(); await sheet.waitFor({ state: 'detached' });
      await page.locator('a[href$="/payments"]:visible').first().click(); await page.waitForURL(/\/payments$/);
      await page.goBack(); await page.waitForURL(/\/expenses$/);
      await noSheet(page, sheet, 'the expense form opened again after Back');
      await page.goBack(); await page.waitForURL(/iron-temple\/?$/); await noSheet(page, sheet, 'a form on Home');
      assert.deepEqual(errors, []); await ctx.close();
    });
    await check(`${size}: receipt after paying for XS Gym shows once`, async () => {
      const { ctx, page, errors, sheet } = await start();
      state.check = { status: 'paid', grants_access: true, paid_until: '2027-01-31T18:29:59Z', invoice: 'XSG/2026-27/0007' };
      await page.goto(`${g}/billing?billing=sp9`); await sheet.waitFor();
      await sheet.getByRole('button', { name: 'Close' }).click(); await sheet.waitFor({ state: 'detached' });
      await page.locator('a[href$="/payments"]:visible').first().click(); await page.waitForURL(/\/payments$/);
      await page.goBack(); await page.waitForURL(/\/billing/); await noSheet(page, sheet, 'the receipt opened again after Back');
      assert.deepEqual(errors, []); await ctx.close();
    });
  }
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
