-- 082: Battle Inspiration's printed text (0.8.340; u2vy6CKjCZk14IOmecAN).
--
-- The compendium row for the Warlord's Battle Inspiration (ID_FMP_CLASS_FEATURE_492) reads "… the ally gains a +1 power
-- bonus to attack rolls and a +1 and speed until the end of your next turn." — the book says "and a +1 bonus to speed".
-- The delve's grammar could not read "a +1 and speed" and the feature was noted whole. Idempotent.

BEGIN;

UPDATE entries
SET description = replace(description, 'and a +1 and speed', 'and a +1 bonus to speed')
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_492'
  AND description LIKE '%and a +1 and speed%';

COMMIT;
