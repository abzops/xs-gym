// Three plan cards with a monthly / yearly switch. Used by the public pricing
// page and by Settings → Subscription. Prices come from the server; drafts are
// marked "Provisional" and never presented as final.
import { Check, Minus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Segmented } from '../../components/ui';
import { formatINR } from '../../lib/money';
import { NOT_OFFERED_YET, canBuy, yearlySaving, type Cycle, type Feature, type Pricing, type PublicPlan } from '../../lib/billingApi';
import type { Lang } from '../../lib/lang';
import { subWords } from './subscriptionWords';

export function CycleSwitch({ cycle, onChange, pricing, lang = 'en' }: { cycle: Cycle; onChange: (c: Cycle) => void; pricing?: Pricing; lang?: Lang }) {
  const w = subWords(lang);
  const best = Math.max(0, ...(pricing?.plans ?? []).map((p) => (p.monthly_paise ? Math.round(yearlySaving(p) * 100 / (p.monthly_paise * 12)) : 0)));
  return (
    <div className="cycle-switch">
      <Segmented<Cycle> label={w.billingPeriod} value={cycle} onChange={onChange}
        options={[{ value: 'monthly', label: w.monthlyTab }, { value: 'annual', label: best > 0 ? w.yearlySave(best) : w.yearlyTab }]} />
    </div>
  );
}

export function limitText(n: number | null, noun: string) {
  return n === null ? `Unlimited ${noun}` : `Up to ${n.toLocaleString('en-IN')} ${noun}`;
}

/** Card lines: limits, then core features (Starter) or only what this plan adds. */
export function planLines(plan: PublicPlan, features: Feature[], plans: PublicPlan[], lang: Lang = 'en') {
  const w = subWords(lang);
  const lines: Array<{ text: string; on: boolean; head?: boolean }> = [
    { text: plan.member_limit === null ? w.unlimitedMembers : w.upTo(plan.member_limit.toLocaleString('en-IN'), 'members'), on: true },
    { text: plan.staff_limit === null ? w.unlimitedStaff : w.staff(plan.staff_limit), on: true },
  ];
  const label = (f: Feature) => w.feature(f.key, f.label);
  const lower = [...plans].filter((p) => p.rank < plan.rank).sort((a, b) => b.rank - a.rank)[0];
  const inPlan = (p: PublicPlan, f: Feature) => !(f.gated || f.key === 'priority_support') || p.features[f.key as keyof PublicPlan['features']] !== false;
  if (lower) lines.push({ text: w.everythingIn(lower.name), on: true, head: true });
  const head = lines.length - 1;
  for (const f of features) {
    if (NOT_OFFERED_YET.has(f.key)) continue;
    const text = label(f);
    if (!text) continue;   // no Malayalam name yet: left out rather than shown in English
    if (!f.available) continue;   // "coming soon" stands only in the comparison: not part of any plan yet (UI/UX, 25 Dec)
    if (inPlan(plan, f) && (!lower || !inPlan(lower, f))) lines.push({ text, on: true });
  }
  // Nothing ready to add: "Everything in Growth", without "plus".
  if (lower && !lines.slice(head + 1).some((l) => l.on)) lines[head].text = lines[head].text.replace(/,\s*(plus|കൂടാതെ):$/, '');
  return lines;
}

export function PlanCards({ pricing, cycle, current, featured = 'growth', action, compact = false, lang = 'en' }: {
  pricing: Pricing; cycle: Cycle; current?: string | null; featured?: string; lang?: Lang;
  action: (plan: PublicPlan) => ReactNode;
  /** Plan-end notice: on phones hide the tagline and put the button right under the price. */
  compact?: boolean;
}) {
  const w = subWords(lang);
  // A plan that can't be bought now stays visible, grey, with no button (Starter only, 1 Jan 2027).
  // The gym's own paid plan can still be renewed. "Recommended" goes to a plan that can be bought.
  const open = (p: PublicPlan) => canBuy(p) || current === p.id;
  const feat = (pricing.plans.find((p) => p.id === featured && open(p)) ?? pricing.plans.find(open))?.id;
  return (
    <div className={`plan-grid${compact ? ' compact' : ''}`}>
      {pricing.plans.map((p) => {
        const na = !open(p);
        const price = cycle === 'monthly' ? p.monthly_paise : p.annual_paise;
        const perMonth = cycle === 'annual' && p.annual_paise ? Math.round(p.annual_paise / 1200) * 100 : null;
        const save = cycle === 'annual' ? yearlySaving(p) : 0;
        return (
          <article key={p.id} className={`plan-card ${p.id === feat ? 'featured' : ''} ${current === p.id ? 'current' : ''}${na ? ' unavailable' : ''}`}
            aria-label={na ? w.notAvailableLabel(p.name) : w.planLabel(p.name)} data-can-buy={na ? 'no' : 'yes'}>
            <div className="plan-top">
              <h3>{p.name}</h3>
              {current === p.id ? <span className="badge ok">{w.yourPlan}</span>
                : p.id === feat ? <span className="badge neutral">{w.recommended}</span> : null}
            </div>
            {w.tagline(p.id, p.tagline) && <p className="tagline">{w.tagline(p.id, p.tagline)}</p>}
            <div className="plan-price" aria-live="polite">
              <span className="amount">{price ? formatINR(price) : '—'}</span>
              <span className="per">{price ? (cycle === 'monthly' ? w.perMonth : w.perYear) : w.notSold}</span>
            </div>
            {na && <p className="plan-na">{w.notAvailableNow}</p>}
            <p className="plan-price-note">
              {perMonth ? <>{w.aMonth(formatINR(perMonth))}{save > 0 && <span className="save-chip">{w.save(formatINR(save))}</span>}</> : ' '}
            </p>
            {p.provisional && <span className="provisional-pill">{w.provisionalPrice}</span>}
            <ul className="plan-feats">
              {planLines(p, pricing.features, pricing.plans, lang).map((l) => (
                l.head ? <li key={l.text} className="head">{l.text}</li> : (
                  <li key={l.text} className={l.on ? '' : 'soon'}>
                    {l.on ? <Check size={16} strokeWidth={2.4} aria-label={w.included} /> : <Minus size={16} aria-label={w.notYet} />}
                    <span>{l.text}</span>
                  </li>
                )
              ))}
            </ul>
            <div className="grow" />
            {!na && <div className="plan-action">{action(p)}</div>}
          </article>
        );
      })}
    </div>
  );
}

export function CompareTable({ pricing }: { pricing: Pricing }) {
  const plans = pricing.plans;
  const cell = (on: boolean) => (on ? <Check size={16} strokeWidth={2.4} aria-label="Included" /> : <Minus size={16} aria-label="Not included" />);
  return (
    <div className="compare-wrap card flush">
      <table className="compare">
        <thead><tr><th scope="col">Feature</th>{plans.map((p) => <th key={p.id} scope="col">{p.name}</th>)}</tr></thead>
        <tbody>
          <tr><td>Active members</td>{plans.map((p) => <td key={p.id}>{p.member_limit === null ? 'No limit' : p.member_limit.toLocaleString('en-IN')}</td>)}</tr>
          <tr><td>Staff logins (besides the owner)</td>{plans.map((p) => <td key={p.id}>{p.staff_limit === null ? 'No limit' : p.staff_limit}</td>)}</tr>
          <tr><td>Locations</td>{plans.map((p) => <td key={p.id}>{p.branch_limit}</td>)}</tr>
          {pricing.features.filter((f) => !NOT_OFFERED_YET.has(f.key)).map((f) => (
            <tr key={f.key}>
              <td>{f.label}{!f.available && <div className="soon">Coming soon — not part of any plan yet</div>}</td>
              {plans.map((p) => <td key={p.id}>{f.available ? cell(!(f.gated || f.key === 'priority_support') || p.features[f.key as keyof PublicPlan['features']] !== false) : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One sentence on tax, from server settings — never assumes GST registration. */
export function taxLine(terms: Pricing['terms'], lang: Lang = 'en') {
  const w = subWords(lang);
  if (terms.gst_status === 'registered') {
    return terms.prices_include_gst ? w.taxRegisteredIncl(terms.gst_rate_bp / 100) : w.taxRegisteredAdd(terms.gst_rate_bp / 100);
  }
  if (terms.gst_status === 'not_registered') return w.taxNot;
  return w.taxUnconfirmed;
}
