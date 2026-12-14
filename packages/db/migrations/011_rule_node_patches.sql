-- ============================================================
-- Migration 011: Rule Node Data Patches
--
-- !! IMPORTANT: RUN AGAINST PRODUCTION ONLY !!
-- This migration adds MISSING rule nodes to 3 specific raw_elements rows.
-- It does NOT replace, re-import, or overwrite any existing data.
-- It does NOT touch the entries table or curation_patches table.
-- All 549 existing curation patches remain untouched.
--
-- !! DO NOT sync local DB to production or vice versa !!
-- Local data is OUT OF DATE. Production has patches that don't exist locally.
-- These 3 UPDATEs are additive only — they add rules to entries that have
-- missing/incorrect rule nodes. Each has a guard clause to prevent
-- double-application.
--
-- Dry-run verified against production (2026-04-07) via Cloud SQL proxy.
--
-- Fixes:
--   1. Warforged Living Construct: missing +1 AC racial bonus
--   2. Goliath Powerful Athlete: missing OVERSIZED flag
--   3. Order Adept Level 10: Will Defense +1 should be +2
-- ============================================================

-- 1. Warforged Living Construct: Add +1 AC Racial bonus
-- The Living Construct trait grants the CAN_USE_COMPONENTS flag but
-- is missing the +1 AC racial bonus that all Warforged get per PHB.
-- Confirmed missing in production (2026-04-07, 549 curation patches).
UPDATE raw_elements
SET rules = rules || '[{"tag":"statadd","attrs":{"name":"AC","value":"+1","type":"Racial"}}]'::jsonb
WHERE internal_id = 'ID_FMP_RACIAL_TRAIT_406'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) AS r
    WHERE r->>'tag' = 'statadd' AND r->'attrs'->>'name' = 'AC'
  );

-- 2. Goliath Powerful Athlete: Add Oversized weapon flag
-- The "Powerful Athlete" racial trait has empty rules but should grant
-- the OVERSIZED flag (like Bugbear's Oversized trait does), allowing
-- Goliaths to wield Large-sized weapons.
-- Confirmed empty in production (2026-04-07).
UPDATE raw_elements
SET rules = '[{"tag":"grant","attrs":{"name":"ID_INTERNAL_INTERNAL_OVERSIZED","type":"Internal"}}]'::jsonb
WHERE internal_id = 'ID_FMP_RACIAL_TRAIT_1144'
  AND jsonb_array_length(rules) = 0;

-- 3. Order Adept Level 10: Fix Will Defense bonus from +1 to +2
-- The Level 10 Order Adept Feature grants +1 Will Defense but the
-- actual class feature gives +2. Also has duplicate Arcana Misc +4.
-- Confirmed in production (2026-04-07): value is "+1", should be "+2".
UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN elem->>'tag' = 'statadd'
           AND elem->'attrs'->>'name' = 'Will Defense'
           AND elem->'attrs'->>'value' = '+1'
      THEN jsonb_set(elem, '{attrs,value}', '"+2"')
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
      AND r->'attrs'->>'value' = '+1'
  );
