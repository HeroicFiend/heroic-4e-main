-- 026: companion attack sub-powers (tracker eD3CTDo4 follow-up)
--
-- Powers like Shrieking Wind Spirits delegate an attack to a SEPARATE power
-- entry ("Shrieking Wind Attack") with no formal link in the CB data — the
-- only tie is the child's Requirement text: "The power <Parent> must be
-- active in order to use this power." This links each child to its parent
-- as relationship 'companion_power' so the sheet can grant the child card
-- whenever the parent is taken. 168 pairs at authoring time; sample review
-- showed a clean "<Parent> Attack" / "<Parent> Secondary Power" family.
--
-- Idempotent: only missing links insert.

WITH kids AS (
  SELECT id AS child_id,
         LOWER(TRIM(SUBSTRING(fields->>'Requirement' FROM 'The power (.*?) must be active'))) AS parent_name
  FROM entries
  WHERE category = 'power'
    AND fields->>'Requirement' ~* 'The power .* must be active'
), pairs AS (
  SELECT p.id AS parent_id, k.child_id
  FROM kids k
  JOIN entries p ON p.category = 'power' AND LOWER(p.name) = k.parent_name
  WHERE p.id <> k.child_id
)
INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship, metadata)
SELECT parent_id, child_id, 'companion_power', '{}'::jsonb
FROM pairs
WHERE NOT EXISTS (
  SELECT 1 FROM entry_relationships r
  WHERE r.from_entry_id = pairs.parent_id
    AND r.to_entry_id = pairs.child_id
    AND r.relationship = 'companion_power'
);
