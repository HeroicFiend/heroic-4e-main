-- 092: Deft Blade's unconditional Dexterity line (0.8.351; lane B-RULES2, owed 28 — listed by B-DATA in 0.8.349).
--
-- Deft Blade (ID_FMP_FEAT_2490, "When you make a basic attack using a light blade, you can target AC or Reflex.")
-- carries one `modify Field="Attack"` on the Melee Basic Attack per ability a build may already use for it:
--   2  "Strength or Dexterity vs. AC or Reflex"    requires ID_FMP_CLASS_FEATURE_2788 (Weapon Finesse)
--   3  "Strength or Charisma …"                     requires ID_FMP_FEAT_2128
--   4  "Strength or Intelligence …"                 requires ID_FMP_FEAT_613|ID_FMP_CLASS_FEATURE_4029
--   5  "Strength or Constitution …"                 requires Melee Training (Constitution)
--   6  "Strength or Dexterity vs. AC or Reflex"    — NO requires
--   7  "Strength or Intelligence …"                 requires Melee Training (Intelligence)
--   8  "Strength or Wisdom …"                       requires Melee Training (Wisdom)
--   9  "Strength or Charisma …"                     requires Melee Training (Charisma)
-- Lines 5–9 are the Melee Training series in its own order (Con, Dex, Int, Wis, Cha); line 6 is Melee Training
-- (Dexterity) with its gate missing, so every character with Deft Blade swung a light-blade basic attack with Dex.
-- The card grants no ability; the gate is restored. Same table and shape as 085/091 (raw_elements.rules jsonb — the
-- rules live there, not in entries; entries' row for the feat has no rules column to patch).
-- Idempotent: only a Dexterity line with NO requires is touched; a re-run changes 0 rows.
BEGIN;
UPDATE raw_elements re
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN n->>'tag' = 'modify'
        AND n->'attrs'->>'name' = 'Melee Basic Attack'
        AND n->'attrs'->>'value' = 'Strength or Dexterity vs. AC or Reflex'
        AND NOT (n->'attrs' ? 'requires')
      THEN jsonb_set(n, '{attrs,requires}', '"ID_INTERNAL_FEAT_MELEE_TRAINING_(DEXTERITY)"'::jsonb)
      ELSE n
    END
    ORDER BY ord)
  FROM jsonb_array_elements(re.rules) WITH ORDINALITY AS t(n, ord)
)
WHERE re.internal_id = 'ID_FMP_FEAT_2490'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(re.rules, '[]'::jsonb)) n
    WHERE n->>'tag' = 'modify'
      AND n->'attrs'->>'name' = 'Melee Basic Attack'
      AND n->'attrs'->>'value' = 'Strength or Dexterity vs. AC or Reflex'
      AND NOT (n->'attrs' ? 'requires')
  );
COMMIT;
