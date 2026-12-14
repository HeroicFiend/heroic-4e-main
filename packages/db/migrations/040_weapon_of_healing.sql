-- 040: Weapon of Healing +2..+6 — rules were empty, so its healing bonus
-- never reached healing power cards (Discord 2026-08-03).
--
-- Property (AV2): "When you use a power that restores hit points to an
-- ally, add an item bonus equal to this weapon's enhancement bonus to the
-- amount restored."
--
-- Shape mirrors Healer's Brooch exactly (plain untyped `Healing` statadd,
-- CB's own idiom for universal healing-power bonuses). Known simplification,
-- same as the brooch: the "to an ally" clause isn't modeled, and untyped
-- statadds sum rather than take-highest-item-bonus — the fold line names
-- its sources so a table can adjudicate overlap.

BEGIN;

UPDATE raw_elements SET rules = '[{"tag":"statadd","attrs":{"name":"Healing","value":"+2"}}]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_2180' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[{"tag":"statadd","attrs":{"name":"Healing","value":"+3"}}]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_2181' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[{"tag":"statadd","attrs":{"name":"Healing","value":"+4"}}]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_2182' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[{"tag":"statadd","attrs":{"name":"Healing","value":"+5"}}]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_2183' AND (rules = '[]'::jsonb OR rules IS NULL);

UPDATE raw_elements SET rules = '[{"tag":"statadd","attrs":{"name":"Healing","value":"+6"}}]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_2184' AND (rules = '[]'::jsonb OR rules IS NULL);

COMMIT;
