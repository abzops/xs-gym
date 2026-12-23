-- Terms acceptance before payment, and receipt settings without GST (legal drafts v2, 23 Dec 2026).
--
-- * Before paying, the owner ticks "I agree to the Terms and the Refund and
--   Cancellation Policy". The xs-billing function checks the version shown is the
--   current one and calls accept_saas_terms: who, which gym, when and which version.
--   Each payment row points at the acceptance it was made under.
-- * Receipts: seller "Abhinand, trading as Xelorsoft", not registered under GST,
--   short refund text. The wording itself lives in supabase/functions/_shared/legal.ts.
--
-- Runs after 20261218120000_saas_subscriptions. Rollback: supabase/rollback/20261223120000_terms_acceptance.down.sql

create table public.saas_terms_acceptances (
  id          uuid primary key default gen_random_uuid(),
  gym_id      uuid not null references public.gyms (id) on delete cascade,
  user_id     uuid not null references auth.users (id),
  version     text not null check (length(version) between 1 and 60),
  accepted_at timestamptz not null default now(),
  context     text not null default 'checkout' check (context in ('checkout', 'signup'))
);
create index saas_terms_acceptances_gym on public.saas_terms_acceptances (gym_id, accepted_at desc);
comment on table public.saas_terms_acceptances is 'Who accepted which version of the XS Gym Terms and Refund Policy, and when.';

alter table public.saas_terms_acceptances enable row level security;
create policy saas_terms_acceptances_read on public.saas_terms_acceptances for select to authenticated
  using ((select private.has_permission(gym_id, 'billing.manage')) or private.platform_role() is not null);
revoke insert, update, delete on public.saas_terms_acceptances from anon, authenticated;
grant select on public.saas_terms_acceptances to authenticated;
grant select, insert on public.saas_terms_acceptances to service_role;

alter table public.saas_payments add column terms_acceptance_id uuid references public.saas_terms_acceptances (id);

-- The owner (billing.manage) records their acceptance. Called by xs-billing with
-- the owner's own token after it has checked that the version is the current one.
create function public.accept_saas_terms(p_gym uuid, p_version text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'XS401: sign in required' using errcode = '42501'; end if;
  if not private.has_permission(p_gym, 'billing.manage') then
    raise exception 'XS403: only the gym owner can accept the terms and pay' using errcode = '42501';
  end if;
  if p_version is null or length(p_version) not between 1 and 60 then
    raise exception 'XS422: terms version is missing' using errcode = '22023';
  end if;
  insert into public.saas_terms_acceptances (gym_id, user_id, version) values (p_gym, auth.uid(), p_version) returning id into v_id;
  insert into public.audit_logs (gym_id, actor_user_id, action, entity, entity_id, data)
    values (p_gym, auth.uid(), 'billing.terms_accepted', 'saas_terms_acceptances', v_id, jsonb_build_object('version', p_version));
  return v_id;
end;
$$;
revoke all on function public.accept_saas_terms(uuid, text) from public, anon;
grant execute on function public.accept_saas_terms(uuid, text) to authenticated;

-- Receipts: not registered under GST (no tax invoice, no GST line), seller's trading name, refund text.
update public.saas_billing_settings set
  gst_status = 'not_registered',
  legal_name = 'Abhinand, trading as Xelorsoft',
  payment_terms = 'You had a free trial, so we don''t refund if you change your mind. Failed or double payments are refunded in full. If you paid too much, we refund the extra. If XS Gym stops working because of our fault, we add those days to your plan. If we can''t fix a serious fault, we refund the unused period.';
alter table public.saas_billing_settings alter column gst_status set default 'not_registered';
alter table public.saas_billing_settings alter column legal_name set default 'Abhinand, trading as Xelorsoft';
