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
  v_invitation public.customer_invitations%rowtype;
  v_customer public.customers%rowtype;
  v_portal_session public.customer_portal_sessions%rowtype;
  v_phone text := nullif(trim(p_phone), '');
  v_email text := nullif(lower(trim(p_email)), '');
begin
  if length(trim(coalesce(p_token_hash, ''))) < 32
     or length(trim(coalesce(p_session_token_hash, ''))) < 32 then
    raise exception 'INVALID_INVITATION';
  end if;

  if length(trim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'CUSTOMER_NAME_REQUIRED';
  end if;

  if v_phone is null and v_email is null then
    raise exception 'CUSTOMER_CONTACT_REQUIRED';
  end if;

  select ci.* into v_invitation
  from public.customer_invitations as ci
  where ci.token_hash = p_token_hash
  for update;

  if v_invitation.id is null then
    raise exception 'INVITATION_NOT_FOUND';
  end if;
  if v_invitation.status = 'revoked' or v_invitation.revoked_at is not null then
    raise exception 'INVITATION_REVOKED';
  end if;
  if v_invitation.status = 'expired' or v_invitation.expires_at <= now() then
    raise exception 'INVITATION_EXPIRED';
  end if;
  if v_invitation.status = 'used' or v_invitation.use_count >= v_invitation.max_uses then
    raise exception 'INVITATION_ALREADY_USED';
  end if;

  if v_invitation.customer_id is not null then
    select c.* into v_customer
    from public.customers as c
    where c.id = v_invitation.customer_id
      and c.organization_id = v_invitation.organization_id;
  end if;

  if v_customer.id is null and v_phone is not null then
    select c.* into v_customer
    from public.customers as c
    where c.organization_id = v_invitation.organization_id
      and c.phone = v_phone
    limit 1;
  end if;

  if v_customer.id is null and v_email is not null then
    select c.* into v_customer
    from public.customers as c
    where c.organization_id = v_invitation.organization_id
      and lower(c.email) = v_email
    limit 1;
  end if;

  if v_customer.id is null then
    insert into public.customers as c (organization_id, channel, full_name, phone, email)
    values (v_invitation.organization_id, v_invitation.channel, trim(p_full_name), v_phone, v_email)
    returning c.* into v_customer;
  else
    update public.customers as c
    set channel = v_invitation.channel,
        active = true
    where c.id = v_customer.id
      and c.organization_id = v_invitation.organization_id
    returning c.* into v_customer;
  end if;

  insert into public.customer_portal_sessions as cps (
    organization_id, customer_id, invitation_id, channel, token_hash, expires_at
  ) values (
    v_invitation.organization_id,
    v_customer.id,
    v_invitation.id,
    v_invitation.channel,
    p_session_token_hash,
    now() + interval '30 days'
  ) returning cps.* into v_portal_session;

  update public.customer_invitations as ci
  set customer_id = v_customer.id,
      use_count = ci.use_count + 1,
      first_used_at = coalesce(ci.first_used_at, now()),
      last_used_at = now(),
      status = case
        when ci.use_count + 1 >= ci.max_uses then 'used'::public.invitation_status
        else 'pending'::public.invitation_status
      end
  where ci.id = v_invitation.id;

  return query select
    v_portal_session.id,
    v_customer.id,
    v_invitation.organization_id,
    v_invitation.channel,
    v_portal_session.expires_at;
end;
$$;

revoke all on function public.redeem_customer_invitation(text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.redeem_customer_invitation(text, text, text, text, text)
  to service_role;
