-- 088: compendium data patches for the everything release (0.8.348; lane B-DATA, plans/proving-grounds/lanes/b-data-1103.md).
--
-- Read off prod (https://heroic4e.com/api/entries/…, /api/interpreter/entry-bundle/…) on 2026-11-03 before writing; every
-- row below has the same shape on prod and on the local compendium. Idempotent: every statement is guarded and re-running
-- the file is a no-op.
--
-- 1. Templar's Domain (ID_FMP_FEAT_3589; tracker 2rUtimNyqVmzBRgUIc8G — "May require: ID_FMP_CLASS_FEATURE_395",
--    the feat could never be taken). The id is RIGHT: ID_FMP_CLASS_FEATURE_395 is the cleric's Healer's Lore, exactly what the
--    printed prerequisite says ("Cleric, Healer's Lore class feature") and what the feat's own <drop> removes. What was wrong is
--    the FORM: the feat picker's prerequisite reader (server builder.ts checkFeatEligibility) resolves racial-trait and power
--    ids, but a bare class-feature id falls through to its last-chance pass and comes back "May require: <id>" — ineligible for
--    every character, cleric or not. The prerequisite now names the feature the way 708 other feats do ("X class feature"),
--    which the reader checks against the character's class features. Only two feats in the whole compendium carry a raw
--    class-feature id in their prerequisite; the other is Skald Training:
--
-- 2. Skald Training (ID_FMP_FEAT_3668): "Bard, ID_FMP_CLASS_FEATURE_696 or ID_FMP_CLASS_FEATURE_1824 or ID_FMP_FEAT_665" =
--    Majestic Word | Majestic Word (Hybrid) | Bardic Dilettante (printed "Bard, majestic word power"). It was takeable but
--    advisory ("Unchecked: ID_…"); named, the reader checks each branch.
--
-- 3. Templar's Mastery (ID_FMP_FEAT_3591): "You gain the 10th-level domain feature associated with the domain you chose for your
--    Templar's Domain feat." Its two grants were gated on the warpriest's LEVEL 5 Storm/Sun features (2968 / 2984), which a
--    cleric who took Templar's Domain never holds — Templar's Domain's <select Trait Package Category="ID_FMP_CLASS_705"> hands
--    over the domain's level-1 feature ("Storm Domain Features and Powers" 2822, "Sun Domain Features" 2841, …). So the feat
--    granted nothing. The gates now read the level-1 features, and the seven domains the same Templar's Domain pick offers
--    (Earth, Death, Corellon, Oghma, Selûne, Torm, Domination) get the same line to their own level-10 feature.
--
-- 4. Piercing Pick (ID_FMP_FEAT_2509): "Whenever you use a pick to make a melee basic attack, you can target AC or Fortitude."
--    Two of its Attack-field lines were copied from Deft Blade: the plain one had no weapon scope at all (every melee basic
--    attack read "vs. AC or Fortitude"), and the Instinctive Attack line was scoped to light blades. Both are scoped to picks.
--
-- 5. Dragon 430 themes: the eight Ghost of the Past / River Rat power rows carried Class (and prerequisite)
--    ID_TIV_THEME_DRAGON_MAGAZINE_430-1 / -2, ids no entry has; the themes are ID_DRAG430_THEME_1 (Ghost of the Past) and
--    ID_DRAG430_THEME_2 (River Rat). Two of them (Profound Flashback, River Rat Quack) also carried the source
--    "Dragon Magazine 4230", which put a phantom magazine in the source filter; they join Dragon Magazine 430 and the empty
--    source row goes.
--
-- Not here, on purpose:
--   * Eladrin Education twice — the data half was removed by migration 075 (prod verified 2026-11-03: the Eladrin grants
--     bundle has 10 nodes, none of them ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION; nothing in the compendium grants the
--     stand-in). The stand-in ROW stays for characters saved while it was granted (075's reasoning).
--   * Hybrid Blackguard / Hybrid Executioner — the links the builder needs already exist (prereqs "Blackguard or Hybrid
--     Blackguard" on Dread Smite and Dread Smite (Second Use), "!Hybrid Blackguard, !Hybrid Cavalier" on 78 paladin encounter
--     attacks, "Hybrid Executioner" on Assassin's Strike (Hybrid) + six Hybrid Poison Use dailies, "!Hybrid Executioner" on 64
--     assassin rows); the gap is the client's query (lane B-HYB).

BEGIN;

-- 1. Templar's Domain: the prerequisite names Healer's Lore.
UPDATE entries
SET prereqs = replace(prereqs, 'ID_FMP_CLASS_FEATURE_395', 'Healer''s Lore class feature')
WHERE internal_id = 'ID_FMP_FEAT_3589'
  AND prereqs LIKE '%ID_FMP_CLASS_FEATURE_395,%';

UPDATE raw_elements
SET prereqs = replace(prereqs, 'ID_FMP_CLASS_FEATURE_395', 'Healer''s Lore class feature')
WHERE internal_id = 'ID_FMP_FEAT_3589'
  AND prereqs LIKE '%ID_FMP_CLASS_FEATURE_395,%';

-- 2. Skald Training: the three ids by name.
UPDATE entries
SET prereqs = 'Bard, Majestic Word class feature or Bardic Dilettante'
WHERE internal_id = 'ID_FMP_FEAT_3668'
  AND prereqs = 'Bard, ID_FMP_CLASS_FEATURE_696 or ID_FMP_CLASS_FEATURE_1824 or ID_FMP_FEAT_665';

UPDATE raw_elements
SET prereqs = 'Bard, Majestic Word class feature or Bardic Dilettante'
WHERE internal_id = 'ID_FMP_FEAT_3668'
  AND trim(prereqs) = 'Bard, ID_FMP_CLASS_FEATURE_696 or ID_FMP_CLASS_FEATURE_1824 or ID_FMP_FEAT_665';

-- 3. Templar's Mastery: gate on the domain's level-1 feature (what Templar's Domain grants) …
UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN n->>'tag' = 'grant' AND n->'attrs'->>'requires' = 'ID_FMP_CLASS_FEATURE_2984'
        THEN jsonb_set(n, '{attrs,requires}', '"ID_FMP_CLASS_FEATURE_2841"')
      WHEN n->>'tag' = 'grant' AND n->'attrs'->>'requires' = 'ID_FMP_CLASS_FEATURE_2968'
        THEN jsonb_set(n, '{attrs,requires}', '"ID_FMP_CLASS_FEATURE_2822"')
      ELSE n
    END ORDER BY ord)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(n, ord)
)
WHERE internal_id = 'ID_FMP_FEAT_3591'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) n
    WHERE n->>'tag' = 'grant' AND n->'attrs'->>'requires' IN ('ID_FMP_CLASS_FEATURE_2984', 'ID_FMP_CLASS_FEATURE_2968')
  );

-- … and every other domain Templar's Domain offers gets its level-10 feature the same way.
UPDATE raw_elements r
SET rules = COALESCE(r.rules, '[]'::jsonb) || (
  SELECT jsonb_agg(jsonb_build_object('tag', 'grant', 'attrs',
           jsonb_build_object('name', d.l10, 'type', 'Class Feature', 'requires', d.l1)) ORDER BY d.ord)
  FROM (VALUES
    (1, 'ID_FMP_CLASS_FEATURE_3438', 'ID_FMP_CLASS_FEATURE_3444'),          -- Earth
    (2, 'ID_FMP_CLASS_FEATURE_3714', 'ID_FMP_CLASS_FEATURE_3719'),          -- Death
    (3, 'ID_FMP_CLASS_FEATURE_3970', 'ID_FMP_CLASS_FEATURE_3974'),          -- Corellon
    (4, 'ID_FMP_CLASS_FEATURE_3985', 'ID_FMP_CLASS_FEATURE_3989'),          -- Oghma
    (5, 'ID_FMP_CLASS_FEATURE_3999', 'ID_FMP_CLASS_FEATURE_4004'),          -- Selûne
    (6, 'ID_FMP_CLASS_FEATURE_4014', 'ID_FMP_CLASS_FEATURE_4019'),          -- Torm
    (7, 'ID_TIV_CLASS_FEATURE_DRAGON_409-2', 'ID_TIV_CLASS_FEATURE_DRAGON_409-6')  -- Domination (Dragon 409)
  ) AS d(ord, l1, l10)
  WHERE EXISTS (SELECT 1 FROM raw_elements f WHERE f.internal_id = d.l10)
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(r.rules, '[]'::jsonb)) n
      WHERE n->>'tag' = 'grant' AND n->'attrs'->>'name' = d.l10
    )
)
WHERE r.internal_id = 'ID_FMP_FEAT_3591'
  AND EXISTS (
    SELECT 1 FROM (VALUES ('ID_FMP_CLASS_FEATURE_3444'), ('ID_FMP_CLASS_FEATURE_3719'), ('ID_FMP_CLASS_FEATURE_3974'),
                          ('ID_FMP_CLASS_FEATURE_3989'), ('ID_FMP_CLASS_FEATURE_4004'), ('ID_FMP_CLASS_FEATURE_4019'),
                          ('ID_TIV_CLASS_FEATURE_DRAGON_409-6')) AS want(l10)
    WHERE EXISTS (SELECT 1 FROM raw_elements f WHERE f.internal_id = want.l10)
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(r.rules, '[]'::jsonb)) n
        WHERE n->>'tag' = 'grant' AND n->'attrs'->>'name' = want.l10
      )
  );

-- 4. Piercing Pick: both stray Attack lines scoped to picks.
UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN n->>'tag' = 'modify' AND n->'attrs'->>'Field' = 'Attack'
           AND n->'attrs'->>'value' = 'Strength vs. AC or Fortitude' AND NOT (n->'attrs' ? 'wearing')
        THEN jsonb_set(n, '{attrs,wearing}', '"weapon:pick"')
      WHEN n->>'tag' = 'modify' AND n->'attrs'->>'Field' = 'Attack'
           AND n->'attrs'->>'requires' = 'ID_FMP_CLASS_FEATURE_4029' AND n->'attrs'->>'wearing' = 'weapon:light blade'
        THEN jsonb_set(n, '{attrs,wearing}', '"weapon:pick"')
      ELSE n
    END ORDER BY ord)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(n, ord)
)
WHERE internal_id = 'ID_FMP_FEAT_2509'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) n
    WHERE n->>'tag' = 'modify' AND n->'attrs'->>'Field' = 'Attack'
      AND COALESCE(n->'attrs'->>'wearing', '') <> 'weapon:pick'
  );

-- 5a. Dragon 430 theme powers: Class and prerequisite point at the real themes.
UPDATE entries
SET fields = jsonb_set(fields, '{Class}', to_jsonb(
      CASE fields->>'Class' WHEN 'ID_TIV_THEME_DRAGON_MAGAZINE_430-1' THEN 'ID_DRAG430_THEME_1' ELSE 'ID_DRAG430_THEME_2' END)),
    prereqs = CASE
      WHEN prereqs IS NULL THEN NULL
      ELSE replace(replace(prereqs, 'ID_TIV_THEME_DRAGON_MAGAZINE_430-1', 'ID_DRAG430_THEME_1'),
                   'ID_TIV_THEME_DRAGON_MAGAZINE_430-2', 'ID_DRAG430_THEME_2')
    END
WHERE fields->>'Class' IN ('ID_TIV_THEME_DRAGON_MAGAZINE_430-1', 'ID_TIV_THEME_DRAGON_MAGAZINE_430-2')
  AND EXISTS (SELECT 1 FROM entries t WHERE t.internal_id = 'ID_DRAG430_THEME_1')
  AND EXISTS (SELECT 1 FROM entries t WHERE t.internal_id = 'ID_DRAG430_THEME_2');

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Class}', to_jsonb(
      CASE specifics->>'Class' WHEN 'ID_TIV_THEME_DRAGON_MAGAZINE_430-1' THEN 'ID_DRAG430_THEME_1' ELSE 'ID_DRAG430_THEME_2' END)),
    prereqs = CASE
      WHEN prereqs IS NULL THEN NULL
      ELSE replace(replace(prereqs, 'ID_TIV_THEME_DRAGON_MAGAZINE_430-1', 'ID_DRAG430_THEME_1'),
                   'ID_TIV_THEME_DRAGON_MAGAZINE_430-2', 'ID_DRAG430_THEME_2')
    END
WHERE specifics->>'Class' IN ('ID_TIV_THEME_DRAGON_MAGAZINE_430-1', 'ID_TIV_THEME_DRAGON_MAGAZINE_430-2')
  AND EXISTS (SELECT 1 FROM raw_elements t WHERE t.internal_id = 'ID_DRAG430_THEME_1')
  AND EXISTS (SELECT 1 FROM raw_elements t WHERE t.internal_id = 'ID_DRAG430_THEME_2');

-- 5b. "Dragon Magazine 4230" is Dragon Magazine 430.
UPDATE entries
SET source_book = 'Dragon Magazine 430',
    source_book_id = (SELECT id FROM source_books WHERE name = 'Dragon Magazine 430' LIMIT 1)
WHERE source_book = 'Dragon Magazine 4230'
  AND EXISTS (SELECT 1 FROM source_books WHERE name = 'Dragon Magazine 430');

UPDATE raw_elements
SET source_book = 'Dragon Magazine 430'
WHERE source_book = 'Dragon Magazine 4230';

DELETE FROM source_books sb
WHERE sb.name = 'Dragon Magazine 4230'
  AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.source_book_id = sb.id OR e.source_book = sb.name);

COMMIT;
