-- 071: classes get a combat_role, so the compendium's class list can be filtered by role
-- (Discord 2026-09-12: "when searching for a class, have a filter of what the class type
-- is, like controller, striker, defender").
--
-- The source prints the role as the first word of the class's Role line ("Leader. You fill your
-- allies…"); 80 of the 84 class entries lead with one of the four roles, one ("Defender and Striker",
-- the hybrid-style dual entry) keeps both words, and three (Hybrid, Any Class, Order Adept
-- Pseudoclass) print no role and stay NULL. combat_role was NULL on every class row (it was a
-- monster column); nothing else reads it for classes, so this only feeds the facet.
--
-- Idempotent: only rows still NULL are written. Apply with prod-apply-migration.mjs.
UPDATE entries
SET combat_role = split_part(fields->>'Role', '.', 1)
WHERE category = 'class'
  AND combat_role IS NULL
  AND fields->>'Role' ~ '^(Controller|Defender|Leader|Striker)( and (Controller|Defender|Leader|Striker))?\.';
