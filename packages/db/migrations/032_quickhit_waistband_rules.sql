-- 032: card-visible rules for two rules-less items from a user's L30 sweep.
--
-- Quickhit Braces (AV, arms, 3 tiers): "When using a power, if you hit one
-- creature with both your main weapon and your off-hand weapon, deal an
-- extra 1d6/2d6/3d6 damage." Dice + a dual-hit trigger can't fold into a
-- static number — ride the textstring reminder channel, scoped to weapon
-- powers (the trigger requires hitting WITH both weapons).
--
-- Waistband of the Grappler (AV2 p75, waist, L13): at-will minor-action
-- stance, verified against IWS: +5 power bonus to damage rolls and grab
-- attempts, -2 to attack rolls, grant CA until ended. Conditional statadds
-- surface as reminders on every attack card while staying out of the fold.
--
-- Idempotent: each update skips rows that already carry the rule.

BEGIN;

UPDATE raw_elements SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"weapon:damage","value":"If you hit one creature with both your main and off-hand weapons: +1d6 damage to it (Quickhit Braces)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_3254' AND NOT (rules::text LIKE '%Quickhit%');

UPDATE raw_elements SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"weapon:damage","value":"If you hit one creature with both your main and off-hand weapons: +2d6 damage to it (Quickhit Braces)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_3255' AND NOT (rules::text LIKE '%Quickhit%');

UPDATE raw_elements SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"weapon:damage","value":"If you hit one creature with both your main and off-hand weapons: +3d6 damage to it (Quickhit Braces)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_3256' AND NOT (rules::text LIKE '%Quickhit%');

UPDATE raw_elements SET rules = rules || '[
  {"tag":"statadd","attrs":{"name":"damage rolls","type":"Power","value":"+5","condition":"while the Waistband''s grappling stance is active (also +5 to grab attempts)"}},
  {"tag":"statadd","attrs":{"name":"attack rolls","type":"Power","value":"-2","condition":"while the Waistband''s grappling stance is active (you also grant combat advantage)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_MAGIC_ITEM_7118' AND NOT (rules::text LIKE '%grappling stance%');

COMMIT;
