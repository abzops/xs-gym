import { isComplimentary, type Entitlements } from '../../lib/billingApi';
import { dateTimeEn, dateTimeMl } from '../../components/end-notice/endDates';
import type { Lang } from '../../lib/lang';
import { periodDay, periodEnd, periodStart } from './periodDates';
import { subWords } from './subscriptionWords';

const daysLeft = (iso: string | null | undefined) => (iso ? Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400_000)) : 0);

/** One plain sentence about where the subscription stands, in the app's language. */
export function statusLine(e: Entitlements, lang: Lang = 'en'): string {
  const w = subWords(lang);
  const day = (iso: string | null | undefined) => (iso && iso !== 'infinity' ? periodDay(iso, 'start', lang) : '');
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
    case 'TRIALING': return w.trialLeft(daysLeft(e.trial_ends_at), day(e.trial_ends_at));
    case 'ACTIVE':
      return e.current_period_start && Date.parse(e.current_period_start) > Date.now()
        ? w.paidFrom(periodStart(e.current_period_start, lang), periodEnd(e.current_period_end!, e.current_period_start, lang))
        : w.paidUntil(e.current_period_end ? periodEnd(e.current_period_end, e.current_period_start, lang) : '');
    case 'PAST_DUE': return w.pastDue(day(e.current_period_end), day(e.grace_ends_at));
    case 'GRACE_PERIOD': return w.grace(day(e.grace_ends_at));
    case 'CANCELED': return w.cancelledUntil(day(e.cancel_effective_at));
    default: return e.trial_eligible === false && !e.current_period_end && !e.trial_ends_at ? w.trialUsed : w.endedLong;
  }
}
