begin;

-- Serve a complete catalog page in one database round trip. The function keeps
-- the large game_payload column inside Postgres, applies every filter before
-- pagination, and returns only fields the public catalog renders.
create or replace function public.get_public_catalog_page(
  p_game_route_slug text,
  p_set text default null,
  p_rarity text default null,
  p_variant text default null,
  p_domain text default null,
  p_type text default null,
  p_franchise text default null,
  p_query text default null,
  p_after_rank numeric default null,
  p_after_card_number text default null,
  p_after_card_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $function$
  with raw_input as (
    select
      lower(trim(coalesce(p_game_route_slug, ''))) as game_key,
      nullif(trim(p_set), '') as set_filter,
      nullif(trim(p_rarity), '') as rarity_filter,
      nullif(trim(p_variant), '') as variant_filter,
      nullif(trim(p_domain), '') as domain_filter,
      nullif(trim(p_type), '') as type_filter,
      nullif(trim(p_franchise), '') as franchise_filter,
      nullif(public.normalize_card_search_text(left(coalesce(p_query, ''), 80)), '') as query_text,
      least(greatest(coalesce(p_limit, 50), 1), 100) as page_limit
  ),
  input as (
    select
      raw_input.*,
      replace(raw_input.game_key, '_', '-') as route_key
    from raw_input
  ),
  scoped_game as (
    select
      games.id,
      games.slug,
      games.name,
      games.is_active,
      games.is_public,
      coalesce(
        nullif(trim(games.metadata ->> 'route_slug'), ''),
        replace(games.slug, '_', '-')
      ) as route_slug
    from public.games
    cross join input
    where games.is_active is not false
      and games.is_public is not false
      and (
        lower(games.slug) = input.game_key
        or replace(lower(games.slug), '_', '-') = input.route_key
        or lower(coalesce(games.metadata ->> 'route_slug', '')) = input.route_key
      )
    order by
      case
        when lower(coalesce(games.metadata ->> 'route_slug', '')) = input.route_key then 0
        when replace(lower(games.slug), '_', '-') = input.route_key then 1
        else 2
      end,
      games.id
    limit 1
  ),
  selected_set as (
    select sets.id
    from public.sets
    join scoped_game on scoped_game.id = sets.game_id
    cross join input
    where input.set_filter is not null
      and (
        lower(sets.slug) = lower(input.set_filter)
        or lower(coalesce(sets.code, '')) = lower(input.set_filter)
      )
    order by
      case when lower(sets.slug) = lower(input.set_filter) then 0 else 1 end,
      sets.id
    limit 1
  ),
  selected_rarity as (
    select game_rarities.id
    from public.game_rarities
    join scoped_game on scoped_game.id = game_rarities.game_id
    cross join input
    where input.rarity_filter is not null
      and lower(game_rarities.code) = lower(input.rarity_filter)
    order by game_rarities.id
    limit 1
  ),
  selected_variant as (
    select game_variants.id
    from public.game_variants
    join scoped_game on scoped_game.id = game_variants.game_id
    cross join input
    where input.variant_filter is not null
      and lower(game_variants.code) = lower(input.variant_filter)
    order by game_variants.id
    limit 1
  ),
  query_tokens as (
    select distinct tokens.token
    from input
    cross join lateral regexp_split_to_table(input.query_text, '[[:space:]]+') as tokens(token)
    where input.query_text is not null
      and length(tokens.token) >= 2
    order by tokens.token
    limit 8
  ),
  compiled_query as (
    select to_tsquery(
      'simple',
      string_agg(query_tokens.token || ':*', ' & ' order by query_tokens.token)
    ) as value
    from query_tokens
  ),
  -- Keep the exact-count working set narrow. JSON payload decoding belongs
  -- after the 50-row keyset limit, not in this all-matches CTE.
  filtered_cards as materialized (
    select
      cards.id,
      cards.card_number,
      case
        when input.query_text is null then null::numeric
        else round((
          case
            when public.normalize_card_search_text(cards.market_name) = input.query_text then 400
            when public.normalize_card_search_text(cards.card_number) = input.query_text then 395
            when public.normalize_card_search_text(cards.name) = input.query_text then 390
            when exists (
              select 1
              from public.card_market_aliases
              where card_market_aliases.card_id = cards.id
                and card_market_aliases.game_id = cards.game_id
                and public.normalize_card_search_text(card_market_aliases.alias) = input.query_text
            ) then 380
            when search_documents.search_text like '%' || input.query_text || '%' then 300
            else 200
          end
          + (
            coalesce(ts_rank_cd(search_documents.search_vector, compiled_query.value), 0)
            * 100
          )
        )::numeric, 6)
      end as match_rank
    from public.cards
    join scoped_game on scoped_game.id = cards.game_id
    cross join input
    cross join compiled_query
    left join public.card_search_documents as search_documents
      on search_documents.card_id = cards.id
     and search_documents.game_id = cards.game_id
     and input.query_text is not null
    where cards.region = 'en'
      and (
        input.set_filter is null
        or cards.set_id = (select selected_set.id from selected_set)
      )
      and (
        input.rarity_filter is null
        or cards.rarity_id = (select selected_rarity.id from selected_rarity)
      )
      and (
        input.variant_filter is null
        or cards.variant_id = (select selected_variant.id from selected_variant)
      )
      and (
        input.domain_filter is null
        or exists (
          select 1
          from unnest(coalesce(cards.color, '{}'::text[])) as card_domains(domain)
          where lower(card_domains.domain) = lower(input.domain_filter)
        )
      )
      and (
        input.type_filter is null
        or lower(coalesce(cards.card_type, '')) = lower(input.type_filter)
      )
      and (
        input.franchise_filter is null
        or lower(coalesce(cards.attribute, '')) = lower(input.franchise_filter)
      )
      and (
        input.query_text is null
        or (
          compiled_query.value is not null
          and search_documents.search_vector @@ compiled_query.value
        )
        or (
          compiled_query.value is null
          and search_documents.search_text like '%' || input.query_text || '%'
        )
      )
  ),
  page_candidates as (
    select filtered_cards.*
    from filtered_cards
    cross join input
    where p_after_card_id is null
      or (
        input.query_text is not null
        and p_after_rank is not null
        and (
          filtered_cards.match_rank < round(p_after_rank, 6)
          or (
            filtered_cards.match_rank = round(p_after_rank, 6)
            and (
              (
                p_after_card_number is not null
                and (
                  filtered_cards.card_number > p_after_card_number
                  or (
                    filtered_cards.card_number = p_after_card_number
                    and filtered_cards.id > p_after_card_id
                  )
                  or filtered_cards.card_number is null
                )
              )
              or (
                p_after_card_number is null
                and filtered_cards.card_number is null
                and filtered_cards.id > p_after_card_id
              )
            )
          )
        )
      )
      or (
        input.query_text is null
        and (
          (
            p_after_card_number is not null
            and (
              filtered_cards.card_number > p_after_card_number
              or (
                filtered_cards.card_number = p_after_card_number
                and filtered_cards.id > p_after_card_id
              )
              or filtered_cards.card_number is null
            )
          )
          or (
            p_after_card_number is null
            and filtered_cards.card_number is null
            and filtered_cards.id > p_after_card_id
          )
        )
      )
  ),
  page_plus_one as materialized (
    select page_candidates.*
    from page_candidates
    cross join input
    order by
      page_candidates.match_rank desc nulls last,
      page_candidates.card_number asc nulls last,
      page_candidates.id
    limit (select page_limit + 1 from input)
  ),
  page_rows as (
    select page_plus_one.*
    from page_plus_one
    order by
      page_plus_one.match_rank desc nulls last,
      page_plus_one.card_number asc nulls last,
      page_plus_one.id
    limit (select page_limit from input)
  ),
  -- Decode game-specific display fields for the final page only.
  rendered_page_rows as (
    select
      page_rows.*,
      cards.card_image_id,
      coalesce(nullif(cards.name, ''), cards.card_number, cards.id::text) as name,
      cards.market_name,
      cards.rarity,
      cards.variant_label,
      sets.code as set_code,
      sets.name as set_name,
      coalesce(
        nullif(cards.game_payload #>> '{card,type}', ''),
        nullif(cards.game_payload #>> '{card,supertype}', ''),
        nullif(cards.game_payload #>> '{card,card_type}', ''),
        nullif(cards.card_type, ''),
        'Catalog card'
      ) as display_type,
      coalesce(
        nullif(cards.game_payload #>> '{card,cost}', ''),
        nullif(cards.game_payload #>> '{card,energy}', ''),
        nullif(cards.game_payload #>> '{gameplay,cost}', ''),
        cards.cost::text,
        '—'
      ) as display_cost,
      display_values.display_domains
    from page_rows
    join public.cards on cards.id = page_rows.id
    cross join scoped_game
    left join public.sets
      on sets.id = cards.set_id
     and sets.game_id = cards.game_id
    cross join lateral (
      select
        case
          when jsonb_typeof(cards.game_payload #> '{card,domains}') = 'array'
            then array(
              select jsonb_array_elements_text(cards.game_payload #> '{card,domains}')
            )
          when jsonb_typeof(cards.game_payload #> '{card,domains}') = 'string'
            then array[cards.game_payload #>> '{card,domains}']
          else '{}'::text[]
        end as payload_domains,
        case
          when jsonb_typeof(cards.game_payload #> '{card,types}') = 'array'
            then array(
              select jsonb_array_elements_text(cards.game_payload #> '{card,types}')
            )
          when jsonb_typeof(cards.game_payload #> '{card,types}') = 'string'
            then array[cards.game_payload #>> '{card,types}']
          else '{}'::text[]
        end as payload_types,
        case
          when jsonb_typeof(cards.game_payload #> '{card,tags}') = 'array'
            then array(
              select jsonb_array_elements_text(cards.game_payload #> '{card,tags}')
            )
          when jsonb_typeof(cards.game_payload #> '{card,tags}') = 'string'
            then array[cards.game_payload #>> '{card,tags}']
          else '{}'::text[]
        end as payload_tags
    ) as payload_values
    cross join lateral (
      select case
        when scoped_game.slug = 'one_piece' then array(
          select color_part
          from unnest(coalesce(cards.color, '{}'::text[])) as raw_colors(raw_color)
          cross join lateral regexp_split_to_table(
            trim(raw_colors.raw_color),
            '[[:space:],/]+'
          ) as color_parts(color_part)
          where nullif(trim(color_parts.color_part), '') is not null
        )
        else coalesce(cards.color, '{}'::text[])
      end as colors
    ) as color_values
    cross join lateral (
      select case
        when cardinality(payload_values.payload_domains) > 0 then
          payload_values.payload_domains
          || color_values.colors
          || payload_values.payload_types
          || payload_values.payload_tags
          || coalesce(cards.types, '{}'::text[])
        when cardinality(color_values.colors) > 0 then color_values.colors
        else
          payload_values.payload_types
          || payload_values.payload_tags
          || coalesce(cards.types, '{}'::text[])
      end as values
    ) as raw_display_values
    cross join lateral (
      select nullif(string_agg(deduped.display_value, ', ' order by deduped.first_position), '')
        as display_domains
      from (
        select
          min(trim(values_with_position.value)) as display_value,
          min(values_with_position.position) as first_position
        from unnest(raw_display_values.values) with ordinality
          as values_with_position(value, position)
        where nullif(trim(values_with_position.value), '') is not null
        group by lower(trim(values_with_position.value))
      ) as deduped
    ) as display_values
  ),
  last_page_row as (
    select page_rows.*
    from page_rows
    order by
      page_rows.match_rank asc nulls first,
      page_rows.card_number desc nulls first,
      page_rows.id desc
    limit 1
  )
  select case
    when not exists (select 1 from scoped_game) then
      jsonb_build_object(
        'ok', false,
        'error', jsonb_build_object(
          'code', 'game_not_found',
          'message', 'Game not found'
        )
      )
    else jsonb_build_object(
      'ok', true,
      'game', (
        select jsonb_build_object(
          'id', scoped_game.id,
          'slug', scoped_game.slug,
          'routeSlug', scoped_game.route_slug,
          'name', scoped_game.name,
          'isActive', scoped_game.is_active,
          'isPublic', scoped_game.is_public
        )
        from scoped_game
      ),
      'sets', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', sets.id,
            'slug', sets.slug,
            'code', sets.code,
            'name', sets.name,
            'cardCount', coalesce(sets.card_count, 0)
          )
          order by sets.code nulls last, sets.slug, sets.id
        )
        from public.sets
        join scoped_game on scoped_game.id = sets.game_id
      ), '[]'::jsonb),
      'rarities', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', game_rarities.id,
            'code', game_rarities.code,
            'name', game_rarities.name,
            'sortOrder', game_rarities.sort_order
          )
          order by game_rarities.sort_order, game_rarities.code, game_rarities.id
        )
        from public.game_rarities
        join scoped_game on scoped_game.id = game_rarities.game_id
      ), '[]'::jsonb),
      'variants', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', game_variants.id,
            'code', game_variants.code,
            'name', game_variants.name,
            'sortOrder', game_variants.sort_order
          )
          order by game_variants.sort_order, game_variants.code, game_variants.id
        )
        from public.game_variants
        join scoped_game on scoped_game.id = game_variants.game_id
      ), '[]'::jsonb),
      'cards', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', rendered_page_rows.id,
            'cardImageId', rendered_page_rows.card_image_id,
            'cardNumber', rendered_page_rows.card_number,
            'name', rendered_page_rows.name,
            'marketName', rendered_page_rows.market_name,
            'rarity', rendered_page_rows.rarity,
            'variantLabel', rendered_page_rows.variant_label,
            'setCode', rendered_page_rows.set_code,
            'setName', rendered_page_rows.set_name,
            'displayCost', rendered_page_rows.display_cost,
            'displayType', rendered_page_rows.display_type,
            'displayDomains', rendered_page_rows.display_domains
          )
          order by
            rendered_page_rows.match_rank desc nulls last,
            rendered_page_rows.card_number asc nulls last,
            rendered_page_rows.id
        )
        from rendered_page_rows
      ), '[]'::jsonb),
      'totalCards', (select count(*) from filtered_cards),
      'hasMore', (
        select count(*) > (select page_limit from input)
        from page_plus_one
      ),
      'nextCursor', case
        when (
          select count(*) > (select page_limit from input)
          from page_plus_one
        ) then (
          select jsonb_build_object(
            'rank', last_page_row.match_rank,
            'cardNumber', last_page_row.card_number,
            'id', last_page_row.id
          )
          from last_page_row
        )
        else null
      end
    )
  end;
$function$;

revoke all on function public.get_public_catalog_page(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  numeric,
  text,
  uuid,
  integer
) from public, anon, authenticated;

grant execute on function public.get_public_catalog_page(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  numeric,
  text,
  uuid,
  integer
) to service_role;

comment on function public.get_public_catalog_page(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  numeric,
  text,
  uuid,
  integer
) is
  'Returns a page-ready public catalog response with exact totals, ranked search, and deterministic keyset pagination.';

notify pgrst, 'reload schema';

commit;
