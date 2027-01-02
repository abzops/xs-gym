// The XS AI limit card (spec 7a; QA, 1 Jan): calm, not red, with UI/UX's words and the time from the server,
// in place of the field and mic. OK closes XS AI; opened again before the time it shows the same card; a card
// that waits for Approve stays usable and the limit card stands under it without OK. "Not answering now" is a
// calm line too. Phone, tablet and laptop at 100, 130 and 150% text, English and Malayalam. Made-up data only.
//   node tests/ui/xs-ai-limit.mjs <playwright-module-path> <base-url> <out-dir>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { REF, gym, mockApi } from './mock.mjs';
import { countFailedText } from '../../supabase/functions/xs-ai/agent.ts';
import { limitWords } from '../../supabase/functions/_shared/xsAiLimit.ts';

const [pwPath, baseUrl, outDir] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pwPath);
const SIZES = [['phone', 360, 740], ['tablet', 820, 1180], ['laptop', 1366, 800]];
const browser = await chromium.launch();
let checks = 0, fails = 0, shots = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log('FAIL ' + m); } };
const retry = new Date(Date.now() + 40 * 60_000).toISOString();
const card = { id: '77777777-7777-4777-8777-777777777777', tool: 'record_payment', args: {}, title: 'Record payment', titleMl: 'പേയ്മെന്റ് രേഖപ്പെടുത്തുക', lines: ['Rahul Krishnan · XS-0001', '₹1,500 · UPI'] };

async function open(lang, w, h, text, answer) {
  // bypassCSP: the app's security rule would block the larger text size (Head of Software, 2 Jan)
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, bypassCSP: true });
  await ctx.addInitScript((l) => { try { localStorage.setItem('xs-lang', l); } catch { /* blocked */ } }, lang);
  await mockApi(ctx);
  if (text !== 100) await ctx.addInitScript((t) => document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = `html{font-size:${t}%!important}`; document.head.append(s); }), text);
  await ctx.route(`https://${REF}.supabase.co/functions/v1/xs-ai`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
    const b = JSON.parse(req.postData() ?? '{}');
    const r = answer(b);
    return route.fulfill({ status: r.status ?? 200, contentType: 'application/json', body: JSON.stringify(r.body) });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${baseUrl}g/${gym.slug}`, { waitUntil: 'networkidle' });
  // the text really is this size
  const px = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  ok(Math.abs(px - 16 * text / 100) < 0.5, `text size ${text}%: html is ${px}px`);
  return { ctx, page, errors };
}
const openChat = async (page, w) => {
  if (w < 720) await page.locator('.tabbar .xsai-tab').click(); else await page.locator('.sidebar .xsai-nav').click();
  await page.getByRole('dialog', { name: 'XS AI' }).waitFor();
};
const ask = async (page, q) => { await page.locator('.xsai-composer input').fill(q); await page.keyboard.press('Enter'); };
const limitBody = (lang, kind = 'person_hour') => {
  const c = limitWords(kind, retry, lang, 'Asia/Kolkata', true);
  return { status: 429, body: { error: c.sentence, limit: { kind, retry_at: retry, time_zone: 'Asia/Kolkata' } } };
};
const shownWords = async (page) => (await page.getByTestId('xsai-limit').innerText()).replace(/\s+/g, ' ');
const has = (shown, c) => shown.includes(c.title) && shown.includes(c.time) && c.text.split('{time}').every((p) => shown.includes(p.trim()));
const red = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s); if (!el) return null;
  const bg = getComputedStyle(el).backgroundColor, fg = getComputedStyle(el).color;
  const redish = (c) => { const m = c.match(/\d+/g)?.map(Number) ?? [0, 0, 0]; return m[0] > 150 && m[0] > m[1] + 60 && m[0] > m[2] + 60; };
  return redish(fg) || redish(bg);
}, sel);
const cut = (page) => page.evaluate(() => {
  const d = document.querySelector('[role="dialog"]'); const out = [];
  if (!d) return ['no dialog'];
  const box = d.getBoundingClientRect();
  for (const el of d.querySelectorAll('.xsai-limit, .xsai-limit *, .xsai-decide button')) {
    const r = el.getBoundingClientRect();
    if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`outside: ${el.className} "${el.textContent.trim().slice(0, 30)}"`);
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push(`cut: "${el.textContent.trim().slice(0, 30)}"`);
  }
  return out;
});

for (const lang of ['en', 'ml']) for (const [size, w, h] of SIZES) for (const text of [100, 130, 150]) {
  const tag = `${lang} ${size} ${text}%`;
  // Over the limit: the card, calm, with UI/UX's words; OK closes; opened again: the same card.
  { const { ctx, page, errors } = await open(lang, w, h, text, () => limitBody(lang));
    await openChat(page, w);
    await ask(page, 'how is Rahul doing?');
    const lim = page.getByTestId('xsai-limit');
    await lim.waitFor();
    const shown = await shownWords(page);
    ok(has(shown, limitWords('person_hour', retry, lang, 'Asia/Kolkata', true)), `${tag}: UI/UX's words and the time (${shown})`);
    ok(await red(page, '.xsai-limit') === false && await red(page, '.xsai-limit-title') === false, `${tag}: the card is not red`);
    ok(await page.locator('.xsai-composer input').count() === 0, `${tag}: the card takes the place of the field and mic`);
    ok(await page.locator('.xsai-msg.bad').count() === 0, `${tag}: no red message`);
    const bad = await cut(page); ok(bad.length === 0, `${tag}: ${bad.join('; ')}`);
    if (text !== 130) { await page.screenshot({ path: `${outDir}/${lang}-${size}-${text}-limit.png` }); shots++; }
    await lim.getByRole('button').click();
    await page.getByRole('dialog', { name: 'XS AI' }).waitFor({ state: 'detached' });
    ok(true, `${tag}: OK closes XS AI`);
    await openChat(page, w);
    ok(await page.getByTestId('xsai-limit').count() === 1, `${tag}: opened again before the time: the same card`);
    const later = await shownWords(page);
    const notDone = lang === 'ml' ? 'അവസാനം പറഞ്ഞത് ചെയ്തിട്ടില്ല' : 'Your last message was not done';
    ok(!later.includes(notDone) && has(later, limitWords('person_hour', retry, lang, 'Asia/Kolkata', false)), `${tag}: opened again later: no "${notDone}" (${later})`);
    ok(errors.length === 0, `${tag}: errors ${errors}`);
    await ctx.close(); }
  // A card waiting for Approve stays usable; the limit card stands under it without OK.
  if (text !== 130) {
    let n = 0;
    const { ctx, page } = await open(lang, w, h, text, (b) => (b.approve ? { body: { reply: 'Done', actions: [{ tool: 'record_payment', ok: true, summary: 'ok' }], changed: [] } }
      : n++ === 0 ? { body: { reply: 'Shall I do this?', pending: [card], actions: [], changed: [] } } : limitBody(lang, 'gym_day')));
    await openChat(page, w);
    await ask(page, 'Rahul paid 1500 by UPI');
    await page.locator('.xsai-card').waitFor();
    await ask(page, 'and Anjali?');
    await page.getByTestId('xsai-limit').waitFor();
    ok(await page.getByTestId('xsai-limit').getByRole('button').count() === 0, `${tag}: no OK while a card waits`);
    const yes = page.locator('.xsai-yes');
    await yes.scrollIntoViewIfNeeded();
    ok(await yes.isVisible() && await yes.isEnabled(), `${tag}: Approve stays usable`);
    const bad = await cut(page); ok(bad.length === 0, `${tag} (waiting card): ${bad.join('; ')}`);
    if (size === 'phone') { await page.screenshot({ path: `${outDir}/${lang}-${size}-${text}-limit-with-card.png` }); shots++; }
    await yes.click(); await page.locator('.xsai-card.ok').waitFor();
    ok(await page.getByTestId('xsai-limit').getByRole('button').count() === 1, `${tag}: after Approve the card gets its OK`);
    await ctx.close();
  }
}
// Switching the language: the card is built in the app's language, never half English and half Malayalam.
{ const { ctx, page } = await open('en', 360, 740, 100, () => limitBody('en'));
  await openChat(page, 360); await ask(page, 'how is Rahul doing?'); await page.getByTestId('xsai-limit').waitFor();
  await page.getByTestId('xsai-limit').getByRole('button').click();
  await ctx.addInitScript(() => localStorage.setItem('xs-lang', 'ml'));   // after the first one, on every load
  await page.reload({ waitUntil: 'networkidle' });
  await openChat(page, 360);
  const t = await shownWords(page);
  ok(has(t, limitWords('person_hour', retry, 'ml', 'Asia/Kolkata', false)) && !/[A-Za-z]{4,}/.test(t.replace(/XS AI|OK/g, '')), `language switch: all Malayalam (${t})`);
  ok((await page.getByTestId('xsai-limit').getByRole('button').innerText()).trim() === 'ശരി', 'language switch: the button is Malayalam too');
  await ctx.close(); }

// A shared phone: one person's limit never blocks another login; the gym's limit stops everybody in the gym.
for (const [kind, blocksOthers] of [['person_day', false], ['gym_day', true]]) {
  const { ctx, page } = await open('en', 360, 740, 100, () => limitBody('en', kind));
  await openChat(page, 360); await ask(page, 'how is Rahul doing?'); await page.getByTestId('xsai-limit').waitFor();
  await page.getByTestId('xsai-limit').getByRole('button').click();
  // the next person signs in on the same phone: same gym, another user id
  await ctx.addInitScript(([key, other]) => {   // runs after the mock's own sign-in on every load
    const s = JSON.parse(localStorage.getItem(key)); s.user.id = other; localStorage.setItem(key, JSON.stringify(s));
  }, [`sb-${REF}-auth-token`, '99999999-9999-4999-8999-999999999999']);
  await page.reload({ waitUntil: 'networkidle' });
  await openChat(page, 360);
  const blocked = await page.getByTestId('xsai-limit').count() === 1;
  ok(blocked === blocksOthers, `shared phone, ${kind}: another login ${blocksOthers ? 'sees the gym\'s card' : 'can type'} (blocked ${blocked})`);
  await ctx.close();
}

// "Not answering now": a calm line, not red, in both languages.
for (const lang of ['en', 'ml']) {
  const { ctx, page } = await open(lang, 360, 740, 100, () => ({ status: 503, body: { error: countFailedText(lang), notice: 'unavailable' } }));
  await openChat(page, 360);
  await ask(page, 'how is Rahul doing?');
  await page.locator('.xsai-msg.calm').waitFor();
  ok((await page.locator('.xsai-msg.calm').innerText()).includes(countFailedText(lang).slice(0, 12)), `${lang} not answering: the words`);
  ok(await red(page, '.xsai-msg.calm .xsai-bubble') === false, `${lang} not answering: not red`);
  ok(await page.locator('.xsai-composer input').count() === 1, `${lang} not answering: the field stays`);
  await ctx.close();
}
await browser.close();
assert.equal(fails, 0, `${fails} of ${checks} XS AI limit checks failed`);
console.log(`XS AI LIMIT OK: ${checks} checks, ${shots} screenshots`);
