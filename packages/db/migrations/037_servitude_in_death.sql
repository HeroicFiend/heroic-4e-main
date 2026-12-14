-- 037: add the missing Cleric daily "Servitude in Death" (Heroes of Shadow
-- p83). Absent from the CB export entirely — 14 sibling Cleric L5 dailies
-- exist, this one has zero rows (with the IWS card as source; text
-- below transcribed verbatim from IWS, which matches the reporter's image).
-- Idempotent: skipped if the name already exists as a cleric power.

BEGIN;

INSERT INTO entries (
  id, internal_id, name, category, source_system, class_name, level,
  power_usage, power_type, attack_type, action_type,
  keywords, source_book, fields, rules_text, is_homebrew
)
SELECT
  gen_random_uuid(), 'ID_H4E_POWER_SERVITUDE_IN_DEATH', 'Servitude in Death', 'power',
  (SELECT source_system FROM entries WHERE internal_id = 'ID_FMP_POWER_475'), 'Cleric', 5,
  'Daily', 'Attack', 'Ranged 5', 'Standard Action',
  ARRAY['Divine','Implement','Necrotic','Shadow'], 'Heroes of Shadow',
  '{
    "Class": "ID_FMP_CLASS_2",
    "Level": "5",
    "Display": "Cleric Attack 5",
    "Keywords": "Divine, Implement, Necrotic, Shadow",
    "Power Type": "Attack",
    "Power Usage": "Daily",
    "Action Type": "Standard Action",
    "Attack Type": "Ranged 5",
    "Target": "One enemy",
    "Attack": "Wisdom vs. Will",
    "Hit": "2d8 + Wisdom modifier necrotic damage.",
    "Miss": "Half damage.",
    "Effect": "The first time the target dies before the end of the encounter, it rises at the start of its next turn as an undead creature allied with you and your allies. Until it dies again, the creature is dominated by you. It has 1 hit point (the creature takes no damage from an attack that misses), cannot heal, and takes a -2 penalty to all defenses.",
    "Flavor Text": "A dark wave of necrotic energy washes over your foe, draining its life and planting within it a seed of shadow magic that will seal its fate."
  }'::jsonb,
  NULL, false
WHERE NOT EXISTS (
  SELECT 1 FROM entries WHERE name = 'Servitude in Death' AND category = 'power'
)
-- An empty database lacks the row copied from; the data pack carries this row there.
AND EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_FMP_POWER_475');

INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category,
  source_book, category_refs, specifics, rules, raw_xml
)
SELECT
  (SELECT import_run_id FROM raw_elements WHERE internal_id = 'ID_FMP_POWER_475'),
  'ID_H4E_POWER_SERVITUDE_IN_DEATH', 'Servitude in Death', 'Power', 'power',
  'Heroes of Shadow',
  ARRAY['ID_INTERNAL_CATEGORY_ATTACK','ID_INTERNAL_CATEGORY_DAILY','ID_INTERNAL_CATEGORY_DAILY_USAGE','ID_FMP_CLASS_2','ID_INTERNAL_CATEGORY_STANDARD_ACTION','5'],
  '{"Class": "ID_FMP_CLASS_2", "Level": "5"}'::jsonb,
  '[]'::jsonb,
  '<!-- authored by Heroic4e migration 037; source: Heroes of Shadow p83 via IWS -->'
WHERE NOT EXISTS (
  SELECT 1 FROM raw_elements WHERE internal_id = 'ID_H4E_POWER_SERVITUDE_IN_DEATH'
)
-- An empty database lacks the row copied from; the data pack carries this row there.
AND EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_FMP_POWER_475');

COMMIT;
