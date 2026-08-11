begin;

-- Return the small, page-ready One Piece set index in one database round trip.
-- The previous loader transferred every English card and price row to Next.js
-- before aggregating them. Keeping the aggregation in Postgres preserves the
-- current distribution-set semantics while returning only one row per set.
create or replace function public.get_public_one_piece_set_summaries(p_game_id uuid)
returns table (
  set_id uuid,
  set_slug text,
  set_code text,
  set_name text,
  set_year integer,
  set_color text,
  card_count bigint,
  priced_count bigint,
  index_value numeric,
  chg_1d numeric,
  chg_7d numeric,
  chg_30d numeric,
  volume_7d_value numeric,
  ath_value numeric,
  atl_value numeric,
  top_cards jsonb
)
language sql
stable
security definer
set search_path = public
as $function$
  with scoped_game as (
    select games.id
    from public.games
    where games.id = p_game_id
      and games.slug = 'one_piece'
  ),
  set_candidates as (
    select
      sets.id,
      sets.slug,
      upper(trim(sets.code)) as original_code,
      case
        when upper(trim(sets.code)) = 'N' then 'P'
        else upper(trim(sets.code))
      end as normalized_code,
      sets.name,
      sets.year,
      sets.color,
      sets.release_date
    from public.sets
    join scoped_game on scoped_game.id = sets.game_id
    where nullif(trim(sets.code), '') is not null
  ),
  set_dimensions as (
    select distinct on (set_candidates.normalized_code)
      set_candidates.id,
      set_candidates.slug,
      set_candidates.normalized_code,
      set_candidates.name,
      set_candidates.year,
      set_candidates.color
    from set_candidates
    order by
      set_candidates.normalized_code,
      case when set_candidates.original_code = set_candidates.normalized_code then 0 else 1 end,
      set_candidates.release_date nulls last,
      set_candidates.id
  ),
  card_rows as (
    select
      cards.id,
      cards.name,
      cards.card_number,
      cards.card_image_id,
      coalesce(cards.rarity, '') as rarity,
      cards.variant_label,
      cards.image_url,
      cards.image_url_small,
      case
        when upper(trim(sets.code)) = 'N' then 'P'
        else upper(trim(sets.code))
      end as normalized_code,
      price_stats.market_avg,
      price_stats.tcg_market,
      price_stats.chg_1d,
      price_stats.chg_7d,
      price_stats.chg_30d,
      price_stats.volume_7d,
      price_stats.ath,
      price_stats.atl
    from public.cards
    join scoped_game on scoped_game.id = cards.game_id
    join public.sets
      on sets.id = cards.set_id
     and sets.game_id = cards.game_id
    left join public.price_stats
      on price_stats.card_id = cards.id
     and price_stats.game_id = cards.game_id
    where cards.region = 'en'
      and nullif(trim(sets.code), '') is not null
  ),
  aggregates as (
    select
      card_rows.normalized_code,
      count(*)::bigint as card_count,
      count(*) filter (where card_rows.tcg_market > 0)::bigint as priced_count,
      coalesce(sum(card_rows.tcg_market) filter (where card_rows.tcg_market > 0), 0) as index_value,
      (
        sum(card_rows.tcg_market * card_rows.chg_1d)
          filter (where card_rows.tcg_market > 0 and card_rows.chg_1d is not null)
        / nullif(
          sum(card_rows.tcg_market)
            filter (where card_rows.tcg_market > 0 and card_rows.chg_1d is not null),
          0
        )
      ) as chg_1d,
      (
        sum(card_rows.tcg_market * card_rows.chg_7d)
          filter (where card_rows.tcg_market > 0 and card_rows.chg_7d is not null)
        / nullif(
          sum(card_rows.tcg_market)
            filter (where card_rows.tcg_market > 0 and card_rows.chg_7d is not null),
          0
        )
      ) as chg_7d,
      (
        sum(card_rows.tcg_market * card_rows.chg_30d)
          filter (where card_rows.tcg_market > 0 and card_rows.chg_30d is not null)
        / nullif(
          sum(card_rows.tcg_market)
            filter (where card_rows.tcg_market > 0 and card_rows.chg_30d is not null),
          0
        )
      ) as chg_30d,
      coalesce(
        sum(coalesce(card_rows.volume_7d, 0) * card_rows.tcg_market)
          filter (where card_rows.tcg_market > 0),
        0
      ) as volume_7d_value,
      coalesce(
        sum(coalesce(nullif(card_rows.ath, 0), card_rows.tcg_market))
          filter (where card_rows.tcg_market > 0),
        0
      ) as ath_value,
      coalesce(
        sum(coalesce(nullif(card_rows.atl, 0), card_rows.tcg_market))
          filter (where card_rows.tcg_market > 0),
        0
      ) as atl_value
    from card_rows
    group by card_rows.normalized_code
  ),
  deduped_printings as (
    select
      card_rows.*,
      row_number() over (
        partition by
          card_rows.normalized_code,
          coalesce(nullif(card_rows.card_number, ''), 'id:' || card_rows.id::text)
        order by
          case upper(card_rows.rarity)
            when 'MR' then 0
            when 'GMR' then 0
            when 'SAR' then 1
            when 'SP' then 2
            when 'AA' then 3
            when 'TR' then 4
            when 'SEC' then 5
            when 'SR' then 6
            when 'L' then 7
            when 'R' then 8
            else 99
          end,
          card_rows.tcg_market desc nulls last,
          card_rows.id
      ) as printing_rank
    from card_rows
    where card_rows.tcg_market > 0
  ),
  ranked_top_cards as (
    select
      deduped_printings.*,
      row_number() over (
        partition by deduped_printings.normalized_code
        order by deduped_printings.tcg_market desc, deduped_printings.name, deduped_printings.id
      ) as value_rank
    from deduped_printings
    where deduped_printings.printing_rank = 1
  ),
  top_cards_by_set as (
    select
      ranked_top_cards.normalized_code,
      jsonb_agg(
        jsonb_build_object(
          'id', ranked_top_cards.id,
          'name', ranked_top_cards.name,
          'card_number', ranked_top_cards.card_number,
          'card_image_id', ranked_top_cards.card_image_id,
          'rarity', ranked_top_cards.rarity,
          'variant_label', ranked_top_cards.variant_label,
          'image_url', ranked_top_cards.image_url,
          'image_url_small', ranked_top_cards.image_url_small,
          'market_avg', coalesce(ranked_top_cards.market_avg, ranked_top_cards.tcg_market),
          'tcg_market', ranked_top_cards.tcg_market,
          'chg_1d', ranked_top_cards.chg_1d,
          'chg_7d', ranked_top_cards.chg_7d,
          'chg_30d', ranked_top_cards.chg_30d,
          'volume_7d', coalesce(ranked_top_cards.volume_7d, 0),
          'ath', coalesce(ranked_top_cards.ath, ranked_top_cards.tcg_market),
          'atl', coalesce(ranked_top_cards.atl, ranked_top_cards.tcg_market)
        )
        order by ranked_top_cards.value_rank
      ) as top_cards
    from ranked_top_cards
    where ranked_top_cards.value_rank <= 5
    group by ranked_top_cards.normalized_code
  )
  select
    set_dimensions.id as set_id,
    set_dimensions.slug as set_slug,
    set_dimensions.normalized_code as set_code,
    set_dimensions.name as set_name,
    set_dimensions.year as set_year,
    set_dimensions.color as set_color,
    coalesce(aggregates.card_count, 0) as card_count,
    coalesce(aggregates.priced_count, 0) as priced_count,
    coalesce(aggregates.index_value, 0) as index_value,
    aggregates.chg_1d,
    aggregates.chg_7d,
    aggregates.chg_30d,
    coalesce(aggregates.volume_7d_value, 0) as volume_7d_value,
    coalesce(aggregates.ath_value, 0) as ath_value,
    coalesce(aggregates.atl_value, 0) as atl_value,
    coalesce(top_cards_by_set.top_cards, '[]'::jsonb) as top_cards
  from set_dimensions
  left join aggregates
    on aggregates.normalized_code = set_dimensions.normalized_code
  left join top_cards_by_set
    on top_cards_by_set.normalized_code = set_dimensions.normalized_code
  order by coalesce(aggregates.index_value, 0) desc, set_dimensions.normalized_code;
$function$;

revoke all on function public.get_public_one_piece_set_summaries(uuid)
  from public, anon, authenticated;
grant execute on function public.get_public_one_piece_set_summaries(uuid)
  to service_role;

comment on function public.get_public_one_piece_set_summaries(uuid) is
  'Page-ready One Piece set aggregates and five chase-ranked cards per distribution set.';

notify pgrst, 'reload schema';

commit;
