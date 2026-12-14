-- 028: Echoes of Thunder + Resounding Thunder — give the CB's empty/partial
-- rules real effects (approved 2026-07-30).
--
-- Echoes of Thunder (ID_FMP_FEAT_521): CB shipped only the Paragon/Epic
-- tier bumps for its named counter, so the base +1 never existed (0/1/2
-- instead of 1/2/3). The bonus itself is situational (after you hit with
-- a thunder power, until EoNT), so it must NOT fold into static damage —
-- it surfaces as a card reminder via a bucket-shaped textstring on
-- thunder powers. Tier-gated variants chain: later same-key textstrings
-- replace earlier ones, so each tier reads its own prose.
--
-- Resounding Thunder (ID_FMP_FEAT_319): CB shipped rules:[] entirely.
-- The effect is an area-size bump (no :attack/:damage math bucket exists
-- for size), so it rides as prose reminders on thunder close/area powers.

BEGIN;

UPDATE raw_elements
SET rules = rules || '[
  {"tag":"statadd","attrs":{"name":"Echoes of Thunder","value":"+1"}},
  {"tag":"textstring","attrs":{"name":"thunder:damage","value":"After you hit with a thunder power: +1 to damage rolls until the end of your next turn (Echoes of Thunder)"}},
  {"tag":"textstring","attrs":{"name":"thunder:damage","value":"After you hit with a thunder power: +2 to damage rolls until the end of your next turn (Echoes of Thunder)","requires":"Paragon Tier"}},
  {"tag":"textstring","attrs":{"name":"thunder:damage","value":"After you hit with a thunder power: +3 to damage rolls until the end of your next turn (Echoes of Thunder)","requires":"Epic Tier"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_521'
  AND NOT (rules::text LIKE '%thunder:damage%');

UPDATE raw_elements
SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"thunder,close:damage","value":"Increase this power''s blast or burst size by 1 (Resounding Thunder)"}},
  {"tag":"textstring","attrs":{"name":"thunder,area:damage","value":"Increase this power''s burst size by 1 (Resounding Thunder)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_319'
  AND NOT (rules::text LIKE '%thunder,close:damage%');

COMMIT;
