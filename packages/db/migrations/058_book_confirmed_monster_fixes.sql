-- 058: two monster-description corruptions, BOOK-confirmed 2026-08-21.
--
-- Both were CONFLICT-ESCALATE in wave1-iws-check.md — IWS carries the
-- character-identical corruption, so only the printed page could arbitrate.
-- The maintainer's collection now covers both:
--   • Dungeon 184 p.56: the L11 Silt Elemental statblock has NO Skills line
--     (traits are Incoherent Form + Silt Stride only) — our orphan
--     "<b>Skills</b> +10<br>" line is corruption, remove it.
--   • MM2 p.206 Warforged Resounder: "Quarterstaff … +10 vs. AC; 1d8 + 1
--     damage." — our "1d81+" is a character transposition.
-- search_text refreshed for both rows (052/053 rule; description feeds it).

UPDATE entries
SET description = replace(description, '<b>Skills</b> +10<br> ', '')
WHERE internal_id = 'sheepy_monster_monster5585'
  AND description LIKE '%<b>Skills</b> +10<br>%';

UPDATE entries
SET description = replace(description, '1d81+ damage', '1d8+1 damage')
WHERE internal_id = 'sheepy_monster_monster3103'
  AND description LIKE '%1d81+ damage%';

UPDATE entries e SET search_text = trim(regexp_replace(
  coalesce(e.name, '') || ' ' ||
  coalesce(e.source_book, '') || ' ' ||
  coalesce((SELECT string_agg(t.k || ' ' || t.v, ' ')
            FROM jsonb_each_text(coalesce(e.fields, '{}'::jsonb)) AS t(k, v)
            WHERE t.k NOT LIKE '\_%'), '') || ' ' ||
  regexp_replace(coalesce(e.description, ''), '<[^>]*>', ' ', 'g'),
  '\s+', ' ', 'g'))
WHERE e.internal_id IN ('sheepy_monster_monster5585', 'sheepy_monster_monster3103');
