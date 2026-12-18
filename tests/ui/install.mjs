// "Add to Home Screen": Home banner and Settings entry on Android (one-tap
// install dialog), iPhone (Share-menu steps), an in-app browser, and a
// computer (hidden). Usage: node tests/ui/install.mjs <playwright> <base url> <out dir>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mockApi, gym } from './mock.mjs';
const [pw, base, out] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  whatsapp: 'Mozilla/5.0 (Linux; Android 14; SM-A146B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 WhatsApp',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};
// Chrome fires beforeinstallprompt on its own; here we fire a stand-in that records the tap.
const fakePrompt = () => {
  window.__prompted = 0;
  window.addEventListener('load', () => setTimeout(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = async () => { window.__prompted++; };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  }, 50));
};
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok   ', name); } catch (e) { failed++; console.log('FAIL ', name, '—', e.message.split('\n')[0]); } };
async function open(ua, { prompt = false, width = 390, height = 844, path = '' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, userAgent: ua, hasTouch: width < 720, isMobile: width < 720 });
  await mockApi(ctx);
  if (prompt) await ctx.addInitScript(fakePrompt);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + 'g/' + gym.slug + path);
  return { ctx, page, errors };
}
const banner = (p) => p.getByRole('region', { name: 'Add XS Gym to your home screen' });
try {
  await check('android: banner taps straight into the install dialog', async () => {
    const { ctx, page, errors } = await open(UA.android, { prompt: true });
    await banner(page).waitFor();
    await page.waitForFunction(() => window.__prompted === 0);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/install-android-banner.png` });
    await banner(page).getByRole('button', { name: 'Add to Home Screen' }).click();
    await page.getByText('XS Gym is on your home screen').waitFor();
    assert.equal(await page.evaluate(() => window.__prompted), 1);
    await banner(page).waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  await check('android without the dialog: browser-menu steps', async () => {
    const { ctx, page } = await open(UA.android);
    await banner(page).getByRole('button', { name: 'Add to Home Screen' }).click();
    await page.getByRole('dialog').getByText('Install app').waitFor();
    await page.waitForTimeout(700); await page.screenshot({ path: `${out}/install-android-steps.png` });
    await ctx.close();
  });
  await check('iphone: Share → Add to Home Screen steps', async () => {
    const { ctx, page } = await open(UA.iphone);
    await banner(page).getByRole('button', { name: 'Add to Home Screen' }).click();
    const d = page.getByRole('dialog');
    await d.getByText('Scroll down and tap').waitFor();
    assert(await d.evaluate((el) => el.scrollWidth <= el.clientWidth), 'steps fit the screen');
    await page.waitForTimeout(700); await page.screenshot({ path: `${out}/install-iphone-steps.png` });
    await d.getByRole('button', { name: 'Got it' }).click();
    await d.waitFor({ state: 'detached' });
    await ctx.close();
  });
  await check('whatsapp browser: open in Chrome/Safari first', async () => {
    const { ctx, page } = await open(UA.whatsapp);
    await banner(page).getByRole('button', { name: 'Add to Home Screen' }).click();
    await page.getByRole('dialog').getByText('Open in your browser first').waitFor();
    await page.waitForTimeout(700); await page.screenshot({ path: `${out}/install-inapp-steps.png` });
    await ctx.close();
  });
  await check('not now: banner hidden, Settings still offers it', async () => {
    const { ctx, page } = await open(UA.iphone);
    await banner(page).getByRole('button', { name: 'Not now' }).click();
    await banner(page).waitFor({ state: 'detached' });
    await page.reload();
    await page.waitForTimeout(800);
    assert.equal(await banner(page).count(), 0);
    await page.goto(base + 'g/' + gym.slug + '/settings');
    await page.getByRole('heading', { name: 'Home screen app' }).waitFor();
    await page.screenshot({ path: `${out}/install-settings.png` });
    await ctx.close();
  });
  await check('computer without install support: nothing shown', async () => {
    const { ctx, page } = await open(UA.desktop, { width: 1366, height: 768 });
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    await page.waitForTimeout(800);
    assert.equal(await banner(page).count(), 0);
    await ctx.close();
  });
  await check('already on the home screen: nothing shown', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: UA.android, isMobile: true, hasTouch: true });
    await mockApi(ctx);
    await ctx.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => q === '(display-mode: standalone)' ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q); });
    const page = await ctx.newPage();
    await page.goto(base + 'g/' + gym.slug);
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    await page.waitForTimeout(800);
    assert.equal(await banner(page).count(), 0);
    await ctx.close();
  });
} finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'ALL INSTALL CHECKS OK');
process.exit(failed ? 1 : 0);
