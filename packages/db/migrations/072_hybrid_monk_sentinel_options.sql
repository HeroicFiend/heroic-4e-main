-- 072: two hybrid option gaps reported by a user (D&D 4e Discord, 2026-09-13).
--
-- (a) Monastic Tradition (Hybrid) offered Centered Breath, Desert Wind, Iron
--     Soul and Stone Fist but not Eternal Tide. Heroes of the Elemental Chaos
--     p.? adds the Eternal Tide tradition to the monk (ID_FMP_CLASS_FEATURE_4332,
--     which grants Eternal Tide Flurry of Blows, ID_FMP_POWER_16132); the hybrid
--     half's option — "you gain only the Flurry of Blows power associated with
--     that option" (PHB3 p.152) — existed as an entries row only
--     (ID_COMMUNITY_CF_ETERNAL_TIDE_HYBRID, source book mis-filed as Psionic
--     Power) with no raw_elements row, so the picker (category_refs on the
--     Monastic Tradition (Hybrid) select) never listed it and picking it would
--     have granted nothing. Authored to the shape of Desert Wind (Hybrid)
--     (ID_FMP_CLASS_FEATURE_4396): grant the flurry, tag it Flurry of Blows.
--
-- (b) The Hybrid Sentinel's season pick (a Trait Package select on
--     ID_FMP_HYBRID_CLASS_894) offered Druid of Spring (Hybrid) and Druid of
--     Summer (Hybrid) but not Druid of the Wastes, which HotEC adds to the
--     sentinel's Acolyte of the Natural Cycle (ID_WOG_SENTINEL_CLASS_FEATURE_1
--     grants ID_FMP_CLASS_FEATURE_4325 + 4327 behind ID_FMP_TRAIT_PACKAGE_972).
--     The hybrid season packages (ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_1/2)
--     carry the skill bonus and the animal companion but not the weapon
--     benefits (Druid of Spring (Hybrid): wolf + Heal +2; the full Spring adds
--     scimitar proficiency and +1 to attack with four weapons). Druid of the
--     Wastes (Hybrid) is authored on the same rule: the living zephyr
--     companion (FREEBEE:ID_FMP_ASSOCIATE_64 + the companion power
--     ID_TIV_COMPANION_LIVING_ZEPHYR, as 4327 does it) and Endurance +2; the
--     +1 shield bonus with spears and staffs stays with the full class.
--
-- Idempotent: every INSERT is guarded; the grant node on Acolyte of the
-- Natural Cycle (Hybrid) is appended once.

BEGIN;

-- ── (a) Eternal Tide (Hybrid) ────────────────────────────────────────────

UPDATE entries
SET source_book = 'Heroes of the Elemental Chaos',
    level = 1,
    fields = COALESCE(fields, '{}'::jsonb) || '{
      "type": "At-Will",
      "Class": "ID_FMP_CLASS_362",
      "Level": "1",
      "Powers": "ID_FMP_POWER_16132",
      "Short Description": "Gain Eternal Tide Flurry of Blows"
    }'::jsonb,
    short_description = 'Gain Eternal Tide Flurry of Blows',
    description = 'The Eternal Tide tradition teaches that change is the only constant, and its monks flow around every blow like water. Flurry of Blows: You gain the eternal tide flurry of blows power.'
WHERE internal_id = 'ID_COMMUNITY_CF_ETERNAL_TIDE_HYBRID';

INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category,
  source_book, category_refs, specifics, rules, raw_xml
)
SELECT
  (SELECT import_run_id FROM raw_elements WHERE internal_id = 'ID_FMP_CLASS_FEATURE_4396'),
  'ID_COMMUNITY_CF_ETERNAL_TIDE_HYBRID', 'Eternal Tide (Hybrid)', 'Class Feature', 'class-feature',
  'Heroes of the Elemental Chaos',
  ARRAY['ID_FMP_CLASS_FEATURE_2413', 'ID_FMP_CLASS_362'],
  '{"Class": "ID_FMP_CLASS_362", "Level": "1", "Powers": "ID_FMP_POWER_16132", "Short Description": "Gain Eternal Tide Flurry of Blows"}'::jsonb,
  '[
    {"tag":"grant","attrs":{"name":"ID_FMP_POWER_16132","type":"Power"}},
    {"tag":"modify","attrs":{"name":"Eternal Tide Flurry of Blows","type":"Power","Field":"_ExtraKeywords","value":"Flurry of Blows"}}
  ]'::jsonb,
  '<!-- authored by Heroic4e migration 072; PHB3 p.152 hybrid monk + HotEC Eternal Tide -->'
WHERE NOT EXISTS (
  SELECT 1 FROM raw_elements WHERE internal_id = 'ID_COMMUNITY_CF_ETERNAL_TIDE_HYBRID'
)
-- An empty database lacks the row copied from; the data pack carries this row there.
AND EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_FMP_CLASS_FEATURE_4396');

-- A row that already existed keeps its own rules; the option membership is what the picker reads.
UPDATE raw_elements
SET category_refs = (
  SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(category_refs, '{}'::text[]) || ARRAY['ID_FMP_CLASS_FEATURE_2413', 'ID_FMP_CLASS_362']))
), source_book = 'Heroes of the Elemental Chaos'
WHERE internal_id = 'ID_COMMUNITY_CF_ETERNAL_TIDE_HYBRID'
  AND NOT ('ID_FMP_CLASS_FEATURE_2413' = ANY(COALESCE(category_refs, '{}'::text[])));

-- Display edges (the option lists, the entry drawer): the same three Desert Wind (Hybrid) carries.
INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship)
SELECT f.id, t.id, r.rel
FROM entries f
JOIN (VALUES
  ('ID_FMP_CLASS_FEATURE_2413', 'class_feature_of'),
  ('ID_FMP_POWER_16132', 'grants'),
  ('ID_FMP_CLASS_362', 'belongs_to')
) AS r(target, rel) ON TRUE
JOIN entries t ON t.internal_id = r.target
WHERE f.internal_id = 'ID_COMMUNITY_CF_ETERNAL_TIDE_HYBRID'
ON CONFLICT (from_entry_id, to_entry_id, relationship) DO NOTHING;

-- ── (b) Druid of the Wastes (Hybrid) ─────────────────────────────────────

-- The trait package the season select lists.
INSERT INTO entries (
  id, internal_id, name, category, source_system, source_book,
  fields, short_description, description, is_homebrew
)
SELECT
  gen_random_uuid(), 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_3', 'Druid of the Wastes (Hybrid)', 'trait-package',
  (SELECT source_system FROM entries WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_1'),
  'Heroes of the Elemental Chaos',
  '{"Short Description": "You are a druid of the wastes and have a living zephyr companion."}'::jsonb,
  'You are a druid of the wastes and have a living zephyr companion.',
  'You gain the following benefits. * Your animal companion is a living zephyr. * You gain a +2 bonus to Endurance checks.',
  false
WHERE NOT EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_3')
  -- An empty database lacks the row copied from; the data pack carries this row there.
  AND EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_1');

INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category,
  source_book, category_refs, specifics, rules, raw_xml
)
SELECT
  (SELECT import_run_id FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_1'),
  'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_3', 'Druid of the Wastes (Hybrid)', 'Trait Package', 'trait-package',
  'Heroes of the Elemental Chaos',
  (SELECT category_refs FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_1'),
  '{"Short Description": "You are a druid of the wastes and have a living zephyr companion."}'::jsonb,
  '[]'::jsonb,
  '<!-- authored by Heroic4e migration 072; HotEC Druid of the Wastes on the Dragon 400 hybrid sentinel -->'
WHERE NOT EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_3')
  -- An empty database lacks the row copied from; the data pack carries this row there.
  AND EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_1');

-- The class feature the package unlocks.
INSERT INTO entries (
  id, internal_id, name, category, source_system, source_book, level,
  fields, short_description, description, rules_text, is_homebrew
)
SELECT
  gen_random_uuid(), 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C', 'Druid of the Wastes (Hybrid)', 'class-feature',
  (SELECT source_system FROM entries WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1A'),
  'Heroes of the Elemental Chaos', 1,
  '{"Level": "1", "Short Description": "You are a druid of the wastes and have a living zephyr companion."}'::jsonb,
  'You are a druid of the wastes and have a living zephyr companion.',
  'You gain the following benefits. * Your animal companion is a living zephyr. * You gain a +2 bonus to Endurance checks.',
  '+2 Endurance Misc; +1 FREEBEE:ID_FMP_ASSOCIATE_64; Grant: ID_TIV_COMPANION_LIVING_ZEPHYR (Power)',
  false
WHERE NOT EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C')
  -- An empty database lacks the row copied from; the data pack carries this row there.
  AND EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1A');

INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category,
  source_book, category_refs, specifics, rules, raw_xml
)
SELECT
  (SELECT import_run_id FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1A'),
  'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C', 'Druid of the Wastes (Hybrid)', 'Class Feature', 'class-feature',
  'Heroes of the Elemental Chaos',
  (SELECT category_refs FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1A'),
  '{"Level": "1", "Short Description": "You are a druid of the wastes and have a living zephyr companion."}'::jsonb,
  '[
    {"tag":"statadd","attrs":{"name":"Endurance Misc","value":"+2"}},
    {"tag":"statadd","attrs":{"name":"FREEBEE:ID_FMP_ASSOCIATE_64","value":"+1"}},
    {"tag":"grant","attrs":{"name":"ID_TIV_COMPANION_LIVING_ZEPHYR","type":"Power"}}
  ]'::jsonb,
  '<!-- authored by Heroic4e migration 072; HotEC Druid of the Wastes on the Dragon 400 hybrid sentinel -->'
WHERE NOT EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C')
  -- An empty database lacks the row copied from; the data pack carries this row there.
  AND EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1A');

-- Acolyte of the Natural Cycle (Hybrid) grants the feature when the package is chosen — the same node
-- shape its Spring and Summer grants use.
UPDATE raw_elements
SET rules = rules || '[{"tag":"grant","attrs":{"name":"ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C","type":"Class Feature","requires":"ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_3"}}]'::jsonb
WHERE internal_id = 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1'
  AND NOT (rules::text LIKE '%ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C%');

-- Display edges, mirroring Druid of Spring (Hybrid): the Acolyte grants the feature; the feature grants
-- the companion power; the package is the feature's carrier.
INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship)
SELECT f.id, t.id, r.rel
FROM (VALUES
  ('ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1', 'ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C', 'grants'),
  ('ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C', 'ID_TIV_COMPANION_LIVING_ZEPHYR', 'grants'),
  ('ID_CDJ_HYBRID_SENTINEL_CLASS_FEATURE_1C', 'ID_CDJ_HYBRID_SENTINEL_TRAIT_PACKAGE_3', 'grants')
) AS r(src, target, rel)
JOIN entries f ON f.internal_id = r.src
JOIN entries t ON t.internal_id = r.target
ON CONFLICT (from_entry_id, to_entry_id, relationship) DO NOTHING;

-- ── (c) Arena Training (Hybrid) is not a Hybrid Talent option ────────────
--
-- The same thread: the picker listed Arena Training (Hybrid)
-- (ID_DRU_CLASS_FEATURE_0001, a curated row from a static export) under the
-- hybrid fighter's Fighter Combat Talent. The Dark Sun Campaign Setting
-- makes Arena Training a replacement for the full fighter's Fighter Weapon
-- Talent; no book extends it to the PHB3 hybrid fighter and the Character
-- Builder never offered it there. The row stays (a build that chose it keeps
-- its rules); it just leaves the option list and the drawer's option edge.

UPDATE raw_elements
SET category_refs = array_remove(category_refs, 'ID_FMP_CLASS_FEATURE_1830')
WHERE internal_id = 'ID_DRU_CLASS_FEATURE_0001'
  AND 'ID_FMP_CLASS_FEATURE_1830' = ANY(COALESCE(category_refs, '{}'::text[]));

DELETE FROM entry_relationships r
USING entries f, entries t
WHERE r.from_entry_id = f.id AND r.to_entry_id = t.id
  AND f.internal_id = 'ID_DRU_CLASS_FEATURE_0001'
  AND t.internal_id = 'ID_FMP_CLASS_FEATURE_1830'
  AND r.relationship = 'class_feature_of';

COMMIT;
