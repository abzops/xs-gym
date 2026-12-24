// Printable invoice or receipt for one XS Gym subscription payment.
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useParams } from 'react-router';
import { useGym } from '../../app/gym';
import { BackLink, Empty, Loading, Notice } from '../../components/ui';
import { loadInvoice } from '../../lib/billingApi';
import { formatDate } from '../../lib/dates';
import { periodEnd, periodStart } from './periodDates';
import { errorMessage } from '../../lib/errors';
import { formatINR } from '../../lib/money';
import './billing.css';
import { LEGAL } from '../../../supabase/functions/_shared/legal';

const day = (iso: string | null | undefined) => (iso ? formatDate(iso.slice(0, 10)) : '');

export function InvoicePage() {
  const { gym } = useGym();
  const { invoiceId } = useParams();
  const inv = useQuery({ queryKey: ['saas-invoice', invoiceId], queryFn: () => loadInvoice(invoiceId!), enabled: !!invoiceId });
  if (inv.isPending) return <Loading rows={6} />;
  if (inv.error) return <Notice tone="bad">{errorMessage(inv.error)}</Notice>;
  const i = inv.data;
  if (!i) return <Empty title="Invoice not found" />;
  // Not registered under GST: always a payment receipt, never a tax invoice or a GST line (legal drafts v2, Part 4).
  const gatewayId = i.saas_payments?.payment_id ?? null;
  return (
    <div className="stack lg">
      <div className="page-head no-print">
        <BackLink to={`/g/${gym.slug}/billing`}>Subscription</BackLink>
        <button className="btn" onClick={() => window.print()}><Printer size={16} /> Print or save PDF</button>
      </div>
      <article className="invoice" aria-label="Payment receipt">
        <div className="inv-head">
          <div>
            <h1>{LEGAL.receipt.title}</h1>
            <div>Receipt no. <b>{i.number}</b></div>
            <div>Date {day(i.issued_at)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            {i.mode === 'test' && <div className="test-stamp">TEST — NOT A REAL PAYMENT</div>}
            <div style={{ marginTop: 6 }}><b>{i.status === 'paid' ? 'PAID' : i.status === 'refunded' ? 'REFUNDED' : 'PARTLY REFUNDED'}</b></div>
          </div>
        </div>
        <div className="parties">
          <div>
            <b>From</b>
            {LEGAL.seller.name}<br />
            {LEGAL.seller.email}
            {LEGAL.seller.phones.map((p) => <span key={p.number}><br />{p.number} ({p.name})</span>)}
          </div>
          <div>
            <b>Received from</b>
            {i.customer.name}<br />
            {i.customer.phone}{i.customer.email ? ` · ${i.customer.email}` : ''}
          </div>
        </div>
        <table>
          <thead><tr><th>For</th><th>Period</th><th className="n">Amount</th></tr></thead>
          <tbody>
            {i.lines.map((l, n) => (
              <tr key={n}><td>{l.description}</td><td>{i.period_start ? periodStart(i.period_start) : ''} – {i.period_end ? periodEnd(i.period_end, i.period_start) : ''}</td><td className="n">{formatINR(l.amount_paise, { showZeroPaise: true })}</td></tr>
            ))}
            {i.credit_paise > 0 && <tr><td colSpan={2}>Credit for unused days of the old plan</td><td className="n">−{formatINR(i.credit_paise, { showZeroPaise: true })}</td></tr>}
            <tr className="total"><td colSpan={2}>Total paid</td><td className="n">{formatINR(i.total_paise, { showZeroPaise: true })}</td></tr>
            {i.refunded_paise > 0 && <tr><td colSpan={2}>Refunded</td><td className="n">−{formatINR(i.refunded_paise, { showZeroPaise: true })}</td></tr>}
          </tbody>
        </table>
        <p className="fine">
          {LEGAL.receipt.paidThrough} Payment ID: <b>{gatewayId ?? '—'}</b><br />
          <b>{LEGAL.receipt.gstLine}</b><br />
          {LEGAL.receipt.softwareLine}<br />
          {LEGAL.receipt.computerLine}
        </p>
      </article>
    </div>
  );
}
