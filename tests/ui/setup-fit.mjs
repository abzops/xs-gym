// Set-up steps of a new gym (QA 3ed1659): the page is never wider than the screen and no words leave
// their button or card, on phone, tablet and laptop, normal and large (130% and 150%) text.
//   node tests/ui/setup-fit.mjs <playwright-module-path> <base-url> <out-dir>
import { createRequire } from 'node:module';
import { gym, mockApi } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);
gym.onboarded_at = null;
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
let fails = 0;
for (const [size, w, h] of [['phone', 360, 740], ['tablet', 820, 1180], ['laptop', 1366, 800]]) for (const text of ['100%', '130%', '150%']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, bypassCSP: true, reducedMotion: 'reduce' });
  await mockApi(ctx);
  const page = await ctx.newPage();
  await page.goto(`${baseUrl}g/${gym.slug}/welcome`, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: `html{font-size:${text}!important}` });
  for (const [title, button] of [['Welcome to XS Gym', 'Continue'], ['What do you sell?', /plan|Continue|Skip/], ['Add your first member', 'Skip for now'], ['Bring your team', 'Skip for now'], ["You're all set", null]]) {
    await page.getByRole('heading', { name: title }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(250);
    const bad = await page.evaluate(() => {
      const out = [], root = document.documentElement;
      if (root.scrollWidth > root.clientWidth) out.push(`page ${root.scrollWidth - root.clientWidth} px too wide`);
      const row = document.querySelector('.segmented')?.getBoundingClientRect();
      for (const el of document.querySelectorAll('.onb-body button, .onb-body .hint, .onb-body p, .onb-body h1')) {
        const range = document.createRange(); range.selectNodeContents(el);
        const words = [...range.getClientRects()].filter((r) => r.width > 1), box = (el.closest('.card') ?? document.body).getBoundingClientRect(), own = el.getBoundingClientRect();
        if (words.some((r) => r.right > box.right + 1 || r.left < box.left - 1)) out.push(`leaves its card: "${el.textContent.trim().slice(0, 30)}"`);
        if (el.tagName === 'BUTTON' && words.some((r) => r.right > own.right + 1 || r.left < own.left - 1)) out.push(`leaves its button: "${el.textContent.trim().slice(0, 30)}"`);
      }
      const last = document.querySelector('.segmented button:last-of-type')?.getBoundingClientRect();
      const field = document.querySelector('.segmented')?.closest('.field')?.getBoundingClientRect();
      if (row && last && field && Math.max(last.right, row.right) > field.right + 1) out.push(`the choices leave their field by ${Math.round(Math.max(last.right, row.right) - field.right)} px`);
      return out;
    });
    if (outDir) await page.screenshot({ path: `${outDir}/setup-${size}-${text.replace('%', '')}-${title.replace(/\W+/g, '-')}.png`, fullPage: true });
    if (bad.length) { fails += 1; console.log(`FAIL ${size} ${text} ${title}: ${bad.join('; ')}`); } else console.log(`ok   ${size} ${text} ${title}`);
    if (button) await page.locator('.onb-body').getByRole('button', { name: button }).last().click();
  }
  await ctx.close();
}
await browser.close();
if (fails) { console.log(`${fails} SET-UP CHECKS FAILED`); process.exit(1); }
console.log('SET-UP FITS');
