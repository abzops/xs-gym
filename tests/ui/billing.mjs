// Subscription screens in a real browser against the production build, with
// the Supabase API mocked (synthetic data; no request leaves the machine).
// Checks each screen at phone and laptop sizes: right content, no horizontal
// overflow, no console errors. Saves screenshots to OUT_DIR.
//   node tests/ui/billing.mjs <playwright-module-path> <base-url> <out-dir>
// Set CHROME=/path/to/chrome to use an installed browser.
import { createRequire } from 'node:module';
import { ENTITLEMENTS, gym, mockApi, state } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const { chromium } = require(pwPath);
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const g = `g/${gym.slug}`;
let failures = 0;

const cases = [
  // name, path, entitlements, admin role, check(page) → true when right
  ['pricing', 'pricing', 'trial', null, async (p) => {
    await p.getByText('Compare plans').waitFor();
    const cards = await p.locator('.plan-card').count();
    await p.getByRole('button', { name: /Yearly/ }).click();
    const yearly = await p.getByText('/ year').count();
    return cards === 3 && yearly === 3 && (await p.getByText('Provisional price').count()) === 0 && (await p.getByText('₹19,990').count()) === 1;
  }],
  ['billing-trial', `${g}/billing`, 'trial', null, async (p) => {
    await p.getByRole('heading', { name: 'Plans', exact: true }).waitFor();
    await p.getByRole('button', { name: /^Choose Growth · ₹999$/ }).click();
    const payBtn = p.getByRole('button', { name: /^Pay ₹999$/ });
    await payBtn.waitFor();
    const sheet = p.getByRole('dialog');
    const terms = sheet.getByRole('checkbox', { name: /agree to the XS Gym Terms/ });
    // Exact paid period, approved refund text, the three links, and a Terms box that starts empty.
    const ok = (await sheet.getByTestId('paid-period').count()) === 1 && (await p.getByText(/Provisional price/).count()) === 0
      && (await sheet.getByText(/You had a free trial, so we don't refund if you change your mind/).count()) === 1
      && (await sheet.getByText(/not refundable once a period has started/).count()) === 0
      && (await sheet.getByRole('link', { name: 'Terms' }).count()) === 1 && (await sheet.getByRole('link', { name: 'Refund and Cancellation Policy' }).count()) === 1
      && (await sheet.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')) === 'https://xelorsoft.com/privacy'
      && !(await terms.isChecked()) && (await sheet.getByText('Tick the box above to pay').count()) === 1;
    // Pay without the tick: no payment starts; the box is shown and outlined (fix 10).
    let started = false;
    p.on('request', (r) => { if (r.url().includes('/functions/v1/xs-billing') && /"start"/.test(r.postData() ?? '')) started = true; });
    await payBtn.click();
    await p.waitForTimeout(500);
    const outlined = await sheet.locator('.agree.attention').count() === 1;
    const startedBeforeTick = started;
    await sheet.evaluate((el) => el.querySelector('.agree')?.scrollIntoView({ block: 'center' }));
    await p.screenshot({ path: `${outDir}/${p.vp}-billing-checkout.png` });
    let sent = null;
    await p.route('**/functions/v1/xs-billing', async (r) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
      sent = r.request().postDataJSON();
      return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ payment_id: 'sp9', url: 'about:blank#paid', amount_paise: 99900, kind: 'new', mode: 'test' }) });
    });
    await terms.check();
    const enabled = await payBtn.isEnabled();
    await payBtn.click();
    await p.waitForTimeout(800);
    return ok && !startedBeforeTick && outlined && enabled && sent?.action === 'start' && sent?.terms_version === '2026-12-29-v1';
  }],
  ['billing-growth', `${g}/billing`, 'growth', null, async (p) => {
    await p.getByText('Change or renew').waitFor();
    // 24 Dec: a smaller plan is paid ahead like any other (no "switch at period end"); every button has its price.
    return (await p.getByRole('button', { name: /^Pay for next period · ₹999/ }).count()) === 1
      && (await p.getByRole('button', { name: /^Choose Starter · ₹499/ }).count()) === 1
      && (await p.getByRole('button', { name: /^Upgrade to Pro · ₹1,999/ }).count()) === 1
      && (await p.getByRole('button', { name: /period end/ }).count()) === 0;
  }],
  ['analytics-starter', `${g}/analytics`, 'starter', null, async (p) => {
    // Without charts in the plan the page opens on Dues (1 Jan 2027), which every plan has.
    await p.getByRole('button', { name: 'Dues', pressed: true }).waitFor();
    await p.getByRole('button', { name: 'Daily' }).click();
    await p.getByText('Net collected').first().waitFor();        // Daily report stays on every plan
    await p.getByRole('button', { name: 'Overview' }).click();
    await p.getByText('See how your gym is doing').waitFor();
    return (await p.locator('.xsai-tab, .xsai-nav, .ask-ai').count()) === 0;   // Starter has no XS AI: hidden everywhere
  }],
  ['enquiries-starter', `${g}/enquiries`, 'starter', null, async (p) => {
    await p.getByText('Never lose a walk-in or Instagram lead').waitFor();
    return (await p.getByRole('button', { name: 'Add enquiry' }).count()) === 0 && (await p.getByText('Sneha Pillai').count()) > 0;
  }],
  ['expired', `${g}/billing`, 'expired', null, async (p) => {
    await p.getByText(/Subscription ended\. You can view and export/).waitFor();
    return (await p.getByRole('button', { name: /Download CSV/ }).count()) === 1;
  }],
  ['past-due', `${g}/members`, 'pastdue', null, async (p) => {
    await p.getByText(/Everything keeps working until/).waitFor();
    return true;
  }],
  ['pilot-settings', `${g}/settings`, 'pilot', null, async (p) => {
    await p.getByText(/Pilot gym: complimentary access/).waitFor();
    return true;
  }],
  ['invoice', `${g}/billing/invoice/inv1`, 'growth', null, async (p) => {
    await p.getByText('TEST — NOT A REAL PAYMENT').waitFor();
    const text = await p.locator('article.invoice').innerText();
    // A plain payment receipt, never a tax invoice or a GST line, with the Razorpay payment ID.
    return (await p.getByText('TEST/2026-27/0003').count()) === 1 && /Payment receipt/i.test(text) && !/tax invoice|cgst|sgst|igst|gstin|taxable/i.test(text)
      && text.includes('GST not charged. The supplier is not registered under GST.') && text.includes('pay_TEST123')
      && text.includes('Abhinand, trading as Xelorsoft') && text.includes('It is not for gym membership fees') && /received from/i.test(text);
  }],
  ['admin-overview', 'admin', 'trial', 'owner', async (p) => {
    await p.getByText('Profitability').waitFor();
    return (await p.getByText('₹999').count()) > 0 && (await p.getByText(/test payment\(s\) this month — not counted as revenue/).count()) === 1;
  }],
  ['admin-customers', 'admin', 'trial', 'owner', async (p) => {
    await p.getByRole('button', { name: 'Customers' }).click();
    await p.getByText('CHAOS COMBAT').waitFor();
    await p.getByText('CHAOS COMBAT').click();
    await p.getByRole('button', { name: 'Extend trial' }).waitFor();
    return true;
  }],
  ['admin-pricing', 'admin', 'trial', 'owner', async (p) => {
    await p.getByRole('button', { name: 'Pricing' }).click();
    await p.getByText('₹1,999').first().waitFor();
    return (await p.getByRole('button', { name: 'Activate' }).count()) === 0;   // approved prices are already on sale
  }],
  ['admin-refused', 'admin', 'trial', null, async (p) => {
    await p.getByText('This page is for the Xelorsoft team.').waitFor();
    return true;
  }],
];

for (const [vp, w, h] of [['phone', 390, 844], ['laptop', 1366, 768]]) {
  for (const [name, path, entKey, admin, check] of cases) {
    state.entitlements = ENTITLEMENTS[entKey];
    state.admin = admin;
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    // These checks read the English words (the plan-end screens start in Malayalam when nothing is saved).
    await ctx.addInitScript(() => { try { localStorage.setItem('xs-lang', 'en'); } catch { /* ignore */ } });
    await mockApi(ctx);
    const page = await ctx.newPage();
    page.vp = vp;
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    let ok = false, why = '';
    try {
      await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle' });
      ok = await check(page);
      if (!ok) why = 'content check failed';
    } catch (e) { why = String(e.message).split('\n')[0]; }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    if (overflow) { ok = false; why += ' OVERFLOW'; }
    if (errors.length) { ok = false; why += ' errors=' + errors.join(' | ').slice(0, 300); }
    if (!ok) failures++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${vp.padEnd(7)} ${name.padEnd(18)} ${why}`);
    await page.screenshot({ path: `${outDir}/${vp}-${name}.png`, fullPage: true });
    await ctx.close();
  }
}
await browser.close();
console.log(failures ? `${failures} FAILED` : 'ALL BILLING SCREENS OK');
process.exit(failures ? 1 : 0);
