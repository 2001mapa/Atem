create or replace function public.bootstrap_owner(
  p_organization_id uuid,
  p_user_id uuid
)
returns public.profiles
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  new_profile public.profiles;
  display_name text;
begin
  if p_organization_id is null or p_user_id is null then
    raise exception 'INVALID_BOOTSTRAP_PARAMS';
  end if;

  -- Valida que el usuario objetivo exista en auth.users antes de asignar el rol owner.
  select coalesce(raw_user_meta_data ->> 'full_name', email, 'Administrador ATEM')
    into display_name
  from auth.users
  where id = p_user_id;

  if not found then
    raise exception 'USER_NOT_FOUND';
  end if;

  -- Bloquea la organización para serializar cualquier intento concurrente de aprovisionamiento.
  perform 1
  from public.organizations
  where id = p_organization_id
  for update;

  if not found then
    raise exception 'ORGANIZATION_NOT_FOUND';
  end if;

  if exists (select 1 from public.profiles where organization_id = p_organization_id) then
    raise exception 'ORGANIZATION_ALREADY_CLAIMED';
  end if;

  if exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'PROFILE_ALREADY_EXISTS';
  end if;

  insert into public.profiles (id, organization_id, role, full_name)
  values (p_user_id, p_organization_id, 'owner', display_name)
  returning * into new_profile;

  return new_profile;
end;
$$;

revoke all on function public.bootstrap_owner(uuid, uuid) from public, anon, authenticated;
grant execute on function public.bootstrap_owner(uuid, uuid) to service_role;

create or replace function public.redeem_customer_invitation(
  p_token_hash text,
  p_session_token_hash text,
  p_full_name text,
  p_phone text default null,
  p_email text default null
)
returns table (
  session_id uuid,
  customer_id uuid,
  organization_id uuid,
  channel public.customer_channel,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  invitation public.customer_invitations;
  resolved_customer public.customers;
  portal_session public.customer_portal_sessions;
  normalized_phone text := nullif(trim(p_phone), '');
  normalized_email text := nullif(lower(trim(p_email)), '');
begin
  if length(trim(coalesce(p_token_hash, ''))) < 32
     or length(trim(coalesce(p_session_token_hash, ''))) < 32 then
    raise exception 'INVALID_INVITATION';
  end if;

  if length(trim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'CUSTOMER_NAME_REQUIRED';
  end if;

  if normalized_phone is null and normalized_email is null then
    raise exception 'CUSTOMER_CONTACT_REQUIRED';
  end if;

  select * into invitation
  from public.customer_invitations
  where token_hash = p_token_hash
  for update;

  if invitation.id is null then
    raise exception 'INVITATION_NOT_FOUND';
  end if;
  if invitation.status = 'revoked' or invitation.revoked_at is not null then
    raise exception 'INVITATION_REVOKED';
  end if;
  if invitation.status = 'expired' or invitation.expires_at <= now() then
    raise exception 'INVITATION_EXPIRED';
  end if;
  if invitation.status = 'used' or invitation.use_count >= invitation.max_uses then
    raise exception 'INVITATION_ALREADY_USED';
  end if;

  if invitation.customer_id is not null then
    select * into resolved_customer
    from public.customers
    where id = invitation.customer_id
      and organization_id = invitation.organization_id;
  end if;

  if resolved_customer.id is null and normalized_phone is not null then
    select * into resolved_customer
    from public.customers
    where organization_id = invitation.organization_id
      and phone = normalized_phone
    limit 1;
  end if;

  if resolved_customer.id is null and normalized_email is not null then
    select * into resolved_customer
    from public.customers
    where organization_id = invitation.organization_id
      and lower(email) = normalized_email
    limit 1;
  end if;

  if resolved_customer.id is null then
    insert into public.customers (organization_id, channel, full_name, phone, email)
    values (invitation.organization_id, invitation.channel, trim(p_full_name), normalized_phone, normalized_email)
    returning * into resolved_customer;
  else
    -- Conserva full_name, phone y email del cliente existente para evitar sobrescrituras
    -- no autorizadas y colisiones UNIQUE; solo actualiza el canal aprobado por la invitación
    -- y reactiva la cuenta si estaba inactiva.
    update public.customers
    set channel = invitation.channel,
        active = true
    where id = resolved_customer.id
      and organization_id = invitation.organization_id
    returning * into resolved_customer;
  end if;

  insert into public.customer_portal_sessions (
    organization_id, customer_id, invitation_id, channel, token_hash, expires_at
  ) values (
    invitation.organization_id,
    resolved_customer.id,
    invitation.id,
    invitation.channel,
    p_session_token_hash,
    now() + interval '30 days'
  ) returning * into portal_session;

  update public.customer_invitations
  set customer_id = resolved_customer.id,
      use_count = use_count + 1,
      first_used_at = coalesce(first_used_at, now()),
      last_used_at = now(),
      status = case when use_count + 1 >= max_uses then 'used' else 'pending' end
  where id = invitation.id;

  return query select
    portal_session.id,
    resolved_customer.id,
    invitation.organization_id,
    invitation.channel,
    portal_session.expires_at;
end;
$$;

revoke all on function public.redeem_customer_invitation(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.redeem_customer_invitation(text, text, text, text, text) to service_role;

create or replace function public.revoke_customer_invitation(
  p_invitation_id uuid,
  p_organization_id uuid
)
returns table (
  id uuid,
  status public.invitation_status,
  revoked_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  invitation public.customer_invitations;
  v_revoked_at timestamptz := now();
begin
  select * into invitation
  from public.customer_invitations
  where customer_invitations.id = p_invitation_id
    and customer_invitations.organization_id = p_organization_id
  for update;

  if invitation.id is null or invitation.status not in ('pending', 'used') then
    raise exception 'INVITATION_NOT_FOUND';
  end if;

  update public.customer_invitations
  set status = 'revoked',
      revoked_at = v_revoked_at
  where customer_invitations.id = invitation.id
    and customer_invitations.organization_id = p_organization_id
  returning * into invitation;

  update public.customer_portal_sessions
  set revoked_at = v_revoked_at
  where invitation_id = invitation.id
    and organization_id = p_organization_id
    and customer_portal_sessions.revoked_at is null;

  return query select
    invitation.id,
    invitation.status,
    invitation.revoked_at;
end;
$$;

revoke all on function public.revoke_customer_invitation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_customer_invitation(uuid, uuid) to service_role;
