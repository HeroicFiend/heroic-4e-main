-- 078: three Dragon 405 swordmage powers get their missing Attack line, and the Widow of Arach-Tinilith's
-- 10th-level feature gets the rule its text describes (2026-09-29: EhdGJvwDqDpXw8YhTRK5 and
-- yAwGah00g7sIwD0snq9g).
--
-- 1. ATTACK LINES. The hand-typed Dragon 405 rows (ID_TIV_POWER_DRAGON_405_*) print a Hit with no Attack, so the
--    card read "automatic (no attack roll)" and the table never rolled. A scan of every power with a Hit and no
--    "...Attack" field (local import, 2026-09-29) found 11 rows; the sorcerer dailies carry "Attack (Will)"-style
--    keys and the rest are utilities or conjurations, which leaves four Dragon 405 attacks:
--      Fettering Aegis (L7)                 "Intelligence vs. Reflex" — the reporter's page of Dragon 405
--      Master Dimensional Cleave (L13)      "Intelligence vs. AC"  — Dimensional Cleave (L1, same article,
--      Grandmaster Dimensional Cleave (L23) "Intelligence vs. AC"    same trigger and target) prints this line
--      Isolating Aegis (L9)                 NOT CHANGED — no source for its defense yet.
--    Both tables carry the field: entries.fields (the card, the compendium) and raw_elements.specifics (the
--    import's own copy). Guarded by `NOT fields ? 'Attack'`, so a later hand fix wins and a re-run is a no-op.
--
-- 2. WIDOW OF ARACH-TINILITH, LEVEL 10 (Dragon 413): "You can choose to deal poison damage with your divine
--    attack powers instead of their normal damage type." The row had no rules. It now carries one divine-scoped
--    damage rule with the same condition Power of Poison already uses ("if you change the damage type to
--    poison"), so the sheet offers ONE switch for both: flipping it retypes the divine attack cards to poison
--    (damage word and keyword) and folds Power of Poison's +2/+3/+4 into its associated powers. The value is
--    +0 on purpose — the feature changes the type, not the amount; poison-keyed riders (Venom Master and the
--    like) then apply through the keyword. Guarded by the empty-rules check.
--
-- 3. MARJAM'S DREAM (5) (Adventurer's Vault 2, GecrteCqCy5ZrWZ6pyZH): "The area affected by your
--    Swordmage Aegis class feature increases to a close burst 3." The benefit row had no rules. The Swordmage Aegis
--    feature (ID_FMP_CLASS_FEATURE_518) grants one of three powers, all printed "Close burst 2": Aegis of Assault,
--    Aegis of Ensnarement, Aegis of Shielding. One ':size' rule per power name (the Resounding Thunder idiom the
--    sheet already folds into a card's burst) takes each to burst 3. Aegis of Lost Souls is a utility power, not
--    the class feature, and stays out. Guarded by the empty-rules check.

BEGIN;

UPDATE entries
SET fields = fields || '{"Attack":"Intelligence vs. Reflex"}'::jsonb
WHERE internal_id = 'ID_TIV_POWER_DRAGON_405_02-4' AND NOT fields ? 'Attack';

UPDATE entries
SET fields = fields || '{"Attack":"Intelligence vs. AC"}'::jsonb
WHERE internal_id IN ('ID_TIV_POWER_DRAGON_405_02-6', 'ID_TIV_POWER_DRAGON_405_02-7') AND NOT fields ? 'Attack';

UPDATE raw_elements
SET specifics = specifics || '{"Attack":"Intelligence vs. Reflex"}'::jsonb
WHERE internal_id = 'ID_TIV_POWER_DRAGON_405_02-4' AND specifics IS NOT NULL AND NOT specifics ? 'Attack';

UPDATE raw_elements
SET specifics = specifics || '{"Attack":"Intelligence vs. AC"}'::jsonb
WHERE internal_id IN ('ID_TIV_POWER_DRAGON_405_02-6', 'ID_TIV_POWER_DRAGON_405_02-7')
  AND specifics IS NOT NULL AND NOT specifics ? 'Attack';

UPDATE raw_elements
SET rules = '[{"tag":"statadd","attrs":{"name":"divine:damage","value":"+0","condition":"if you change the damage type to poison"}}]'::jsonb
WHERE internal_id = 'ID_TIV_CLASS_FEATURE_DRAGON_413-2-3'
  AND (rules IS NULL OR rules = '[]'::jsonb);

UPDATE raw_elements
SET rules = '[
  {"tag":"statadd","attrs":{"name":"Aegis of Assault,close:size","value":"+1"}},
  {"tag":"statadd","attrs":{"name":"Aegis of Ensnarement,close:size","value":"+1"}},
  {"tag":"statadd","attrs":{"name":"Aegis of Shielding,close:size","value":"+1"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_ITEM_SET_BENEFIT_15'
  AND (rules IS NULL OR rules = '[]'::jsonb);

COMMIT;
