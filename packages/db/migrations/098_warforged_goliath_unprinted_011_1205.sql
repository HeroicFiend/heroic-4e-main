-- 098: take out the two rules migration 011 added that the printed traits do not have (0.8.363; tracker
-- wzKseSf5YiF0qRKWy0t7 "Warforged erroneously receive +1 AC bonus", 2026-12-05).
--
-- 1. Living Construct (ID_FMP_RACIAL_TRAIT_406, Eberron Player's Guide / Player's Handbook 3). The printed trait, as
--    prod serves it: "You are a living construct. You do not need to eat, drink, breathe, or sleep. You never make
--    Endurance checks to resist the effect of starvation, thirst, or suffocation. All other conditions and effects
--    affect you normally." No armour class at all. The Warforged race (ID_FMP_RACE_28, EPG) prints its numbers in
--    the other traits — +2 Con and +2 Str or Int, speed 6, +2 Endurance and Intimidate, Warforged Mind (+1 Will),
--    Warforged Resilience (+2 to saving throws against ongoing damage), Warforged Resolve — and none is an AC bonus.
--    The Character Builder's own element carried only the Can Use Components grant (entries.rules_text still reads
--    "Grant: ID_INTERNAL_INTERNAL_CAN_USE_COMPONENTS (Internal)"). Migration 011 (2026-04-07) appended
--    `statadd AC +1 type=Racial` on the claim that "all Warforged get [it] per PHB"; no 4e printing has it (a
--    warforged's armour-like plating is a 3.5e/5e rule). Every warforged character since has had +1 AC on the
--    sheet, at the table and in the delve.
-- 2. Powerful Athlete (ID_FMP_RACIAL_TRAIT_1144, Player's Handbook 2, the goliath's): printed "When you make an
--    Athletics check to jump or climb, roll twice and use either result." Migration 011 replaced its empty rules with a
--    grant of ID_INTERNAL_INTERNAL_OVERSIZED ("allowing Goliaths to wield Large-sized weapons") — the bugbear's
--    Oversized trait, which the goliath does not have. Nothing in the app reads that flag today, so it changed no
--    number; the goliath still listed it among its granted elements. Back to the empty rules the builder shipped.
-- (011's third patch, Level 10 Order Adept's Will, is +1 on prod today, as printed: "+1 power bonus to Will".)
--
-- Static data: neither row is in the exported scaffolding (both come through /api/interpreter/entry-bundle), so no
-- re-export is needed; the bundle cache (Cache-Control max-age 3600) and the client's IndexedDB bundle store pick it up
-- once the data version moves. Saved stamps carry the old AC until the character is re-derived (owner load / seat).
--
-- Idempotent: each statement is guarded; a re-run changes 0 rows. Expected on prod: 1 / 1 / 0-1; on a re-run 0 / 0 / 0.
BEGIN;

-- 1. Living Construct: drop the AC statadd.
UPDATE raw_elements
SET rules = (
  SELECT COALESCE(jsonb_agg(r ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(r, ord)
  WHERE NOT (r->>'tag' = 'statadd' AND r->'attrs'->>'name' = 'AC')
)
WHERE internal_id = 'ID_FMP_RACIAL_TRAIT_406'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) r
    WHERE r->>'tag' = 'statadd' AND r->'attrs'->>'name' = 'AC'
  );

-- 2. Powerful Athlete: drop the Oversized grant.
UPDATE raw_elements
SET rules = (
  SELECT COALESCE(jsonb_agg(r ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(r, ord)
  WHERE NOT (r->>'tag' = 'grant' AND r->'attrs'->>'name' = 'ID_INTERNAL_INTERNAL_OVERSIZED')
)
WHERE internal_id = 'ID_FMP_RACIAL_TRAIT_1144'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) r
    WHERE r->>'tag' = 'grant' AND r->'attrs'->>'name' = 'ID_INTERNAL_INTERNAL_OVERSIZED'
  );

-- 3. The compendium graph row for that grant, if one was ever written (the entry page's "Grants").
DELETE FROM entry_relationships er
USING entries ef, entries et
WHERE er.from_entry_id = ef.id AND er.to_entry_id = et.id AND er.relationship = 'grants'
  AND ef.internal_id = 'ID_FMP_RACIAL_TRAIT_1144' AND et.internal_id = 'ID_INTERNAL_INTERNAL_OVERSIZED';

COMMIT;
