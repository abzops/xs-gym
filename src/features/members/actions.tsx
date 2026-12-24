import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useGym } from '../../app/gym';
import { Field, Notice, Segmented, Sheet, useToast } from '../../components/ui';
import { addDays, daysBetween, formatDate, membershipEndDate, todayInGym } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { formatINR, paiseToInput, parseINR } from '../../lib/money';
import { setTransition } from '../../lib/motion';
import { newKey, rpc } from '../../lib/supabase';
import { METHOD_LABEL, type MemberOverview, type Membership, type Method, type Payment } from '../../lib/types';
import { planDuration, usePlans } from './api';
import { tr, trN } from '../../lib/i18n';

/**
 * Lets a submit run once until it settles. A fast double tap fires two submit
 * events before React re-renders the disabled button; without this the second
 * one re-runs onSuccess (a second toast and a second receipt in history).
 */
function useOnce() {
  const busy = useRef(false);
  return (start: (done: { onSettled: () => void }) => void) => {
    if (busy.current) return;
    busy.current = true;
    start({ onSettled: () => { busy.current = false; } });
  };
}

function useRefreshMember(memberId: string) {
  const { gym } = useGym();
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: ['member', gym.id, memberId] }),
    qc.invalidateQueries({ queryKey: ['member-history', gym.id, memberId] }),
    qc.invalidateQueries({ queryKey: ['members', gym.id] }),
    qc.invalidateQueries({ queryKey: ['dashboard', gym.id] }),
    qc.invalidateQueries({ queryKey: ['payments', gym.id] }),
  ]);
}

/* ---------- Sell or renew a plan ---------- */
export function SellPlanSheet({ member, onClose, onSold }: {
  member: MemberOverview; onClose: () => void; onSold: (dueAfter: boolean) => void;
}) {
  const { gym, can } = useGym();
  const plans = usePlans(gym.id);
  const refresh = useRefreshMember(member.id);
  const toast = useToast();
  const [key] = useState(newKey);
  const [planId, setPlanId] = useState('');
  const [customStart, setCustomStart] = useState(false);
  const [start, setStart] = useState('');
  const [discount, setDiscount] = useState('');
  const [reason, setReason] = useState('');
  const [admission, setAdmission] = useState('');
  const plan = plans.data?.find((p) => p.id === planId);
  const discountPaise = discount ? parseINR(discount) : 0;
  const admissionPaise = admission ? parseINR(admission) : 0;
  const total = plan ? plan.price_paise - (discountPaise ?? 0) + (admissionPaise ?? 0) : 0;
  const renewing = !!member.valid_until;
  // Preview of the server's rule (the database decides): continue after the
  // current end date if still within grace, otherwise start today.
  const today = todayInGym(gym.timezone);
  const autoStart = member.valid_until && today <= addDays(member.valid_until, gym.grace_days) ? addDays(member.valid_until, 1) : today;
  const invalid = !plan || discountPaise === null || admissionPaise === null
    || (discountPaise ?? 0) > (plan?.price_paise ?? 0) || ((discountPaise ?? 0) > 0 && !reason.trim())
    || (customStart && !start);

  const once = useOnce();
  const sell = useMutation({
    mutationFn: () => rpc<Membership>('sell_membership', {
      p_gym: gym.id, p_member: member.id, p_plan: planId, p_idempotency_key: key,
      p_start_date: customStart ? start : null, p_discount_paise: discountPaise ?? 0,
      p_discount_reason: reason || null, p_admission_fee_paise: admissionPaise ?? 0,
    }),
    onSuccess: async (mm) => {
      await refresh();
      toast(`${mm.plan_name}: ${formatDate(mm.start_date)} – ${formatDate(mm.end_date)}`);
      onSold(total > 0);
    },
  });

  return (
    <Sheet title={renewing ? tr('Renew membership') : tr('Sell a plan')} onClose={onClose}>
      <form className="stack lg" onSubmit={(e) => { e.preventDefault(); if (!invalid) once((o) => sell.mutate(undefined, o)); }}>
        {plans.data?.length === 0 && <Notice tone="warn">{tr("No plans yet. Add plans first under Plans.")}</Notice>}
        <div className="stack" role="radiogroup" aria-label={tr("Plan")}>
          {plans.data?.map((p) => (
            <button type="button" key={p.id} role="radio" aria-checked={planId === p.id}
              className={`btn block ${planId === p.id ? 'primary' : ''}`} style={{ justifyContent: 'space-between' }}
              onClick={() => setPlanId(p.id)}>
              <span>{p.name} · {planDuration(p)}</span>
              <span className="num">{formatINR(p.price_paise)}</span>
            </button>
          ))}
        </div>

        {!customStart && <p className="muted">{tr('Starts {date}', { date: formatDate(autoStart) })}</p>}
        <label className="row" style={{ gap: 10 }}>
          <input type="checkbox" checked={customStart} onChange={(e) => setCustomStart(e.target.checked)} />
          {tr("Different start date")}
        </label>
        {customStart && (
          <Field label={tr("Start date")}>
            <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
        )}

        <div className="grid-2">
          {!renewing && (
            <Field label={tr("Admission fee (optional)")} error={admissionPaise === null ? tr('Enter a valid amount') : null}>
              <input className="input" inputMode="decimal" placeholder="₹0" value={admission} onChange={(e) => setAdmission(e.target.value)} />
            </Field>
          )}
          {can('discounts.apply') && (
            <Field label={tr("Discount (optional)")} error={discountPaise === null || (plan && (discountPaise ?? 0) > plan.price_paise) ? tr('Enter a valid amount up to the plan price') : null}>
              <input className="input" inputMode="decimal" placeholder="₹0" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            </Field>
          )}
        </div>
        {(discountPaise ?? 0) > 0 && (
          <Field label={tr("Reason for discount")}>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}

        {plan && (
          <div className="card" style={{ background: 'var(--surface-2)', border: 0 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span>{tr("Amount to collect")}</span>
              <strong className="num" style={{ fontSize: '1.25rem' }}>{formatINR(total)}</strong>
            </div>
            {member.credit_paise > 0 && <p className="muted">{formatINR(member.credit_paise)} credit will be used</p>}
          </div>
        )}
        {sell.error && <Notice tone="bad">{errorMessage(sell.error)}</Notice>}
        <button className="btn primary block" disabled={invalid || sell.isPending}>
          {sell.isPending ? <span className="spinner" /> : renewing ? tr('Confirm renewal') : tr('Confirm sale')}
        </button>
      </form>
    </Sheet>
  );
}

/* ---------- Record a payment ---------- */
const METHODS: { value: Method; label: string }[] = [
  { value: 'cash', label: tr('Cash') }, { value: 'upi', label: 'UPI' }, { value: 'card', label: tr('Card') }, { value: 'bank', label: tr('Bank') },
];

export function PaymentSheet({ member, onClose }: { member: MemberOverview; onClose: () => void }) {
  const { gym } = useGym();
  const navigate = useNavigate();
  const refresh = useRefreshMember(member.id);
  const toast = useToast();
  const [key] = useState(newKey);
  const [amount, setAmount] = useState(member.due_paise > 0 ? paiseToInput(member.due_paise) : '');
  const [method, setMethod] = useState<Method>('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const paise = parseINR(amount);

  const once = useOnce();
  const pay = useMutation({
    mutationFn: () => rpc<Payment>('record_payment', {
      p_gym: gym.id, p_member: member.id, p_amount_paise: paise, p_method: method,
      p_idempotency_key: key, p_reference: reference || null, p_notes: notes || null,
    }),
    onSuccess: async (p) => {
      await refresh();
      toast(tr('{amount} {method} recorded', { amount: formatINR(p.amount_paise), method: tr(METHOD_LABEL[p.method]) }));
      onClose();
      setTransition('push');
      navigate(`/g/${gym.slug}/receipts/${p.id}`, { viewTransition: true });
    },
  });

  return (
    <Sheet title={tr("Record payment")} onClose={onClose}>
      <form className="stack lg" onSubmit={(e) => { e.preventDefault(); if (paise) once((o) => pay.mutate(undefined, o)); }}>
        <p className="muted">
          {member.due_paise > 0 ? tr('{amount} due', { amount: formatINR(member.due_paise) }) : tr('Nothing due')}
        </p>
        <Field label={tr("Amount received")} error={amount && paise === null ? tr('Enter an amount like 1500 or 1500.50') : null}>
          <input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
            style={{ fontSize: '1.25rem', fontWeight: 600 }} aria-invalid={!!amount && paise === null} autoFocus />
        </Field>
        <Segmented label={tr("Payment method")} value={method} options={METHODS} onChange={setMethod} />
        {method !== 'cash' && (
          <Field label={method === 'upi' ? tr('UPI reference (optional)') : tr('Reference (optional)')}
            hint={tr("Confirm the money arrived before saving.")}>
            <input className="input" value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        )}
        <Field label={tr("Note (optional)")}>
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {pay.error && <Notice tone="bad">{errorMessage(pay.error)}</Notice>}
        <button className="btn primary block" disabled={!paise || pay.isPending}>
          {pay.isPending ? <span className="spinner" /> : paise ? tr('Record {amount} {method}', { amount: formatINR(paise), method: tr(METHOD_LABEL[method]) }) : tr('Record payment')}
        </button>
      </form>
    </Sheet>
  );
}

/* ---------- Generic reason prompt (reversals, voids, archive) ---------- */
export function ReasonSheet({ title, warning, confirmLabel, onClose, onConfirm }: {
  title: string; warning: string; confirmLabel: string; onClose: () => void; onConfirm: (reason: string) => Promise<unknown>;
}) {
  const [reason, setReason] = useState('');
  const once = useOnce();
  const run = useMutation({ mutationFn: () => onConfirm(reason.trim()), onSuccess: onClose });
  return (
    <Sheet title={title} onClose={onClose}>
      <form className="stack lg" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) once((o) => run.mutate(undefined, o)); }}>
        <Notice tone="warn">{warning}</Notice>
        <Field label={tr("Reason (required)")}>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {run.error && <Notice tone="bad">{errorMessage(run.error)}</Notice>}
        <button className="btn danger block" disabled={!reason.trim() || run.isPending}>{confirmLabel}</button>
      </form>
    </Sheet>
  );
}

/* ---------- Pause (freeze) a membership ---------- */
const PAUSE_PRESETS = [7, 15, 30, 60];
export function PauseSheet({ member, onClose }: { member: MemberOverview; onClose: () => void }) {
  const { gym } = useGym();
  const refresh = useRefreshMember(member.id);
  const toast = useToast();
  const today = todayInGym(gym.timezone);
  const [days, setDays] = useState('15');
  const [start, setStart] = useState(today);
  const [reason, setReason] = useState('');
  const once = useOnce();
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= 180 && reason.trim().length >= 3 && start >= today;
  const run = useMutation({
    mutationFn: () => rpc('pause_membership', { p_gym: gym.id, p_member: member.id, p_days: n, p_reason: reason.trim(), p_start_date: start }),
    onSuccess: async () => { await refresh(); toast(trN(n, 'Paused for {n} day', 'Paused for {n} days')); onClose(); },
  });
  const newEnd = member.end_date && valid ? addDays(member.end_date, n) : null;
  return (
    <Sheet title={tr("Pause membership")} onClose={onClose}>
      <form className="stack lg" onSubmit={(e) => { e.preventDefault(); if (valid) once((o) => run.mutate(undefined, o)); }}>
        <p className="muted">{tr('{name} keeps the paused days: the plan end date moves forward, and any renewal already sold moves with it.', { name: member.full_name })}</p>
        <Field label={tr("How many days?")}>
          <div className="row" style={{ gap: 8 }}>
            {PAUSE_PRESETS.map((d) => (
              <button type="button" key={d} className={'btn small' + (n === d ? ' primary' : ' ghost')} aria-pressed={n === d} onClick={() => setDays(String(d))}>{trN(d, '{n} day', '{n} days')}</button>
            ))}
            <input className="input" style={{ width: 96 }} inputMode="numeric" value={days} aria-label={tr("Days")}
              onChange={(e) => setDays(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </div>
        </Field>
        <Field label={tr("Pause starts")}>
          <input className="input" type="date" min={today} value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label={tr("Reason (required)")}>
          <input className="input" value={reason} placeholder={tr("e.g. Travel, injury")} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {newEnd && <Notice tone="info">{tr('Back on {back}. Plan now ends {end} (was {was}).', { back: formatDate(addDays(start, n)), end: formatDate(newEnd), was: formatDate(member.end_date) })}</Notice>}
        {run.error && <Notice tone="bad">{errorMessage(run.error)}</Notice>}
        <button className="btn primary block" disabled={!valid || run.isPending}>{tr('Pause for {n} days', { n: Number.isInteger(n) && n > 0 ? n : '…' })}</button>
      </form>
    </Sheet>
  );
}

/* ---------- Edit (backdate) a membership's dates ---------- */
export function EditDatesSheet({ member, membership, previousEnd, onClose }: {
  member: MemberOverview; membership: Membership; previousEnd: string | null; onClose: () => void;
}) {
  const { gym } = useGym();
  const plans = usePlans(gym.id, true);
  const refresh = useRefreshMember(member.id);
  const toast = useToast();
  const once = useOnce();
  const plan = plans.data?.find((p) => p.id === membership.plan_id);
  const [start, setStart] = useState(membership.start_date);
  const [manualEnd, setManualEnd] = useState(false);
  const [end, setEnd] = useState(membership.end_date);
  const [moveFollowing, setMoveFollowing] = useState(true);
  const [reason, setReason] = useState('');
  const newEnd = manualEnd ? end : plan && start ? membershipEndDate(start, plan.duration_unit, plan.duration_count) : '';
  const shift = newEnd ? daysBetween(membership.end_date, newEnd) : 0;
  const unchanged = start === membership.start_date && newEnd === membership.end_date;
  const error = !start || !newEnd ? tr('Choose the dates') : newEnd < start ? tr('End date cannot be before the start date')
    : unchanged ? tr('Dates are unchanged') : reason.trim().length < 3 ? tr('Give a reason') : null;
  const run = useMutation({
    mutationFn: () => rpc<Membership>('update_membership_dates', {
      p_gym: gym.id, p_membership: membership.id, p_start_date: start, p_reason: reason.trim(),
      p_end_date: manualEnd ? end : null, p_move_following: moveFollowing,
    }),
    onSuccess: async (mm) => { await refresh(); toast(`${mm.plan_name}: ${formatDate(mm.start_date)} – ${formatDate(mm.end_date)}`); onClose(); },
  });
  const today = todayInGym(gym.timezone);
  return (
    <Sheet title={tr("Edit membership dates")} onClose={onClose}>
      <form className="stack lg" onSubmit={(e) => { e.preventDefault(); if (!error) once((o) => run.mutate(undefined, o)); }}>
        <p className="muted">{membership.plan_name}{plan ? ` · ${planDuration(plan)}` : ''} · {tr('now {from} – {to}', { from: formatDate(membership.start_date), to: formatDate(membership.end_date) })}</p>
        {previousEnd && addDays(previousEnd, 1) !== start && (
          <button type="button" className="btn small ghost" style={{ justifySelf: 'start' }} onClick={() => { setStart(addDays(previousEnd, 1)); setManualEnd(false); }}>
            Start right after the previous plan ({formatDate(addDays(previousEnd, 1))})
          </button>
        )}
        <Field label={tr("Start date")}>
          <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <label className="row" style={{ gap: 10 }}>
          <input type="checkbox" checked={manualEnd} onChange={(e) => { setManualEnd(e.target.checked); if (e.target.checked && newEnd) setEnd(newEnd); }} />
          {tr("Set the end date myself")}
        </label>
        {manualEnd ? (
          <Field label={tr("End date (last valid day)")}>
            <input className="input" type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        ) : <p>{tr("Ends")} <strong>{formatDate(newEnd)}</strong> <span className="muted">{tr('(from the plan length)')}</span></p>}
        <label className="row" style={{ gap: 10 }}>
          <input type="checkbox" checked={moveFollowing} onChange={(e) => setMoveFollowing(e.target.checked)} />
          {tr("Move renewals already sold after this plan by the same days")}
        </label>
        <Field label={tr("Reason (required)")}>
          <input className="input" value={reason} placeholder={tr("e.g. Paid late")} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {newEnd && !unchanged && newEnd >= start && (
          <Notice tone="info">
            {tr('New period {from} – {to}', { from: formatDate(start), to: formatDate(newEnd) })}: {shift === 0 ? tr('same end date') : shift < 0 ? trN(-shift, '{n} day shorter', '{n} days shorter') : trN(shift, '{n} day longer', '{n} days longer')}.
            {' '}{newEnd < today ? tr('This period has already ended.') : trN(daysBetween(today, newEnd) + 1, '{n} day left.', '{n} days left.')} {tr('Payments stay as they are.')}
          </Notice>
        )}
        {run.error && <Notice tone="bad">{errorMessage(run.error)}</Notice>}
        <button className="btn primary block" disabled={!!error || run.isPending}>{error && error !== tr('Give a reason') ? error : tr('Save dates')}</button>
      </form>
    </Sheet>
  );
}
