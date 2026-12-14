-- 052: full search_text rebuild — canonical importer recipe, every entry.
--
-- search_text is written ONLY by the importers (name + source_book +
-- fields values + description with tags stripped); the search_vector
-- trigger reads fields/description exclusively THROUGH search_text. Every
-- data migration since (022-051) that edited fields/description left
-- search_text stale, and 13 rows (8 class-features, 2 feats, 1 item,
-- 1 glossary, and the power "Servitude in Death") were entirely EMPTY —
-- invisible to full-text search (found by a user searching "1 hit
-- point", 2026-08-17).
--
-- Rebuilding for ALL rows removes every drift at once; the UPDATE fires
-- entries_search_trigger per row, regenerating search_vector. Idempotent:
-- the recipe is deterministic over current column values.
UPDATE entries e SET search_text = trim(regexp_replace(
  coalesce(e.name, '') || ' ' ||
  coalesce(e.source_book, '') || ' ' ||
  coalesce((SELECT string_agg(t.v, ' ')
            FROM jsonb_each_text(coalesce(e.fields, '{}'::jsonb)) AS t(k, v)), '') || ' ' ||
  regexp_replace(coalesce(e.description, ''), '<[^>]*>', ' ', 'g'),
  '\s+', ' ', 'g'));
