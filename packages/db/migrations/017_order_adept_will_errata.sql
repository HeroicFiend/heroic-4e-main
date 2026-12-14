-- ============================================================
-- Migration 017: Order Adept L10 Feature — errata + duplicate corrections
--
-- !! RUN AGAINST PRODUCTION ONLY (Cloud SQL proxy) !!
-- Idempotent single-entry UPDATEs (raw_elements rules + entries display
-- text). Does NOT touch curation_patches. Each guard makes re-running a no-op.
--
-- !! DO NOT sync local DB to production or vice versa !!
--
-- Target: internal_id = 'ID_FMP_CLASS_FEATURE_3874' (Level 10 Order Adept Feature,
--         from the Order Adept theme ID_FMP_THEME_851, Dragon Magazine 399).
-- Verified against production (2026-07-22): Will "+2", Arcana Misc "+4" x2.
--
-- ── Sources (all agree) ──────────────────────────────────────
--   • WotC erratum: Dragon 399 p.10 / Compiled Updates.
--   • The entry's OWN short description: "+2 power bonus to Arcana … and a
--     +1 power bonus to Will."
--   • IWS dataset (mbutler/iws.mx-dnd, theme851): L10 text reads
--     "You gain a +1 power bonus to Will" and "Your power bonus to Arcana
--     checks from this theme increases to +4" (with the L5 feature granting +2).
--
-- ── Fix 1: Will +2 → +1 ──────────────────────────────────────
-- Migration 011 (patch #3) changed Will from +1 to +2 on the mistaken belief
-- that +2 was correct; the CB-imported value before 011 was +1 (errata-correct).
-- This reverts that. Parity note: CB StatBlock ground truth is +1, so this
-- restores agreement with the Character Builder (011 had diverged from it).
UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN elem->>'tag' = 'statadd'
           AND elem->'attrs'->>'name' = 'Will Defense'
           AND elem->'attrs'->>'value' = '+2'
      THEN jsonb_set(elem, '{attrs,value}', '"+1"')
      ELSE elem
    END
  )
  FROM jsonb_array_elements(rules) AS elem
)
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_3874'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) AS r
    WHERE r->>'tag' = 'statadd'
      AND r->'attrs'->>'name' = 'Will Defense'
      AND r->'attrs'->>'value' = '+2'
  );

-- ── Fix 2: Arcana Misc +4 x2  →  a single +2 ─────────────────
-- The L10 node carries TWO identical "Arcana Misc +4" statadds. Per IWS, the
-- L5 feature grants +2 and at L10 the theme's power bonus "increases to +4"
-- (a TOTAL, not an addition). CB's engine gets +4 from this data because it
-- applies 4e type stacking (power bonuses take the highest: max(2,4,4)=4);
-- OUR engine raw-sums "<Skill> Misc" stats, so the same data yields +10.
-- Encoding the L10 contribution as a single +2 makes the raw sum correct at
-- every level: +2 at L5-9 (L5 node alone), +4 at L10+ (L5 +2 plus L10 +2),
-- matching IWS/CB output exactly. Guarded on the presence of a +4 node so a
-- re-run is a no-op (after the fix there are no +4 nodes to match).
UPDATE raw_elements
SET rules = (
    SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
    FROM jsonb_array_elements(rules) AS elem
    WHERE NOT (
      elem->>'tag' = 'statadd'
      AND elem->'attrs'->>'name' = 'Arcana Misc'
      AND elem->'attrs'->>'value' = '+4'
    )
  ) || '[{"tag":"statadd","attrs":{"name":"Arcana Misc","type":"power","value":"+2"}}]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_3874'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) AS r
    WHERE r->>'tag' = 'statadd'
      AND r->'attrs'->>'name' = 'Arcana Misc'
      AND r->'attrs'->>'value' = '+4'
  );

-- ── Fix 3: entries.rules_text display sync ───────────────────
-- The entry-detail page shows entries.rules_text, which has been stale since
-- before migration 011 ("+4 Arcana Misc; +4 Arcana Misc; +1 Will Defense").
-- Bring it in line with the corrected rule nodes. Guarded on the exact stale
-- string so a re-run (or an already-corrected row) is a no-op.
UPDATE entries
SET rules_text = '+2 Arcana Misc; +1 Will Defense'
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_3874'
  AND rules_text = '+4 Arcana Misc; +4 Arcana Misc; +1 Will Defense';
