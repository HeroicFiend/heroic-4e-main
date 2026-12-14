-- 033: White Lotus Riposte + Master Riposte — CB shipped rules:[] for both,
-- so a taken feat was invisible on every card (found by the per-feat
-- footprint audit of a user's L30 wizard). Both are situational riposte
-- riders on arcane at-will attacks — textstring reminders on those cards,
-- same channel as Echoes of Thunder (028).
-- Idempotent: skips rows already carrying the reminder.

BEGIN;

UPDATE raw_elements SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"arcane,at-will:damage","value":"If an enemy you hit attacks you before the start of your next turn, it takes damage equal to this power''s ability modifier, of this power''s damage type (White Lotus Riposte)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1342' AND NOT (rules::text LIKE '%White Lotus Riposte%');

UPDATE raw_elements SET rules = rules || '[
  {"tag":"textstring","attrs":{"name":"arcane,at-will:damage","value":"If an enemy you hit attacks you before the start of your next turn, you can repeat this attack against it as an immediate reaction (White Lotus Master Riposte)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1345' AND NOT (rules::text LIKE '%White Lotus Master Riposte%');

COMMIT;
