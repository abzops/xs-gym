import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { LEGAL } from '../../../supabase/functions/_shared/legal';
import { LegalPage } from './LegalPage';

const plain = (t: string) => t.replace(/\s+/g, ' ').trim();

describe('legal pages show the text in its own order (QA, 27 Dec)', () => {
  for (const [doc, src] of [['terms', LEGAL.terms], ['refunds', LEGAL.refundPolicy]] as const) {
    it(`${doc}: every line, in the same order as the legal text`, () => {
      const html = renderToStaticMarkup(<MemoryRouter><LegalPage doc={doc} /></MemoryRouter>);
      const article = html.slice(html.indexOf('<article>'), html.indexOf('</article>'));
      const shown = plain(article.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      expect(shown).toBe(plain(src.replace(/^(## |- )/gm, '')));
    });
  }
});
