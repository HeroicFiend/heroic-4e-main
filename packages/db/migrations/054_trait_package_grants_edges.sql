-- 054: backfill missing 'grants' display edges from _PARSED_CLASS_FEATURE.
--
-- Tracker MGJlx0GPdMyM5BdXD9k0: Hexblade pacts showed
-- "You gain the following benefits:" followed by nothing on Class Select.
-- Root cause: the EntryDetailDrawer renders granted features from
-- entry_relationships, but 33 late-authored entries (hexblade/binder/
-- gloom/elemental pact packages, cleric domains, blackguard vices,
-- cavalier virtues, sorcerer bloodlines, druid seasons + hybrids, druid
-- of the wastes) never had their display edges backfilled — their grant
-- lists live only in raw_elements' _PARSED_CLASS_FEATURE. The engine
-- reads raw elements so actual grants worked; only the preview starved.
--
-- Idempotent: unique (from,to,relationship) + ON CONFLICT DO NOTHING.
-- Expected: ~320 rows across 33 source entries (dry-run 2026-08-21).
-- No fields/description touched -> no search_text refresh needed.

INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship)
SELECT DISTINCT p.from_id, t.id, 'grants'
FROM (
  SELECT e.id AS from_id,
         trim(unnest(string_to_array(
           substring(re.raw_xml FROM '<specific name="_PARSED_CLASS_FEATURE">([^<]*)</specific>'),
           ','))) AS target_internal
  FROM entries e
  JOIN raw_elements re ON re.internal_id = e.internal_id
  WHERE re.raw_xml LIKE '%_PARSED_CLASS_FEATURE%'
) p
JOIN entries t ON t.internal_id = p.target_internal
WHERE p.target_internal <> ''
ON CONFLICT (from_entry_id, to_entry_id, relationship) DO NOTHING;
