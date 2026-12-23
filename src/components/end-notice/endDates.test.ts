import { describe, expect, it } from 'vitest';
import { dateTimeEn, dateTimeMl } from './endDates';

const LAST = '2027-01-02T23:59:59+05:30';   // CHAOS COMBAT: trial ends 31 Dec, last day 2 Jan
describe('plan-end notice dates (India time)', () => {
  it('English', () => expect(dateTimeEn(LAST)).toBe('2 Jan, 11:59 pm'));
  it('Malayalam', () => expect(dateTimeMl(LAST)).toBe('ജനുവരി 2, രാത്രി 11:59'));
  it('same instant in UTC gives the same India date', () => expect(dateTimeEn('2027-01-02T18:29:59Z')).toBe('2 Jan, 11:59 pm'));
  it('morning', () => expect(dateTimeMl('2027-01-05T09:05:00+05:30')).toBe('ജനുവരി 5, രാവിലെ 9:05'));
});
