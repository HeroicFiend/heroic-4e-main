-- 027: Normalize capitalized tier values to the canonical lowercase form.
--
-- 38 feats shipped from the CB import with capitalized tiers ("Paragon",
-- "Epic", "Heroic") while the other 3,674 use lowercase. The builder's
-- tier filter matched exactly, so all 38 were invisible to every character
-- (found via a user's Sorcerous Power report, Discord 2026-07-30).
-- v0.6.144 made the filter case-insensitive as the code-side fix; this
-- migration removes the anomaly at the source so exact-match consumers
-- (compendium tier facet, /api/filters tier lists) see one value per tier.
--
-- NOT YET APPLIED — awaiting the maintainer's approval per the DB-changes rule.
-- Apply with: node scripts/prod-apply-migration.mjs 027_normalize_feat_tiers.sql
-- After applying, the data-invariants case-variant warning goes quiet.

BEGIN;

UPDATE entries
SET tier = LOWER(tier)
WHERE tier IS NOT NULL
  AND tier <> LOWER(tier);

-- Expected: 38 rows (32 Paragon, 5 Epic, 1 Heroic), all category='feat'.

COMMIT;
