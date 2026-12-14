-- 049: Dragonborn ability bonuses (Discord 2026-08-14).
-- "Standard Dragonborn Racial Traits" (ID_TIV_SUBRACE_3-1) granted a fixed
-- +2 STRENGTH with a Charisma|Dexterity choice — a spread no book printed.
-- Errata'd Dragonborn: fixed +2 Charisma, choice of +2 Strength or
-- +2 Constitution (the shape ID_TIV_RACIAL_TRAIT_03-1 already models).
-- Guarded: no-op once fixed.

UPDATE raw_elements
SET rules = replace(replace(rules::text,
    '"name":"ID_INTERNAL_RACE_ABILITY_BONUS_STRENGTH"',
    '"name":"ID_INTERNAL_RACE_ABILITY_BONUS_CHARISMA"'),
    '"Category":"Charisma|Dexterity"',
    '"Category":"Strength|Constitution"')::jsonb
WHERE internal_id = 'ID_TIV_SUBRACE_3-1'
  AND rules::text LIKE '%Charisma|Dexterity%';

-- The race card's summary text carried the same wrong spread.
UPDATE entries
SET fields = jsonb_set(fields, '{Ability Scores}',
    to_jsonb('+2 Charisma; +2 Strength or +2 Constitution'::text))
WHERE category = 'race' AND name = 'Dragonborn' AND source_system = 'cb_xml'
  AND fields->>'Ability Scores' LIKE '%Dexterity%';
