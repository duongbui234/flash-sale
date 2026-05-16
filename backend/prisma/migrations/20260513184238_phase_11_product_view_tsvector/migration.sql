-- Phase 11 Slice 5.1: Postgres FTS fallback support for ProductView.
--
-- Adds generated tsvector column over (name, shopName) — description không có
-- trong ProductView nên dùng shopName để mở rộng signal. Index GIN cho query
-- search_vector @@ to_tsquery('simple', ...) ở SearchFallbackService.
--
-- `unaccent` extension cần thiết để strip dấu tiếng Việt (Điện → Dien) khớp với
-- ES `asciifolding` analyzer ở primary search.

CREATE EXTENSION IF NOT EXISTS unaccent;

-- IMMUTABLE wrapper cho unaccent — Postgres GENERATED column yêu cầu
-- expression IMMUTABLE. `unaccent(text)` mặc định STABLE vì lookup dictionary
-- file. Wrap qua function với search_path cố định để safe.
CREATE OR REPLACE FUNCTION catalog.immutable_unaccent(text)
    RETURNS text
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    STRICT
    AS $$ SELECT unaccent('public.unaccent', $1) $$;

ALTER TABLE "catalog"."product_view"
    ADD COLUMN IF NOT EXISTS "search_vector" tsvector
        GENERATED ALWAYS AS (
            to_tsvector(
                'simple',
                catalog.immutable_unaccent(coalesce("name", '')) || ' ' ||
                catalog.immutable_unaccent(coalesce("shop_name", ''))
            )
        ) STORED;

CREATE INDEX IF NOT EXISTS "idx_pv_search_vector"
    ON "catalog"."product_view" USING GIN ("search_vector");
