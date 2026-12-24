// QA G4 fault 6: no screen or text may still say 3 extra days (the rule is one setting, now 2).
import { describe, expect, it } from 'vitest';

const files = import.meta.glob(['../features/admin/AdminPage.tsx', '../../docs/BILLING.md', '../features/billing/status.ts'],
  { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const read = (end: string) => Object.entries(files).find(([k]) => k.endsWith(end))?.[1] ?? '';

// The database's payment terms text (last migration that sets it) and the app's own sentence.
const migrations = import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const lastTerms = Object.keys(migrations).sort().map((k) => [...migrations[k].matchAll(/(?:payment_terms\s+text not null default|payment_terms set default|set payment_terms\s*=)\s*'([^']+)'/g)].map((m) => m[1]))
  .flat().filter((t) => t.startsWith('Plans are prepaid')).pop() ?? '';
const subWords = import.meta.glob('../features/billing/subscriptionWords.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('no old extra-day numbers in the database text', () => {
  it('the payment terms text was found', () => expect(lastTerms).toMatch(/^Plans are prepaid/));
  it('it says 2 more days, never 3', () => { expect(lastTerms).not.toMatch(/3 more days/); expect(lastTerms).toMatch(/2 more days/); });
  it('it says a cancelled plan gets the same days', () => expect(lastTerms).toMatch(/also after cancelling/));
  it('the app writes the number from the setting', () => {
    const src = Object.values(subWords)[0];
    expect(src).toMatch(/paymentTerms: \(n: number\)/);
    expect(src).not.toMatch(/full access for 3 more days/);
  });
});

describe('no old extra-day numbers', () => {
  it('files were read', () => expect(Object.keys(files)).toHaveLength(3));
  it('Xelorsoft admin settings', () => expect(read('AdminPage.tsx')).not.toMatch(/total stays 3|\(3, Abhinand/));
  it('billing docs', () => expect(read('BILLING.md')).not.toMatch(/──3 days──|total is 3 extra days/));
  it('status texts take the number from the server', () => expect(read('status.ts')).not.toMatch(/\b3 extra days\b/));
});
