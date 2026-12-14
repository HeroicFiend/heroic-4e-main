-- 031: real area-size math for Resounding Thunder + Enlarge Spell.
--
-- 028 gave both feats prose reminders because no size channel existed.
-- The engine now folds ":size" buckets into the card's range line
-- ("Area burst 1 within 10" → "Area burst 2 within 10"), so the prose
-- textstrings become first-class statadds (Winged Horde with
-- Enlarge Spell + Resounding Thunder should read burst 3, not 1).
--
-- Resounding Thunder (PHB2): "add 1 to the size of any blast or burst
-- that has the thunder keyword" — unconditional, auto-folds.
-- Enlarge Spell (AP): wizard at-will/encounter, OPTIONAL: -2 per damage
-- die for +1 size — carries a condition so it surfaces as "+1 more" on
-- the size note instead of folding silently.
--
-- Idempotent: skips rows already carrying a :size rule.

BEGIN;

UPDATE raw_elements
SET rules = '[
  {"tag":"statadd","attrs":{"name":"thunder,close:size","value":"+1"}},
  {"tag":"statadd","attrs":{"name":"thunder,area:size","value":"+1"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_319'
  AND NOT (rules::text LIKE '%:size%');

UPDATE raw_elements
SET rules = '[
  {"tag":"statadd","attrs":{"name":"ID_FMP_CLASS_9,at-will:size","value":"+1","condition":"take a -2 penalty to each die of damage rolled (Enlarge Spell)"}},
  {"tag":"statadd","attrs":{"name":"ID_FMP_CLASS_9,encounter:size","value":"+1","condition":"take a -2 penalty to each die of damage rolled (Enlarge Spell)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1134'
  AND NOT (rules::text LIKE '%:size%');

COMMIT;
