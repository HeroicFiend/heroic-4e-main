-- 089: data patches the engine lanes of the everything release (0.8.348) asked for. Idempotent (every statement is
-- guarded; a re-run touches 0 rows). Read off prod on 2026-11-03 before writing.
--
-- 1. Ardent Action (ID_FMP_CLASS_FEATURE_1659, the Ardent Champion paragon path's action feature; D-RUNS lane,
--    a user's iVg9UzWNZlzKN0uEwGWS): the printed text carries a typo, "before or after the exxtra action", which
--    turned the save-or-shift CHOICE the sentence offers into a forced shift the engine walked for the player. The
--    compiler reads the corrected sentence as a choice offered to the seat.

BEGIN;

UPDATE entries
SET description = replace(description, 'the exxtra action', 'the extra action')
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_1659'
  AND description LIKE '%the exxtra action%';

-- (raw_elements carries no description column — the printed text lives on entries.)

COMMIT;
