-- 038: healing-bonus rules for the healer item families (
-- 2026-08-03: "healer's armor and gloves of the healer are not counted").
-- The 'Healing' stat channel gets its first consumers in this release
-- (healing-keyword power cards show the bonus); Healer's Brooch and Holy
-- Healer's Weapon already write it — these families had no rule at all.
-- Values verbatim from Property text; surge-gated ones carry a condition.
-- Idempotent via the empty-rules guard.

BEGIN;

-- Healer's Armor +1..+6: +enhancement when the target spends a surge.
UPDATE raw_elements SET rules = rules || ('[
  {"tag":"statadd","attrs":{"name":"Healing","type":"Item","value":"+' || v.n || '","condition":"when the target spends a healing surge (Healer''s Armor)"}}
]')::jsonb
FROM (VALUES
  ('ID_FMP_MAGIC_ITEM_5696','1'),('ID_FMP_MAGIC_ITEM_5697','2'),('ID_FMP_MAGIC_ITEM_5698','3'),
  ('ID_FMP_MAGIC_ITEM_5699','4'),('ID_FMP_MAGIC_ITEM_5700','5'),('ID_FMP_MAGIC_ITEM_5701','6')
) AS v(id, n)
WHERE raw_elements.internal_id = v.id AND NOT (raw_elements.rules::text LIKE '%"Healing"%');

-- Gloves of the Healer: extra 1d6/2d6 to one target on surge-spending
-- powers — dice can't fold; ride the healing textstring reminder.
UPDATE raw_elements SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"healing:healing","value":"One target of a surge-spending healing power regains an extra 1d6 hit points (Gloves of the Healer)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_3393' AND NOT (rules::text LIKE '%Gloves of the Healer%');

UPDATE raw_elements SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"healing:healing","value":"One target of a surge-spending healing power regains an extra 2d6 hit points (Gloves of the Healer)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_3394' AND NOT (rules::text LIKE '%Gloves of the Healer%');

COMMIT;
