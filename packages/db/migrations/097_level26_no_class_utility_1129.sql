-- 097: level 26 gives no class utility power (tracker VPenHlNKkmFtngAffidd, 2026-11-29).
--
-- "Characters should not gain a choice of utility power at level 26. They gain one from the Epic Destiny."
-- The PHB character advancement table (p.29): class utility powers at 2nd, 6th, 10th, 16th and 22nd level; the paragon
-- path's utility power at 12th; the epic destiny's utility power at 26th. The Character Builder's own Level 26 element
-- (ID_INTERNAL_LEVEL_26) carried only its feat select, which was right. scripts/repair-level26-utility.sql (pass69,
-- 2026-09-11) misread the table and added a `select type="Power" Category="$$CLASS,utility,26"` to it, so every level
-- 26+ character has been offered a sixth class utility slot on top of the destiny's power. This takes it out again and
-- leaves the row as the Character Builder shipped it (the six rules before the pass69 patch). A pick already saved in that slot shows as an extra power in the builder (nothing saved is changed).
--
-- After applying: re-export the static data (scripts/export-static-data.js): the client reads Level elements from
-- packages/client/public/data/scaffolding.*.json.
--
-- Idempotent: the WHERE clause only matches a row that still holds the select; a re-run changes 0 rows.
-- Expected on prod: 1; on a re-run 0.
BEGIN;

UPDATE raw_elements
SET rules = (
  SELECT COALESCE(jsonb_agg(r ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(r, ord)
  WHERE NOT (r->>'tag' = 'select' AND r->'attrs'->>'type' = 'Power' AND r->'attrs'->>'Category' = '$$CLASS,utility,26')
)
WHERE internal_id = 'ID_INTERNAL_LEVEL_26'
  AND rules @> '[{"tag":"select","attrs":{"type":"Power","Category":"$$CLASS,utility,26"}}]'::jsonb;

COMMIT;
