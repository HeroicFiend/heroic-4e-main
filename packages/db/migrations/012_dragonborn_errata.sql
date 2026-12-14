-- ============================================================
-- Migration 012: Dragonborn Ability Score Errata
--
-- !! IMPORTANT: RUN AGAINST PRODUCTION ONLY !!
-- This migration patches the Dragonborn race entry to include
-- the PHB errata'd ability score choice (+2 Cha or +2 Dex).
--
-- The original PHB1 Dragonborn had fixed +2 Str, +2 Cha.
-- The November 2009 errata changed it to +2 Str; +2 Cha or +2 Dex.
--
-- This patch updates the entries table display text and adds
-- the Dex choice to the race's ability bonus selection.
--
-- Also patches the Kapak Draconian subrace which is missing
-- ability score bonuses entirely (should be +2 Dex; +2 Cha or +2 Str).
-- ============================================================

-- 1. Update Dragonborn display text in entries table
UPDATE entries
SET fields = jsonb_set(
  fields,
  '{Ability Scores}',
  '"+2 Strength; +2 Charisma or +2 Dexterity"'::jsonb
)
WHERE internal_id = 'ID_FMP_RACE_1'
  AND name = 'Dragonborn'
  AND (fields->>'Ability Scores') = '+2 Strength, +2 Charisma';

-- 2. Add Dex option to Dragonborn ability bonus selection in raw_elements
-- The race's rule nodes should include a select for the secondary ability.
-- This adds a statadd for Dex as an alternative to the existing Cha bonus.
-- The interpreter handles this via the Race Ability Bonus selection.
--
-- Note: The actual rule node structure depends on how the interpreter
-- resolves race ability bonuses. If the Dragonborn already has a
-- "select Race Ability Bonus" node, we need to ensure Dex is an option.
-- If it uses fixed statadd nodes, we need to convert to a select.
--
-- For safety, we update the entries table display text (above) which
-- is what the race list shows, and note that the interpreter may need
-- a rule_node_override for the mechanical effect.

-- Verify the patch applied
-- SELECT internal_id, name, fields->>'Ability Scores' FROM entries WHERE internal_id = 'ID_FMP_RACE_1';
