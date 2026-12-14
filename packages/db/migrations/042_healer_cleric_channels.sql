-- 042: the healer-cleric channels (a user's epic cleric, 2026-08-04).
--
-- Three rules-less entities whose effects belong in the healing channel
-- (collectHealingBonuses). All texts verified against CB narrative + IWS:
--
-- * Healer's Lore (cleric class feature): "When you let a creature spend a
--   healing surge to regain hit points with one of your cleric powers that
--   has the healing keyword, add your Wisdom modifier to the hit points the
--   recipient regains." → cleric-scoped healing bucket, Wis-mod value,
--   surge-scoped condition (folds on verified surge-spending powers).
-- * Healer's Implement (feat): same trigger, adds the holy symbol's
--   enhancement bonus → reads the new 'Holy Symbol Enhancement' stat.
-- * Symbol of the Holy Nimbus +1..+6: healing word rider — you and each
--   ally within 5 squares gain temp hp = Cha mod + enhancement. Reminder
--   textstring scoped to the healing word power.
--
-- Idempotent via the empty-rules guard.

BEGIN;

-- Healer's Lore
UPDATE raw_elements SET rules = '[
  {"tag":"statadd","attrs":{"name":"ID_FMP_CLASS_2:healing","value":"+Wisdom modifier","condition":"when the target spends a healing surge (Healer''s Lore)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_395' AND (rules = '[]'::jsonb OR rules IS NULL);

-- Healer's Implement
UPDATE raw_elements SET rules = '[
  {"tag":"statadd","attrs":{"name":"ID_FMP_CLASS_2:healing","value":"+Holy Symbol Enhancement","condition":"when the target spends a healing surge (Healer''s Implement)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1531' AND (rules = '[]'::jsonb OR rules IS NULL);

-- Symbol of the Holy Nimbus +1..+6 (temp-hp rider on healing word)
UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"healing word:healing","value":"During combat, you and each ally within 5 squares also gain temporary hit points equal to your Charisma modifier + 1 (Symbol of the Holy Nimbus)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_6358' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"healing word:healing","value":"During combat, you and each ally within 5 squares also gain temporary hit points equal to your Charisma modifier + 2 (Symbol of the Holy Nimbus)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_6359' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"healing word:healing","value":"During combat, you and each ally within 5 squares also gain temporary hit points equal to your Charisma modifier + 3 (Symbol of the Holy Nimbus)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_6360' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"healing word:healing","value":"During combat, you and each ally within 5 squares also gain temporary hit points equal to your Charisma modifier + 4 (Symbol of the Holy Nimbus)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_6361' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"healing word:healing","value":"During combat, you and each ally within 5 squares also gain temporary hit points equal to your Charisma modifier + 5 (Symbol of the Holy Nimbus)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_6362' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"healing word:healing","value":"During combat, you and each ally within 5 squares also gain temporary hit points equal to your Charisma modifier + 6 (Symbol of the Holy Nimbus)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_6363' AND (rules = '[]'::jsonb OR rules IS NULL);

COMMIT;
