-- 063: Kapak Draconian duplicate ability nodes (tracker busB8xHt).
-- Kapak's ability scores are FULLY handled by its trait-swap select
-- ("Dragonborn Racial Ability Bonus" ID_TIV_RACIAL_TRAIT_03-1 = +2 Cha +
-- Str/Con choice, OR "Sinuous Agility" ID_TIV_RACIAL_TRAIT_KAPAK-3 =
-- +2 Cha +2 Dex, per Dragon 421). The entry ALSO carried a top-level
-- fixed +2 Dexterity grant and a Charisma|Strength select — synthesis
-- artifacts that double-granted ability bonuses on top of the real
-- choice. Strip exactly those two nodes. Guarded: no-op once clean.

UPDATE raw_elements
SET rules = (
  SELECT coalesce(jsonb_agg(elem), '[]'::jsonb)
  FROM jsonb_array_elements(rules) elem
  WHERE NOT (
    (elem->>'tag' = 'grant'
      AND elem->'attrs'->>'name' = 'ID_INTERNAL_RACE_ABILITY_BONUS_DEXTERITY')
    OR
    (elem->>'tag' = 'select'
      AND elem->'attrs'->>'type' = 'Race Ability Bonus'
      AND elem->'attrs'->>'Category' = 'Charisma|Strength')
  )
)
WHERE internal_id = 'ID_TIV_RACIAL_TRAIT_KAPAK'
  AND rules::text LIKE '%Charisma|Strength%';
