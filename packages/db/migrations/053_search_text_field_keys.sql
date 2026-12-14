-- 053: index field KEYS, not just values, in search_text.
--
-- Field labels carry real rules semantics: "Sustain Minor", "Trigger",
-- "Requirement", "Aftereffect"… A search for "sustain minor" missed every
-- power whose sustain text doesn't happen to repeat the word "minor",
-- because the 052 recipe aggregated jsonb VALUES only (a user's report:
-- Alluring Lights invisible to "sustain minor").
--
-- New recipe: name + source_book + (key + value for every non-internal
-- field) + tag-stripped description. Underscore-prefixed keys are builder
-- internals (_Unselectable, _ImplementForPower…) — their values were pure
-- noise in the old index and are now dropped entirely.
--
-- The entries_search_trigger (BEFORE UPDATE) rebuilds search_vector from
-- search_text on this UPDATE, so no separate vector pass is needed.
-- Importer recipe updated to match in the same commit.

UPDATE entries e SET search_text = trim(regexp_replace(
  coalesce(e.name, '') || ' ' ||
  coalesce(e.source_book, '') || ' ' ||
  coalesce((SELECT string_agg(t.k || ' ' || t.v, ' ')
            FROM jsonb_each_text(coalesce(e.fields, '{}'::jsonb)) AS t(k, v)
            WHERE t.k NOT LIKE '\_%'), '') || ' ' ||
  regexp_replace(coalesce(e.description, ''), '<[^>]*>', ' ', 'g'),
  '\s+', ' ', 'g'));
