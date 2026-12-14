-- ============================================================
-- Migration 013: Fighter Skill Training Fix
--
-- Bug reports (2026-07-08, x3): "Fighter has too many skills" —
-- the builder prompts for 4 trained skill choices AND auto-trains
-- Athletics, giving 5 trained skills. Per PHB p.75 the Fighter
-- chooses THREE trained skills from its class skills list and has
-- no auto-trained skill (unlike e.g. Cleric/Religion, Rogue/
-- Stealth+Thievery, whose auto-skills live in their
-- ID_INTERNAL_GRANTS_<CLASS> bundles).
--
-- Fixes, all scoped to the Fighter class (ID_FMP_CLASS_3):
--   1. raw_elements.rules — remove the spurious
--      ID_INTERNAL_SKILL_TRAINING_ATHLETICS grant node
--   2. raw_elements.rules — Skill Training select number 4 -> 3
--   3. raw_elements.specifics / entries.fields — "Trained Skills"
--      display text "choose 4" -> "choose 3"
--
-- Each UPDATE has a guard clause so re-application is a no-op.
-- The Fighter (Weaponmaster) is the ONLY class with this defect —
-- audited all 54 class entries: every other class's select count
-- and skill grants match its Trained Skills text and the PHB.
-- ============================================================

-- 1. Remove the Athletics auto-train grant from Fighter's rules
UPDATE raw_elements
SET rules = (
  SELECT COALESCE(jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(elem, ord)
  WHERE NOT (
    elem->>'tag' = 'grant'
    AND elem->'attrs'->>'name' = 'ID_INTERNAL_SKILL_TRAINING_ATHLETICS'
  )
)
WHERE internal_id = 'ID_FMP_CLASS_3'
  AND element_type = 'Class'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) AS r
    WHERE r->>'tag' = 'grant'
      AND r->'attrs'->>'name' = 'ID_INTERNAL_SKILL_TRAINING_ATHLETICS'
  );

-- 2. Fighter Skill Training select: 4 choices -> 3
UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN elem->>'tag' = 'select'
           AND elem->'attrs'->>'type' = 'Skill Training'
           AND elem->'attrs'->>'number' = '4'
      THEN jsonb_set(elem, '{attrs,number}', '"3"')
      ELSE elem
    END
    ORDER BY ord
  )
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(elem, ord)
)
WHERE internal_id = 'ID_FMP_CLASS_3'
  AND element_type = 'Class'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) AS r
    WHERE r->>'tag' = 'select'
      AND r->'attrs'->>'type' = 'Skill Training'
      AND r->'attrs'->>'number' = '4'
  );

-- 3a. Fix "Trained Skills" display text in raw_elements.specifics
UPDATE raw_elements
SET specifics = jsonb_set(
  specifics,
  '{Trained Skills}',
  to_jsonb(replace(specifics->>'Trained Skills',
                   'choose 4 trained skills', 'choose 3 trained skills'))
)
WHERE internal_id = 'ID_FMP_CLASS_3'
  AND element_type = 'Class'
  AND specifics->>'Trained Skills' LIKE '%choose 4 trained skills%';

-- 3b. Fix "Trained Skills" display text in entries.fields
-- (also drives getClassBuildInfo()'s skillChoices regex for the
-- classic builder API /api/builder/class-info/:id)
UPDATE entries
SET fields = jsonb_set(
  fields,
  '{Trained Skills}',
  to_jsonb(replace(fields->>'Trained Skills',
                   'choose 4 trained skills', 'choose 3 trained skills'))
)
WHERE internal_id = 'ID_FMP_CLASS_3'
  AND fields->>'Trained Skills' LIKE '%choose 4 trained skills%';

-- Verify:
-- SELECT jsonb_pretty(rules) FROM raw_elements WHERE internal_id = 'ID_FMP_CLASS_3' AND element_type = 'Class';
-- SELECT fields->>'Trained Skills' FROM entries WHERE internal_id = 'ID_FMP_CLASS_3';
