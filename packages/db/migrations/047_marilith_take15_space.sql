-- 047: Summon Marilith "you take15 damage" → "you take 15 damage"
-- (Discord 2026-08-10). CB source typo; the only glued-number
-- text in the corpus (fields::text ~ '[a-z]{3}[0-9]+ (damage|hit points)'
-- matches exactly this row). Guarded: no-op when already fixed.

UPDATE entries
SET fields = jsonb_set(
  fields,
  '{Intrinsic Nature}',
  to_jsonb(replace(fields->>'Intrinsic Nature', 'you take15 damage', 'you take 15 damage'))
)
WHERE internal_id = 'ID_FMP_POWER_11851'
  AND fields->>'Intrinsic Nature' LIKE '%you take15 damage%';
