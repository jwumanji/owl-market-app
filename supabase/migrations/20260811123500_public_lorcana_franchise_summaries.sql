begin;

-- Keep the Lorcana franchise index small: aggregate story counts in Postgres
-- instead of transferring every card attribute to the application server.
create or replace function public.get_public_lorcana_franchise_summaries(p_game_id uuid)
returns table (
  name text,
  card_count bigint
)
language sql
stable
security definer
set search_path = public
as $function$
  select
    trim(cards.attribute) as name,
    count(*)::bigint as card_count
  from public.cards
  join public.games
    on games.id = cards.game_id
   and games.slug = 'lorcana'
  where cards.game_id = p_game_id
    and cards.region = 'en'
    and nullif(trim(cards.attribute), '') is not null
  group by trim(cards.attribute)
  order by trim(cards.attribute);
$function$;

revoke all on function public.get_public_lorcana_franchise_summaries(uuid)
  from public, anon, authenticated;
grant execute on function public.get_public_lorcana_franchise_summaries(uuid)
  to service_role;

comment on function public.get_public_lorcana_franchise_summaries(uuid) is
  'Page-ready English Lorcana franchise names and card counts.';

notify pgrst, 'reload schema';

commit;
