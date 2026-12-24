import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { subWords } from './subscriptionWords';

// QA, 24 Dec 2026: on the last day of a trial the side menu said "Trial ends in 0 days".
describe('last day of a trial', () => {
  it('says today, never 0 days', () => {
    for (const lang of ['en', 'ml'] as const) {
      const w = subWords(lang);
      for (const text of [w.bannerTrial(0), w.trialLeft(0, '31 December 2026')]) {
        expect(text).toMatch(/today|ഇന്ന്/);
        expect(text).not.toMatch(/\b0\b/);
      }
      expect(w.bannerTrial(1)).toMatch(/tomorrow|നാളെ/);
      expect(w.bannerTrial(5)).toContain('5');
    }
  });
  it('the side menu has the same rule', () => {
    expect(readFileSync('src/app/Shell.tsx', 'utf8')).toMatch(/Trial ends \{trialDays <= 0 \? 'today'/);
  });
});
