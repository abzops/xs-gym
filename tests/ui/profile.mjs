import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mockApi, gym, REF } from './mock.mjs';
const [pw, base, out] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
try {
  for (const [width, height, colorScheme] of [[390,844,'light'],[1366,768,'dark']]) {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme });
    await mockApi(ctx);
    let profile = { name: 'Anil Kumar', login: 'owner@example.com', photo: null, months: 1 };
    const paid_until = '2030-12-05T08:00:00Z';
    let paid = true;
    await ctx.route('https://' + REF + '.supabase.co/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const send = json => route.fulfill({ json });
      if (path.endsWith('/my_profile')) return send(profile);
      if (path.endsWith('/save_my_profile')) {
        const { p_name, p_photo, p_gym } = req.postDataJSON();
        assert.equal(p_gym, gym.id);
        profile = { ...profile, name: p_name, photo: p_photo === null ? profile.photo : p_photo || null };
        return send(profile);
      }
      if (path.endsWith('/gym_subscriptions')) return send({ gym_id: gym.id, status: 'active', paid_until });
      if (path.endsWith('/xs-billing')) return send(req.postDataJSON().action === 'status'
        ? { configured: true, mode: 'live' } : { status: paid ? 'paid' : 'created', paid_until });
      if (path.endsWith('/saas_payments')) return send([{ id: 'example', status: paid ? 'paid' : 'created',
        months: 1, amount_paise: 49900, mode: 'live', created_at: '2026-12-16', period_end: paid_until }]);
      return route.fallback();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const url = base + 'g/' + gym.slug + '/settings?billing=example';
    const dialog = page.getByRole('dialog');
    const click = name => dialog.getByRole('button',{name,exact:true}).click();
    const capture = async name => {
      assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
      if (out) await dialog.screenshot({ path: out + '/' + name + width + '.png', animations: 'disabled' });
    };
    await page.goto(url);
    await dialog.getByText('₹499 paid').waitFor();
    await capture('receipt');
    await click('Done');
    await page.waitForURL(u => !u.searchParams.has('billing'));
    const open = () => page.locator(width < 720 ? '.profile-phone' : '.profile-side').click();
    await open();
    await dialog.getByText(/^XS Gym · (\w+ · )?Monthly$/).waitFor();
    await capture('profile');
    const input = dialog.locator('input[type=file]');
    await input.setInputFiles({ name:'bad.jpg', mimeType:'image/jpeg', buffer:Buffer.from('bad') });
    await dialog.getByText(/Cannot open/).waitFor();
    const sample = await page.locator('.profile-identity .profile-avatar').screenshot();
    await input.setInputFiles({ name:'portrait.png', mimeType:'image/png', buffer:sample });
    await dialog.locator('img').waitFor();
    await dialog.getByLabel('Display name').fill('Anil Nair');
    await click('Save changes');
    await dialog.waitFor({ state:'hidden' });
    assert(profile.photo.startsWith('/9j/'));
    await page.reload();
    await open();
    await dialog.getByText('Anil Nair',{exact:true}).waitFor();
    await click('Remove');
    await click('Save changes');
    await dialog.waitFor({ state:'hidden' });
    assert.equal(profile.photo,null);
    paid = false;
    await page.goto(url);
    await page.getByText(/not received the payment yet/).waitFor();
    assert.equal(await dialog.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS profile and payment return', width);
    await ctx.close();
  }
} finally { await browser.close(); }
