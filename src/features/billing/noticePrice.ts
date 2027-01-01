// The price line in the plan-end popup, from the pricing data only (never typed in).
//  * Ended paid plan: that plan's own price, monthly or yearly as the gym paid.
//  * Trial: the cheapest plan that can be bought now and fits the gym's active members and staff logins, monthly.
import { canBuy, type Entitlements, type Pricing } from '../../lib/billingApi';
import { formatINR } from '../../lib/money';
import type { NoticePrice } from './endNoticeWords';

export function noticePrice(ent: Entitlements | null | undefined, pricing: Pricing | undefined): NoticePrice {
  const n = ent?.end_notice;
  if (!n || !pricing?.plans?.length) return null;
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
  return { amount: formatINR(cheapest.monthly_paise!), yearly: false };
}
