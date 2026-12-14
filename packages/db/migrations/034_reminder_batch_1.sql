-- 034: reminder-channel authoring, batch 1 (quality-sweep W4).
--
-- Five rules-less feats whose printed benefit was invisible everywhere
-- (sweep A found 310 such feats; this is the first hand-reviewed batch,
-- each cross-checked verbatim against IWS — no errata divergence found):
--
--   Brutal Teamwork (MP 133):  +2 damage while adjacent to >=1 ally
--     -> conditional :damage statadd (conditional fold + card reminder).
--   Anger Unleashed (PHB2 184): first time bloodied -> +2 attack until EoNT
--     -> :attack reminder on attack cards.
--   Arcane Reserves (AP 12):   arcane encounters expended -> +2 damage on
--     arcane at-wills -> arcane,at-will:damage reminder.
--   Arcane Spellfury (PHB2 184): hit with sorcerer at-will -> +1 attack vs
--     that enemy until EoNT -> sorcerer-scoped at-will :attack reminder.
--   Arcane Malice (Dr 385):    arcane daily hit -> +2 damage vs one target
--     -> arcane,daily:damage reminder.
--
-- Reviewed-and-deferred (no card surface for defense reminders yet):
-- Bloody Tenacity, Armor of Vengeance, Adamantine Mind.
--
-- Idempotent: each update skips rows already carrying rules content.

BEGIN;

UPDATE raw_elements SET rules = '[
  {"tag":"statadd","attrs":{"name":"Damage","type":"Feat","value":"+2","condition":"while adjacent to at least one ally (Brutal Teamwork)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_762' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":":attack","value":"The first time you are bloodied in an encounter: +2 to attack rolls until the end of your next turn (Anger Unleashed)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_997' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"arcane,at-will:damage","value":"While all your arcane encounter attack powers are expended: +2 to damage rolls with arcane at-wills (Arcane Reserves)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1116' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"ID_FMP_CLASS_128,at-will:attack","value":"After you hit with a sorcerer at-will attack power: +1 to attack rolls against that enemy until the end of your next turn (Arcane Spellfury)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_998' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"arcane,daily:damage","value":"On a hit: +2 to damage rolls against one creature you hit until the end of the encounter (Arcane Malice)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_2838' AND (rules = '[]'::jsonb OR rules IS NULL);

COMMIT;
