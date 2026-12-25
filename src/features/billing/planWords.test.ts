import { describe, expect, it, vi } from 'vitest';
import type { Feature, PublicPlan } from '../../lib/billingApi';
import { subWords } from './subscriptionWords';

// The cards import the API client, which needs an address; nothing is called.
vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test'); vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test');
const { planLines } = await import('./PlanCards');

const f = (key: string, gated: boolean, available = true) => ({ key, label: key === 'priority_support' ? 'Priority WhatsApp support' : key, gated, available }) as unknown as Feature;
const plan = (id: string, rank: number, on: boolean) => ({ id, name: id === 'pro' ? 'Pro' : 'Growth', rank, member_limit: null, staff_limit: 20,
  addons: id === 'pro' ? ['extra_branch'] : [], features: { analytics: true, priority_support: on } }) as unknown as PublicPlan;

// CEO, 24 Dec 2026: the app claims only what is true today.
describe('plan cards claim only what is so', () => {
  const plans = [plan('growth', 2, false), plan('pro', 3, true)];
  const features = [f('analytics', true), f('priority_support', false), f('multi_branch', false, false)];
  it('no "most popular" and no priority support, in both languages', () => {
    for (const lang of ['en', 'ml'] as const) {
      const w = subWords(lang);
      const text = [...planLines(plans[1], features, plans, lang).map((l) => l.text), w.recommended, w.tagline('pro', 'No member limit, more staff and priority support')].join(' | ');
      expect(text).not.toMatch(/popular|priority|WhatsApp|coming soon|multi_branch|ഉടൻ വരും|ആദ്യം മറുപടി|കൂടുതൽ പേർ/i);
      expect(text).not.toMatch(/plus:|കൂടാതെ:/);   // nothing ready to add after "Everything in Growth"
    }
    expect(subWords('en').recommended).toBe('Recommended');
  });
});
