import { describe, expect, it } from 'vitest';
import { periodEnd, periodStart } from './periodDates';

const flat = (t: string) => t.replace(/\u00a0/g, ' ');
describe('paid period dates (one function for every screen)', () => {
  it('trial ends 31 Dec 23:59:59 → starts 1 January', () => expect(flat(periodStart('2026-12-31T23:59:59+05:30'))).toBe('1 January 2027'));
  it('ends 31 Jan 23:59:59 → 31 January', () => expect(flat(periodEnd('2027-01-31T23:59:59+05:30', '2026-12-31T23:59:59+05:30'))).toBe('31 January 2027'));
  it('same instant written in UTC', () => expect(flat(periodStart('2026-12-31T18:29:59Z'))).toBe('1 January 2027'));
  it('Malayalam', () => expect(flat(periodStart('2026-12-31T23:59:59+05:30', 'ml'))).toBe('2027 ജനുവരി 1'));
  it('starts at payment: clock time on both', () => {
    expect(flat(periodStart('2027-01-05T10:00:00+05:30'))).toBe('5 January 2027, 10:00 am');
    expect(flat(periodEnd('2027-02-05T10:00:00+05:30', '2027-01-05T10:00:00+05:30'))).toBe('5 February 2027, 9:59 am');
  });
  it('end alone at 23:59 shows no clock', () => expect(flat(periodEnd('2027-01-31T23:59:59+05:30', null))).toBe('31 January 2027'));
});
