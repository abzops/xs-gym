// Terms and Refund policy pages, and the three links shown before payment.
// All wording comes from supabase/functions/_shared/legal.ts.
import { Fragment } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/ui';
import { LEGAL } from '../../../supabase/functions/_shared/legal';
import './legal.css';

/** Full address of a legal page (app pages honour the app's base path). */
export const legalHref = (k: keyof typeof LEGAL.links) => (LEGAL.links[k].startsWith('http') ? LEGAL.links[k] : `${import.meta.env.BASE_URL}${LEGAL.links[k]}`);

export function LegalLinks() {
  return (
    <p className="legal-links" lang="en">{/* names of the legal pages: English until the lawyer gives Malayalam */}
      <a href={legalHref('terms')} target="_blank" rel="noopener">Terms</a>
      <a href={legalHref('refunds')} target="_blank" rel="noopener">Refund and Cancellation Policy</a>
      <a href={legalHref('privacy')} target="_blank" rel="noopener">Privacy Policy</a>
    </p>
  );
}

/** Plain-text rendering: "## " headings, "- " bullets, blank lines between paragraphs. */
function Text({ src }: { src: string }) {
  return (
    <>
      {src.split(/\n{2,}/).map((block, i) => {
        const lines = block.split('\n');
        return (
          <Fragment key={i}>
            {lines.map((l, j) => { // in the order of the text: a sentence before its list stays before it
              if (l.startsWith('## ')) return i === 0 && j === 0 ? <h1 key={j}>{l.slice(3)}</h1> : <h2 key={j}>{l.slice(3)}</h2>;
              if (!l.startsWith('- ')) return <p key={j}>{l}</p>;
              if (lines[j - 1]?.startsWith('- ')) return null; // part of the list that began above
              const end = lines.findIndex((x, k) => k > j && !x.startsWith('- '));
              return <ul key={j}>{lines.slice(j, end < 0 ? undefined : end).map((x, k) => <li key={k}>{x.slice(2)}</li>)}</ul>;
            })}
          </Fragment>
        );
      })}
    </>
  );
}

export function LegalPage({ doc }: { doc: 'terms' | 'refunds' }) {
  return (
    <main className="legal-page">
      <Link to="/" aria-label="XS Gym home"><Logo width={120} /></Link>
      <article><Text src={doc === 'terms' ? LEGAL.terms : LEGAL.refundPolicy} /></article>
      <footer className="muted">
        <span>Version {LEGAL.version} · {LEGAL.seller.name}</span>
        <span><a href={`mailto:${LEGAL.seller.email}`}>{LEGAL.seller.email}</a></span>
        {LEGAL.seller.phones.map((p) => <span key={p.number}><a href={`tel:${p.number.replace(/\s/g, '')}`}>{p.number}</a> ({p.name})</span>)}
        <LegalLinks />
      </footer>
    </main>
  );
}
export default LegalPage;
