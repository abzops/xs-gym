import { isComplimentary, type Entitlements } from '../../lib/billingApi';
import { dateTimeEn, dateTimeMl } from '../../components/end-notice/endDates';
import type { Lang } from '../../lib/lang';
import { daysLeftTo, endDay, periodEnd, periodStart } from './periodDates';
import { subWords } from './subscriptionWords';

/** One plain sentence about where the subscription stands, in the app's language. */
export function statusLine(e: Entitlements, lang: Lang = 'en'): string {
  const w = subWords(lang);
  // Every date here is an end: the last day covered (QA, 24 Dec: was one day late).
  const day = (iso: string | null | undefined) => (iso && iso !== 'infinity' ? endDay(iso, lang) : '');
  if (isComplimentary(e)) {
    return e.complimentary_until === 'infinity' ? (e.is_pilot ? w.pilot : w.compForever) : w.compUntil(day(e.complimentary_until));
  }
  const n = e.end_notice;
  if (n) {
    const trial = n.kind === 'trial';
    const by = lang === 'ml' ? dateTimeMl(n.pay_by) : dateTimeEn(n.pay_by);
    return n.stage === 'ending' ? w.notice.ends(trial, n.days_left ?? 0) : n.stage === 'view_only' ? w.notice.viewOnly(trial) : w.notice.payBy(trial, by);
  }
  switch (e.effective_state) {
    case 'TRIALING': return w.trialLeft(e.trial_ends_at ? daysLeftTo(e.trial_ends_at, e.today_ist) : 0, day(e.trial_ends_at));
    case 'ACTIVE':
      return e.current_period_start && Date.parse(e.current_period_start) > Date.now()
        ? w.paidFrom(periodStart(e.current_period_start, lang), periodEnd(e.current_period_end!, e.current_period_start, lang))
        : w.paidUntil(e.current_period_end ? periodEnd(e.current_period_end, e.current_period_start, lang) : '');
    case 'PAST_DUE': return w.pastDue(day(e.current_period_end), day(e.grace_ends_at));
    case 'GRACE_PERIOD': return w.grace(day(e.grace_ends_at));
    case 'CANCELED': return w.cancelledUntil(day(e.cancel_effective_at), e.extra_days ?? 2);
    default: return e.trial_eligible === false && !e.current_period_end && !e.trial_ends_at ? w.trialUsed : w.endedLong;
  }
}
