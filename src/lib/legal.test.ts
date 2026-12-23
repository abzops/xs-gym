import { describe, expect, it } from 'vitest';
import { LEGAL, legalBlockers, legalPlaceholders } from '../../supabase/functions/_shared/legal';

describe('legal wording (one file)', () => {
  it('lists every placeholder still to fill, so the release check stops', () => {
    const left = legalPlaceholders();
    expect(left).toEqual(expect.arrayContaining(['[date]', '[Name]', '[2 working days]', '[90 days]']));
    expect(left).not.toContain('[address]');
    expect(left).not.toContain('[phone]');
  });
  it('uses the approved refund text and never the old one', () => {
    expect(LEGAL.refundShort).toMatch(/^You had a free trial, so we don't refund if you change your mind\./);
    expect(JSON.stringify(LEGAL)).not.toMatch(/not refundable once a period has started/);
  });
  it('receipt wording: not registered under GST, never a tax invoice', () => {
    expect(LEGAL.receipt.gstLine).toBe('GST not charged. The supplier is not registered under GST.');
    expect(JSON.stringify(LEGAL.receipt)).not.toMatch(/tax invoice|GSTIN|CGST|SGST/i);
    expect(LEGAL.seller.name).toBe('Abhinand, trading as Xelorsoft');
  });
});

describe('no address; contact phones from one list (Abhinand, 23–24 Dec)', () => {
  it('no address anywhere', () => expect(JSON.stringify(LEGAL)).not.toMatch(/address\]|Address:/));
  it('two contact phones, from one list, on the legal pages', () => {
    expect(LEGAL.seller.phones.map((p) => p.number)).toEqual(['+91 79947 27876', '+91 95269 36920']);
    const flat = (t: string) => t.replace(/\u00a0/g, ' ');
    expect(flat(LEGAL.terms)).toContain('Phone: +91 79947 27876 (Abhinand), +91 95269 36920 (Shiva).');
    expect(flat(LEGAL.refundPolicy)).toContain('+91 79947 27876 (Abhinand), +91 95269 36920 (Shiva)');
    expect(JSON.stringify(LEGAL)).not.toMatch(/\[phone\]/);
    expect(legalBlockers().join(' ')).not.toMatch(/phone/i);
  });
  it('policy date and version must be set before a release', () => {
    const b = legalBlockers();
    expect(b).toContain('policy date (effective) is not set');
    expect(b.some((x) => /still a draft/.test(x))).toBe(true);
  });
});
