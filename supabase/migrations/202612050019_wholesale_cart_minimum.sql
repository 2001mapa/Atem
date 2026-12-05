-- ATEM: mínimo mayorista global de 4 unidades combinables.
-- Las referencias con escalas de volumen conservan su mínimo por producto.

begin;

-- Las referencias sin escalas se pueden agregar desde una unidad. Esto permite
-- combinar productos distintos hasta completar el mínimo global del pedido.
update public.products as p
set wholesale_minimum = 1,
    updated_at = now()
where p.wholesale_minimum <> 1
  and not exists (
    select 1
    from public.product_price_tiers as ppt
    where ppt.product_id = p.id
      and ppt.channel = 'wholesale'
  );

create or replace function public.enforce_wholesale_cart_minimum()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total_units integer;
begin
  if new.channel <> 'wholesale'
     or new.status <> 'pending_confirmation'
     or old.status <> 'draft' then
    return new;
  end if;

  select coalesce(sum(oi.quantity), 0)::integer
  into v_total_units
  from public.order_items as oi
  where oi.organization_id = new.organization_id
    and oi.order_id = new.id;

  if v_total_units < 4 then
    raise exception 'WHOLESALE_CART_MINIMUM_NOT_MET';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_wholesale_cart_minimum()
from public, anon, authenticated;
grant execute on function public.enforce_wholesale_cart_minimum()
to service_role;

drop trigger if exists orders_enforce_wholesale_cart_minimum on public.orders;
create trigger orders_enforce_wholesale_cart_minimum
before update of status on public.orders
for each row
execute function public.enforce_wholesale_cart_minimum();

commit;
