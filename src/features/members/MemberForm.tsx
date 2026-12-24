import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useGym } from '../../app/gym';
import { Field, Notice, useToast } from '../../components/ui';
import { todayInGym } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { setTransition } from '../../lib/motion';
import { rpc } from '../../lib/supabase';
import type { MemberOverview } from '../../lib/types';
import { tr } from '../../lib/i18n';

type Values = {
  full_name: string; phone: string; email: string; gender: string;
  date_of_birth: string; address: string; emergency_contact: string; join_date: string;
};


export function MemberForm({ member, onDone }: { member?: MemberOverview; onDone?: () => void }) {
  const { gym } = useGym();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState<Values>(() => member ? {
    full_name: member.full_name, phone: member.phone.replace(/^\+91/, ''), email: member.email ?? '',
    gender: member.gender ?? '', date_of_birth: member.date_of_birth ?? '', address: member.address ?? '',
    emergency_contact: member.emergency_contact ?? '', join_date: member.join_date,
  } : {
    full_name: '', phone: '', email: '', gender: '', date_of_birth: '',
    address: '', emergency_contact: '', join_date: todayInGym(gym.timezone),
  });
  const [more, setMore] = useState(!!member);
  const set = (k: keyof Values) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: () => {
      const args = {
        p_gym: gym.id, p_full_name: v.full_name, p_phone: v.phone, p_email: v.email || null,
        p_gender: v.gender || null, p_date_of_birth: v.date_of_birth || null, p_address: v.address || null,
        p_emergency_contact: v.emergency_contact || null, p_join_date: v.join_date,
      };
      return member
        ? rpc<{ id: string }>('update_member', { ...args, p_member: member.id })
        : rpc<{ id: string }>('create_member', args);
    },
    onSuccess: async (saved) => {
      await qc.invalidateQueries({ queryKey: ['members', gym.id] });
      await qc.invalidateQueries({ queryKey: ['member', gym.id, saved.id] });
      await qc.invalidateQueries({ queryKey: ['dashboard', gym.id] });
      await qc.invalidateQueries({ queryKey: ['analytics', gym.id] });
      toast(member ? tr('Member updated') : tr('Member added'));
      if (onDone) onDone();
      else { setTransition('push'); navigate(`/g/${gym.slug}/members/${saved.id}?sell=1`, { replace: true, viewTransition: true }); }
    },
  });

  const phoneDigits = v.phone.replace(/\D/g, '');
  const phoneOk = phoneDigits.length >= 10;
  const valid = v.full_name.trim().length > 0 && phoneOk && /^\d{4}-\d{2}-\d{2}$/.test(v.join_date);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) save.mutate();
  }

  return (
    <form className="stack lg" onSubmit={submit} noValidate>
      <div className="grid-2">
        <Field label={tr("Full name")}>
          <input className="input" value={v.full_name} onChange={set('full_name')} autoComplete="off" required autoFocus={!member} />
        </Field>
        <Field label={tr("Mobile number")} error={v.phone && !phoneOk ? tr('Enter 10 digits') : null}>
          <input className="input" type="tel" inputMode="tel" value={v.phone} onChange={set('phone')} autoComplete="off" required
            aria-invalid={!!v.phone && !phoneOk} />
        </Field>
        <Field label={tr("Joining date")}>
          <input className="input" type="date" value={v.join_date} onChange={set('join_date')} required />
        </Field>
      </div>

      {!more ? (
        <button type="button" className="btn ghost small" onClick={() => setMore(true)} style={{ justifySelf: 'start' }}>
          <ChevronDown size={16} /> {tr("More details")}
        </button>
      ) : (
        <div className="grid-2">
          <Field label={tr("Email")}>
            <input className="input" type="email" inputMode="email" value={v.email} onChange={set('email')} />
          </Field>
          <Field label={tr("Gender")}>
            <select className="input" value={v.gender} onChange={set('gender')}>
              <option value="">{tr("Not specified")}</option>
              <option value="male">{tr("Male")}</option>
              <option value="female">{tr("Female")}</option>
              <option value="other">{tr("Other")}</option>
            </select>
          </Field>
          <Field label={tr("Date of birth")}>
            <input className="input" type="date" value={v.date_of_birth} onChange={set('date_of_birth')} />
          </Field>
          <Field label={tr("Emergency contact")} hint={tr("Name and phone")}>
            <input className="input" value={v.emergency_contact} onChange={set('emergency_contact')} />
          </Field>
          <Field label={tr("Address")}>
            <textarea className="input" value={v.address} onChange={set('address')} rows={2} />
          </Field>
        </div>
      )}

      {save.error && <Notice tone="bad">{errorMessage(save.error)}</Notice>}
      <div className="row end">
        {onDone && <button type="button" className="btn" onClick={onDone}>{tr("Cancel")}</button>}
        <button className="btn primary" disabled={!valid || save.isPending}>
          {save.isPending ? <span className="spinner" /> : member ? tr('Save changes') : tr('Add member')}
        </button>
      </div>
    </form>
  );
}

export function NewMemberPage() {
  return (
    <div className="stack lg" style={{ maxWidth: 720 }}>
      <div className="page-head"><h1>{tr("Add member")}</h1></div>
      <div className="card"><MemberForm /></div>
    </div>
  );
}
