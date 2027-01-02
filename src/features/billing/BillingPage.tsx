// Settings → Subscription (/g/:slug/billing). Status, usage, plans, checkout via
// Razorpay payment link, scheduled changes, cancel/resume, billing details,
// invoices. The owner (billing.manage) acts; other staff see a summary.
// Nothing here grants access: the server confirms every payment with Razorpay.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CircleCheck, CreditCard, Download, FileText, MessageCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useGym } from '../../app/gym';
import { Field, Loading, Notice, Sheet, useToast } from '../../components/ui';
import {
  cancelPlanChange, cancelSubscription, checkSubscriptionPayment, isComplimentary, loadBillingProfile, loadInvoices, loadPricing,
  loadSubscriptionPayments, quoteCheckout, resumeSubscription, saveBillingProfile, startCheckout,
  STATE_TONE, canBuy, NOT_OFFERED_YET, type BillingProfile, type Cycle, type Entitlements, type Pricing, type PublicPlan, type SaasPayment,
} from '../../lib/billingApi';
import { csvAmount, downloadCSV } from '../../lib/csv';
import { errorMessage } from '../../lib/errors';
import { formatINR } from '../../lib/money';
import { supabase } from '../../lib/supabase';
import './billing.css';
import '../settings/profile.css';
import { CycleSwitch, PlanCards, taxLine } from './PlanCards';
import { statusLine } from './status';
import { biggerGym, paidPlanId } from './noticePrice';
import { LEGAL } from '../../../supabase/functions/_shared/legal';
import { LegalLinks, legalHref } from '../legal/LegalPage';
import { LangSwitch } from '../../components/end-notice/LangSwitch';
import { dateTimeEn, dateTimeMl } from '../../components/end-notice/endDates';
import { useLang, type Lang } from '../../lib/lang';
import { billingWords, type BillingWords } from './billingWords';
import { dayOf, endDay, periodDay, periodEnd, periodStart } from './periodDates';
import { subWords, type SubWords } from './subscriptionWords';

// One date function for every screen (periodDates.ts): ends show the last day covered, other dates the day they happened.
const endIn = (lang: Lang) => (iso: string | null | undefined) => (iso && iso !== 'infinity' ? endDay(iso, lang) : '');
const dayIn = (lang: Lang) => (iso: string | null | undefined) => (iso ? dayOf(iso, lang) : '');

const PAY_TONE: Record<SaasPayment['status'], string> = { paid: 'ok', created: 'warn', expired: 'neutral', cancelled: 'neutral', failed: 'bad' };

/** Payments whose receipt sheet was already shown since the app was opened. */
const receiptsShown = new Set<string>();

export function BillingPage() {
  const { gym, can, entitlements: ent, canWrite } = useGym();
  const owner = can('billing.manage');
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const returned = params.get('billing');
  const [cycle, setCycle] = useState<Cycle>(ent?.billing_cycle ?? 'monthly');
  const [choice, setChoice] = useState<PublicPlan | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [lang, setLang] = useLang();
  const w = billingWords(lang);
  const sw = subWords(lang);
  const day = dayIn(lang);
  const end = endIn(lang);

  const pricing = useQuery({ queryKey: ['public-pricing'], queryFn: loadPricing, staleTime: 5 * 60_000 });
  const payments = useQuery({ queryKey: ['saas-payments', gym.id], queryFn: () => loadSubscriptionPayments(gym.id), enabled: owner });
  const invoices = useQuery({ queryKey: ['saas-invoices', gym.id], queryFn: () => loadInvoices(gym.id), enabled: owner });
  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: ['gym'] }), qc.invalidateQueries({ queryKey: ['saas-payments', gym.id] }),
      qc.invalidateQueries({ queryKey: ['saas-invoices', gym.id] }), qc.invalidateQueries({ queryKey: ['my-profile', gym.id] })]);
  };

  // Back from Razorpay: confirm on the server, then refresh.
  const [result, setResult] = useState<Awaited<ReturnType<typeof checkSubscriptionPayment>> | null>(null);
  const check = useMutation({
    mutationFn: (id: string) => checkSubscriptionPayment(gym.id, id),
    onSuccess: async (r) => { setResult(r); await refresh(); },
  });
  // Confirmed payment: a receipt sheet until the owner taps Done. Once only: Back to this address must not open it again.
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  useEffect(() => {
    if (result?.status !== 'paid' || result.grants_access === false || !returned || receiptsShown.has(returned)) return;
    receiptsShown.add(returned);
    setReceiptFor(returned);
  }, [result, returned]);
  const dismissReceipt = () => { setReceiptFor(null); setParams(new URLSearchParams(), { replace: true }); };
  const receipt = payments.data?.find((p) => p.id === receiptFor && p.status === 'paid');
  const checked = useRef<string | null>(null);
  useEffect(() => {
    if (!returned || !owner || checked.current === returned) return;
    checked.current = returned;
    check.mutate(returned);
    const next = new URLSearchParams();
    next.set('billing', returned);
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returned, owner]);

  const resume = useMutation({ mutationFn: () => resumeSubscription(gym.id), onSuccess: async () => { await refresh(); toast(sw.toastResumed); } });
  const undoChange = useMutation({ mutationFn: () => cancelPlanChange(gym.id), onSuccess: async () => { await refresh(); toast(sw.toastUndo); } });

  if (!ent) return <Notice tone="warn">{sw.notAvailable}</Notice>;
  const currentPlan = pricing.data?.plans.find((p) => p.id === ent.plan_id);
  const rankOf = (id: string | null | undefined) => pricing.data?.plans.find((p) => p.id === id)?.rank ?? (id === 'launch' ? 2 : id === 'pilot' ? 4 : 0);
  const paidPeriod = !!ent.current_period_end && ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'].includes(ent.effective_state) && !isComplimentary(ent);
  const actionFor = (p: PublicPlan) => {
    const price = cycle === 'monthly' ? p.monthly_paise : p.annual_paise;
    if (!owner) return null;
    if (!price) return <button className="btn block" disabled>{sw.notSoldBtn(cycle !== 'monthly')}</button>;
    // A gym bigger than this plan: no pay button and no trial line; a box to write to us (spec 6a).
    // The plan the gym pays for can always be renewed, whatever the limits (2 Jan).
    if (!fitsPlan(p, ent) && paidPlanId(ent) !== p.id) {
      const contact = pricing.data?.terms.more_contact ?? pricing.data?.terms.support_email ?? 'support@xelorsoft.com';
      const [user, host] = contact.split('@');
      return (
        <div className="bigger-gym" data-testid="bigger-gym">
          <p className="bigger-title"><b>{sw.biggerTitle(p.name)}</b></p>
          <p>{sw.biggerText(p.name, p.member_limit === null ? '∞' : p.member_limit.toLocaleString('en-IN'), p.staff_limit ?? 0, {
            members: p.member_limit !== null && ent.usage.members > p.member_limit ? ent.usage.members : null,
            staff: p.staff_limit !== null && ent.usage.staff > p.staff_limit ? ent.usage.staff : null })}</p>
          <a className="btn block bigger-write" href={`mailto:${contact}`}><MessageCircle size={18} aria-hidden /> {sw.writeToUs}</a>
          <p className="bigger-address">{user}{host !== undefined && <>@<wbr />{host}</>}</p>
        </div>
      );
    }
    // Every plan can be paid now (QA 8, 9, small 2): a smaller plan or cycle is added after the paid time.
    let label = w.choose(p.name, formatINR(price));
    if (paidPeriod && ent.plan_id === p.id && ent.billing_cycle === cycle) label = w.payNext(formatINR(price));
    else if (paidPeriod && ent.effective_state === 'ACTIVE' && (rankOf(p.id) > rankOf(ent.plan_id) || (p.id === ent.plan_id && cycle === 'annual' && ent.billing_cycle === 'monthly'))) label = w.upgradeTo(p.name, formatINR(price));
    const btn = <button className={`btn block plan-go ${p.id === pricing.data?.plans.find(canBuy)?.id ? 'primary' : ''}`} onClick={() => setChoice(p)}>{label}</button>;
    // The trial line stands in the Starter card, directly above its button (spec 6a), for a gym on or after its trial.
    const lost = (ent.state === 'TRIALING' || ent.end_notice?.kind === 'trial') && pricing.data ? lostFeatures(p, ent, pricing.data) : 0;
    return lost ? <><p className="trial-only" data-testid="trial-only">{sw.trialOnly}</p>{btn}</> : btn;
  };

  // While a plan-end notice is active the plans come straight after the card (fix 5).
  const notice = ent.end_notice ?? null;
  const ended = !!notice && notice.stage !== 'ending';
  const byText = notice ? (lang === 'ml' ? dateTimeMl(notice.pay_by) : dateTimeEn(notice.pay_by)) : '';
  const big = owner && !!biggerGym(ent, pricing.data);
  const membersPct = ent.limits.members ? Math.min(100, Math.round((ent.usage.members / ent.limits.members) * 100)) : 0;
  const staffPct = ent.limits.staff ? Math.min(100, Math.round((ent.usage.staff / ent.limits.staff) * 100)) : 0;

  const plans = owner && (
        <section className="stack" aria-label={sw.plansLabel}>
          <div className="card-head"><h2>{paidPeriod && !ended ? w.changeOrRenew : w.choosePlan}</h2></div>
          {pricing.isPending ? <Loading rows={4} /> : pricing.error ? <Notice tone="bad">{errorMessage(pricing.error)}</Notice> : (
            <>
              <CycleSwitch cycle={cycle} onChange={setCycle} pricing={pricing.data} lang={lang} />
              <PlanCards pricing={pricing.data} cycle={cycle} current={currentPlan && paidPeriod ? ent.plan_id : null} action={actionFor} compact={!!notice} lang={lang} />
              <p className="terms">{taxLine(pricing.data.terms, lang)} {sw.noRenewLong}</p>
            </>
          )}
        </section>
      
  );

  return (
    <div className="stack lg" style={{ maxWidth: 1080 }}>
      <div className="page-head billing-head"><h1>{w.pageTitle}</h1><LangSwitch lang={lang} onChange={setLang} /></div>

      {returned && owner && <ReturnState w={w} lang={lang} pending={check.isPending} error={check.isError ? errorMessage(check.error) : null}
        result={result} amount={receipt ? formatINR(receipt.amount_paise) : null} email={pricing.data?.terms.support_email ?? 'support@xelorsoft.com'}
        onCheck={() => check.mutate(returned)} />}

      {ended ? (
        <section className="sub-hero ended" aria-label={sw.currentSub} data-testid="sub-card">
          <h2>{notice!.stage === 'view_only' ? w.cardViewOnly : w.cardEnded(notice!.kind === 'trial')}</h2>
          <p className="ended-text">{big
            ? (notice!.stage === 'view_only' ? sw.biggerCardViewOnly : sw.biggerCardEnded(byText))
            : notice!.stage === 'view_only' ? w.cardViewOnlyText : w.cardEndedText(byText)}</p>
        </section>
      ) : (
      <section className="sub-hero" aria-label={sw.currentSub} data-testid="sub-card">
        <span className="eyebrow">{sw.eyebrow}</span>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <h2>{ent.plan_name ?? 'XS Gym'}{ent.billing_cycle && paidPeriod ? <small style={{ fontWeight: 500, fontSize: '1rem' }}> · {ent.billing_cycle === 'annual' ? sw.yearly : sw.monthly}</small> : null}</h2>
          <span className={`badge ${isComplimentary(ent) ? 'ok' : STATE_TONE[ent.effective_state]}`}>{isComplimentary(ent) ? sw.complimentary : sw.state[ent.effective_state]}</span>
        </div>
        <span className="when">{statusLine(ent, lang)}</span>
        {ent.upcoming && <span className="when upcoming" data-testid="upcoming">{w.upcoming(ent.upcoming.plan_name, ent.upcoming.cycle === 'annual' ? w.yearly : w.monthly, periodStart(ent.upcoming.starts_at, lang))}</span>}
        {ent.provisional && ent.effective_state !== 'TRIALING' && <span className="provisional-pill">{sw.provisionalTerms}</span>}
      </section>
      )}

      {owner && receiptFor && receiptFor === returned && result?.status === 'paid' && (
        <Sheet title={w.paidTitle} onClose={dismissReceipt} closeLabel={sw.close}>
          <div className="stack lg gym-receipt">
            <CircleCheck size={52} strokeWidth={1.7} aria-hidden />
            <div role="status">
              <h2>{receipt ? w.paidAmount(formatINR(receipt.amount_paise)) : w.paidTitle}</h2>
              <p className="muted">{gym.name}</p>
            </div>
            <div className="profile-plan">
              <strong>XS Gym{ent?.plan_name ? ' ' + ent.plan_name : ''}{receipt ? ` · ${sw.receiptCycle(receipt.months >= 12)}` : ''}</strong>
              {result.paid_until && <p>{w.worksUntil(periodEnd(result.paid_until, receipt?.period_start, lang))}</p>}
              {result.invoice && <p>{w.receiptNo} {result.invoice}</p>}
              {receipt?.mode === 'test' && <small>{w.testPayment}</small>}
            </div>
            <button type="button" className="btn primary" onClick={dismissReceipt}>{w.done}</button>
          </div>
        </Sheet>
      )}
      {!canWrite && !notice && (
        <Notice tone="warn">
          {sw.paused} {owner ? sw.pausedOwner : sw.pausedStaff}
        </Notice>
      )}

{notice && plans}
      <section className="card stack">
        <h2>{sw.usage}</h2>
        <div className="meters">
          <div className={`meter ${membersPct >= 100 ? 'full' : membersPct >= 85 ? 'near' : ''}`}>
            <div className="label"><span>{sw.activeMembers}</span><b>{ent.usage.members.toLocaleString('en-IN')}{ent.limits.members ? sw.of(ent.limits.members.toLocaleString('en-IN')) : sw.noLimit}</b></div>
            <div className="bar" aria-hidden><span style={{ width: `${ent.limits.members ? membersPct : 6}%` }} /></div>
          </div>
          <div className={`meter ${staffPct >= 100 ? 'full' : staffPct >= 85 ? 'near' : ''}`}>
            <div className="label"><span>{sw.staffLogins}</span><b>{ent.usage.staff}{ent.limits.staff !== null ? sw.of(String(ent.limits.staff)) : sw.noLimit}</b></div>
            <div className="bar" aria-hidden><span style={{ width: `${ent.limits.staff ? staffPct : 6}%` }} /></div>
          </div>
        </div>
        {ent.pending_plan_id && (
          <Notice tone="info">
            <CalendarClock size={15} /> {sw.moving(pricing.data?.plans.find((p) => p.id === ent.pending_plan_id)?.name ?? ent.pending_plan_id ?? '',
              ent.pending_cycle ? ` (${ent.pending_cycle === 'annual' ? sw.yearly : sw.monthly})` : '', end(ent.current_period_end))}{' '}
            {owner && <button className="btn small" onClick={() => undoChange.mutate()} disabled={undoChange.isPending}>{sw.keepCurrent}</button>}
          </Notice>
        )}
      </section>

{!notice && plans}
      {owner && <BillingDetails sw={sw} />}

      {owner && (
        <section className="card flush">
          <div className="card-head" style={{ padding: '16px 16px 0' }}><h2>{sw.invoicesTitle}</h2></div>
          {invoices.isPending || payments.isPending ? <div style={{ padding: 16 }}><Loading rows={2} /></div> : (
            <ul className="list">
              {(invoices.data ?? []).map((i) => (
                <li key={i.id}>
                  <Link className="item" to={`/g/${gym.slug}/billing/invoice/${i.id}`}>
                    <FileText size={20} />
                    <span className="main-col">
                      <span className="title">{i.number}</span>
                      <span className="meta">{day(i.issued_at)} · {i.doc_type === 'tax_invoice' ? sw.taxInvoice : sw.receipt}{i.mode === 'test' ? ` · ${sw.test}` : ''}</span>
                    </span>
                    <span className="end-col">
                      <span className="num" style={{ fontWeight: 600 }}>{formatINR(i.total_paise)}</span>
                      {i.status !== 'paid' && <span className="badge warn">{i.status === 'refunded' ? sw.refunded : sw.partRefunded}</span>}
                    </span>
                  </Link>
                </li>
              ))}
              {(payments.data ?? []).filter((p) => p.status !== 'paid').slice(0, 6).map((p) => (
                <li key={p.id}>
                  <div className="item">
                    <CreditCard size={20} />
                    <span className="main-col">
                      <span className="title">{formatINR(p.amount_paise)} · {sw.months(p.months)}</span>
                      <span className="meta">{day(p.created_at)}{p.failure_reason ? ` · ${p.failure_reason}` : ''}</span>
                    </span>
                    <span className="end-col"><span className={`badge ${PAY_TONE[p.status]}`}>{sw.pay[p.status]}</span></span>
                  </div>
                </li>
              ))}
              {!invoices.data?.length && !payments.data?.length && <li><div className="item"><span className="main-col"><span className="meta">{sw.noPayments}</span></span></div></li>}
            </ul>
          )}
        </section>
      )}

      {owner && !canWrite && <ExportCard sw={sw} />}

      {owner && (
        <section className="card stack">
          <h2>{sw.cancelTitle}</h2>
          {ent.effective_state === 'CANCELED' ? (
            <>
              <p className="terms">{sw.cancelledKeep(end(ent.cancel_effective_at), ent.extra_days ?? 2)}</p>
              <div className="row"><button className="btn primary" onClick={() => resume.mutate()} disabled={resume.isPending}>{sw.resume}</button></div>
              {resume.error && <Notice tone="bad">{errorMessage(resume.error)}</Notice>}
            </>
          ) : ['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'].includes(ent.effective_state) && !isComplimentary(ent) ? (
            <>
              <p className="terms">{sw.cancelText(ent.effective_state === 'TRIALING', ent.extra_days ?? 2)}</p>
              <div className="row"><button className="btn danger" onClick={() => setCancelling(true)}>{sw.cancelBtn}</button></div>
            </>
          ) : <p className="terms">{sw.nothingToCancel}</p>}
          {/* Payment terms in the app's language with the extra days from the setting; the refund text is legal text (English until the lawyer gives Malayalam). */}
          {pricing.data && <p className="terms" data-testid="payment-terms"><ShieldCheck size={14} /> {sw.paymentTerms(pricing.data.terms.grace_days)} <span lang="en">{LEGAL.refundShort} <a href={legalHref('refunds')} target="_blank" rel="noopener">Full refund policy</a>.</span> {sw.questions} <a href={`mailto:${LEGAL.seller.email}`}>{LEGAL.seller.email}</a></p>}
        </section>
      )}

      {!owner && <p className="terms">{sw.ownerOnly}</p>}

      {choice && <CheckoutSheet lang={lang} plan={choice} cycle={cycle} onClose={() => setChoice(null)} />}
      {cancelling && <CancelSheet sw={sw} extraDays={ent.extra_days ?? 2} onClose={() => setCancelling(false)} onDone={async () => { setCancelling(false); await refresh(); toast(sw.toastCancelled); }} />}
    </div>
  );
}

type ReturnResult = Awaited<ReturnType<typeof checkSubscriptionPayment>>;

/** Back from Razorpay: one message, nothing to pay above it (fix 13). */
function ReturnState({ w, lang, pending, error, result, amount, email, onCheck }: {
  w: BillingWords; lang: Lang; pending: boolean; error: string | null; result: ReturnResult | null; amount: string | null; email: string; onCheck: () => void;
}) {
  if (pending) return <div data-testid="return-state"><Notice>{w.checking}</Notice></div>;
  if (error) return <div data-testid="return-state"><Notice tone="bad">{error}</Notice></div>;
  if (!result) return null;
  if (result.status === 'paid' && result.grants_access === false) return <div data-testid="return-state"><Notice tone="warn">{w.testNoChange(result.invoice ?? '')}</Notice></div>;
  if (result.status === 'paid') {
    return (
      <div data-testid="return-state"><Notice tone="ok">
        <b>{w.paidTitle}</b>{amount ? ` · ${w.paidAmount(amount)}` : ''}{result.paid_until ? ` · ${w.worksUntil(periodEnd(result.paid_until, null, lang))}` : ''}
      </Notice></div>
    );
  }
  if (result.status === 'created') {
    return (
      <div data-testid="return-state"><Notice tone="warn">
        <span className="return-wait">
          <span><b>{w.notConfirmedTitle}</b> {w.notConfirmedText(email)}</span>
          <button type="button" className="btn check-again" onClick={onCheck}><RefreshCw size={16} /> {w.checkAgain}</button>
        </span>
      </Notice></div>
    );
  }
  return <div data-testid="return-state"><Notice tone="warn">{w.cancelled}</Notice></div>;
}

/** Does the gym's present use fit this plan's limits? */
function fitsPlan(p: PublicPlan, ent: Entitlements) {
  return (p.member_limit === null || ent.usage.members <= p.member_limit) && (p.staff_limit === null || ent.usage.staff <= p.staff_limit);
}
/** How many features the gym has now (a trial has everything) that this plan doesn't have. */
function lostFeatures(p: PublicPlan, ent: Entitlements, pricing: Pricing): number {
  return pricing.features
    .filter((f) => f.gated && f.available && !NOT_OFFERED_YET.has(f.key) && f.key !== 'priority_support')
    .filter((f) => ent.features[f.key as keyof Entitlements['features']] !== false && p.features[f.key as keyof PublicPlan['features']] === false).length;
}

function CheckoutSheet({ lang, plan, cycle, onClose }: { lang: Lang; plan: PublicPlan; cycle: Cycle; onClose: () => void }) {
  const { gym } = useGym();
  const w = billingWords(lang);
  const quote = useQuery({ queryKey: ['saas-quote', gym.id, plan.id, cycle], queryFn: () => quoteCheckout(gym.id, plan.id, cycle), retry: false });
  // The Terms box always starts empty; no payment without it.
  const [agreed, setAgreed] = useState(false);
  const pay = useMutation({
    mutationFn: () => {
      const back = new URL(window.location.href);
      back.search = ''; back.hash = '';
      // Terms version ticked, and the dates and amount the page showed: the server checks both.
      return startCheckout(gym.id, plan.id, cycle, back.toString(), LEGAL.version,
        quote.data ? { start: quote.data.period_start, amount_paise: quote.data.amount_paise, starts_at_payment: quote.data.starts_at_payment } : undefined);
    },
    onSuccess: ({ url }) => { window.location.assign(url); },
    // A deadline passed while the page was open: show the new dates before paying.
    onError: (e) => { if (/changed since/.test(errorMessage(e))) void quote.refetch(); },
  });
  // Pay without the tick: no payment; show the box and outline it.
  const agreeRef = useRef<HTMLLabelElement>(null);
  const [attention, setAttention] = useState(false);
  const onPay = () => {
    if (!agreed) {
      setAttention(true);
      agreeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      agreeRef.current?.querySelector('input')?.focus({ preventScroll: true });
      return;
    }
    pay.mutate();
  };
  const q = quote.data;
  // Starts when the customer pays: today, or (view only already) 2 days before, for the 2 extra days used.
  const usedDays = q?.starts_at_payment ? Math.round((Date.now() - Date.parse(q.period_start)) / 86_400_000) : 0;
  return (
    <Sheet title={`${plan.name} · ${w.month(cycle === 'annual' ? 12 : 1)}`} onClose={onClose} closeLabel={subWords(lang).close}>
      {quote.isPending ? <Loading rows={3} /> : quote.error ? <Notice tone="bad">{errorMessage(quote.error)}</Notice> : q && (
        <div className="stack pay-sheet" lang={lang}>
          {q.provisional && <Notice tone="warn">{subWords(lang).provisionalQuote}</Notice>}
          {(q.credit_paise > 0 || q.amount_paise !== q.list_price_paise) && (
            <div className="quote">
              <div className="line"><span>{plan.name}, {w.month(q.months)}</span><span className="amt">{formatINR(q.list_price_paise)}</span></div>
              {q.credit_paise > 0 && <div className="line"><span>{w.credit}</span><span className="amt" data-testid="credit-amt">−{formatINR(q.credit_paise)}</span></div>}
              {q.amount_paise !== q.list_price_paise - q.credit_paise && <div className="line"><span>{w.gst}</span><span className="amt">{formatINR(q.amount_paise - (q.list_price_paise - q.credit_paise))}</span></div>}
            </div>
          )}
          {/* Three rows (fix 8): what to pay, when it starts, when it ends. Dates from the server. */}
          <dl className="pay-rows" data-testid="paid-period">
            <div className="pay-row total"><dt>{w.toPay}</dt><dd>{formatINR(q.amount_paise)}</dd></div>
            <div className="pay-row"><dt>{w.starts}</dt><dd>{!q.starts_at_payment ? periodStart(q.period_start, lang) : usedDays >= 1 ? periodDay(q.period_start, 'start', lang) : w.todayWhenYouPay}</dd></div>
            {/* The real end date, also with extra days (QA 10) */}
            <div className="pay-row"><dt>{w.ends}</dt><dd data-testid="pay-end">{q.starts_at_payment ? periodDay(q.period_end, 'end', lang) : periodEnd(q.period_end, q.period_start, lang)}</dd></div>
          </dl>
          {usedDays >= 1 && <p className="terms" data-testid="used-days">{w.usedDays(usedDays)}</p>}
          {!!q.carry_paise && !!q.bonus_days && <Notice tone="ok"><span data-testid="carry-line">{w.carry(formatINR(q.carry_paise), q.bonus_days, plan.name)}</span></Notice>}
          <p className="terms">{w.noRenew}</p>
          {/* Legal text: English until the lawyer gives a Malayalam version. */}
          <p className="terms refund-short" lang="en">{LEGAL.refundShort} <a href={legalHref('refunds')} target="_blank" rel="noopener">Full refund policy</a></p>
          <LegalLinks />
          {/* The whole row is the tick (fix 9); it starts empty, and the server checks it too. */}
          <label className={`agree${attention ? ' attention' : ''}`} ref={agreeRef} lang="en">
            <input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); if (e.target.checked) setAttention(false); }} />
            <span>{LEGAL.acceptLabel}</span>
          </label>
          {pay.error && <Notice tone="bad">{errorMessage(pay.error)}</Notice>}
          {/* Pay stays at the bottom of the sheet (fix 9). Without the tick it explains and points at the box (fix 10). */}
          <div className="sheet-foot">
            {!agreed && <p className="tick-first" id="tick-first" role="status">{w.tickFirst}</p>}
            <button className="btn primary block pay-go" onClick={onPay} disabled={pay.isPending} aria-describedby={agreed ? undefined : 'tick-first'}>
              <CreditCard size={18} /> {pay.isPending ? w.opening : w.pay(formatINR(q.amount_paise))}
            </button>
            <p className="terms pay-next">{w.next}</p>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function CancelSheet({ sw, extraDays, onClose, onDone }: { sw: SubWords; extraDays: number; onClose: () => void; onDone: () => void }) {
  const { gym } = useGym();
  const [reason, setReason] = useState('');
  const cancel = useMutation({ mutationFn: () => cancelSubscription(gym.id, reason), onSuccess: onDone });
  return (
    <Sheet title={sw.cancelBtn} onClose={onClose} closeLabel={sw.close}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); cancel.mutate(); }}>
        <p className="terms">{sw.cancelSheetText(extraDays)}</p>
        <Field label={sw.whyLeaving}><textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
        {cancel.error && <Notice tone="bad">{errorMessage(cancel.error)}</Notice>}
        <button className="btn danger block" disabled={cancel.isPending}>{sw.cancelBtn}</button>
      </form>
    </Sheet>
  );
}

function BillingDetails({ sw }: { sw: SubWords }) {
  const { gym } = useGym();
  const qc = useQueryClient();
  const toast = useToast();
  const profile = useQuery({ queryKey: ['saas-profile', gym.id], queryFn: () => loadBillingProfile(gym.id) });
  const [form, setForm] = useState<BillingProfile | null>(null);
  useEffect(() => {
    if (profile.data !== undefined && form === null) {
      setForm(profile.data ?? { legal_name: gym.name, gstin: '', address: gym.address ?? '', state_code: '', billing_email: '' });
    }
  }, [profile.data, form, gym.name, gym.address]);
  const save = useMutation({
    mutationFn: () => saveBillingProfile(gym.id, form!),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['saas-profile', gym.id] }); toast(sw.toastSaved); },
  });
  if (!form) return null;
  const set = (k: keyof BillingProfile) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <h2>{sw.detailsTitle}</h2>
      <p className="terms">{sw.detailsText}</p>
      <div className="grid-2">
        <Field label={sw.businessName}><input className="input" value={form.legal_name ?? ''} onChange={set('legal_name')} /></Field>
        <Field label={sw.gstin}><input className="input" value={form.gstin ?? ''} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} maxLength={15} placeholder="32ABCDE1234F1Z5" /></Field>
      </div>
      <Field label={sw.address}><textarea className="input" rows={2} value={form.address ?? ''} onChange={set('address')} /></Field>
      <div className="grid-2">
        <Field label={sw.stateCode} hint={sw.keralaIs}><input className="input" inputMode="numeric" maxLength={2} value={form.state_code ?? ''} onChange={(e) => setForm({ ...form, state_code: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label={sw.billingEmail}><input className="input" type="email" value={form.billing_email ?? ''} onChange={set('billing_email')} /></Field>
      </div>
      {save.error && <Notice tone="bad">{errorMessage(save.error)}</Notice>}
      <div className="row end"><button className="btn" disabled={save.isPending}>{sw.saveDetails}</button></div>
    </form>
  );
}

/** When writes are paused the data still belongs to the gym: export it any time. */
function ExportCard({ sw }: { sw: SubWords }) {
  const { gym } = useGym();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const [m, p] = await Promise.all([
        supabase.from('members').select('member_no,full_name,phone,email,join_date,status').eq('gym_id', gym.id).order('member_no'),
        supabase.from('payments').select('received_at,amount_paise,method,reference,members(full_name,member_no)').eq('gym_id', gym.id).order('received_at'),
      ]);
      if (m.error) throw m.error;
      if (p.error) throw p.error;
      downloadCSV(`${gym.slug}-members.csv`, ['Member no', 'Name', 'Phone', 'Email', 'Joined', 'Status'],
        m.data.map((r) => [r.member_no, r.full_name, r.phone, r.email, r.join_date, r.status]));
      downloadCSV(`${gym.slug}-payments.csv`, ['Received', 'Member no', 'Name', 'Amount (₹)', 'Method', 'Reference'],
        p.data.map((r) => { const mem = r.members as unknown as { full_name: string; member_no: string } | null;
          return [r.received_at, mem?.member_no, mem?.full_name, csvAmount(r.amount_paise), r.method, r.reference]; }));
    } finally { setBusy(false); }
  }
  return (
    <section className="card stack">
      <h2>{sw.dataTitle}</h2>
      <p className="terms">{sw.dataText}</p>
      <div className="row"><button className="btn" onClick={run} disabled={busy}><Download size={16} /> {busy ? sw.preparing : sw.downloadCsv}</button></div>
    </section>
  );
}
