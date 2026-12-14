-- 064: Standard Dragonborn ability bonuses, DONE RIGHT (tracker
-- busB8xHt — same defect a user reported 2026-08-14). Migration 049's
-- text-replace patterns assumed compact jsonb rendering ('"name":"ID_…"'),
-- but Postgres emits '"name": "ID_…"' with a space — the replaces never
-- matched and 049 was a SILENT NO-OP everywhere it ran (its WHERE matched
-- on a value-only substring, so it still reported 1 row). Verified live
-- 2026-08-24. Node-level jsonb ops are rendering-proof. Errata'd
-- Dragonborn: fixed +2 Charisma, choice of +2 Strength or +2 Constitution
-- (the shape ID_TIV_RACIAL_TRAIT_03-1 already models). Guarded: no-op
-- once fixed.

UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN elem->>'tag' = 'grant'
        AND elem->'attrs'->>'name' = 'ID_INTERNAL_RACE_ABILITY_BONUS_STRENGTH'
        THEN jsonb_set(elem, '{attrs,name}', '"ID_INTERNAL_RACE_ABILITY_BONUS_CHARISMA"')
      WHEN elem->>'tag' = 'select'
        AND elem->'attrs'->>'Category' = 'Charisma|Dexterity'
        THEN jsonb_set(elem, '{attrs,Category}', '"Strength|Constitution"')
      ELSE elem
    END)
  FROM jsonb_array_elements(rules) elem
)
WHERE internal_id = 'ID_TIV_SUBRACE_3-1'
  AND rules::text LIKE '%Charisma|Dexterity%';
