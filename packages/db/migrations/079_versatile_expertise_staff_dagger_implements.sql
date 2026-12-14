-- 079: Versatile Expertise's implement list gains the staff and the dagger (tracker
-- 9DJlZWDuf3OkeeuvJrzI: "staff and dagger are both implement categories as well as weapons (including their own
-- types of superior implements). they should be selectable as implement categories for versatile expertise").
--
-- Versatile Expertise (PHB3, ID_FMP_FEAT_2785): "Choose a weapon group and an implement type. You gain a +1 feat
-- bonus to attack rolls both when using a weapon from the chosen group and when using an implement of the chosen
-- type. The bonus increases to +2 at 11th level and +3 at 21st level." The feat is two selects:
--   <select type="Class Feature" Category="Versatile Expertise Weapon Group"/>  -> 16 rows (Axe ... Unarmed, Staff)
--   <select type="Class Feature" Category="Versatile Expertise Implement"/>     ->  8 rows (Holy Symbol, Instrument,
--                                                                                  Ki Focuses, Orb, Rod, Tome,
--                                                                                  Totem, Wand)
-- The implement select matches category_refs on the TEXT "Versatile Expertise Implement" (getCategoryOptions), so
-- the staff — a weapon group AND an implement type, with its own superior implements (accurate staff ...) — was
-- offered only as a weapon group, and the dagger (an implement for the sorcerer and Arcane Implement Proficiency,
-- with its own superior implements: incendiary, lancing, resonating dagger) not at all.
--
-- The existing "Versatile Expertise (Staff)" row cannot simply join the implement list: its rule is
-- "Staff group:attack" (the weapon half), and one feat may pick the staff for BOTH halves, which would be the
-- same internal id twice. So two option rows are authored to the exact shape of their siblings
-- (ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(WAND)): three statadds of type Feat, +1 / +2 at 11 / +3 at 21,
-- on the "<type> implement:attack" bucket the rider grammar already reads (Implement Expertise (Staff) writes
-- the same "staff implement" token):
--   Versatile Expertise (Staff Implement)  "staff implement:attack"
--   Versatile Expertise (Dagger)           "dagger implement:attack"
-- category_refs = '{Versatile Expertise Implement}', the tag the eight implement rows carry.
--
-- Idempotent: every INSERT is guarded by NOT EXISTS on the internal id; the search_text fill runs only where NULL.

BEGIN;

INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category,
  source_book, category_refs, specifics, rules, raw_xml
)
SELECT
  (SELECT import_run_id FROM raw_elements WHERE internal_id = 'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(WAND)' LIMIT 1),
  v.internal_id, v.name, 'Class Feature', 'class-feature',
  'Player''s Handbook 3',
  ARRAY['Versatile Expertise Implement'],
  jsonb_build_object('Tier', 'Heroic', '_SupportsID', 'ID_FMP_FEAT_2785', 'Short Description', v.short_desc),
  jsonb_build_array(
    jsonb_build_object('tag', 'statadd', 'attrs', jsonb_build_object('name', v.bucket, 'type', 'Feat', 'value', '+1')),
    jsonb_build_object('tag', 'statadd', 'attrs', jsonb_build_object('name', v.bucket, 'type', 'Feat', 'value', '+2', 'requires', '11 level')),
    jsonb_build_object('tag', 'statadd', 'attrs', jsonb_build_object('name', v.bucket, 'type', 'Feat', 'value', '+3', 'requires', '21 level'))
  ),
  '<!-- authored by Heroic4e migration 079; PHB3 Versatile Expertise implement option -->'
FROM (VALUES
  ('ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(STAFF_IMPLEMENT)', 'Versatile Expertise (Staff Implement)',
   'staff implement:attack', '+1/+2/+3 (by tier) to attack rolls with staffs used as implements'),
  ('ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(DAGGER)', 'Versatile Expertise (Dagger)',
   'dagger implement:attack', '+1/+2/+3 (by tier) to attack rolls with daggers used as implements')
) AS v(internal_id, name, bucket, short_desc)
WHERE NOT EXISTS (SELECT 1 FROM raw_elements r WHERE r.internal_id = v.internal_id)
  -- An empty database lacks the row copied from; the data pack carries these rows there.
  AND EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(WAND)');

INSERT INTO entries (
  id, internal_id, name, category, tier, source_book, source_book_id, keywords, source_system,
  fields, short_description, description, rules_text, is_homebrew
)
SELECT
  gen_random_uuid(), v.internal_id, v.name, 'class-feature', 'heroic', 'Player''s Handbook 3',
  (SELECT source_book_id FROM entries WHERE internal_id = 'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(WAND)'),
  '{}'::text[],
  (SELECT source_system FROM entries WHERE internal_id = 'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(WAND)'),
  jsonb_build_object('Tier', 'Heroic', 'Short Description', v.short_desc),
  v.short_desc,
  'You gain a +1 feat bonus to attack rolls with ' || v.plural || ' used as implements. The bonus increases to +2 at 11th level and +3 at 21st level.',
  '+1 ' || v.bucket || '; +2 ' || v.bucket || '; +3 ' || v.bucket,
  false
FROM (VALUES
  ('ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(STAFF_IMPLEMENT)', 'Versatile Expertise (Staff Implement)',
   'staff implement:attack', '+1/+2/+3 (by tier) to attack rolls with staffs used as implements', 'staffs'),
  ('ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(DAGGER)', 'Versatile Expertise (Dagger)',
   'dagger implement:attack', '+1/+2/+3 (by tier) to attack rolls with daggers used as implements', 'daggers')
) AS v(internal_id, name, bucket, short_desc, plural)
WHERE NOT EXISTS (SELECT 1 FROM entries e WHERE e.internal_id = v.internal_id)
  -- An empty database lacks the row copied from; the data pack carries these rows there.
  AND EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(WAND)');

-- search_text, by the importers' recipe (053: name + source_book + non-internal field keys and values + the
-- tag-stripped description) — the 24 sibling rows all carry it, and the search_vector trigger reads the row's
-- fields and description only through it (0.8.331 review: the two rows above were left NULL). Filled where NULL, so
-- a database that ran this file before the fix is mended by running it again and an edited row is never overwritten.
UPDATE entries e SET search_text = trim(regexp_replace(
  coalesce(e.name, '') || ' ' ||
  coalesce(e.source_book, '') || ' ' ||
  coalesce((SELECT string_agg(t.k || ' ' || t.v, ' ')
            FROM jsonb_each_text(coalesce(e.fields, '{}'::jsonb)) AS t(k, v)
            WHERE t.k NOT LIKE '\_%'), '') || ' ' ||
  regexp_replace(coalesce(e.description, ''), '<[^>]*>', ' ', 'g'),
  '\s+', ' ', 'g'))
WHERE e.internal_id IN ('ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(STAFF_IMPLEMENT)',
                        'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(DAGGER)')
  AND e.search_text IS NULL;

COMMIT;
