-- 069: Eladrin skill benefits were missing entirely (Throrïn's session-0
-- party, Discord #site-help; flagged in the 2026-07-24 builder audit).
-- The race granted no +2 Arcana / +2 History and had no Eladrin Education
-- trait at all (the CB source's trait 351 never made it into our data —
-- the grants list jumps 350 → 352).
-- Fix: grant the two existing internal skill-bonus traits (same entries
-- Bladeling/Deva use) and author Eladrin Education as an internal racial
-- trait carrying the free any-skill training select (PHB p.38: "You gain
-- training in one additional skill from your class skill list" — errata'd
-- to ANY skill in Essentials; we follow the errata like CB did, and the
-- Skills step's free-choice path handles exactly this shape).
-- Idempotent via guards.

BEGIN;

-- Eladrin Education: internal trait with the free skill-training select.
INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category,
  source_book, category_refs, specifics, rules, raw_xml
)
SELECT
  (SELECT import_run_id FROM raw_elements WHERE internal_id = 'ID_INTERNAL_GRANTS_ELADRIN'),
  'ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION', 'Eladrin Education', 'Racial Trait', 'racial-trait',
  'Player''s Handbook',
  ARRAY[]::text[],
  '{}'::jsonb,
  '[{"tag":"select","attrs":{"type":"Skill Training","number":"1"}}]'::jsonb,
  ''
WHERE NOT EXISTS (
  SELECT 1 FROM raw_elements WHERE internal_id = 'ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION'
)
-- An empty database lacks the row copied from; the data pack carries this row there.
AND EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_INTERNAL_GRANTS_ELADRIN');

-- Grant the skill bonuses + Education from the Eladrin grants entry.
UPDATE raw_elements SET rules = rules || '[
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_RACIAL_TRAIT_ARCANA_BONUS","type":"Racial Trait"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_RACIAL_TRAIT_HISTORY_BONUS","type":"Racial Trait"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION","type":"Racial Trait"}}
]'::jsonb
WHERE internal_id = 'ID_INTERNAL_GRANTS_ELADRIN'
  AND NOT (rules::text LIKE '%ELADRIN_EDUCATION%');

COMMIT;
