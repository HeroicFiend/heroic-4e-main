-- ============================================================
-- Migration 016: Hybrid Ardent "Mantle Power" grants its power
--
-- Report from the D&D 4e community (2026-07-16): a hybrid
-- ardent who takes Hybrid Talent and selects "Mantle Power" never
-- receives the power matching their chosen mantle. This is a data
-- defect inherited from the original Character Builder dataset
-- (CBLoader exhibits it too):
--
--   * "Mantle Power" (ID_FMP_CLASS_FEATURE_2345) has EMPTY rules —
--     it is a bare name marker.
--   * The mantle powers are granted by the FULL-class mantle
--     entries (Mantle of Clarity/Elation/Impulsiveness) behind
--     requires="Ardent Mantle|Mantle Power" — but hybrids take the
--     (Hybrid) mantle entries, which carry no such grant, so the
--     marker can never fire anything.
--
-- Survey of all 31 hybrid classes (2026-07-16) confirmed the Ardent
-- is the ONLY class with this broken conditional pattern; the other
-- nine empty Hybrid Talent options are prose-only features that are
-- correct as-is.
--
-- Fix: put the conditional grants ON "Mantle Power" itself, keyed to
-- whichever mantle the character chose. The hybrid mantle options
-- grant CountsAsFeature names ("Mantle of Clarity" etc.), so the
-- requires check matches, and evaluation order is safe because the
-- mantle choice always evaluates before the Hybrid Talent choice.
-- Verified against the live interpreter before writing this file.
--
--   Mantle of Clarity       -> ID_FMP_POWER_10272 (Ardent Alacrity)
--   Mantle of Elation       -> ID_FMP_POWER_11060
--   Mantle of Impulsiveness -> ID_FMP_POWER_12931
--
-- Guarded: applies only while the entry's rules are still empty,
-- so re-application is a no-op.
-- ============================================================

UPDATE raw_elements
SET rules = '[
  {"tag": "grant", "attrs": {"name": "ID_FMP_POWER_10272", "type": "Power", "requires": "Mantle of Clarity"}},
  {"tag": "grant", "attrs": {"name": "ID_FMP_POWER_11060", "type": "Power", "requires": "Mantle of Elation"}},
  {"tag": "grant", "attrs": {"name": "ID_FMP_POWER_12931", "type": "Power", "requires": "Mantle of Impulsiveness"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_2345'
  AND (rules IS NULL OR rules = '[]'::jsonb);
