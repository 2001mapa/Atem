begin;

alter table public.customers add column if not exists portal_pin_hash text;
alter table public.customers add column if not exists portal_login_phone text;
alter table public.customers add column if not exists portal_access_enabled boolean not null default false;
alter table public.customers add column if not exists portal_access_expires_at timestamptz;
alter table public.customers add column if not exists portal_pin_failed_attempts integer not null default 0;
alter table public.customers add column if not exists portal_pin_locked_until timestamptz;
alter table public.customers add column if not exists portal_pin_updated_at timestamptz;

alter table public.customers drop constraint if exists customers_portal_pin_attempts_check;
alter table public.customers add constraint customers_portal_pin_attempts_check
  check (portal_pin_failed_attempts between 0 and 5);

create unique index if not exists customers_org_portal_login_phone_uidx
  on public.customers (organization_id, portal_login_phone)
  where portal_login_phone is not null;

create or replace function public.redeem_customer_invitation_with_pin(
  p_token_hash text,
  p_session_token_hash text,
  p_full_name text,
  p_phone text,
  p_pin text
)
returns table (
  session_id uuid, customer_id uuid, organization_id uuid,
  channel public.customer_channel, expires_at timestamptz
)
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_session_id uuid; v_customer_id uuid; v_org_id uuid;
  v_channel public.customer_channel; v_expires_at timestamptz;
begin
  if length(v_phone) = 10 and left(v_phone, 1) = '3' then v_phone := '57' || v_phone; end if;
  if v_phone !~ '^[0-9]{10,15}$' then raise exception 'INVALID_PHONE'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{6}$' then raise exception 'INVALID_PIN'; end if;

  select r.session_id, r.customer_id, r.organization_id, r.channel, r.expires_at
  into v_session_id, v_customer_id, v_org_id, v_channel, v_expires_at
  from public.redeem_customer_invitation(
    p_token_hash, p_session_token_hash, p_full_name,
    regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), null
  ) as r;

  update public.customers as c
  set portal_pin_hash = crypt(p_pin, gen_salt('bf', 10)),
      portal_login_phone = v_phone,
      portal_access_enabled = true,
      portal_access_expires_at = v_expires_at,
      portal_pin_failed_attempts = 0,
      portal_pin_locked_until = null,
      portal_pin_updated_at = now()
  where c.id = v_customer_id and c.organization_id = v_org_id;

  return query select v_session_id, v_customer_id, v_org_id, v_channel, v_expires_at;
end;
$$;

revoke all on function public.redeem_customer_invitation_with_pin(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.redeem_customer_invitation_with_pin(text,text,text,text,text) to service_role;

create or replace function public.authenticate_customer_portal_pin(
  p_organization_id uuid, p_phone text, p_pin text, p_session_token_hash text
)
returns table (login_status text, session_id uuid, customer_id uuid,
  organization_id uuid, channel public.customer_channel, expires_at timestamptz)
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_customer public.customers%rowtype;
  v_session public.customer_portal_sessions%rowtype;
  v_now timestamptz := now();
  v_attempts integer;
begin
  if length(v_phone) = 10 and left(v_phone, 1) = '3' then v_phone := '57' || v_phone; end if;
  if v_phone !~ '^[0-9]{10,15}$' or coalesce(p_pin, '') !~ '^[0-9]{6}$'
     or length(coalesce(p_session_token_hash, '')) < 32 then
    return query select 'INVALID_CREDENTIALS', null::uuid, null::uuid, null::uuid, null::public.customer_channel, null::timestamptz;
    return;
  end if;

  select c.* into v_customer
  from public.customers c
  where c.organization_id = p_organization_id and c.portal_login_phone = v_phone
  for update of c;

  if v_customer.id is null or not v_customer.active or not v_customer.portal_access_enabled then
    return query select 'INVALID_CREDENTIALS', null::uuid, null::uuid, null::uuid, null::public.customer_channel, null::timestamptz; return;
  end if;
  if v_customer.portal_access_expires_at is not null and v_customer.portal_access_expires_at <= v_now then
    return query select 'ACCESS_EXPIRED', null::uuid, null::uuid, null::uuid, null::public.customer_channel, null::timestamptz; return;
  end if;
  if v_customer.portal_pin_locked_until is not null and v_customer.portal_pin_locked_until > v_now then
    return query select 'PIN_LOCKED', null::uuid, null::uuid, null::uuid, null::public.customer_channel, v_customer.portal_pin_locked_until; return;
  end if;

  if v_customer.portal_pin_hash is null or crypt(p_pin, v_customer.portal_pin_hash) <> v_customer.portal_pin_hash then
    v_attempts := least(5, v_customer.portal_pin_failed_attempts + 1);
    update public.customers set portal_pin_failed_attempts = v_attempts,
      portal_pin_locked_until = case when v_attempts >= 5 then v_now + interval '15 minutes' else null end
    where id = v_customer.id;
    return query select case when v_attempts >= 5 then 'PIN_LOCKED' else 'INVALID_CREDENTIALS' end,
      null::uuid, null::uuid, null::uuid, null::public.customer_channel, null::timestamptz; return;
  end if;

  update public.customers set portal_pin_failed_attempts = 0, portal_pin_locked_until = null
  where id = v_customer.id;
  insert into public.customer_portal_sessions
    (organization_id, customer_id, invitation_id, channel, token_hash, expires_at)
  values (v_customer.organization_id, v_customer.id, null, v_customer.channel,
    p_session_token_hash, v_customer.portal_access_expires_at)
  returning * into v_session;
  return query select 'OK', v_session.id, v_customer.id, v_customer.organization_id,
    v_customer.channel, v_session.expires_at;
end;
$$;

revoke all on function public.authenticate_customer_portal_pin(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.authenticate_customer_portal_pin(uuid,text,text,text) to service_role;

-- Revocar una invitación utilizada también deshabilita el acceso reutilizable
-- y cierra todas las sesiones del cliente.
create or replace function public.revoke_customer_invitation(
  p_invitation_id uuid, p_organization_id uuid
)
returns table (id uuid, status public.invitation_status, revoked_at timestamptz)
language plpgsql security definer set search_path = public
as $$
declare
  v_invitation public.customer_invitations%rowtype;
  v_now timestamptz := now();
begin
  select ci.* into v_invitation from public.customer_invitations ci
  where ci.id = p_invitation_id and ci.organization_id = p_organization_id
  for update;
  if v_invitation.id is null or v_invitation.status not in ('pending', 'used') then
    raise exception 'INVITATION_NOT_FOUND';
  end if;
  update public.customer_invitations ci set status = 'revoked', revoked_at = v_now
  where ci.id = v_invitation.id returning ci.* into v_invitation;
  update public.customer_portal_sessions cps set revoked_at = v_now
  where cps.organization_id = p_organization_id
    and (cps.invitation_id = v_invitation.id or cps.customer_id = v_invitation.customer_id)
    and cps.revoked_at is null;
  if v_invitation.customer_id is not null then
    update public.customers c set portal_access_enabled = false
    where c.id = v_invitation.customer_id and c.organization_id = p_organization_id;
  end if;
  return query select v_invitation.id, v_invitation.status, v_invitation.revoked_at;
end;
$$;

revoke all on function public.revoke_customer_invitation(uuid,uuid) from public, anon, authenticated;
grant execute on function public.revoke_customer_invitation(uuid,uuid) to service_role;

commit;
