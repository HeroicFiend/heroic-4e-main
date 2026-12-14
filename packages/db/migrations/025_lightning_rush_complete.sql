-- 025: Lightning Rush — complete text per the printed book (PH3 p.49).
-- The community CB fix (022's source) was itself HALF-wrong: the book has
-- BOTH base Effect lines (pre-attack movement AND the no-standard-action
-- drawback), and Augment 2 genuinely lifts the drawback ("You get your
-- normal standard action") — cross-checked against the web compendium
-- text via IWS. Base sentences join newline-separated in the one Effect
-- field; the base entry's fold block is the Augment 2 tier (Augment=2),
-- so its ' Effect' override is correctly labeled "(Augment 2)".
UPDATE entries SET fields = jsonb_set(fields, '{Effect}',
  to_jsonb(E'Before the attack, you move your speed to a square adjacent to the triggering enemy.\nYou don''t get your normal standard action on your next turn.'::text))
WHERE category = 'power' AND name IN ('Lightning Rush', 'Lightning Rush (Augment 0)', 'Lightning Rush (Augment 1)')
  AND fields->>'Effect' NOT LIKE '%standard action%';

UPDATE entries SET fields = jsonb_set(fields, '{Effect}',
  to_jsonb(E'Before the attack, you move your speed to a square adjacent to the triggering enemy.\nYou get your normal standard action on your next turn.'::text))
WHERE category = 'power' AND name = 'Lightning Rush (Augment 2)'
  AND fields->>'Effect' NOT LIKE '%standard action%';

UPDATE entries SET fields = jsonb_set(fields, '{" Effect"}',
  to_jsonb('You get your normal standard action on your next turn.'::text))
WHERE category = 'power' AND name = 'Lightning Rush'
  AND fields->>' Effect' IS NULL;
