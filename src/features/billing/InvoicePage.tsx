// Printable invoice or receipt for one XS Gym subscription payment.
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useParams } from 'react-router';
import { useGym } from '../../app/gym';
import { BackLink, Empty, Loading, Notice } from '../../components/ui';
import { loadInvoice } from '../../lib/billingApi';
import { dayOf, periodEnd, periodStart } from './periodDates';
import { subWords, type SubWords } from './subscriptionWords';
import { useLang } from '../../lib/lang';
import { errorMessage } from '../../lib/errors';
import { formatINR } from '../../lib/money';
import './billing.css';
import { LEGAL } from '../../../supabase/functions/_shared/legal';


export function InvoicePage() {
  const { gym } = useGym();
  const { invoiceId } = useParams();
  const [lang] = useLang();
  const w = subWords(lang).inv;
  const day = (iso: string | null | undefined) => (iso ? dayOf(iso, lang) : '');
  const inv = useQuery({ queryKey: ['saas-invoice', invoiceId], queryFn: () => loadInvoice(invoiceId!), enabled: !!invoiceId });
  if (inv.isPending) return <Loading rows={6} />;
  if (inv.error) return <Notice tone="bad">{errorMessage(inv.error)}</Notice>;
  const i = inv.data;
  if (!i) return <Empty title={w.notFound} />;
  // Not registered under GST: always a payment receipt, never a tax invoice or a GST line (legal drafts v2, Part 4).
  const gatewayId = i.saas_payments?.payment_id ?? null;
  const periodText = `${i.period_start ? periodStart(i.period_start, lang) : ''} – ${i.period_end ? periodEnd(i.period_end, i.period_start, lang) : ''}`;
  return (
    <div className="stack lg">
      <div className="page-head no-print">
        <BackLink to={`/g/${gym.slug}/billing`}>{w.back}</BackLink>
        <button className="btn" onClick={() => window.print()}><Printer size={16} /> {w.print}</button>
      </div>
      <article className="invoice" aria-label={w.receipt}>
        <div className="inv-head">
          <div>
            <h1 lang="en">{LEGAL.receipt.title}</h1>
            <div>{w.receiptNo} <b>{i.number}</b></div>
            <div>{w.date} {day(i.issued_at)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            {i.mode === 'test' && <div className="test-stamp">{w.testStamp}</div>}
            <div style={{ marginTop: 6 }}><b>{i.status === 'paid' ? w.paid : i.status === 'refunded' ? w.refunded : w.partly}</b></div>
          </div>
        </div>
        <div className="parties">
          <div>
            <b>{w.from}</b>
            <span lang="en">{LEGAL.seller.name}</span><br />
            {LEGAL.seller.email}
            {LEGAL.seller.phones.map((p) => <span key={p.number}><br />{p.number} ({p.name})</span>)}
          </div>
          <div>
            <b>{w.receivedFrom}</b>
            {i.customer.name}<br />
            {i.customer.phone}{i.customer.email ? ` · ${i.customer.email}` : ''}
          </div>
        </div>
        <table>
          <thead><tr><th>{w.forCol}</th><th className="n">{w.amount}</th></tr></thead>
          <tbody>
            {i.lines.map((l, n) => (
              <tr key={n}><td><span>{lineText(l.description, w)}</span>
                {/* The period goes under the description, so nothing is squeezed on a phone (QA, 24 Dec). */}
                <span className="inv-period-sm"><b>{w.period}:</b> {periodText}</span></td><td className="n">{formatINR(l.amount_paise, { showZeroPaise: true })}</td></tr>
            ))}
            {i.credit_paise > 0 && <tr><td>{w.credit}</td><td className="n">−{formatINR(i.credit_paise, { showZeroPaise: true })}</td></tr>}
            <tr className="total"><td>{w.total}</td><td className="n">{formatINR(i.total_paise, { showZeroPaise: true })}</td></tr>
            {i.refunded_paise > 0 && <tr><td>{w.refundedLine}</td><td className="n">−{formatINR(i.refunded_paise, { showZeroPaise: true })}</td></tr>}
          </tbody>
        </table>
        {/* Receipt wording is legal text (legal drafts Part 4): English until the lawyer and CA give a Malayalam version. */}
        <p className="fine" lang="en">
          {LEGAL.receipt.paidThrough} Payment ID: <b>{gatewayId ?? '—'}</b><br />
          <b>{LEGAL.receipt.gstLine}</b><br />
          {LEGAL.receipt.softwareLine}<br />
          {LEGAL.receipt.computerLine}
        </p>
      </article>
    </div>
  );
}

/** The plan line in the app's language: "XS Gym Starter — 1 month" (plan names stay as they are). */
function lineText(description: string, w: SubWords['inv']): string {
  const m = /^(XS Gym \S+(?: \S+)?) — (\d+) months?$/.exec(description);
  return m ? `${m[1]} — ${w.months(Number(m[2]))}` : description;
}
