-- ============================================================
-- Migration 014: Community Data Adoptions (iws.mx-dnd)
--
-- Adopts two content fixes from the community-maintained
-- compendium repo github.com/mbutler/iws.mx-dnd (PR #4 and the
-- 2026-01-30 Salve of Slipperiness batch), verified missing in
-- our production data on 2026-07-12:
--
--   1. Traveler's Celerity power (ID_FMP_POWER_10397) is missing
--      its Target line. Per Dragon Magazine 382 p.71 the Channel
--      Divinity utility targets "You or one ally in burst".
--      (The feat ID_FMP_FEAT_2254 renders the power's fields, so
--      fixing the power fixes both displays.)
--
--   2. Salve of Slipperiness item (ID_FMP_MAGIC_ITEM_1391) lacks
--      its higher-level versions. Per Adventurer's Vault p.29 the
--      +14 Acrobatics bonus scales: L13 +16, L18 +19, L23 +21,
--      L28 +24.
--
-- NOT adopted (checked, not applicable to us):
--   - iws power/glossary/item ID remaps (12682->16704 etc.): our
--     rules XML consistently references the old IDs; remapping
--     would break internal references and gains us nothing.
--   - 9 new backgrounds (background283-291): already present.
--   - Immortal Prowess tier Paragon->Epic: already correct here.
--   - Sorcerer-King Pact augment->enhance: our rules text already
--     uses the corrected wording.
--
-- Each UPDATE has a guard clause so re-application is a no-op.
-- ============================================================

-- 1a. Traveler's Celerity power: add Target field (entries)
UPDATE entries
SET fields = jsonb_set(fields, '{Target}', '"You or one ally in burst"')
WHERE internal_id = 'ID_FMP_POWER_10397'
  AND NOT (fields ? 'Target');

-- 1b. Traveler's Celerity power: add Target specific (raw_elements)
UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Target}', '"You or one ally in burst"')
WHERE internal_id = 'ID_FMP_POWER_10397'
  AND NOT (specifics ? 'Target');

-- 2a. Salve of Slipperiness item: append level scaling (entries)
UPDATE entries
SET fields = jsonb_set(
  fields,
  '{Power}',
  to_jsonb((fields->>'Power') ||
    ' Level 13: +16 bonus. Level 18: +19 bonus. Level 23: +21 bonus. Level 28: +24 bonus.')
)
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_1391'
  AND fields->>'Power' LIKE '%+14 bonus%'
  AND fields->>'Power' NOT LIKE '%Level 13%';

-- 2b. Salve of Slipperiness item: same for raw_elements.specifics
UPDATE raw_elements
SET specifics = jsonb_set(
  specifics,
  '{Power}',
  to_jsonb((specifics->>'Power') ||
    ' Level 13: +16 bonus. Level 18: +19 bonus. Level 23: +21 bonus. Level 28: +24 bonus.')
)
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_1391'
  AND specifics->>'Power' LIKE '%+14 bonus%'
  AND specifics->>'Power' NOT LIKE '%Level 13%';

-- Verify:
-- SELECT fields->>'Target' FROM entries WHERE internal_id = 'ID_FMP_POWER_10397';
-- SELECT fields->>'Power' FROM entries WHERE internal_id = 'ID_FMP_MAGIC_ITEM_1391';
