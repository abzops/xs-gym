import { useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, CalendarCog, Pause, Pencil, Phone, Play, RefreshCw, Trash2, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useGym } from '../../app/gym';
import { BackLink, Empty, Loading, Notice, PushLink, Sheet, StatusBadge, initials, useToast } from '../../components/ui';
import { formatDate, formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { formatINR } from '../../lib/money';
import { rpc } from '../../lib/supabase';
import { METHOD_LABEL, type Membership, type Payment } from '../../lib/types';
import { EditPaymentSheet } from '../payments/EditPaymentSheet';
import { EditDatesSheet, PauseSheet, PaymentSheet, ReasonSheet, SellPlanSheet } from './actions';
import { useMember, useMemberHistory } from './api';
import { MemberForm } from './MemberForm';
import { PermanentDeleteMemberSheet } from './PermanentDeleteMemberSheet';
import { WhatsAppButton, reminderFor } from '../../components/WhatsApp';

type Dialog = null | 'sell' | 'pay' | 'edit' | { reverse: string } | { editPayment: Payment } | { voidCharge: string } | 'archive' | 'delete' | 'pause' | { editDates: Membership };

export function MemberDetail() {
  const { memberId = '' } = useParams();
  const { gym, can, role } = useGym();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const member = useMember(gym.id, memberId);
  const canMoney = can('payments.read');
  const history = useMemberHistory(gym.id, memberId, canMoney);
  // ?sell=1 opens a plan sale; ?edit=1 (from XS AI, for personal details) opens Edit member.
  const [dialog, setDialog] = useState<Dialog>(params.get('sell') === '1' && can('memberships.sell') ? 'sell' : params.get('edit') === '1' && can('members.write') ? 'edit' : null);
  const base = `/g/${gym.slug}`;

  const close = () => {
    setDialog(null);
    if (params.has('sell') || params.has('edit')) setParams((p) => { p.delete('sell'); p.delete('edit'); return p; }, { replace: true });
  };
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ['member', gym.id, memberId] }),
    qc.invalidateQueries({ queryKey: ['member-history', gym.id, memberId] }),
    qc.invalidateQueries({ queryKey: ['members', gym.id] }),
    qc.invalidateQueries({ queryKey: ['dashboard', gym.id] }),
    qc.invalidateQueries({ queryKey: ['payments', gym.id] }),
    qc.invalidateQueries({ queryKey: ['payments-archive', gym.id] }),
    qc.invalidateQueries({ queryKey: ['receipt', gym.id] }),
    qc.invalidateQueries({ queryKey: ['analytics', gym.id] }),
  ]);

  if (member.isPending) return <Loading />;
  if (member.error) return <Notice tone="bad">{errorMessage(member.error)}</Notice>;
  const m = member.data;
  if (!m) return <Empty title="Member not found"><Link className="btn" to={`${base}/members`}>Back to members</Link></Empty>;
  const archived = m.status === 'archived';
  const pausing = !!m.paused_until;
  const canPause = can('memberships.pause') && !pausing && ['active', 'grace'].includes(m.membership_status);
  const resume = () => rpc('resume_membership', { p_gym: gym.id, p_member: m.id, p_reason: 'Resumed from member page' })
    .then(refresh).then(() => toast(m.membership_status === 'paused' ? 'Membership resumed' : 'Planned pause cancelled'))
    .catch((e) => toast(errorMessage(e), 'bad'));

  return (
    <div className="stack lg">
      <BackLink to={`${base}/members`} className="btn ghost small" style={{ justifySelf: 'start' }}><ArrowLeft size={16} /> Members</BackLink>

      <div className="card stack lg">
        <div className="detail-head">
          <span className="avatar" aria-hidden>{initials(m.full_name)}</span>
          <div style={{ flex: 1, minWidth: 0 }} className="stack">
            <h1 style={{ overflowWrap: 'anywhere' }}>{m.full_name}</h1>
            <div className="row">
              <span className="mono muted">{m.member_no}</span>
              <StatusBadge status={m.membership_status} />
              {archived && <span className="badge neutral">Archived</span>}
            </div>
          </div>
        </div>

        <dl className="kv">
          <dt>Phone</dt><dd><a href={`tel:${m.phone}`}>{m.phone}</a></dd>
          <dt>Plan</dt><dd>{m.plan_name ? `${m.plan_name} · ${formatDate(m.start_date)} – ${formatDate(m.end_date)}` : 'None'}</dd>
          {m.valid_until && m.valid_until !== m.end_date && <><dt>Paid till</dt><dd>{formatDate(m.valid_until)}</dd></>}
          {canMoney && <><dt>Due</dt><dd className="num" style={{ color: m.due_paise > 0 ? 'var(--bad)' : undefined, fontWeight: 600 }}>
            {formatINR(m.due_paise)}{m.credit_paise > 0 ? ` · ${formatINR(m.credit_paise)} credit` : ''}</dd></>}
          {pausing && <><dt>{m.membership_status === 'paused' ? 'Paused till' : 'Pause planned'}</dt>
            <dd>{m.membership_status === 'paused' ? formatDate(m.paused_until) : `${formatDate(m.pause_starts)} – ${formatDate(m.paused_until)}`}</dd></>}
          <dt>Joined</dt><dd>{formatDate(m.join_date)}</dd>
        </dl>

        {!archived && (
          <div className="row">
            {can('memberships.sell') && <button data-write className="btn" onClick={() => setDialog('sell')}><RefreshCw size={18} /> {m.valid_until ? 'Renew' : 'Sell plan'}</button>}
            {can('payments.record') && <button data-write className="btn" onClick={() => setDialog('pay')}><Wallet size={18} /> Payment</button>}
            {canPause && <button data-write className="btn ghost" onClick={() => setDialog('pause')}><Pause size={18} /> Pause</button>}
            {pausing && can('memberships.pause') && <button data-write className="btn" onClick={resume}><Play size={18} /> {m.membership_status === 'paused' ? 'Resume now' : 'Cancel pause'}</button>}
            {can('members.write') && <button data-write className="btn ghost" onClick={() => setDialog('edit')}><Pencil size={18} /> Edit member</button>}
            {can('members.archive') && <button data-write className="btn ghost" onClick={() => setDialog('archive')}><Archive size={18} /> Archive member</button>}
            {role === 'owner' && <button data-write className="btn ghost danger" onClick={() => setDialog('delete')}><Trash2 size={18} /> Delete member permanently</button>}
            <a className="btn ghost" href={`tel:${m.phone}`}><Phone size={18} /> Call</a>
            <WhatsAppButton small={false} phone={m.phone} {...reminderFor(m, canMoney)} />
          </div>
        )}
        {archived && <div className="row">
          {can('members.archive') && <button data-write className="btn" onClick={() =>
            rpc('set_member_status', { p_gym: gym.id, p_member: m.id, p_status: 'active', p_reason: 'Restored from archive' })
              .then(refresh).then(() => toast('Member restored')).catch((e) => toast(errorMessage(e), 'bad'))}>
            Restore member
          </button>}
          {can('members.write') && <button data-write className="btn ghost" onClick={() => setDialog('edit')}><Pencil size={16} /> Edit member</button>}
          {role === 'owner' && <button data-write className="btn ghost danger" onClick={() => setDialog('delete')}><Trash2 size={16} /> Delete member permanently</button>}
          <Link className="btn ghost" to={`${base}/members?filter=archived`}>Archived members</Link>
        </div>}
      </div>

      {history.isPending ? <Loading rows={3} /> : history.error ? <Notice tone="bad">{errorMessage(history.error)}</Notice> : (
        <div className="two-col">
          {canMoney && (
            <section className="card flush">
              <div className="card-head" style={{ padding: '16px 16px 0' }}><h2>Payments</h2></div>
              {history.data.payments.length === 0 ? <Empty title="No payments yet" /> : (
                <ul className="list">
                  {history.data.payments.map((p) => {
                    const reversed = (p.payment_reversals?.length ?? 0) > 0;
                    return (
                      <li key={p.id} className="item" style={{ cursor: 'default' }}>
                        <span className="main-col">
                          <span className="title num" style={{ textDecoration: reversed ? 'line-through' : undefined }}>{formatINR(p.amount_paise)} by {METHOD_LABEL[p.method]}</span>
                          <span className="meta"><span>{formatDateTime(p.received_at, gym.timezone)}</span>{p.reference && <span>{p.reference}</span>}</span>
                          {reversed && <span className="meta">Reversed: {p.payment_reversals![0].reason}</span>}
                        </span>
                        <span className="end-col">
                          <PushLink className="btn small ghost" to={`${base}/receipts/${p.id}`}>Receipt</PushLink>
                          {reversed ? <span className="badge bad">Archived / reversed</span> : (
                            <span className="row" style={{ gap: 6 }}>
                              {can('payments.reverse') && can('payments.record') && (
                                <button data-write className="btn small ghost" onClick={() => setDialog({ editPayment: p })}><Pencil size={14} /> Edit</button>
                              )}
                              {can('payments.reverse') && (
                                <button data-write className="btn small ghost danger" onClick={() => setDialog({ reverse: p.id })}><Trash2 size={14} /> Delete</button>
                              )}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <section className="card flush">
            <div className="card-head" style={{ padding: '16px 16px 0' }}><h2>Memberships</h2></div>
            {history.data.memberships.length === 0 ? <Empty title="No plans sold yet" /> : (
              <ul className="list">
                {history.data.memberships.map((mm) => (
                  <li key={mm.id} className="item" style={{ cursor: 'default' }}>
                    <span className="main-col">
                      <span className="title">{mm.plan_name}</span>
                      <span className="meta"><span>{formatDate(mm.start_date)} – {formatDate(mm.end_date)}</span><span>{formatINR(mm.price_paise)}</span></span>
                    </span>
                    {mm.status === 'cancelled' && <span className="badge neutral">Cancelled</span>}
                    {mm.status === 'active' && !archived && can('memberships.edit_dates') && (
                      <button data-write className="btn small ghost" onClick={() => setDialog({ editDates: mm })}><CalendarCog size={14} /> Edit dates</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {canMoney && history.data.charges.length > 0 && (
            <section className="card flush">
              <div className="card-head" style={{ padding: '16px 16px 0' }}><h2>Charges</h2></div>
              <ul className="list">
                {history.data.charges.map((c) => (
                  <li key={c.id} className="item" style={{ cursor: 'default' }}>
                    <span className="main-col">
                      <span className="title" style={{ textDecoration: c.status === 'void' ? 'line-through' : undefined }}>{c.description}</span>
                      <span className="meta num">
                        {formatINR(c.gross_paise)}{c.discount_paise > 0 ? ` − ${formatINR(c.discount_paise)} discount (${c.discount_reason})` : ''}
                        {c.status === 'void' ? ` · Voided: ${c.void_reason}` : ''}
                      </span>
                    </span>
                    {c.status === 'open' && can('charges.void') && (
                      <button data-write className="btn small ghost" onClick={() => setDialog({ voidCharge: c.id })}>Void</button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

        </div>
      )}

      {archived && <Link className="btn ghost small" to={`${base}/members?filter=archived`} style={{ justifySelf: 'start' }}>
        View Archived members
      </Link>}

      {dialog === 'sell' && <SellPlanSheet member={m} onClose={close} onSold={(due) => setDialog(due && can('payments.record') ? 'pay' : null)} />}
      {dialog === 'pay' && <PaymentSheet member={m} onClose={close} />}
      {dialog === 'pause' && <PauseSheet member={m} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'editDates' in dialog && history.data && (
        <EditDatesSheet member={m} membership={dialog.editDates} onClose={close}
          previousEnd={history.data.memberships.filter((x) => x.status === 'active' && x.id !== dialog.editDates.id && x.end_date < dialog.editDates.start_date)
            .reduce<string | null>((max, x) => (!max || x.end_date > max ? x.end_date : max), null)} />
      )}
      {dialog === 'edit' && (
        <Sheet title="Edit member" onClose={close}><MemberForm member={m} onDone={close} /></Sheet>
      )}
      {dialog === 'archive' && (
        <ReasonSheet title="Archive member" confirmLabel="Archive member" onClose={close}
          warning="This moves the member to Members → Archived. Plans and payment history remain intact, and the member can be restored."
          onConfirm={(reason) => rpc('set_member_status', { p_gym: gym.id, p_member: m.id, p_status: 'archived', p_reason: reason }).then(refresh)} />
      )}
      {dialog === 'delete' && role === 'owner' && (
        <PermanentDeleteMemberSheet member={m} onClose={close}
          onDeleted={async () => {
            await refresh();
            toast('Member profile permanently deleted');
            navigate(`${base}/members`, { replace: true });
          }} />
      )}
      {dialog && typeof dialog === 'object' && 'reverse' in dialog && (
        <ReasonSheet title="Delete payment (archive)" confirmLabel="Delete / reverse payment" onClose={close}
          warning="The payment moves to Payments → Archive (reversed). The receipt remains for audit and dues are recalculated."
          onConfirm={(reason) => rpc('reverse_payment', { p_gym: gym.id, p_payment: dialog.reverse, p_reason: reason })
            .then(refresh).then(() => qc.invalidateQueries({ queryKey: ['payments', gym.id] })).then(() => toast('Payment reversed'))} />
      )}
      {dialog && typeof dialog === 'object' && 'editPayment' in dialog && (
        <EditPaymentSheet payment={dialog.editPayment} onClose={close} />
      )}
      {dialog && typeof dialog === 'object' && 'voidCharge' in dialog && (
        <ReasonSheet title="Void charge" confirmLabel="Void charge" onClose={close}
          warning="The member will no longer owe this amount. Any payment applied to it becomes credit."
          onConfirm={(reason) => rpc('void_charge', { p_gym: gym.id, p_charge: dialog.voidCharge, p_reason: reason }).then(refresh).then(() => toast('Charge voided'))} />
      )}
    </div>
  );
}
