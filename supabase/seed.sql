insert into public.organizations (id, name, slug)
values ('00000000-0000-4000-8000-000000000001', 'ATEM Oro Laminado', 'atem')
on conflict (slug) do update set name = excluded.name;

insert into public.categories (organization_id, name, slug, sort_order)
values
  ('00000000-0000-4000-8000-000000000001', 'Aretes', 'aretes', 10),
  ('00000000-0000-4000-8000-000000000001', 'Cadenas', 'cadenas', 20),
  ('00000000-0000-4000-8000-000000000001', 'Tops', 'tops', 30),
  ('00000000-0000-4000-8000-000000000001', 'Insumos', 'insumos', 40)
on conflict (organization_id, slug) do update set name = excluded.name, sort_order = excluded.sort_order;

insert into public.financial_accounts (organization_id, name, account_type)
values
  ('00000000-0000-4000-8000-000000000001', 'Efectivo', 'cash'),
  ('00000000-0000-4000-8000-000000000001', 'Nequi', 'wallet'),
  ('00000000-0000-4000-8000-000000000001', 'Bancolombia', 'bank'),
  ('00000000-0000-4000-8000-000000000001', 'Bold', 'card_processor'),
  ('00000000-0000-4000-8000-000000000001', 'Nu Bank', 'bank')
on conflict (organization_id, name) do update set account_type = excluded.account_type, active = true;

insert into public.products (
  organization_id, category_id, sku, name, description, image_url,
  cost, retail_price, wholesale_price, wholesale_minimum
)
select
  '00000000-0000-4000-8000-000000000001', c.id, p.sku, p.name, p.description,
  p.image_url, p.cost, p.retail_price, p.wholesale_price, p.wholesale_minimum
from (values
  ('ARR-0241', 'Aretes Aura', 'Argollas clásicas', '/products/aretes-aura.png', 52000::numeric, 89000::numeric, 69000::numeric, 2, 'aretes'),
  ('BAL-0400', 'Balín Liso 4 mm', 'Insumo por unidad', '/products/balines-4mm.png', 430::numeric, 1200::numeric, 780::numeric, 50, 'insumos'),
  ('CAD-0148', 'Cadena Veneciana', '45 centímetros', '/products/cadena-veneciana.png', 79000::numeric, 128000::numeric, 99000::numeric, 2, 'cadenas'),
  ('TOP-0184', 'Tops Corazón', 'Broche mariposa', '/products/tops-corazon.png', 42000::numeric, 68000::numeric, 54000::numeric, 2, 'tops')
) as p(sku, name, description, image_url, cost, retail_price, wholesale_price, wholesale_minimum, category_slug)
join public.categories c
  on c.organization_id = '00000000-0000-4000-8000-000000000001'
 and c.slug = p.category_slug
on conflict (organization_id, sku) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  cost = excluded.cost,
  retail_price = excluded.retail_price,
  wholesale_price = excluded.wholesale_price,
  wholesale_minimum = excluded.wholesale_minimum;

insert into public.inventory_balances (product_id, organization_id, on_hand, reserved, average_cost)
select id, organization_id,
  case sku when 'ARR-0241' then 2 when 'BAL-0400' then 1840 when 'CAD-0148' then 8 else 10 end,
  0,
  cost
from public.products
where organization_id = '00000000-0000-4000-8000-000000000001'
on conflict (product_id) do nothing;

insert into public.product_price_tiers (product_id, channel, minimum_quantity, unit_price)
select p.id, 'wholesale', tier.minimum_quantity, tier.unit_price
from public.products p
cross join (values (50, 780::numeric), (200, 700::numeric), (1000, 600::numeric)) tier(minimum_quantity, unit_price)
where p.organization_id = '00000000-0000-4000-8000-000000000001' and p.sku = 'BAL-0400'
on conflict (product_id, channel, minimum_quantity) do update set unit_price = excluded.unit_price;
