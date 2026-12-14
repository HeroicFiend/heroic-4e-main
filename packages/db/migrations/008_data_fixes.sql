-- Heroic 4e: Data corrections for known bad source data
--
-- These patches fix entries where the imported XML has incorrect or
-- unparseable values that the character builder relies on.

-- Dragonborn: "See the Race Chosen" → "+2 Strength, +2 Charisma"
-- PHB Dragonborn has fixed +2 STR and +2 CHA. The original XML
-- contained "See the Race Chosen" from the CB's Dragonborn-type
-- selection mechanic, which isn't applicable for standard builds.
UPDATE entries
SET fields = jsonb_set(fields, '{"Ability Scores"}', '"+2 Strength, +2 Charisma"')
WHERE TRIM(name) ILIKE 'dragonborn'
  AND category = 'race'
  AND (fields->>'Ability Scores') ILIKE '%See the Race%';

-- Same fix for Skill Bonuses if present
UPDATE entries
SET fields = jsonb_set(fields, '{"Skill Bonuses"}', '"+2 History, +2 Intimidate"')
WHERE TRIM(name) ILIKE 'dragonborn'
  AND category = 'race'
  AND (fields->>'Skill Bonuses') ILIKE '%See the Race%';
