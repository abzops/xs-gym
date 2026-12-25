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

describe('no address; no personal phones (Abhinand, 23–25 Dec)', () => {
  it('no address anywhere', () => expect(JSON.stringify(LEGAL)).not.toMatch(/address\]|Address:/));
  it('no phone number at all until the business number is set (Abhinand, 25 Dec)', () => {
    expect(LEGAL.seller.phones).toEqual([]);
    expect(JSON.stringify(LEGAL)).not.toMatch(/Phone:|\[phone\]|\+91|[6-9]\d{4}[\s\u00a0-]?\d{5}/);
    expect(LEGAL.terms).toContain('Sold by Abhinand, trading as Xelorsoft. Email: support@xelorsoft.com.');
    expect(LEGAL.terms).not.toMatch(/Siva|Shiva|sole proprietorship/);
    expect(LEGAL.refundPolicy).toContain('[Name], Grievance Officer, support@xelorsoft.com.');
    expect(legalBlockers().join(' ')).not.toMatch(/phone/i);
  });
  it('policy date and version must be set before a release', () => {
    const b = legalBlockers();
    expect(b).toContain('policy date (effective) is not set');
    expect(b.some((x) => /still a draft/.test(x))).toBe(true);
  });
});
