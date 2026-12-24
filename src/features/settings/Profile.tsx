import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, ChevronRight, CircleUserRound, CreditCard, Trash2, Languages } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../app/auth';
import { useGym } from '../../app/gym';
import { Field, initials, Notice, Sheet, useToast } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { rpc } from '../../lib/supabase';
import { ROLE_LABEL } from '../../lib/types';
import './profile.css';
import { LangSwitch } from '../../components/end-notice/LangSwitch';
import { getLang, useLang } from '../../lib/lang';
import { endDay } from '../billing/periodDates';
import { tr } from '../../lib/i18n';

type Profile = { name: string | null; login: string | null; photo: string | null; months: number | null };

async function portrait(file: File) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw Error(tr('Choose a JPG, PNG or WebP image up to 8 MB.'));
  const bitmap = await createImageBitmap(file).catch(() => { throw Error(tr('Cannot open this photo. Try another image.')); });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f6f6f4';
    ctx.fillRect(0, 0, 320, 320);
    const { width, height } = bitmap;
    const side = Math.min(width, height);
    ctx.drawImage(bitmap, (width-side)/2, (height-side)/2, side, side, 0, 0, 320, 320);
    for (const quality of [0.88, 0.72, 0.55]) {
      const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (data && data.length <= 131072) return data;
    }
    throw Error(tr('Choose a smaller photo.'));
  } finally { bitmap.close(); }
}

function Avatar({ photo, name }: { photo?: string | null; name?: string | null }) {
  return <span className="profile-avatar" aria-hidden="true">
    {photo ? <img src={'data:image/jpeg;base64,' + photo} alt="" /> :
      name?.trim() ? initials(name) : <CircleUserRound size={22} />}
  </span>;
}

export function ProfileButton({ placement }: { placement: 'side' | 'phone' | 'settings' }) {
  const { gym, role } = useGym();
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const key = ['my-profile', gym.id, session?.user.id];
  const profile = useQuery({
    queryKey: key, queryFn: () => rpc<Profile>('my_profile', { p_gym: gym.id }),
    enabled: !!session, staleTime: 120000, retry: 1,
  });
  const name = profile.data?.name || tr('My profile');
  return <>
    <button type="button" aria-label={tr("My profile")} title={tr("My profile")} aria-haspopup="dialog"
      className={'profile-trigger profile-' + placement} onClick={() => setOpen(true)}>
      <Avatar photo={profile.data?.photo} name={profile.data?.name} />
      {placement !== 'phone' && <><span className="profile-label">
        <strong>{placement === 'settings' ? tr('My profile') : name}</strong>
        <small>{placement === 'settings' ? tr('Photo, name and current plan') : tr(ROLE_LABEL[role])}</small>
      </span><ChevronRight size={16} /></>}
    </button>
    {open && <Sheet title={tr("My profile")} onClose={() => setOpen(false)}>
      {profile.data ? <ProfileEditor key={gym.id} profile={profile.data} cacheKey={key} close={() => setOpen(false)} />
        : profile.isError || !profile.isPending ? <Notice tone="bad">{tr("Could not load your profile.")} <button className="btn small" onClick={() => profile.refetch()}>{tr("Retry")}</button></Notice> : <p>{tr("Loading profile…")}</p>}
    </Sheet>}
  </>;
}

function ProfileEditor({ profile, cacheKey, close }: { profile: Profile; cacheKey: readonly unknown[]; close: () => void }) {
  const { gym, role, subscription: sub, entitlements: ent, canWrite, can } = useGym();
  const [lang, setLang] = useLang();
  const [name, setName] = useState(profile.name ?? '');
  const [photo, setPhoto] = useState(profile.photo);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => rpc<Profile>('save_my_profile', {
      p_gym: gym.id, p_name: name.trim(), p_photo: photo === profile.photo ? null : photo ?? '',
    }),
    onSuccess: data => {
      qc.setQueryData(cacheKey, data);
      void qc.invalidateQueries({ queryKey: ['staff', gym.id] });
      toast(tr('Profile saved'));
      close();
    },
  });
  const trial = sub?.status === 'trial';
  const end = trial ? sub.trial_ends_at : sub?.paid_until;
  const cycle = profile.months === 12 ? tr('Yearly') : profile.months === 1 ? tr('Monthly') : '';
  const plan = trial ? tr('Free trial') : [ent?.plan_name, cycle].filter(Boolean).join(' · ');
  const state = !sub ? tr('No plan') : sub.status === 'suspended' ? tr('Suspended') : !canWrite ? tr('Inactive') : trial ? tr('Trial') : tr('Active');
  const busy = reading || save.isPending;
  const valid = canWrite && !busy && name.trim().length >= 2 && (photo !== profile.photo || name.trim() !== profile.name);
  return <form className="stack lg profile-form" onSubmit={e => { e.preventDefault(); if (valid) save.mutate(); }}>
    <div className="profile-identity">
      <Avatar photo={photo} name={name} />
      <div><strong>{name.trim() || tr('Your name')}</strong><p className="muted small">{profile.login}</p>
        <p className="small">{tr(ROLE_LABEL[role])} · {gym.name}</p></div>
    </div>
    {canWrite && <div>
      <input ref={file} type="file" hidden aria-label={tr("Choose profile photo")} accept="image/jpeg,image/png,image/webp"
        onChange={async e => {
          const selected = e.target.files?.[0];
          e.target.value = '';
          if (!selected) return;
          setProblem(''); setReading(true);
          try { setPhoto(await portrait(selected)); }
          catch (err) { setProblem(err instanceof Error ? err.message : tr('Try another image.')); }
          finally { setReading(false); }
        }} />
      <div className="row">
        <button className="btn small" disabled={busy} type="button" onClick={() => file.current?.click()}>
          <Camera size={16} /> {reading ? tr('Preparing…') : photo ? tr('Change photo') : tr('Upload photo')}
        </button>
        {photo && <button type="button" className="btn ghost small" disabled={busy} onClick={() => { setPhoto(null); setProblem(''); }}><Trash2 size={15} /> {tr("Remove")}</button>}
      </div>
      <small className="muted">{tr("JPG, PNG or WebP · Up to 8 MB · Cropped to the centre")}</small>
    </div>}
    {problem && <Notice tone="bad">{problem}</Notice>}
    <Field label={tr("Display name")}><input className="input" autoComplete="name" required minLength={2} maxLength={80}
      disabled={!canWrite || busy} value={name} onChange={e => setName(e.target.value)} /></Field>
    {/* The app's one language setting, for every user (owner and staff). */}
    <div className="profile-lang" data-testid="lang-setting">
      <span><Languages size={17} /> {tr('Language')}</span>
      <LangSwitch lang={lang} onChange={setLang} />
    </div>
    <section className="profile-plan">
      <div><span><CreditCard size={17} /> {tr("Current plan")}</span><span className={'tag ' + (canWrite ? 'ok' : 'warn')}>{state}</span></div>
      <strong>XS Gym{plan && ' · ' + plan}</strong>
      {end && <p className="small">{trial ? tr('Trial ends') : tr('Paid until')} {endDay(end, getLang())}</p>}
      {can('billing.manage') && <Link to={'/g/' + gym.slug + '/billing'} onClick={close}>{tr("Manage subscription")} <ChevronRight size={15} /></Link>}
    </section>
    {save.error && <Notice tone="bad">{errorMessage(save.error)}</Notice>}
    {canWrite && <button className="btn primary" disabled={!valid}>{save.isPending ? tr('Saving…') : tr('Save changes')}</button>}
  </form>;
}
