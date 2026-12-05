-- Acceso estacional ATEM:
-- - Catálogo Detal público; identificación obligatoria antes de reservar/comprar.
-- - Invitaciones Mayoristas sin PIN mientras el interruptor estacional esté activo.
-- - El sistema de PIN de las migraciones 020/021 se conserva intacto.

begin;

alter table public.organizations
  add column if not exists public_retail_catalog_enabled boolean not null default false;

alter table public.organizations
  add column if not exists seasonal_wholesale_fast_access boolean not null default false;

alter table public.organizations alter column public_retail_catalog_enabled set default false;
alter table public.organizations alter column seasonal_wholesale_fast_access set default false;

update public.organizations
set public_retail_catalog_enabled = true,
    seasonal_wholesale_fast_access = true
where id = '00000000-0000-4000-8000-000000000001';

alter table public.customer_portal_sessions
  add column if not exists access_scope text not null default 'full';

alter table public.customer_portal_sessions
  drop constraint if exists customer_portal_sessions_access_scope_check;

alter table public.customer_portal_sessions
  add constraint customer_portal_sessions_access_scope_check
  check (access_scope in ('full', 'ordering'));

create or replace function public.start_public_retail_session(
  p_organization_id uuid,
  p_session_token_hash text,
  p_full_name text,
  p_phone text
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
  v_organization public.organizations%rowtype;
  v_customer public.customers%rowtype;
  v_session public.customer_portal_sessions%rowtype;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_existing_count integer := 0;
begin
  if length(v_phone) = 10 and left(v_phone, 1) = '3' then
    v_phone := '57' || v_phone;
  end if;
  if v_phone !~ '^57[0-9]{10}$' then raise exception 'INVALID_PHONE'; end if;
  if length(trim(coalesce(p_full_name, ''))) < 2
     or length(trim(p_full_name)) > 120 then raise exception 'CUSTOMER_NAME_REQUIRED'; end if;
  if length(trim(coalesce(p_session_token_hash, ''))) < 32 then raise exception 'INVALID_SESSION_TOKEN'; end if;

  select o.* into v_organization
  from public.organizations as o
  where o.id = p_organization_id
  for update;
  if v_organization.id is null or not v_organization.public_retail_catalog_enabled then
    raise exception 'PUBLIC_RETAIL_DISABLED';
  end if;

  select count(*) into v_existing_count
  from public.customers as c
  where c.organization_id = p_organization_id
    and regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') in (v_phone, right(v_phone, 10));
  if v_existing_count > 1 then raise exception 'CUSTOMER_CONTACT_CONFLICT'; end if;

  select c.* into v_customer
  from public.customers as c
  where c.organization_id = p_organization_id
    and regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') in (v_phone, right(v_phone, 10))
  limit 1
  for update;

  if v_customer.id is not null then
    if not v_customer.active then raise exception 'CUSTOMER_INACTIVE'; end if;
    if v_customer.channel = 'wholesale' then
      raise exception 'WHOLESALE_CUSTOMER_USE_INVITATION';
    end if;
  else
    begin
      insert into public.customers as c (
        organization_id, channel, full_name, phone, active
      ) values (
        p_organization_id, 'retail', trim(p_full_name), v_phone, true
      ) returning c.* into v_customer;
    exception when unique_violation then
      raise exception 'CUSTOMER_CONTACT_CONFLICT';
    end;
  end if;

  insert into public.customer_portal_sessions as cps (
    organization_id, customer_id, invitation_id, channel, token_hash,
    expires_at, access_scope
  ) values (
    p_organization_id, v_customer.id, null, 'retail', p_session_token_hash,
    null, 'ordering'
  ) returning cps.* into v_session;

  insert into public.audit_log (
    organization_id, actor_id, action, entity_table, entity_id, after_data
  ) values (
    p_organization_id, null, 'portal.public_retail_started', 'customers',
    v_customer.id, jsonb_build_object('channel', 'retail', 'access_scope', 'ordering')
  );

  return query select v_session.id, v_customer.id, p_organization_id,
    'retail'::public.customer_channel, v_session.expires_at;
end;
$$;

revoke all on function public.start_public_retail_session(uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function public.start_public_retail_session(uuid,text,text,text)
  to service_role;

commit;

-- Al terminar la temporada, basta con ejecutar:
-- update public.organizations
-- set seasonal_wholesale_fast_access = false
-- where id = '00000000-0000-4000-8000-000000000001';
