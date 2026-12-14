-- 091: the Elemental Pact's Improved Pact Weapon rule (0.8.351; lane T-HEXBLADE, a user's ticket gJcDgpSVemcIsXq3p9QW).
--
-- Improved Pact Weapon (ID_WOG_HEXBLADE_CLASS_FEATURE_7, level 3) carries one `modify Field=Special` rule per pact:
-- "You can use this power twice per encounter, but only once per turn." gated `requires=<the pact's trait package>`.
-- Every book pact and the White Well pact have theirs; the Elemental Pact (trait package ID_FMP_TRAIT_PACKAGE_957,
-- encounter attack Elemental Wrath ID_FMP_POWER_16259) has none, so an elemental hexblade never gets the second use.
-- Same table and shape as 085 (raw_elements.rules jsonb). Idempotent: skipped when a modify for that power exists.
BEGIN;
UPDATE raw_elements
SET rules = COALESCE(rules, '[]'::jsonb) || '[{"tag":"modify","attrs":{"name":"ID_FMP_POWER_16259","type":"Power","field":"Special","value":"You can use this power twice per encounter, but only once per turn.","requires":"ID_FMP_TRAIT_PACKAGE_957"}}]'::jsonb
WHERE internal_id = 'ID_WOG_HEXBLADE_CLASS_FEATURE_7'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(rules, '[]'::jsonb)) n
    WHERE n->>'tag' = 'modify' AND n->'attrs'->>'name' = 'ID_FMP_POWER_16259'
  );
COMMIT;
