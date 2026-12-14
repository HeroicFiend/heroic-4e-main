-- 036: reminder-channel authoring, batch 3 (quality-sweep W4).
--
-- Hand-authored tail of the attack/damage/defense pattern pool — six feats
-- the batch-2 generator skipped for scoping words that turned out benign
-- ("Swordmage" tripping the 'sword' filter, implement-scoped triggers we
-- can scope properly by hand). Each cross-checked verbatim against IWS.
-- Idempotent via the empty-rules guard.

BEGIN;

-- Aegis Accuracy (Dr 382): marked target attacks without including you ->
-- +1 attack vs it. Swordmage-scoped trigger, generic bonus.
UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":":attack","value":"If a target marked by your Swordmage Aegis attacks without including you: +1 to attack rolls against it until the end of your next turn (Aegis Accuracy)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_2261' AND (rules = '[]'::jsonb OR rules IS NULL);

-- Closing Advantage (AP): hit with ranged/area swordmage power -> +1
-- attack AND damage with melee swordmage powers until EoNT.
UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":":attack","value":"After you hit with a ranged or area swordmage power: +1 to attack rolls and damage rolls with melee swordmage attack powers until the end of your next turn (Closing Advantage)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1118' AND (rules = '[]'::jsonb OR rules IS NULL);

-- Coordinated Explosion (PHB2): implement burst/blast with an ally inside
-- -> +1 attack. Scoped to implement powers.
UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"implement:attack","value":"If at least one ally is within this power''s burst or blast: +1 to attack rolls against its targets (Coordinated Explosion)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_509' AND (rules = '[]'::jsonb OR rules IS NULL);

-- Dutiful Servant (DSCS): +1 to attack rolls on attacks granted by allies.
UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":":attack","value":"On attacks granted by your allies'' powers: +1 to attack rolls (Dutiful Servant)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_3198' AND (rules = '[]'::jsonb OR rules IS NULL);

-- Ferocious Critical (PHB2, epic): after a melee weapon crit -> +4 attack
-- and damage until EoNT. Weapon-scoped so it rides the weapon bucket.
UPDATE raw_elements SET rules = '[
  {"tag":"textstring","attrs":{"name":"weapon:attack","value":"After you score a critical hit with a melee weapon attack: +4 to attack rolls and damage rolls until the end of your next turn (Ferocious Critical)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1053' AND (rules = '[]'::jsonb OR rules IS NULL);

-- Pillar of Heaven (Dr 387): miss every target with an invoker encounter
-- power while using a staff -> +2 all defenses until start of next turn.
UPDATE raw_elements SET rules = '[
  {"tag":"statadd","attrs":{"name":"AC","type":"Feat","value":"+2","condition":"After you miss every target with an invoker encounter power while using a staff, until the start of your next turn (Pillar of Heaven)"}},
  {"tag":"statadd","attrs":{"name":"Fortitude Defense","type":"Feat","value":"+2","condition":"After you miss every target with an invoker encounter power while using a staff, until the start of your next turn (Pillar of Heaven)"}},
  {"tag":"statadd","attrs":{"name":"Reflex Defense","type":"Feat","value":"+2","condition":"After you miss every target with an invoker encounter power while using a staff, until the start of your next turn (Pillar of Heaven)"}},
  {"tag":"statadd","attrs":{"name":"Will Defense","type":"Feat","value":"+2","condition":"After you miss every target with an invoker encounter power while using a staff, until the start of your next turn (Pillar of Heaven)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_3003' AND (rules = '[]'::jsonb OR rules IS NULL);

COMMIT;
