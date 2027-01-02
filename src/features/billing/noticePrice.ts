// The price line in the plan-end popup, from the pricing data only (never typed in).
//  * Ended paid plan: that plan's own price, monthly or yearly as the gym paid.
//  * Trial: the cheapest plan that can be bought now and fits the gym's active members and staff logins, monthly.
import { canBuy, type Entitlements, type Pricing } from '../../lib/billingApi';
import { formatINR } from '../../lib/money';
import type { NoticePrice } from './endNoticeWords';

/** The plan this gym has paid for (now, or paid ahead and starting later). It can always be renewed,
 *  whatever the limits say: a gym that pays for Starter is never told to write to us instead (2 Jan). */
export function paidPlanId(ent: Entitlements | null | undefined): string | null {
  if (!ent) return null;
  if (ent.upcoming?.plan_id) return ent.upcoming.plan_id;
  return ent.current_period_end && ent.state !== 'TRIALING' && !ent.complimentary_until && !ent.is_pilot ? ent.plan_id : null;
}

/** A gym bigger than every plan on sale now: the contact to write to, and what is over the limit. */
export function biggerGym(ent: Entitlements | null | undefined, pricing: Pricing | undefined) {
  if (!ent || !pricing?.plans?.length || paidPlanId(ent)) return null;
  const sale = pricing.plans.filter((p) => canBuy(p) && p.monthly_paise);
  if (!sale.length || sale.some((p) => (p.member_limit === null || ent.usage.members <= p.member_limit) && (p.staff_limit === null || ent.usage.staff <= p.staff_limit))) return null;
  const top = [...sale].sort((a, b) => b.rank - a.rank)[0];
  return {
    contact: pricing.terms.more_contact ?? pricing.terms.support_email, plan: top.name, memberLimit: top.member_limit, staffLimit: top.staff_limit,
    members: top.member_limit !== null && ent.usage.members > top.member_limit ? ent.usage.members : null,
    staff: top.staff_limit !== null && ent.usage.staff > top.staff_limit ? ent.usage.staff : null,
  };
}
export type BiggerGym = NonNullable<ReturnType<typeof biggerGym>>;

export function noticePrice(ent: Entitlements | null | undefined, pricing: Pricing | undefined): NoticePrice {
  const n = ent?.end_notice;
  if (!n || !pricing?.plans?.length) return null;
  const big = biggerGym(ent, pricing);
  if (big) return { contact: big.contact, plan: big.plan };
  if (n.kind === 'plan' && ent.plan_id) {
    const plan = pricing.plans.find((p) => p.id === ent.plan_id);
    const yearly = ent.billing_cycle === 'annual';
    const paise = plan ? (yearly ? plan.annual_paise : plan.monthly_paise) : null;
    return plan && paise ? { amount: formatINR(paise), yearly, plan: plan.name } : null;
  }
  const fits = pricing.plans.filter((p) => p.monthly_paise && canBuy(p)
    && (p.member_limit === null || p.member_limit >= ent.usage.members)
    && (p.staff_limit === null || p.staff_limit >= ent.usage.staff));
  if (!fits.length) return null;
  const cheapest = fits.reduce((a, b) => ((b.monthly_paise ?? Infinity) < (a.monthly_paise ?? Infinity) ? b : a));
  // Only one plan on sale: name it ("Starter is ₹499 a month."), not "From ₹499".
  const only = pricing.plans.filter(canBuy).length === 1 ? cheapest.name : undefined;
  return { amount: formatINR(cheapest.monthly_paise!), yearly: false, only };
}
