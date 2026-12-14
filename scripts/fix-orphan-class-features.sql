-- Fix orphaned class-features that lack a `belongs_to` relationship to their
-- parent class entry. Per Plan 07, ~5,100 class-features across all classes
-- are affected by this XML-import gap; this script tracks the per-bug fixes
-- as they accrue. Idempotent — safe to re-run.
--
-- Usage:
--   "$CLOUD_SQL_PROXY" "$CLOUD_SQL_INSTANCE" --port=5434 &     (the instance connection name in the site settings)
--   sleep 5
--   psql "postgresql://heroic4e_app:<kept in Secret Manager as DB_PASSWORD_SECRET>@127.0.0.1:5434/heroic4e" \
--     -f scripts/fix-orphan-class-features.sql
--
-- Each block is one (class-feature → class) `belongs_to` relationship.
-- Add new blocks as new orphan reports come in.

-- ── 0.3.021 (Bug #4a) — Swordmage Warding & Swordbond ────────────────────────
INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship)
SELECT cf.id, cls.id, 'belongs_to'
FROM entries cf
CROSS JOIN entries cls
WHERE cf.internal_id IN ('ID_FMP_CLASS_FEATURE_629', 'ID_FMP_CLASS_FEATURE_630')
  AND cls.internal_id = 'ID_FMP_CLASS_53'
  AND NOT EXISTS (
    SELECT 1 FROM entry_relationships r
    WHERE r.from_entry_id = cf.id
      AND r.to_entry_id = cls.id
      AND r.relationship = 'belongs_to'
  );
