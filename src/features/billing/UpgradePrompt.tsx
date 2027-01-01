// Shown in place of a page whose feature is not in the gym's plan. Data is never
// hidden by plan changes; only creating new items is plan-gated on the server.
// While only Starter can be bought (1 Jan 2027) there is nothing to upgrade to: it says so, with no button.
import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useGym } from '../../app/gym';
import { useQuery } from '@tanstack/react-query';
import { FEATURE_PLAN, canBuy, loadPricing, type PublicPlan } from '../../lib/billingApi';
import './billing.css';

export function UpgradePrompt({ feature, title, children }: { feature: string; title: string; children: ReactNode }) {
  const { gym, can, entitlements } = useGym();
  const pricing = useQuery({ queryKey: ['public-pricing'], queryFn: loadPricing, staleTime: 5 * 60_000 });
  // A plan with this feature that can be bought now (none while only Starter is sold).
  const buyable = pricing.data?.plans.find((p) => canBuy(p) && p.features[feature as keyof PublicPlan['features']] !== false);
  return (
    <div className="card upgrade-card">
      <span className="icon" aria-hidden><Lock size={22} /></span>
      <h2>{title}</h2>
      <p>{children}</p>
      {buyable ? <>
        <p>Included in <b>{buyable.name ?? FEATURE_PLAN[feature] ?? 'Growth'}</b>{entitlements?.plan_name ? ` · you are on ${entitlements.plan_name}` : ''}.</p>
        {can('billing.manage')
          ? <Link className="btn primary" to={`/g/${gym.slug}/billing`}>See plans</Link>
          : <p>Ask the gym owner to upgrade.</p>}
      </> : pricing.data && <p data-testid="not-available">This is not in your plan{entitlements?.plan_name ? ` (${entitlements.plan_name})` : ''}, and it isn't available to buy at the moment.</p>}
    </div>
  );
}

/** Wraps a page: shows the prompt when the plan lacks the feature. */
export function RequireFeature({ feature, title, why, children }: { feature: string; title: string; why: string; children: ReactNode }) {
  const { has } = useGym();
  if (!has(feature)) return <UpgradePrompt feature={feature} title={title}>{why}</UpgradePrompt>;
  return <>{children}</>;
}
