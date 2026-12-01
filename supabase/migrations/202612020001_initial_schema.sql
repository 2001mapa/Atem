create extension if not exists pgcrypto;

create type public.app_role as enum ('owner', 'admin', 'operator', 'viewer');
create type public.customer_channel as enum ('retail', 'wholesale');
create type public.invitation_status as enum ('pending', 'used', 'expired', 'revoked');
create type public.order_source as enum ('catalog', 'whatsapp', 'admin');
create type public.order_status as enum ('draft', 'pending_confirmation', 'confirmed', 'preparing', 'ready', 'delivered', 'cancelled', 'expired');
create type public.reservation_status as enum ('active', 'converted', 'released', 'expired');
create type public.stock_movement_type as enum ('purchase', 'sale', 'adjustment_in', 'adjustment_out', 'return_in', 'return_out', 'reservation_release');
create type public.financial_account_type as enum ('cash', 'bank', 'wallet', 'card_processor', 'other');
create type public.financial_direction as enum ('inflow', 'outflow', 'transfer');
create type public.financial_source as enum ('sale_payment', 'expense', 'supplier_payment', 'transfer', 'opening_balance', 'adjustment', 'refund');
create type public.expense_category as enum ('shipping', 'packaging', 'advertising', 'payroll', 'rent', 'services', 'supplies', 'tax', 'other');
create type public.purchase_status as enum ('draft', 'received', 'cancelled');

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  currency char(3) not null default 'COP',
  timezone text not null default 'America/Bogota',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  role public.app_role not null default 'operator',
  full_name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  channel public.customer_channel not null,
  full_name text not null,
  phone text,
  email text,
  document_number text,
  notes text,
  active boolean not null default true,
  last_purchase_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, phone),
  unique (organization_id, email)
);

create table public.customer_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  channel public.customer_channel not null,
  token_hash text not null unique,
  status public.invitation_status not null default 'pending',
  recipient_name text,
  recipient_phone text,
  recipient_email text,
  max_uses integer not null default 1 check (max_uses > 0),
  use_count integer not null default 0 check (use_count >= 0),
  expires_at timestamptz not null,
  first_used_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  check (use_count <= max_uses)
);

create table public.customer_portal_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  invitation_id uuid references public.customer_invitations(id) on delete set null,
  channel public.customer_channel not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  unique (organization_id, slug)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  sku text not null,
  name text not null,
  description text,
  image_url text,
  unit text not null default 'unidad',
  cost numeric(14,2) not null default 0 check (cost >= 0),
  retail_price numeric(14,2) not null check (retail_price >= 0),
  wholesale_price numeric(14,2) not null check (wholesale_price >= 0),
  wholesale_minimum integer not null default 1 check (wholesale_minimum > 0),
  track_inventory boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku)
);

create table public.product_price_tiers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  channel public.customer_channel not null default 'wholesale',
  minimum_quantity integer not null check (minimum_quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  unique (product_id, channel, minimum_quantity)
);

create table public.inventory_balances (
  product_id uuid primary key references public.products(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  on_hand integer not null default 0,
  reserved integer not null default 0,
  average_cost numeric(14,2) not null default 0,
  updated_at timestamptz not null default now(),
  check (on_hand >= 0),
  check (reserved >= 0),
  check (reserved <= on_hand)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  channel public.customer_channel not null,
  source public.order_source not null,
  status public.order_status not null default 'draft',
  order_number bigint generated by default as identity,
  customer_name_snapshot text not null,
  customer_phone_snapshot text,
  subtotal numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  shipping_total numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  notes text,
  confirmation_token_hash text unique,
  confirmation_expires_at timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, order_number),
  check (subtotal >= 0 and discount_total >= 0 and shipping_total >= 0 and total >= 0)
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  sku_snapshot text not null,
  name_snapshot text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  unit_cost_snapshot numeric(14,2) not null default 0 check (unit_cost_snapshot >= 0),
  discount numeric(14,2) not null default 0 check (discount >= 0),
  line_total numeric(14,2) not null check (line_total >= 0)
);

create table public.inventory_reservations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid not null references public.products(id),
  quantity integer not null check (quantity > 0),
  status public.reservation_status not null default 'active',
  expires_at timestamptz not null,
  converted_at timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id uuid not null references public.products(id),
  movement_type public.stock_movement_type not null,
  quantity integer not null check (quantity <> 0),
  unit_cost numeric(14,2) not null default 0,
  source_table text,
  source_id uuid,
  note text,
  reversal_of uuid references public.inventory_movements(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  account_type public.financial_account_type not null,
  opening_balance numeric(14,2) not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null references public.orders(id),
  account_id uuid not null references public.financial_accounts(id),
  amount numeric(14,2) not null check (amount > 0),
  paid_at timestamptz not null default now(),
  reference text,
  note text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  account_id uuid not null references public.financial_accounts(id),
  category public.expense_category not null,
  description text not null,
  amount numeric(14,2) not null check (amount > 0),
  incurred_at timestamptz not null default now(),
  supplier_id uuid,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.financial_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  account_id uuid not null references public.financial_accounts(id),
  direction public.financial_direction not null,
  source public.financial_source not null,
  amount numeric(14,2) not null check (amount > 0),
  occurred_at timestamptz not null default now(),
  source_table text,
  source_id uuid,
  transfer_group_id uuid,
  note text,
  reversal_of uuid references public.financial_movements(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  contact_name text,
  phone text,
  credit_limit numeric(14,2) not null default 0,
  payment_terms_days integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

alter table public.expenses
  add constraint expenses_supplier_id_fkey foreign key (supplier_id) references public.suppliers(id) on delete set null;

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id),
  status public.purchase_status not null default 'draft',
  total numeric(14,2) not null default 0 check (total >= 0),
  paid_total numeric(14,2) not null default 0 check (paid_total >= 0),
  purchased_at timestamptz not null default now(),
  due_at timestamptz,
  note text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (paid_total <= total)
);

create table public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  purchase_id uuid not null references public.purchases(id),
  supplier_id uuid not null references public.suppliers(id),
  account_id uuid not null references public.financial_accounts(id),
  amount numeric(14,2) not null check (amount > 0),
  paid_at timestamptz not null default now(),
  note text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  action text not null,
  entity_table text not null,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create index customers_org_channel_idx on public.customers (organization_id, channel, active);
create index invitations_org_status_idx on public.customer_invitations (organization_id, status, expires_at);
create index orders_org_status_created_idx on public.orders (organization_id, status, created_at desc);
create index orders_customer_idx on public.orders (customer_id, created_at desc);
create index reservations_product_status_idx on public.inventory_reservations (product_id, status, expires_at);
create index inventory_movements_product_created_idx on public.inventory_movements (product_id, created_at desc);
create index financial_movements_org_date_idx on public.financial_movements (organization_id, occurred_at desc);
create index payments_order_idx on public.payments (order_id, paid_at desc);

create function public.set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger organizations_set_updated_at before update on public.organizations for each row execute function public.set_updated_at();
create trigger profiles_set_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger customers_set_updated_at before update on public.customers for each row execute function public.set_updated_at();
create trigger products_set_updated_at before update on public.products for each row execute function public.set_updated_at();
create trigger orders_set_updated_at before update on public.orders for each row execute function public.set_updated_at();

create function public.current_organization_id() returns uuid
language sql stable security definer set search_path = public
as $$
  select organization_id from public.profiles where id = auth.uid() and active = true
$$;

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.customer_invitations enable row level security;
alter table public.customer_portal_sessions enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_price_tiers enable row level security;
alter table public.inventory_balances enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.inventory_reservations enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.financial_accounts enable row level security;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
alter table public.financial_movements enable row level security;
alter table public.suppliers enable row level security;
alter table public.purchases enable row level security;
alter table public.supplier_payments enable row level security;
alter table public.audit_log enable row level security;

create policy organizations_member_select on public.organizations for select
  using (id = public.current_organization_id());

create policy profiles_same_org on public.profiles for select
  using (organization_id = public.current_organization_id());

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'customers','customer_invitations','customer_portal_sessions','categories','products',
    'inventory_balances','orders','inventory_reservations','inventory_movements',
    'financial_accounts','payments','expenses','financial_movements','suppliers',
    'purchases','supplier_payments','audit_log'
  ] loop
    execute format(
      'create policy %I on public.%I for all using (organization_id = public.current_organization_id()) with check (organization_id = public.current_organization_id())',
      table_name || '_organization_access', table_name
    );
  end loop;
end $$;

create policy product_price_tiers_via_product on public.product_price_tiers for all
  using (exists (select 1 from public.products p where p.id = product_id and p.organization_id = public.current_organization_id()))
  with check (exists (select 1 from public.products p where p.id = product_id and p.organization_id = public.current_organization_id()));

create policy order_items_via_order on public.order_items for all
  using (exists (select 1 from public.orders o where o.id = order_id and o.organization_id = public.current_organization_id()))
  with check (exists (select 1 from public.orders o where o.id = order_id and o.organization_id = public.current_organization_id()));

comment on table public.financial_movements is 'Libro inmutable de caja. Las correcciones se registran como movimientos de reverso.';
comment on column public.orders.channel is 'Canal fijado por cliente/invitación; nunca se toma de un selector enviado por el navegador.';
comment on column public.order_items.unit_cost_snapshot is 'Costo histórico usado para calcular utilidad sin depender del costo actual del producto.';
