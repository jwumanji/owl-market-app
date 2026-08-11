begin;

-- Page standalone Owl Lens sessions in Postgres so the history route does not
-- download every measurement or create signed URLs for off-screen images.
create or replace function public.get_admin_centering_history_sessions(
  p_search text,
  p_ceiling integer,
  p_limit integer,
  p_offset integer
)
returns table (
  session_id uuid,
  created_at timestamptz,
  total_count bigint
)
language sql
stable
security definer
set search_path = public
as $function$
  with standalone as (
    select
      coalesce(measurements.card_session_id, measurements.id) as session_id,
      measurements.created_at,
      measurements.card_identity,
      measurements.worst_axis_max_pct::numeric as worst_axis_max_pct
    from public.centering_measurements as measurements
    where measurements.inventory_item_id is null
  ),
  matched_sessions as (
    select distinct standalone.session_id
    from standalone
    where coalesce(nullif(trim(p_search), ''), '') = ''
      or position(lower(trim(p_search)) in lower(coalesce(standalone.card_identity, ''))) > 0
  ),
  grouped as (
    select
      standalone.session_id,
      max(standalone.created_at) as created_at,
      max(standalone.worst_axis_max_pct) as worst_axis_max_pct
    from standalone
    join matched_sessions using (session_id)
    group by standalone.session_id
  ),
  filtered as (
    select grouped.*
    from grouped
    where p_ceiling is null
      or (p_ceiling = 55 and grouped.worst_axis_max_pct <= 55)
      or (p_ceiling = 60 and grouped.worst_axis_max_pct <= 60)
      or (p_ceiling = 999 and grouped.worst_axis_max_pct > 60)
  )
  select
    filtered.session_id,
    filtered.created_at,
    count(*) over()::bigint as total_count
  from filtered
  order by filtered.created_at desc, filtered.session_id desc
  limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(0, coalesce(p_offset, 0));
$function$;

revoke all on function public.get_admin_centering_history_sessions(text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.get_admin_centering_history_sessions(text, integer, integer, integer)
  to service_role;

commit;
