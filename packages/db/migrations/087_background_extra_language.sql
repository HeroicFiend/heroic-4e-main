-- 087: a background's extra language reaches the builder (0.8.345; tracker h5xQmqneNgnPd9F9ergm — "I took a
-- background (Explorer/Guide) that grants an extra language. I can't figure out how to add a language?").
--
-- Twelve backgrounds print a language in their Benefit sentence, and migration 050 synthesized only the skill half of
-- the benefit (the class-skill modify and the +2), so the language never asked to be picked and never reached the
-- sheet. Nine grant "one additional language of your choice" / "an extra language of your choice": they now carry the
-- same `<select type="Language" number="1"/>` the Linguist feat carries (ID_FMP_FEAT_150), which the Details step
-- renders and the sheet's languages list reads. Three name the language outright and grant it the way a race does:
--   ID_FMP_BACKGROUND_12  East Rift        "You gain Deep Speech as an additional language"   → ID_FMP_LANGUAGE_18
--   ID_FMP_BACKGROUND_16  High Imaskar     "You also know Deep Speech as an additional language" → ID_FMP_LANGUAGE_18
--   ID_FMP_BACKGROUND_20  Moonshae Isles   "You know Elven as an additional language"          → ID_FMP_LANGUAGE_4
-- (Windrise Ports' "one additional skill to your list of class skills" and the reroll benefits stay as they were.)
--
-- Idempotent: each rule is appended only where the row lacks a Language select / that language grant.

BEGIN;

-- "… of your choice": the pick.
UPDATE raw_elements
SET rules = COALESCE(rules, '[]'::jsonb) || '[{"tag":"select","attrs":{"type":"Language","number":"1"}}]'::jsonb
WHERE element_type = 'Background'
  AND internal_id IN (
    'ID_FMP_BACKGROUND_1',    -- Waterdeep
    'ID_FMP_BACKGROUND_5',    -- Baldur's Gate
    'ID_FMP_BACKGROUND_10',   -- Dragon Coast
    'ID_FMP_BACKGROUND_14',   -- Gray Vale
    'ID_FMP_BACKGROUND_18',   -- Luruar
    'ID_FMP_BACKGROUND_41',   -- Explorer/Guide
    'ID_FMP_BACKGROUND_42',   -- Merchant Prince
    'ID_FMP_BACKGROUND_55',   -- Traveling Missionary
    'ID_FMP_BACKGROUND_276'   -- Windrise Ports
  )
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(rules, '[]'::jsonb)) n
    WHERE n->>'tag' = 'select' AND n->'attrs'->>'type' = 'Language'
  );

-- A named language: the grant.
UPDATE raw_elements
SET rules = COALESCE(rules, '[]'::jsonb) || '[{"tag":"grant","attrs":{"name":"ID_FMP_LANGUAGE_18","type":"Language"}}]'::jsonb
WHERE element_type = 'Background'
  AND internal_id IN ('ID_FMP_BACKGROUND_12', 'ID_FMP_BACKGROUND_16')
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(rules, '[]'::jsonb)) n
    WHERE n->>'tag' = 'grant' AND n->'attrs'->>'name' = 'ID_FMP_LANGUAGE_18'
  );

UPDATE raw_elements
SET rules = COALESCE(rules, '[]'::jsonb) || '[{"tag":"grant","attrs":{"name":"ID_FMP_LANGUAGE_4","type":"Language"}}]'::jsonb
WHERE element_type = 'Background'
  AND internal_id = 'ID_FMP_BACKGROUND_20'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(rules, '[]'::jsonb)) n
    WHERE n->>'tag' = 'grant' AND n->'attrs'->>'name' = 'ID_FMP_LANGUAGE_4'
  );

COMMIT;
