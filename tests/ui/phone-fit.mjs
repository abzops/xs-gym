// Phone fit: the screens QA and the live app showed as too wide or cut (24 Dec), at 360×740 and
// 820×1180, normal and large (130%) text, English and Malayalam, with long names and amounts.
// Fails when the page is wider than the screen, or text is cut (a text box narrower than its text).
//   node tests/ui/phone-fit.mjs <playwright-module-path> <base-url> <out-dir>
import { createRequire } from 'node:module';
import { gym, members, mockApi, state } from './mock.mjs';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);

// Long made-up names, as a real gym has them.
members[0].full_name = 'Muhammed Abdul Rahiman Kunhikannan Puthenveettil';
members[1].full_name = 'Sreelakshmi Venugopalan Nair Thiruvananthapuram';

const sizes = (process.env.SIZES ?? 'phone,tablet').split(',').map((n) => ({ phone: [360, 740], tablet: [820, 1180], laptop: [1366, 800] }[n] && [n, ...{ phone: [360, 740], tablet: [820, 1180], laptop: [1366, 800] }[n]]));
// Home also with a long dues amount (₹1,23,500), which made it too wide at 130% (QA, 1 Jan).
const screens = [['dashboard-big-dues', '?dues=big'], ['member', `/members/${members[0].id}`], ['members', '/members'], ['enquiries', '/enquiries'], ['analytics', '/analytics'], ['expenses-add', '/expenses?new=1'], ['payments', '/payments'], ['receipt', '/receipts/py1'], ['sub-receipt', '/billing/invoice/inv1'],
  ['expenses', '/expenses'], ['settings', '/settings'], ['billing', '/billing'], ['dashboard', '']];

const browser = await chromium.launch();
let fails = 0, checks = 0;
// Text at 100, 130 and 150% (QA, 1 Jan: Home was 12 px too wide at 150%); TEXT=100,130 to run fewer.
const TEXT = (process.env.TEXT ?? '100,130,150').split(',').map(Number);
for (const [size, w, h] of sizes) for (const pct of TEXT) for (const lang of ['en', 'ml']) {
  const big = pct !== 100, tsize = pct === 100 ? 'normal' : pct === 130 ? 'large' : `text${pct}`;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, bypassCSP: true });
  await ctx.addInitScript((l) => localStorage.setItem('xs-lang', l), lang);
  await mockApi(ctx);
  for (const [name, path] of screens) {
    const page = await ctx.newPage();
    state.bigDues = name === 'dashboard-big-dues';
    await page.goto(`${baseUrl}g/${gym.slug}${path.startsWith('?') ? '' : path}`, { waitUntil: 'networkidle' });
    if (big) await page.addStyleTag({ content: `html{font-size:${pct}%!important}` });
    await page.waitForTimeout(250);
    const r = await page.evaluate(() => {
      const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const cut = [];
      for (const el of document.querySelectorAll('main *')) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || !el.offsetParent && cs.position !== 'fixed') continue;
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!own) continue;
        // A row meant to scroll sideways (filters) is fine.
        let sc = el.parentElement, scrolls = false;
        while (sc && sc !== document.body) { const o = getComputedStyle(sc).overflowX; if (o === 'auto' || o === 'scroll') { scrolls = true; break; } sc = sc.parentElement; }
        if (scrolls) continue;
        if (/^H[1-3]$/.test(el.tagName) && el.scrollWidth > el.clientWidth + 1) cut.push(`title wider than its box: "${el.textContent.trim().slice(0, 40)}"`);
        if (el.scrollWidth > el.clientWidth + 1 && (cs.overflow !== 'visible' || cs.textOverflow === 'ellipsis' || cs.overflowX !== 'visible')) cut.push(`${el.tagName.toLowerCase()}.${el.className}: "${el.textContent.trim().slice(0, 40)}"`);
        const box = el.getBoundingClientRect();
        if (box.right > document.documentElement.clientWidth + 1) cut.push(`past edge by ${Math.round(box.right - document.documentElement.clientWidth)}px: ${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 40)}"`);
      }
      // A hint inside a box (search, form fields) is never cut (QA, 24 Dec: Members search with large text).
      const cv = document.createElement('canvas').getContext('2d');
      for (const el of document.querySelectorAll('main input[placeholder]')) {
        if (!el.offsetParent) continue;
        const cs = getComputedStyle(el);
        cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        if (cv.measureText(el.placeholder).width > room + 1) cut.push(`hint cut: "${el.placeholder}"`);
      }
      // Two boxes on one line that cover each other (title under the date box)
      const heads = [...document.querySelectorAll('main .page-head')].map((hd) => {
        const kids = [...hd.children].map((c) => c.getBoundingClientRect());
        for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
          const a = kids[i], b = kids[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return 'title box covered';
        }
        return null;
      }).filter(Boolean);
      return { wide, cut: [...new Set(cut)].slice(0, 6), heads };
    });
    checks++;
    const ok = r.wide <= 0 && !r.cut.length && !r.heads.length;
    if (!ok) fails++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${size} ${tsize} ${lang} ${name}${r.wide > 0 ? ` page ${r.wide}px too wide` : ''}${r.heads.length ? ' ' + r.heads.join() : ''}${r.cut.length ? '\n       ' + r.cut.join('\n       ') : ''}`);
    await page.screenshot({ path: `${outDir}/${size}-${tsize}-${lang}-${name}.png`, fullPage: true });
    await page.close();
  }
  await ctx.close();
}
// The plan comparison on /pricing: all three plans on the screen, also with large text (QA, 25 Dec: Pro was cut off).
for (const [w, h] of [[360, 740], [820, 1180]]) for (const big of [false, true]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, bypassCSP: true }); await mockApi(ctx);
  const page = await ctx.newPage(); await page.goto(`${baseUrl}pricing`, { waitUntil: 'networkidle' });
  if (big) await page.addStyleTag({ content: 'html{font-size:130%!important}' });
  await page.waitForTimeout(250);
  const r = await page.evaluate(() => { const q = document.querySelector('.compare-wrap'); return [q.scrollWidth - q.clientWidth, q.querySelector('thead th:last-child').getBoundingClientRect().right - innerWidth]; });
  checks++; if (r[0] > 1 || r[1] > 0) { fails++; console.log(`FAIL pricing comparison ${w}${big ? ' large' : ''}: ${r}`); }
  await ctx.close();
}
await browser.close();
console.log(`${checks - fails}/${checks} phone-fit checks passed`);
process.exit(fails ? 1 : 0);
