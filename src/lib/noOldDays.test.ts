// QA G4 fault 6: no screen or text may still say 3 extra days (the rule is one setting, now 2).
import { describe, expect, it } from 'vitest';

const files = import.meta.glob(['../features/admin/AdminPage.tsx', '../../docs/BILLING.md', '../features/billing/status.ts'],
  { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const read = (end: string) => Object.entries(files).find(([k]) => k.endsWith(end))?.[1] ?? '';

describe('no old extra-day numbers', () => {
  it('files were read', () => expect(Object.keys(files)).toHaveLength(3));
  it('Xelorsoft admin settings', () => expect(read('AdminPage.tsx')).not.toMatch(/total stays 3|\(3, Abhinand/));
  it('billing docs', () => expect(read('BILLING.md')).not.toMatch(/──3 days──|total is 3 extra days/));
  it('status texts take the number from the server', () => expect(read('status.ts')).not.toMatch(/\b3 extra days\b/));
});
