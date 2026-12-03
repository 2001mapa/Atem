-- ============================================================================
-- Migración 018: Acceso indefinido y reinvitación atómica de clientes
-- ============================================================================
--
-- PROPÓSITO
-- 1. Permite invitaciones y sesiones sin fecha de vencimiento (`expires_at IS NULL`).
-- 2. Deriva la duración de sesiones temporales desde la duración original de
--    la invitación (`v_invitation.expires_at - v_invitation.created_at`),
--    respetando exactamente 24h, 7d, 15d y 30d desde el momento del canje.
-- 3. Incorpora la RPC transaccional `public.issue_customer_invitation(...)`
--    para crear/reemplazar enlaces de clientes existentes en una sola
--    transacción atómica (incluyendo cambio de canal confirmado y audit_log).
--
-- INVARIANTES PRESERVADOS
-- - No altera ni convierte invitaciones ni sesiones existentes.
-- - Sin DELETE, sin TRUNCATE, sin DROP.
-- - Invitaciones de un solo uso (`max_uses = 1`), tokens únicamente en hash.
-- - `SECURITY DEFINER`, `SET search_path = public`, `REVOKE ALL` para
--   `public, anon, authenticated` y `GRANT EXECUTE` únicamente a `service_role`.
-- ============================================================================

-- 1. Permitir expires_at NULL de forma idempotente en invitaciones y sesiones.
alter table public.customer_invitations
  alter column expires_at drop not null;

alter table public.customer_portal_sessions
  alter column expires_at drop not null;

-- 2. Redefinir redeem_customer_invitation con duración derivada y soporte NULL.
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
  v_phone_customer public.customers%rowtype;
  v_email_customer public.customers%rowtype;
  v_portal_session public.customer_portal_sessions%rowtype;
  v_phone text := nullif(trim(p_phone), '');
  v_email text := nullif(lower(trim(p_email)), '');
  v_inv_phone text;
  v_inv_email text;
  v_phone_matches boolean := false;
  v_email_matches boolean := false;
  v_now timestamptz := now();
  v_duration interval;
  v_session_expires_at timestamptz;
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
  -- Invitación válida si expires_at IS NULL o expires_at > now().
  if v_invitation.status = 'expired'
     or (v_invitation.expires_at is not null and v_invitation.expires_at <= v_now) then
    raise exception 'INVITATION_EXPIRED';
  end if;
  if v_invitation.status = 'used' or v_invitation.use_count >= v_invitation.max_uses then
    raise exception 'INVITATION_ALREADY_USED';
  end if;

  -- Derivar duración del acceso desde la duración original de la invitación.
  if v_invitation.expires_at is null then
    v_session_expires_at := null;
  else
    v_duration := v_invitation.expires_at - v_invitation.created_at;
    if v_duration <= interval '0 seconds'
       or v_duration > (interval '30 days' + interval '5 minutes') then
      raise exception 'INVALID_INVITATION_DURATION';
    end if;
    v_session_expires_at := v_now + v_duration;
  end if;

  v_inv_phone := nullif(trim(v_invitation.recipient_phone), '');
  v_inv_email := nullif(lower(trim(v_invitation.recipient_email)), '');

  -- Validación obligatoria del destinatario ANTES de consultar o crear cualquier cliente.
  if v_inv_phone is not null or v_inv_email is not null then
    v_phone_matches := v_inv_phone is not null and v_phone is not null and v_phone = v_inv_phone;
    v_email_matches := v_inv_email is not null and v_email is not null and v_email = v_inv_email;

    if not (v_phone_matches or v_email_matches) then
      raise exception 'INVITATION_RECIPIENT_MISMATCH';
    end if;
  end if;

  if v_invitation.customer_id is not null then
    select c.* into v_customer
    from public.customers as c
    where c.id = v_invitation.customer_id
      and c.organization_id = v_invitation.organization_id
    for update;

    if v_customer.id is null then
      raise exception 'INVITATION_CUSTOMER_NOT_FOUND';
    end if;

    if not v_customer.active then
      raise exception 'CUSTOMER_INACTIVE';
    end if;

    if v_customer.channel <> v_invitation.channel then
      update public.customer_portal_sessions as cps
      set revoked_at = v_now
      where cps.customer_id = v_customer.id
        and cps.organization_id = v_invitation.organization_id
        and cps.revoked_at is null;

      update public.customers as c
      set channel = v_invitation.channel
      where c.id = v_customer.id
        and c.organization_id = v_invitation.organization_id
      returning c.* into v_customer;
    end if;

  elsif v_inv_phone is not null or v_inv_email is not null then
    if v_phone_matches then
      select c.* into v_phone_customer
      from public.customers as c
      where c.organization_id = v_invitation.organization_id
        and c.phone = v_phone
      limit 1
      for update;
    end if;

    if v_email_matches then
      select c.* into v_email_customer
      from public.customers as c
      where c.organization_id = v_invitation.organization_id
        and lower(c.email) = v_email
      limit 1
      for update;
    end if;

    if v_phone_customer.id is not null
       and v_email_customer.id is not null
       and v_phone_customer.id <> v_email_customer.id then
      raise exception 'CUSTOMER_CONTACT_CONFLICT';
    end if;

    if v_phone_customer.id is not null then
      v_customer := v_phone_customer;
    elsif v_email_customer.id is not null then
      v_customer := v_email_customer;
    end if;

    if v_customer.id is not null then
      if not v_customer.active then
        raise exception 'CUSTOMER_INACTIVE';
      end if;

      if v_customer.channel <> v_invitation.channel then
        update public.customer_portal_sessions as cps
        set revoked_at = v_now
        where cps.customer_id = v_customer.id
          and cps.organization_id = v_invitation.organization_id
          and cps.revoked_at is null;

        update public.customers as c
        set channel = v_invitation.channel
        where c.id = v_customer.id
          and c.organization_id = v_invitation.organization_id
        returning c.* into v_customer;
      end if;
    else
      begin
        insert into public.customers as c (organization_id, channel, full_name, phone, email)
        values (v_invitation.organization_id, v_invitation.channel, trim(p_full_name), v_phone, v_email)
        returning c.* into v_customer;
      exception
        when unique_violation then
          raise exception 'CUSTOMER_CONTACT_CONFLICT';
      end;
    end if;

  else
    begin
      insert into public.customers as c (organization_id, channel, full_name, phone, email)
      values (v_invitation.organization_id, v_invitation.channel, trim(p_full_name), v_phone, v_email)
      returning c.* into v_customer;
    exception
      when unique_violation then
        raise exception 'CUSTOMER_CONTACT_CONFLICT';
    end;
  end if;

  insert into public.customer_portal_sessions as cps (
    organization_id, customer_id, invitation_id, channel, token_hash, expires_at
  ) values (
    v_invitation.organization_id,
    v_customer.id,
    v_invitation.id,
    v_invitation.channel,
    p_session_token_hash,
    v_session_expires_at
  ) returning cps.* into v_portal_session;

  update public.customer_invitations as ci
  set customer_id = v_customer.id,
      use_count = ci.use_count + 1,
      first_used_at = coalesce(ci.first_used_at, v_now),
      last_used_at = v_now,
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

-- 3. RPC transaccional atómica para reinvitación / reemplazo de enlace de un cliente.
create or replace function public.issue_customer_invitation(
  p_organization_id uuid,
  p_customer_id uuid,
  p_actor_id uuid,
  p_channel public.customer_channel,
  p_token_hash text,
  p_expires_at timestamptz,
  p_confirm_channel_change boolean default false,
  p_replace_invitation_id uuid default null
)
returns table (
  id uuid,
  customer_id uuid,
  channel public.customer_channel,
  status public.invitation_status,
  recipient_name text,
  recipient_phone text,
  recipient_email text,
  expires_at timestamptz,
  created_at timestamptz,
  channel_changed boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_clean_hash text := trim(coalesce(p_token_hash, ''));
  v_actor public.profiles%rowtype;
  v_customer public.customers%rowtype;
  v_target_channel public.customer_channel;
  v_is_channel_change boolean := false;
  v_replace_inv public.customer_invitations%rowtype;
  v_created public.customer_invitations%rowtype;
  v_phone_match boolean := false;
  v_email_match boolean := false;
begin
  -- Validar formato y longitud razonable del hash HMAC-SHA256 (nunca token plano).
  if length(v_clean_hash) < 32
     or length(v_clean_hash) > 256
     or v_clean_hash !~ '^[0-9a-fA-F]+$' then
    raise exception 'INVALID_TOKEN_HASH';
  end if;

  -- Validar vigencia temporal si p_expires_at no es NULL.
  if p_expires_at is not null then
    if p_expires_at <= v_now
       or (p_expires_at - v_now) > (interval '30 days' + interval '5 minutes') then
      raise exception 'INVALID_EXPIRATION';
    end if;
  end if;

  -- 1. Validar actor activo owner/admin/operator dentro de la organización.
  select pr.* into v_actor
  from public.profiles as pr
  where pr.id = p_actor_id
    and pr.organization_id = p_organization_id
    and pr.active = true
    and pr.role in ('owner', 'admin', 'operator');

  if v_actor.id is null then
    raise exception 'FORBIDDEN_ACTOR';
  end if;

  -- 2. Bloquear cliente con FOR UPDATE dentro de la organización.
  select c.* into v_customer
  from public.customers as c
  where c.id = p_customer_id
    and c.organization_id = p_organization_id
  for update;

  -- 3. Rechazar cliente inexistente o inactivo.
  if v_customer.id is null then
    raise exception 'CUSTOMER_NOT_FOUND';
  end if;

  if not v_customer.active then
    raise exception 'CUSTOMER_INACTIVE';
  end if;

  -- 4-5. Validar contacto autoritativo del cliente (no proviene del navegador).
  if nullif(trim(coalesce(v_customer.phone, '')), '') is null
     and nullif(trim(coalesce(v_customer.email, '')), '') is null then
    raise exception 'RECIPIENT_CONTACT_REQUIRED';
  end if;

  -- 6. Resolver canal objetivo y detectar cambio de canal.
  v_target_channel := coalesce(p_channel, v_customer.channel);
  v_is_channel_change := (v_target_channel <> v_customer.channel);

  -- 7. Si cambia canal: exigir confirmación, revocar sesiones activas y actualizar canal.
  if v_is_channel_change then
    if not coalesce(p_confirm_channel_change, false) then
      raise exception 'CHANNEL_CHANGE_CONFIRMATION_REQUIRED';
    end if;

    update public.customer_portal_sessions as cps
    set revoked_at = v_now
    where cps.organization_id = p_organization_id
      and cps.customer_id = v_customer.id
      and cps.revoked_at is null;

    update public.customers as c
    set channel = v_target_channel,
        updated_at = v_now
    where c.id = v_customer.id
      and c.organization_id = p_organization_id
    returning c.* into v_customer;
  end if;

  -- 8. Si p_replace_invitation_id está presente, validarla estrictamente y revocarla.
  if p_replace_invitation_id is not null then
    select ci.* into v_replace_inv
    from public.customer_invitations as ci
    where ci.id = p_replace_invitation_id
      and ci.organization_id = p_organization_id
    for update;

    if v_replace_inv.id is null or v_replace_inv.status <> 'pending'::public.invitation_status then
      raise exception 'REPLACE_INVITATION_INVALID';
    end if;

    if v_replace_inv.customer_id is not null then
      if v_replace_inv.customer_id <> v_customer.id then
        raise exception 'REPLACE_INVITATION_INVALID';
      end if;
    else
      v_phone_match :=
        nullif(trim(coalesce(v_replace_inv.recipient_phone, '')), '') is not null
        and nullif(trim(coalesce(v_customer.phone, '')), '') is not null
        and trim(v_replace_inv.recipient_phone) = trim(v_customer.phone);
      v_email_match :=
        nullif(lower(trim(coalesce(v_replace_inv.recipient_email, ''))), '') is not null
        and nullif(lower(trim(coalesce(v_customer.email, ''))), '') is not null
        and lower(trim(v_replace_inv.recipient_email)) = lower(trim(v_customer.email));

      if not (v_phone_match or v_email_match) then
        raise exception 'REPLACE_INVITATION_INVALID';
      end if;
    end if;

    update public.customer_invitations as ci
    set status = 'revoked'::public.invitation_status,
        revoked_at = v_now
    where ci.id = v_replace_inv.id
      and ci.organization_id = p_organization_id;
  end if;

  -- 9. Revocar invitaciones pending anteriores del cliente (sin revocar sesiones en mismo canal).
  if v_is_channel_change then
    update public.customer_invitations as ci
    set status = 'revoked'::public.invitation_status,
        revoked_at = v_now
    where ci.organization_id = p_organization_id
      and ci.customer_id = v_customer.id
      and ci.status = 'pending'::public.invitation_status;
  else
    update public.customer_invitations as ci
    set status = 'revoked'::public.invitation_status,
        revoked_at = v_now
    where ci.organization_id = p_organization_id
      and ci.customer_id = v_customer.id
      and ci.channel = v_target_channel
      and ci.status = 'pending'::public.invitation_status;
  end if;

  -- 10. Insertar la nueva invitación vinculada al cliente con datos autoritativos.
  insert into public.customer_invitations as ci (
    organization_id,
    customer_id,
    channel,
    token_hash,
    recipient_name,
    recipient_phone,
    recipient_email,
    expires_at,
    created_by
  ) values (
    p_organization_id,
    v_customer.id,
    v_target_channel,
    v_clean_hash,
    v_customer.full_name,
    v_customer.phone,
    v_customer.email,
    p_expires_at,
    p_actor_id
  ) returning ci.* into v_created;

  -- 11. Registrar auditoría dentro de la misma transacción (sin token plano ni hash).
  insert into public.audit_log (
    organization_id,
    actor_id,
    action,
    entity_table,
    entity_id,
    after_data
  ) values (
    p_organization_id,
    p_actor_id,
    case
      when p_replace_invitation_id is not null then 'invitation.replaced'
      else 'invitation.reissued'
    end,
    'customer_invitations',
    v_created.id,
    jsonb_build_object(
      'customer_id', v_customer.id,
      'channel', v_target_channel,
      'channel_changed', v_is_channel_change,
      'never_expires', (p_expires_at is null),
      'expires_at', v_created.expires_at,
      'replaced_invitation_id', p_replace_invitation_id
    )
  );

  -- 12. Retornar la invitación creada.
  return query select
    v_created.id,
    v_created.customer_id,
    v_created.channel,
    v_created.status,
    v_created.recipient_name,
    v_created.recipient_phone,
    v_created.recipient_email,
    v_created.expires_at,
    v_created.created_at,
    v_is_channel_change;
end;
$$;

revoke all on function public.issue_customer_invitation(
  uuid, uuid, uuid, public.customer_channel, text, timestamptz, boolean, uuid
) from public, anon, authenticated;
grant execute on function public.issue_customer_invitation(
  uuid, uuid, uuid, public.customer_channel, text, timestamptz, boolean, uuid
) to service_role;
