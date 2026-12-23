import { describe, expect, it } from 'vitest';
import { LEGAL, legalPlaceholders } from '../../supabase/functions/_shared/legal';

describe('legal wording (one file)', () => {
  it('lists every placeholder still to fill, so the release check stops', () => {
    const left = legalPlaceholders();
    expect(left).toEqual(expect.arrayContaining(['[address]', '[phone]', '[date]', '[Name]', '[2 working days]', '[90 days]']));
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
