import { describe, expect, it } from 'vitest';
import { LEGAL, legalBlockers, legalPlaceholders } from '../../supabase/functions/_shared/legal';

describe('legal wording (one file)', () => {
  it('is the final text: no placeholder, a real date and version', () => {
    expect(legalPlaceholders()).toEqual([]);
    expect(legalBlockers()).toEqual([]);
    expect(LEGAL.version).toBe('2026-12-29-v1');
    expect(LEGAL.terms).toContain('Effective 29 December 2026.');
    expect(LEGAL.refundPolicy).toContain('Effective 29 December 2026. Seller: Abhinand, trading as Xelorsoft.');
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
    for (const t of [LEGAL.terms, LEGAL.refundPolicy]) expect(t).toContain('Write to support@xelorsoft.com. We confirm your complaint within 48 hours and answer within one month.');
    expect(JSON.stringify(LEGAL)).not.toMatch(/Grievance|sole proprietorship/);
  });
});
