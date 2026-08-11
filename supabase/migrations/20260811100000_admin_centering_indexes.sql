-- Bounded admin dashboard summaries. Query-shape indexes live in the next,
-- non-transactional migration so they can be created concurrently.

begin;

create or replace function public.get_inventory_status_summary(p_game_id uuid)
returns table (
  status text,
  total_quantity bigint,
  item_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    inventory.status::text,
    coalesce(sum(inventory.quantity), 0)::bigint as total_quantity,
    count(*)::bigint as item_count
  from public.inventory_items as inventory
  where inventory.game_id = p_game_id
  group by inventory.status;
$$;

revoke all on function public.get_inventory_status_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_inventory_status_summary(uuid) to service_role;

create or replace function public.get_inventory_dashboard_summary(p_game_id uuid)
returns table (
  status text,
  total_quantity bigint,
  item_count bigint,
  psa10_quantity bigint,
  psa10_item_count bigint,
  standalone_shipping_item_count bigint,
  open_shipping_order_count bigint,
  shipped_order_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with status_values(status) as (
    values ('new'::text), ('grading'::text), ('sale'::text), ('ship'::text), ('sold'::text)
  ),
  inventory_summary as (
    select
      inventory.status::text as status,
      coalesce(sum(inventory.quantity), 0)::bigint as total_quantity,
      count(*)::bigint as item_count,
      coalesce(sum(inventory.quantity) filter (where latest.psa_ceiling = 'PSA_10'), 0)::bigint as psa10_quantity,
      count(*) filter (where latest.psa_ceiling = 'PSA_10') as psa10_item_count,
      count(*) filter (
        where inventory.status = 'ship'
          and not exists (
            select 1
            from public.customer_order_items as order_items
            join public.customer_orders as orders
              on orders.id = order_items.order_id
             and orders.game_id = order_items.game_id
            where order_items.game_id = inventory.game_id
              and order_items.inventory_item_id = inventory.id
              and orders.marked_shipped = false
          )
      ) as standalone_shipping_item_count
    from public.inventory_items as inventory
    left join public.inventory_centering_latest as latest
      on latest.game_id = inventory.game_id
     and latest.inventory_item_id = inventory.id
    where inventory.game_id = p_game_id
    group by inventory.status
  ),
  order_summary as (
    select
      count(*) filter (where marked_shipped = false) as open_shipping_order_count,
      count(*) filter (where marked_shipped = true) as shipped_order_count
    from public.customer_orders
    where game_id = p_game_id
  )
  select
    status_values.status,
    coalesce(inventory_summary.total_quantity, 0)::bigint,
    coalesce(inventory_summary.item_count, 0)::bigint,
    coalesce(inventory_summary.psa10_quantity, 0)::bigint,
    coalesce(inventory_summary.psa10_item_count, 0)::bigint,
    coalesce(inventory_summary.standalone_shipping_item_count, 0)::bigint,
    coalesce(order_summary.open_shipping_order_count, 0)::bigint,
    coalesce(order_summary.shipped_order_count, 0)::bigint
  from status_values
  left join inventory_summary using (status)
  cross join order_summary;
$$;

revoke all on function public.get_inventory_dashboard_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_inventory_dashboard_summary(uuid) to service_role;

notify pgrst, 'reload schema';

commit;
