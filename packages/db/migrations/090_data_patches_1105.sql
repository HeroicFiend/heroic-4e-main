-- 090: "must be active" Requirement lines that name a parent power by a name no power has (0.8.351, lane O-GRAMMAR-B;
-- owed list 1105 item 12, first counted by D-GRAMMAR 0.8.348 item 10). The child card's Requirement line is what the
-- compiler reads into `self.powerActive` (the parent's stance, zone or window decides when the child may be used); a
-- name with no such power leaves the gate the seat's call forever. Each line below is rewritten to the printed parent's
-- real name in the standard spelling "The power <parent> must be active in order to use this power." Read off prod
-- (heroic4e.com/api/entries/<id>) on 2026-11-05 before writing.
--
-- Idempotent: every statement is guarded on the old text, so a re-run touches 0 rows. entries table only (the printed
-- fields live on entries.fields; raw_elements is not touched).
--
-- Not patched (not a typo): Fiery Lash (ID_FMP_POWER_13399) names "The feature Fiery Nimbus" — Fiery Nimbus is the
-- Firestarter's class feature (ID_FMP_CLASS_FEATURE_3124, a nimbus a psionic critical hit lights), not a power. The
-- name is right; the engine has no reader for a feature's state, so that child stays the seat's call.

BEGIN;

-- 1. Form of the Thunderstorm Attack (ID_FMP_POWER_9925, Warden): "Form of the Thundestorm" -> parent
--    Form of the Thunderstorm (ID_FMP_POWER_9921).
UPDATE entries
SET fields = jsonb_set(fields, '{Requirement}', to_jsonb('The power Form of the Thunderstorm must be active in order to use this power.'::text))
WHERE internal_id = 'ID_FMP_POWER_9925'
  AND fields->>'Requirement' = 'The power Form of the Thundestorm must be active in order to use this power.';

-- 2. Armor of the Land Attack (ID_FMP_POWER_12262_INTERRUPT, Primal Guardian theme): "Armor of Land" -> parent
--    Armor of the Land (ID_FMP_POWER_12262).
UPDATE entries
SET fields = jsonb_set(fields, '{Requirement}', to_jsonb('The power Armor of the Land must be active in order to use this power.'::text))
WHERE internal_id = 'ID_FMP_POWER_12262_INTERRUPT'
  AND fields->>'Requirement' = 'The power Armor of Land must be active in order to use this power.';

-- 3. Form of Winter's Herald Attack (ID_FMP_POWER_7316, Warden): "The Form of the Winter's Herald power must be active
--    to use this power" -> parent Form of Winter's Herald (ID_FMP_POWER_5106; no "the" in its name).
UPDATE entries
SET fields = jsonb_set(fields, '{Requirement}', to_jsonb('The power Form of Winter''s Herald must be active in order to use this power.'::text))
WHERE internal_id = 'ID_FMP_POWER_7316'
  AND fields->>'Requirement' = 'The Form of the Winter''s Herald power must be active to use this power.';

-- 4. Fireburst Armor Attack (ID_FMP_POWER_10192, Artificer): "Fireburst Armor" -> parent Flameburst Armor
--    (ID_FMP_POWER_10191, whose Effect grants "the Fireburst Armor Attack power"; the builder's grant links the two).
UPDATE entries
SET fields = jsonb_set(fields, '{Requirement}', to_jsonb('The power Flameburst Armor must be active in order to use this power.'::text))
WHERE internal_id = 'ID_FMP_POWER_10192'
  AND fields->>'Requirement' = 'The power Fireburst Armor must be active in order to use this power.';

-- 5. Relentless Strike Attack (ID_FMP_POWER_10448, Battlemind): "The perfect storm stance from Relentless Strike" ->
--    parent Relentless Strike (ID_FMP_POWER_10447; "You assume the perfect storm stance. Until the stance ends, you can
--    use the power Relentless Strike Attack"). The stance it enters is the one the engine judges.
UPDATE entries
SET fields = jsonb_set(fields, '{Requirement}', to_jsonb('The power Relentless Strike must be active in order to use this power.'::text))
WHERE internal_id = 'ID_FMP_POWER_10448'
  AND fields->>'Requirement' = 'The perfect storm stance from Relentless Strike must be active in order to use this power.';

COMMIT;
