-- 075: the Eladrin race hands out its subrace's skill package a second time, so a Sun/Moon/Llewyrr eladrin
--      who traded part of it away keeps it anyway. Reported by a user (2026-09-17, tracker
--      g0PQWhLloDvEwLpOgKiU); 0.8.305 collapsed the Eladrin Education half in the builder, the +2 Arcana /
--      +2 History half is still live. This removes the cause of both.
--
-- Migration 069 read the grants list jumping 350 → 352 as "the CB source's trait 351 never made it into our
-- data", authored ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION, and hung it plus the two internal skill-bonus
-- traits on ID_INTERNAL_GRANTS_ELADRIN unconditionally. The premise was wrong about WHERE the package lives:
-- it is not on the race, it is on the SUBRACE. ID_INTERNAL_GRANTS_ELADRIN also grants ID_DRU_RACIAL_TRAIT_002
-- ("Eladrin Subrace"), a REQUIRED select (no optional="true") over four options, and all four account for the
-- whole package. Read off prod, 2026-09-18:
--
--   ID_DRU_SUBRACE_02  Standard Eladrin Racial Traits
--       grants ID_INTERNAL_RACIAL_TRAIT_ARCANA_BONUS, ID_INTERNAL_RACIAL_TRAIT_HISTORY_BONUS,
--              ID_FMP_RACIAL_TRAIT_15 (Eladrin Weapon Proficiency), ID_FMP_RACIAL_TRAIT_17 (Eladrin Education)
--       → +2 Arcana, +2 History, Education: all three, outright.
--
--   ID_TIV_SUBRACE_DRAGON_405_1  Llewyrr Elf (Eladrin)
--       grants ID_FMP_RACIAL_TRAIT_17 (Education, outright)
--       select 1: ID_TIV_RACIAL_TRAIT_DRAGON_405_1 "Historical Insight" (+2 History, +2 Insight)
--               | ID_DRU_RACIAL_TRAIT_003 "Eladrin Skill Bonuses"   (+2 Arcana, +2 History)
--       select 1: ID_TIV_RACIAL_TRAIT_DRAGON_405_2 | ID_FMP_RACIAL_TRAIT_15   (weapon proficiency)
--       → History either way; ARCANA ONLY IF the player takes Eladrin Skill Bonuses.
--
--   ID_FMP_SUBRACE_56  Moon Elf (Eladrin)
--       grants ID_FMP_RACIAL_TRAIT_15
--       select 1: ID_FMP_RACIAL_TRAIT_3960 "Moon Elf Skill Bonuses" (+2 Insight, +2 Streetwise)
--               | ID_DRU_RACIAL_TRAIT_003 "Eladrin Skill Bonuses"   (+2 Arcana, +2 History)
--       select 1: ID_FMP_RACIAL_TRAIT_3961 "Elf Weapon Proficiency" | ID_FMP_RACIAL_TRAIT_17 "Eladrin Education"
--       → ARCANA, HISTORY AND EDUCATION ARE ALL TRADEABLE.
--
--   ID_FMP_SUBRACE_57  Sun Elf (Eladrin)
--       select 1: ID_FMP_RACIAL_TRAIT_3962 "Sun Elf Skill Bonuses" (+2 Bluff, +2 Insight)
--               | ID_DRU_RACIAL_TRAIT_003 "Eladrin Skill Bonuses"  (+2 Arcana, +2 History)
--       select 1: ID_FMP_RACIAL_TRAIT_3963 "Wizard Implement Proficiency" | ID_FMP_RACIAL_TRAIT_15
--       select 1: ID_FMP_RACIAL_TRAIT_3961 "Elf Weapon Proficiency"       | ID_FMP_RACIAL_TRAIT_17
--       → same: all three tradeable.
--
-- So the three internal grants are a second copy on Standard and an OVERRIDE of the printed trade on the
-- other three. Observed on the dev server (0.8.305, 2026-09-18), a level 1 Eladrin Ardent:
--   * Standard subrace                → Arcana +2, History +2. NOT +4: the subrace grants the SAME internal
--     ids the race does and ctx.grantedIds is a set, so the bonus lands once. No double count to fix.
--   * Moon Elf taking Moon Elf Skill Bonuses and Elf Weapon Proficiency (i.e. trading the whole eladrin
--     package away) → Insight +2 and Streetwise +2 as printed, but ALSO Arcana +2 and History +2, which the
--     player just traded for them. That is the live defect.
--   * The same Moon Elf's Eladrin Education is already gone (4 trained-skill slots, not 5), because
--     0.8.305's client dedupe (utils/racialTraitDedupe.ts) drops a stand-in whose rules are nothing but
--     selects. It deliberately will NOT drop one that has already moved a stat, which is exactly why the
--     Arcana/History pair survives it. The client cannot fix this half; the data has to.
--
-- WHAT THIS COSTS: an eladrin with NO subrace picked now gets none of the three. That state is reachable —
-- importDnd4e did not carry the subrace pick out of a .dnd4e RulesElementTally. The same release teaches the
-- importer to resolve it from the tally (and to default to Standard for pre-subrace CB files), so an import
-- lands with a subrace chosen; a build that somehow still has none sees the required select flagged on the
-- Race step. Worth knowing before this is applied.
--
-- The three internal trait ROWS stay in place: characters saved while the grants existed reference them, and
-- deleting the rows would break those saves. Only the grant nodes go.
--
-- Idempotent: each UPDATE fires only while its node is present; re-running is a no-op.

BEGIN;

-- Drop the three unconditional grants from the race's grants element, keeping every other node in order.
-- (One statement, so the array is rewritten once rather than three times.)
UPDATE raw_elements
SET rules = (
  SELECT COALESCE(jsonb_agg(node ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(node, ord)
  WHERE NOT (
    node->>'tag' = 'grant'
    AND node->'attrs'->>'name' IN (
      'ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION',
      'ID_INTERNAL_RACIAL_TRAIT_ARCANA_BONUS',
      'ID_INTERNAL_RACIAL_TRAIT_HISTORY_BONUS'
    )
  )
)
WHERE internal_id = 'ID_INTERNAL_GRANTS_ELADRIN'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) AS r
    WHERE r->>'tag' = 'grant'
      AND r->'attrs'->>'name' IN (
        'ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION',
        'ID_INTERNAL_RACIAL_TRAIT_ARCANA_BONUS',
        'ID_INTERNAL_RACIAL_TRAIT_HISTORY_BONUS'
      )
  );

-- Verification 1: the three grants are gone and the rest of the element is intact. Expect
-- education/arcana/history = 0, subrace_select = 1, and rule_count 10 (it was 13).
SELECT internal_id,
       jsonb_array_length(rules) AS rule_count,
       (SELECT count(*) FROM jsonb_array_elements(rules) n
         WHERE n->'attrs'->>'name' = 'ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION') AS education_grants,
       (SELECT count(*) FROM jsonb_array_elements(rules) n
         WHERE n->'attrs'->>'name' = 'ID_INTERNAL_RACIAL_TRAIT_ARCANA_BONUS')      AS arcana_grants,
       (SELECT count(*) FROM jsonb_array_elements(rules) n
         WHERE n->'attrs'->>'name' = 'ID_INTERNAL_RACIAL_TRAIT_HISTORY_BONUS')     AS history_grants,
       (SELECT count(*) FROM jsonb_array_elements(rules) n
         WHERE n->'attrs'->>'name' = 'ID_DRU_RACIAL_TRAIT_002')                    AS subrace_select
FROM raw_elements
WHERE internal_id = 'ID_INTERNAL_GRANTS_ELADRIN';

-- Verification 2: nothing was deleted. The three internal trait rows are still there for old saves, and the
-- printed traits the subraces deliver are still there too. Expect 6 rows.
SELECT internal_id, name, element_type
FROM raw_elements
WHERE internal_id IN (
  'ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION',
  'ID_INTERNAL_RACIAL_TRAIT_ARCANA_BONUS',
  'ID_INTERNAL_RACIAL_TRAIT_HISTORY_BONUS',
  'ID_FMP_RACIAL_TRAIT_17',
  'ID_DRU_RACIAL_TRAIT_003',
  'ID_DRU_SUBRACE_02'
)
ORDER BY internal_id;

-- Verification 3: every path still reaches the package. Expect Standard to grant arcana+history+education,
-- and Eladrin Skill Bonuses to grant arcana+history — i.e. no row here comes back empty.
SELECT internal_id, name,
       rules::text LIKE '%ID_INTERNAL_RACIAL_TRAIT_ARCANA_BONUS%'  AS grants_arcana,
       rules::text LIKE '%ID_INTERNAL_RACIAL_TRAIT_HISTORY_BONUS%' AS grants_history,
       rules::text LIKE '%ID_FMP_RACIAL_TRAIT_17%'                 AS speaks_for_education
FROM raw_elements
WHERE internal_id IN ('ID_DRU_SUBRACE_02', 'ID_DRU_RACIAL_TRAIT_003',
                      'ID_TIV_SUBRACE_DRAGON_405_1', 'ID_FMP_SUBRACE_56', 'ID_FMP_SUBRACE_57')
ORDER BY internal_id;

COMMIT;
