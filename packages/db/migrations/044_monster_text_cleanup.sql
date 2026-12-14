-- 044: Monster description text cleanup (persona audit, 2026-08-08).
--
-- The monster corpus (source_system='sheepy_export') carries template
-- artifacts where the upstream dataset had EMPTY fields:
--   "+6 vs or (whichever is lower); ."   — both defense slots empty + empty hit
--   "+13 vs or Armor Class (whichever…"  — first defense slot empty
--   "+12 vs ; 4d8+5 damage"              — single defense slot empty
-- The dropped defenses VARY on intact rows (Reflex or Reflex / AC or
-- Reflex / Fortitude and Reflex) so they CANNOT be inferred — we render an
-- explicit "—" placeholder instead of inventing rules text, and strip the
-- empty-slot punctuation ("; .") plus two pure-typography artifacts
-- (" , " → ", ", "damage.." → "damage.").
--
-- All statements are guarded LIKE + REPLACE — idempotent, monster-only.
-- Census at authoring time: vs-or 44, vs-; 106, "; ." 42, " , " 1531.
-- ORDER MATTERS: defense placeholders go in before the "; ." sweep.

-- 1. Empty first-or-both defense slots: " vs or " → " vs — or "
UPDATE entries
SET description = REPLACE(description, ' vs or ', ' vs — or ')
WHERE category = 'monster' AND description LIKE '% vs or %';

-- 2. Empty single defense slot: " vs ; " → " vs —; "
UPDATE entries
SET description = REPLACE(description, ' vs ; ', ' vs —; ')
WHERE category = 'monster' AND description LIKE '% vs ; %';

-- 3. Empty hit-text slot: "; ." → "."
UPDATE entries
SET description = REPLACE(description, '; .', '.')
WHERE category = 'monster' AND description LIKE '%; .%';

-- 4. Typography: " , " → ", " (type lines like "humanoid , goblin")
UPDATE entries
SET description = REPLACE(description, ' , ', ', ')
WHERE category = 'monster' AND description LIKE '% , %';

-- 5. Typography: doubled period after damage clauses
UPDATE entries
SET description = REPLACE(description, 'damage..', 'damage.')
WHERE category = 'monster' AND description LIKE '%damage..%';

-- 6. Both-slots-empty rows: after (1) they read "vs — or (whichever" —
--    the SECOND slot needs its placeholder too.
UPDATE entries
SET description = REPLACE(description, '— or (whichever', '— or — (whichever')
WHERE category = 'monster' AND description LIKE '%— or (whichever%';

-- 7. End-of-text single-defense stragglers: " vs ;" not followed by a
--    space (missed by 2's trailing-space guard).
UPDATE entries
SET description = REPLACE(description, ' vs ;', ' vs —;')
WHERE category = 'monster' AND description LIKE '% vs ;%';
