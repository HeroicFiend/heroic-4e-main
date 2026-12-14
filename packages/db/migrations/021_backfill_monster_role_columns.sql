-- 021: Backfill monster combat_role / group_role columns from fields JSONB.
--
-- The prod entries table predates the role-column population in the
-- importer: every monster's combat_role and group_role are NULL even
-- though fields->>'CombatRole' / fields->>'GroupRole' carry the values
-- (local re-imports have them; prod never did). The compendium's role
-- facets and filters read the indexed columns, so on prod they matched
-- nothing — "Artillery, level 5-8" returned 0 of 5,326.
--
-- Idempotent: only touches rows where the column is NULL and the field
-- value is a non-empty string.

UPDATE entries
SET combat_role = fields->>'CombatRole'
WHERE category = 'monster'
  AND combat_role IS NULL
  AND COALESCE(fields->>'CombatRole', '') <> '';

UPDATE entries
SET group_role = fields->>'GroupRole'
WHERE category = 'monster'
  AND group_role IS NULL
  AND COALESCE(fields->>'GroupRole', '') <> '';
