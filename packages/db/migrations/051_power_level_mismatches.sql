-- 051: Four powers whose level column / printed display disagreed
-- (surfaced by the compendium level-sort work, v0.8.110). Correct values
-- verified against IWS (github.com/mbutler/iws.mx-dnd power listing),
-- per the check-IWS-first process (the maintainer, 2026-08-16):
--   Falcon's Flight        Druid Utility 16  (was level 1)
--   Storm Weapon           Druid Attack 29   (was level 1)
--   Victory Prayer         Paragon of Victory Attack 20 (was level 12)
--   Beast Stalker's Target Beast Stalker Attack 20 (level was right; the
--                          printed display/fields said 16)
-- All guarded on the current wrong values.

UPDATE entries SET level = 16, fields = jsonb_set(fields, '{Level}', '"16"')
WHERE internal_id = 'ID_FMP_POWER_13537' AND level = 1;

UPDATE entries SET level = 29, fields = jsonb_set(fields, '{Level}', '"29"')
WHERE internal_id = 'ID_FMP_POWER_13552' AND level = 1;

UPDATE entries SET level = 20, fields = jsonb_set(fields, '{Level}', '"20"')
WHERE internal_id = 'ID_FMP_POWER_14362' AND level = 12;

UPDATE entries SET
  display_text = 'Beast Stalker Attack 20',
  fields = jsonb_set(jsonb_set(fields, '{Level}', '"20"'), '{Display}', '"Beast Stalker Attack 20"')
WHERE internal_id = 'ID_FMP_POWER_1686' AND display_text = 'Beast Stalker Attack 16';
