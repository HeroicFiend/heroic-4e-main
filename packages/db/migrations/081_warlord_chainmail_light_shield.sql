-- 081: the Warlord's armor proficiencies include chainmail and the light shield (0.8.336; Discord
-- #site-help 2026-09-30 — "I can't add Shield Prof (Heavy) to my level 6 warlord character because it says it requires
-- proficiency with light shields").
--
-- PHB p.143, Warlord: "Armor Proficiencies: Cloth, leather, hide, chainmail; light shield." The class's own printed
-- field says the same ("cloth, leather, hide, chainmail, light shields"), but the grants node the interpreter reads
-- (ID_INTERNAL_GRANTS_WARLORD) carried cloth, leather and hide only — so a warlord could not wear chainmail as
-- proficient, never had the light shield's proficiency, and Shield Proficiency: Heavy ("proficiency with light
-- shields") refused. An audit of every class's printed armor field against its grants node found the Warlord alone.
--
-- Fix: the two missing grants, in the node's own shape. Idempotent: each is appended only when absent.

BEGIN;

UPDATE raw_elements
SET rules = rules || '[{"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CHAINMAIL)","type":"Proficiency"}}]'::jsonb
WHERE internal_id = 'ID_INTERNAL_GRANTS_WARLORD'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rules) n WHERE n->'attrs'->>'name' = 'ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CHAINMAIL)');

UPDATE raw_elements
SET rules = rules || '[{"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)","type":"Proficiency"}}]'::jsonb
WHERE internal_id = 'ID_INTERNAL_GRANTS_WARLORD'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rules) n WHERE n->'attrs'->>'name' = 'ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)');

COMMIT;
