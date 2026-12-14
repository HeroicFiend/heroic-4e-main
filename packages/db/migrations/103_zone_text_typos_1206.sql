-- 103: printed typos in two zone powers' Effect lines that keep the zone reader from reading them (0.8.365, lane Z —
-- "zones the table does not read"). Read off prod (heroic4e.com/api/entries/<id>) on 2026-12-06 before writing.
--
--  1. Shackled Warding (ID_FMP_POWER_3385, Swordmage Utility 22): "Enemies wtihin the zone cannot teleport" and
--     "slowed untl the end of their turn" -> "within" / "until". With the words fixed the table reads the zone (enemies in
--     it cannot teleport; an enemy that begins its turn in it is slowed until the end of that turn); the one sentence it
--     cannot apply ("Enemies outside the zone cannot teleport into it") is said by hand with its reason.
--  2. Tree of Creation (ID_FMP_POWER_7496, Cleric Attack 15): "a zone that lasts until then end of your next turn" ->
--     "until the end of your next turn" (the zone's clock).
--
-- Idempotent: every statement is guarded on the old text, so a re-run touches 0 rows. entries table only (the printed
-- fields live on entries.fields; raw_elements is not touched). Expected on prod: 1 / 1; on a re-run 0 / 0.
-- Static data: if the release exports static entry data, re-export after applying (scripts/export-static-data.js --check).

BEGIN;

-- 1. Shackled Warding.
UPDATE entries
SET fields = jsonb_set(fields, '{Effect}', to_jsonb(
  'The burst creates a zone that lasts as long as the stance persists. Enemies within the zone cannot teleport. Enemies outside the zone cannot teleport into it. Enemies who begin their turn within the zone are slowed until the end of their turn.'::text))
WHERE internal_id = 'ID_FMP_POWER_3385'
  AND fields->>'Effect' = 'The burst creates a zone that lasts as long as the stance persists. Enemies wtihin the zone cannot teleport. Enemies outside the zone cannot teleport into it. Enemies who begin their turn within the zone are slowed untl the end of their turn.';

-- 2. Tree of Creation.
UPDATE entries
SET fields = jsonb_set(fields, '{Effect}', to_jsonb(replace(fields->>'Effect', 'lasts until then end of your next turn', 'lasts until the end of your next turn')))
WHERE internal_id = 'ID_FMP_POWER_7496'
  AND fields->>'Effect' LIKE '%lasts until then end of your next turn%';

COMMIT;
