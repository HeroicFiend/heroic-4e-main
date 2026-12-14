-- 062: monster Origin facet + subtype keywords (Reddit
-- launch thread: "A more thorough list of origins and types... Sub-types
-- (undead, fey, dragon, etc.) would also be an extremely valuable filter").
--
-- Same statblock type-line recipe as 061 ("<span class=type>Medium natural
-- humanoid (undead)</span>"). TWO-STEP extraction: grab the FIRST
-- class=type span's text, then parse within it — the one-step parenthetical
-- regex backtracked past the header into the defenses table and captured
-- "(<b>Reflex</b> 20…" garbage (preview 2026-08-24 caught it; POSIX regex
-- has no lazy quantifiers). Monster keywords were empty across the corpus
-- (verified via the facet endpoint), so the keywords backfill has no merge
-- concerns and is guarded to empty-keyword rows anyway. search_text
-- untouched, same as 061.

ALTER TABLE entries ADD COLUMN IF NOT EXISTS creature_origin TEXT;

UPDATE entries SET
  creature_origin = initcap(substring(
    substring(description from '<span class=type>([^<]*)</span>')
    from '(natural|fey|shadow|elemental|immortal|aberrant)'))
WHERE category = 'monster'
  AND creature_origin IS NULL
  AND substring(description from '<span class=type>([^<]*)</span>')
      ~ '(natural|fey|shadow|elemental|immortal|aberrant)';

UPDATE entries SET
  keywords = (
    SELECT coalesce(array_agg(lower(trim(k))), '{}')
    FROM unnest(string_to_array(
      substring(
        substring(description from '<span class=type>([^<]*)</span>')
        from '\(([^)]*)\)'), ',')) AS k
    WHERE trim(k) <> ''
  )
WHERE category = 'monster'
  AND (keywords IS NULL OR keywords = '{}')
  AND substring(description from '<span class=type>([^<]*)</span>') ~ '\(';
