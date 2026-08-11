-- Query-shape indexes are created outside a transaction so PostgreSQL can
-- keep production tables writable while each index is built.

create index concurrently if not exists idx_ebay_sales_game_sold_at
  on public.ebay_sales(game_id, sold_at desc);

create index concurrently if not exists idx_inventory_items_game_created_id
  on public.inventory_items(game_id, created_at desc, id desc);

create index concurrently if not exists idx_centering_measurements_session_created
  on public.centering_measurements(card_session_id, created_at desc)
  where card_session_id is not null;

create index concurrently if not exists idx_centering_measurements_standalone_created_id
  on public.centering_measurements(created_at desc, id desc)
  where inventory_item_id is null;

create index concurrently if not exists idx_card_match_aliases_game_usage
  on public.card_match_aliases(game_id, times_used desc);

create index concurrently if not exists idx_cards_game_region_variant_number
  on public.cards(game_id, region, variant_id, card_number);

create index concurrently if not exists idx_cards_game_region_attribute_number
  on public.cards(game_id, region, attribute, card_number);

create index concurrently if not exists idx_cards_game_region_type_number
  on public.cards(game_id, region, card_type, card_number);

-- Create the wider, game-scoped protection before removing the legacy global
-- key so learned aliases are never left without uniqueness enforcement.
create unique index concurrently if not exists idx_card_match_aliases_game_unique_source
  on public.card_match_aliases(
    game_id,
    source_type,
    normalized_name,
    normalized_card_number,
    normalized_set_hint
  );

-- Supabase CLI executes DROP INDEX in its transactional tail even when the
-- statement says CONCURRENTLY. The replacement unique index is already valid
-- before this point, and this legacy alias index is tiny, so use a normal drop
-- to keep the migration resumable and atomically record its history row.
drop index if exists public.idx_card_match_aliases_unique_source;
