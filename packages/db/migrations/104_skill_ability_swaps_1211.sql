-- 104: two features that print an unconditional "use X instead of Y" skill swap and carry no rule for it (0.8.366;
-- tracker 75i0U1VCaD9FMdA5JIix — "items that swap the ability used for a skill").
--
-- The swap is read the same way everywhere: an Ability-typed statadd on the skill whose value is the other ability's
-- modifier; the skill takes the highest of its Ability-typed entries and re-reads them from the final scores
-- (interpreter getSkillAbilityMod / refreshAbilityModBonuses). Strong-Arm Tactics, Zuoken's Centering and Mantic Eye
-- carry that rule; the Cincture of the Dragon Spirit carries it too (the item filter now admits it). These two print
-- the sentence and have an empty rule list, so the sheet kept the governing ability:
--   Brilliant Rhetoric (Divine Power, ID_FMP_CLASS_FEATURE_1724): "You can use your Intelligence modifier instead of
--     your Charisma modifier when making Diplomacy checks."
--   Level 10 Sorcere Adept Feature (Dragon Magazine 413, ID_TIV_CLASS_FEATURE_DRAGON_413-6-3): "You can use your
--     Intelligence modifier instead of your Wisdom modifier for Dungeoneering checks."
-- Fix: the missing row, in the data's own idiom (Mantic Eye's). Arcane Trapsmith's swap ("… Thievery checks to disable
-- traps or open locks") is situational and stays a note. Idempotent.

BEGIN;

UPDATE raw_elements
SET rules = rules || '[{"tag":"statadd","attrs":{"name":"Diplomacy","type":"Ability","value":"+Intelligence modifier"}}]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_1724'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) n
    WHERE n->>'tag' = 'statadd' AND n->'attrs'->>'name' = 'Diplomacy' AND n->'attrs'->>'type' = 'Ability'
  );

UPDATE raw_elements
SET rules = rules || '[{"tag":"statadd","attrs":{"name":"Dungeoneering","type":"Ability","value":"+Intelligence modifier"}}]'::jsonb
WHERE internal_id = 'ID_TIV_CLASS_FEATURE_DRAGON_413-6-3'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) n
    WHERE n->>'tag' = 'statadd' AND n->'attrs'->>'name' = 'Dungeoneering' AND n->'attrs'->>'type' = 'Ability'
  );

COMMIT;
