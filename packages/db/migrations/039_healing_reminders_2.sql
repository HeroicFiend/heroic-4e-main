-- 039: healing-channel batch 2 (census follow-up to 038, the maintainer's "check
-- all other systems for healer things"). Rules-less features/feats whose
-- benefit rides a specific healing power — textstring reminders on that
-- power's card via the ':healing' bucket (power-name and bard-class
-- scoped tokens). Texts verbatim from CB descriptions.
-- Reviewed-and-skipped (no card surface): Lyric of Rejuvenation +
-- Song of Rest (short-rest time), Strongheart Tattoo / Pleasant Recovery
-- (self surge-spending, sheet-level), Belt of Sacrifice / Spirit of
-- Hestavar (ally-scoped auras), Friend's Gift (companion HP).
-- Idempotent via the empty-rules guard.

BEGIN;

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"Healing Word:healing","value":"Once per encounter, a critical hit grants an additional use of healing word this encounter (Gambler''s Word)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1968' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"ID_FMP_CLASS_104:healing","value":"Healing an ally: +1d6 hit points regained for each enemy adjacent to that ally (Heal the Besieged)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_1360' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"Inspiring Word:healing","value":"You can forgo the extra healing dice to grant the target a saving throw instead (Saving Inspiration)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_814' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"Inspiring Word:healing","value":"You can choose two targets instead of one; each spends a surge but gains no extra healing dice (Twiceborn Recovery)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_994' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"Healing Word:healing","value":"Roll d8s instead of d6s for the additional hit points restored (Word of Life)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_1704' AND (rules = '[]'::jsonb OR rules IS NULL);

COMMIT;
