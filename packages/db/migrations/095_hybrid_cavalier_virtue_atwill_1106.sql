-- 095: the hybrid cavalier's virtue at-will (0.8.353; lane B-HYB3, OWED-0.8.351-after B-HYB2 "Hybrid Cavalier virtue
-- packages … same shape … left for a book check"). The orchestrator renumbers at merge if 095 is taken.
--
-- The book check, against the prod texts (2026-11-06):
--  - The full cavalier's virtue at-will is a SEPARATE class feature: Virtue At-Will Power (ID_WOG_CAVALIER_CLASS_FEATURE_2,
--    "You gain an at-will attack power based on your virtue."), granting 2A/2B by package. Spirit of Virtue
--    (ID_WOG_CAVALIER_CLASS_FEATURE_1) grants only the virtue's benefit (1A: +1 healing surge; 1B: +2 surge value, +4
--    initiative).
--  - The Hybrid Cavalier (ID_CDJ_HYBRID_CLASS_40004 → ID_INTERNAL_GRANTS_HYBRID_CAVALIER) has Spirit of Virtue (Hybrid),
--    Holy Smite (Hybrid), Righteous Radiance and the defender aura — NOT Virtue At-Will Power. Since migration 065 it
--    also carries the PHB3 hybrid at-will select ("$$CLASS,at-will,1": one paladin at-will).
--  - The hybrid packages print only the benefit: Virtue of Sacrifice (Hybrid) "You gain an additional healing surge. In
--    addition, you can use your second wind as a minor action to heal an ally …"; Virtue of Valor (Hybrid) "You gain a
--    +4 bonus to initiative checks, and your healing surge value increases by 2." Neither names an at-will power.
--  - Yet their rules grant one: Sacrifice (Hybrid) → Strike of Hope (ID_FMP_POWER_13575), Valor (Hybrid) → Vengeful
--    Strike (ID_FMP_POWER_13580). With the select and the other half's at-will that is three at-will attack powers, where
--    "Creating a Hybrid Character" (PHB3 p.135 / RC p.87) gives two: "Choose two 1st-level at-will attack powers, one
--    from each class."
-- The same reading as 093 §2 (the hybrid blackguard's vice at-will): the grant is removed from the two HYBRID packages
-- only; the full cavalier is untouched (it has Virtue At-Will Power). Strike of Hope and Vengeful Strike are paladin
-- at-wills (Class ID_FMP_CLASS_4), so a hybrid cavalier who wants one picks it in the paladin at-will slot.
-- Not changed: Spirit of Virtue (Hybrid)'s description, which on prod is a copy of the full feature's wording. Without
-- the Dragon 400 text itself I did not write a replacement.
--
-- Idempotent: each statement is guarded; a re-run changes 0 rows. Expected on prod (if it matches today's API reads):
-- 2 / 2; on a re-run 0 / 0.
BEGIN;

-- 1. raw_elements (the interpreter bundle): drop the at-will grant from the two hybrid virtue packages.
UPDATE raw_elements r
SET rules = (
  SELECT COALESCE(jsonb_agg(n ORDER BY i), '[]'::jsonb)
  FROM jsonb_array_elements(r.rules) WITH ORDINALITY AS t(n, i)
  WHERE NOT (n->>'tag' = 'grant' AND n->'attrs'->>'type' = 'Power'
             AND n->'attrs'->>'name' IN ('ID_FMP_POWER_13575', 'ID_FMP_POWER_13580'))
)
WHERE r.internal_id IN ('ID_CDJ_HYBRID_CAVALIER_SACRIFICE', 'ID_CDJ_HYBRID_CAVALIER_VALOR')
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.rules) n
    WHERE n->>'tag' = 'grant' AND n->'attrs'->>'type' = 'Power'
      AND n->'attrs'->>'name' IN ('ID_FMP_POWER_13575', 'ID_FMP_POWER_13580')
  );

-- 2. entries.rules_text (display only): the same grant's words.
UPDATE entries
SET rules_text = NULLIF(regexp_replace(regexp_replace(rules_text, 'Grant: ID_FMP_POWER_135(75|80) \(Power\)(; )?', '', 'g'), ';\s*$', ''), '')
WHERE internal_id IN ('ID_CDJ_HYBRID_CAVALIER_SACRIFICE', 'ID_CDJ_HYBRID_CAVALIER_VALOR')
  AND rules_text ~ 'Grant: ID_FMP_POWER_135(75|80) \(Power\)';

COMMIT;
