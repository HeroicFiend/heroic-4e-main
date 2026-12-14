-- 076: ritual Category and Key Skill curation, at the source.
--
-- 0.8.314 gave the compendium's ritual category three chip groups (Category / Kind / Key Skill) and folded
-- the corpus's Key Skill typos onto the real skill names AT QUERY TIME (KEY_SKILL_CANON in
-- packages/server/src/services/entries.ts). Two users (4e Discord) then asked for the data itself to
-- be right. This is that half.
--
-- WHAT THE CORPUS ACTUALLY LOOKS LIKE (read off prod 2026-09-21, 395 rows with category='ritual':
-- 287 Ritual, 55 Martial Practice, 53 Alchemical Formula; the default listing shows 363 of them because the
-- 32 community-authored rows are is_homebrew):
--   * 394 of the 395 carry fields->>'Category'. ONE is blank — Foaming Plaster. The "about 70 blank" figure
--     in circulation traces to a digit typo in the entries.ts comment ("294 of 363" for 394); there is no
--     wave of blank categories to fill. That comment is corrected in the same release.
--   * 7 rows carry a Category that is not one of the 16 canonical values. All 7 are Martial Power III
--     (community-authored, LAD/MARTIAL_ART ids), and they break the chips two ways:
--       - 'binding' (lowercase) — CompendiumPage merges case variants into one chip but the server filter is
--         exact (`expr = ANY($n)`), so the chip says 18 and clicking it returns 16; those two rows are
--         unreachable from the Category filter.
--       - compound values ('Martial Practice , Mind Over Matter', 'Martial Practice, Art',
--         'Exploration, Mind Over Matter', 'Warding, Exploration, Healing') each earn their own junk chip and
--         are missing from the real one. Each is collapsed to its FIRST printed category word, which is the
--         author's own primary; the secondary label ("Mind Over Matter", "Art") is dropped, not preserved
--         anywhere. Reversible: the old strings are in the comments below.
--   * 8 rows spell the Key Skill wrong: Theiving/Thieving for Thievery, Healing for Heal, Intimidation for
--     Intimidate. All 8 are Martial Power III rows too.
--
-- NOT TOUCHED, on purpose:
--   * ID_DRAG430_RITUAL_2 (Speak to the Youth Within) and ID_DRAG430_RITUAL_3 (Cross-World Self) carry
--     Key Skill 'None'. That is a statement, not a typo — the ritual takes no check — and the query-time
--     canon already keeps 'None' out of the chips.
--   * ID_FMP_RITUAL_233 (Drowsy Dust), ID_FMP_RITUAL_234 (Eyesting), ID_FMP_RITUAL_235 (Flashbang Powder),
--     all Dragon Magazine 373, have NO Key Skill line at all. Nothing in the text we hold names one, so they
--     stay empty rather than get a guess.
--
-- Both tables are patched: entries.fields is what the API reads, raw_elements.specifics is what a rebuild
-- would read back. Every statement is guarded on the exact value it replaces, so re-running is a no-op.

BEGIN;

-- ── Category: the one blank ──────────────────────────────────────────────────────────────────────────────
-- Foaming Plaster (Mordenkainen's Magnificent Emporium, level 1 alchemical formula, 70 gp). Source: its own
-- item row, "Foaming Plaster (Level 1)" (Magic Item Type 'Alchemical') — "you can use a minor action to
-- create an impression in the wet plaster of a footprint, a key, or a similar small object". Not volatile,
-- not an oil, not a poison, not curative; the corpus files utility alchemy of exactly this kind (Lockburst
-- Chalk, Tracking Dust, Sovereign Glue, Clearwater Solution) under 'Other', which is the convention the
-- other 52 alchemical formulas follow.
UPDATE entries
SET fields = jsonb_set(COALESCE(fields, '{}'::jsonb), '{Category}', '"Other"')
WHERE internal_id = 'ID_UNDR_MME_FOAMING_PLASTER_RITUAL'
  AND (fields->>'Category' IS NULL OR fields->>'Category' = '');

UPDATE raw_elements
SET specifics = jsonb_set(COALESCE(specifics, '{}'::jsonb), '{Category}', '"Other"')
WHERE internal_id = 'ID_UNDR_MME_FOAMING_PLASTER_RITUAL'
  AND (specifics->>'Category' IS NULL OR specifics->>'Category' = '');

-- ── Category: the 7 off-canon values ─────────────────────────────────────────────────────────────────────
-- 'binding' → 'Binding'. Casing only; 15 printed rituals already use 'Binding', and both rows are binding
-- practices by their own text (Blood Demand / Blood Oath: "create a single service involuntary oath";
-- Oath of Truth: "an extension of the Intimidation Influence ... keep the oath").
UPDATE entries
SET fields = jsonb_set(fields, '{Category}', '"Binding"')
WHERE internal_id IN ('ID_LAD_RITUAL_309', 'ID_LAD_RITUAL_309A')
  AND fields->>'Category' = 'binding';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Category}', '"Binding"')
WHERE internal_id IN ('ID_LAD_RITUAL_309', 'ID_LAD_RITUAL_309A')
  AND specifics->>'Category' = 'binding';

-- 'Martial Practice , Mind Over Matter' → 'Martial Practice' (ID_LAD_RITUAL_314, Awaken Magic Device) and
-- 'Martial Practice, Art' → 'Martial Practice' (ID_MARTIAL_ART_01 Chi Armor, ID_MARTIAL_ART_09 Sweeping
-- Deflection). 'Martial Practice' is what the other 22 practices in the corpus carry; the trailing label is
-- the Martial Power III sub-heading, not a category of its own.
UPDATE entries
SET fields = jsonb_set(fields, '{Category}', '"Martial Practice"')
WHERE internal_id IN ('ID_LAD_RITUAL_314', 'ID_MARTIAL_ART_01', 'ID_MARTIAL_ART_09')
  AND fields->>'Category' IN ('Martial Practice , Mind Over Matter', 'Martial Practice, Art');

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Category}', '"Martial Practice"')
WHERE internal_id IN ('ID_LAD_RITUAL_314', 'ID_MARTIAL_ART_01', 'ID_MARTIAL_ART_09')
  AND specifics->>'Category' IN ('Martial Practice , Mind Over Matter', 'Martial Practice, Art');

-- 'Exploration, Mind Over Matter' → 'Exploration' (ID_LAD_RITUAL_53, Breaching Ram: "You create a passage
-- through any solid material" — the same job as the 94 rituals filed under Exploration).
UPDATE entries
SET fields = jsonb_set(fields, '{Category}', '"Exploration"')
WHERE internal_id = 'ID_LAD_RITUAL_53'
  AND fields->>'Category' = 'Exploration, Mind Over Matter';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Category}', '"Exploration"')
WHERE internal_id = 'ID_LAD_RITUAL_53'
  AND specifics->>'Category' = 'Exploration, Mind Over Matter';

-- 'Warding, Exploration, Healing' → 'Warding' (ID_LAD_RITUAL_357, Transcendental Meditation — an extended
-- rest taken "fully aware of your surroundings"). First printed word; 'Healing' is not a category in this
-- corpus at all (the curative bucket is 'Restoration' for rituals, 'Curative' for formulas), so the tail
-- would have been a junk chip either way.
UPDATE entries
SET fields = jsonb_set(fields, '{Category}', '"Warding"')
WHERE internal_id = 'ID_LAD_RITUAL_357'
  AND fields->>'Category' = 'Warding, Exploration, Healing';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Category}', '"Warding"')
WHERE internal_id = 'ID_LAD_RITUAL_357'
  AND specifics->>'Category' = 'Warding, Exploration, Healing';

-- ── Key Skill typos ──────────────────────────────────────────────────────────────────────────────────────
-- Token-level replacement: three of the eight rows hold composites ("Intimidate or Theiving (no check)",
-- "Perception, Theiving or Streetwise (no check)", "Perception, Healing or Endurance"), so only the misspelt
-- word moves and the rest of the line — including the "(no check)" parenthetical the facet splitter strips —
-- is left exactly as printed. \y is a word boundary, so 'Healing' inside a longer word is not touched.
--
-- Theiving / Thieving → Thievery:
--   ID_LAD_RITUAL_60   4th Dimensional Packing  'Thieving, Dungeoneering'
--   ID_LAD_RITUAL_314  Awaken Magic Device      'Intimidate or Theiving (no check)'
--   ID_FMP_RITUAL_314  Trained Preparedness     'Perception, Theiving or Streetwise (no check)'
UPDATE entries
SET fields = jsonb_set(fields, '{Key Skill}',
      to_jsonb(regexp_replace(fields->>'Key Skill', '\y(Theiving|Thieving|Thievary)\y', 'Thievery', 'gi')))
WHERE internal_id IN ('ID_LAD_RITUAL_60', 'ID_LAD_RITUAL_314', 'ID_FMP_RITUAL_314')
  AND fields->>'Key Skill' ~* '\y(Theiving|Thieving|Thievary)\y';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Key Skill}',
      to_jsonb(regexp_replace(specifics->>'Key Skill', '\y(Theiving|Thieving|Thievary)\y', 'Thievery', 'gi')))
WHERE internal_id IN ('ID_LAD_RITUAL_60', 'ID_LAD_RITUAL_314', 'ID_FMP_RITUAL_314')
  AND specifics->>'Key Skill' ~* '\y(Theiving|Thieving|Thievary)\y';

-- Healing → Heal (the skill is Heal; 'Healing' is not a 4e skill):
--   ID_LAD_RITUAL_256   Aura Manipulation                'Healing'
--   ID_MARTIAL_ART_02   Martial Technique: Zen Defense   'Insight, Healing'
--   ID_LAD_RITUAL_357   Transcendental Meditation        'Perception, Healing or Endurance'
UPDATE entries
SET fields = jsonb_set(fields, '{Key Skill}',
      to_jsonb(regexp_replace(fields->>'Key Skill', '\yHealing\y', 'Heal', 'gi')))
WHERE internal_id IN ('ID_LAD_RITUAL_256', 'ID_MARTIAL_ART_02', 'ID_LAD_RITUAL_357')
  AND fields->>'Key Skill' ~* '\yHealing\y';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Key Skill}',
      to_jsonb(regexp_replace(specifics->>'Key Skill', '\yHealing\y', 'Heal', 'gi')))
WHERE internal_id IN ('ID_LAD_RITUAL_256', 'ID_MARTIAL_ART_02', 'ID_LAD_RITUAL_357')
  AND specifics->>'Key Skill' ~* '\yHealing\y';

-- Intimidation → Intimidate (the skill is Intimidate):
--   ID_LAD_RITUAL_309   Blood Demand / Blood Oath  'Intimidation'
--   ID_LAD_RITUAL_309A  Oath of Truth              'Intimidation'
UPDATE entries
SET fields = jsonb_set(fields, '{Key Skill}',
      to_jsonb(regexp_replace(fields->>'Key Skill', '\yIntimidation\y', 'Intimidate', 'gi')))
WHERE internal_id IN ('ID_LAD_RITUAL_309', 'ID_LAD_RITUAL_309A')
  AND fields->>'Key Skill' ~* '\yIntimidation\y';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Key Skill}',
      to_jsonb(regexp_replace(specifics->>'Key Skill', '\yIntimidation\y', 'Intimidate', 'gi')))
WHERE internal_id IN ('ID_LAD_RITUAL_309', 'ID_LAD_RITUAL_309A')
  AND specifics->>'Key Skill' ~* '\yIntimidation\y';

-- ── Verification ─────────────────────────────────────────────────────────────────────────────────────────
-- V1: no ritual is left without a Category, and no Key Skill still holds a typo.
-- Expect: rituals 395, blank_category 0, typo_key_skill 0.
SELECT count(*)                                                                             AS rituals,
       count(*) FILTER (WHERE fields->>'Category' IS NULL OR fields->>'Category' = '')      AS blank_category,
       count(*) FILTER (WHERE fields->>'Key Skill' ~* '\y(Theiving|Thieving|Thievary|Healing|Intimidation)\y')
                                                                                            AS typo_key_skill
FROM entries
WHERE category = 'ritual';

-- V2: every Category value in use is one of the 16 canonical ones — no lowercase twin, no compound.
-- Expect 16 rows and nothing else: Exploration 100, Warding 42, Creation 36, Divination 35, Martial Practice
-- 32, Travel 26, Deception 21, Restoration 21, Binding 18, Volatile 17, Other 16, Scrying 9, Curative 7,
-- Oil 7, Poison 7, Teleportation 1 — 395 rows in all.
SELECT fields->>'Category' AS category, count(*) AS rows
FROM entries
WHERE category = 'ritual'
GROUP BY 1
ORDER BY 2 DESC, 1;

-- V3: the 15 rows this migration touches, after the fact.
SELECT internal_id, name, fields->>'Category' AS category, fields->>'Key Skill' AS key_skill
FROM entries
WHERE internal_id IN (
  'ID_UNDR_MME_FOAMING_PLASTER_RITUAL',
  'ID_LAD_RITUAL_309', 'ID_LAD_RITUAL_309A', 'ID_LAD_RITUAL_314', 'ID_LAD_RITUAL_53',
  'ID_MARTIAL_ART_01', 'ID_MARTIAL_ART_09', 'ID_LAD_RITUAL_357',
  'ID_LAD_RITUAL_60', 'ID_LAD_RITUAL_256', 'ID_MARTIAL_ART_02', 'ID_FMP_RITUAL_314'
)
ORDER BY internal_id;

-- V4: entries and raw_elements agree on both fields for the rows this migration touched, so a rebuild reads
-- back what the API serves. Expect 0 rows. (Scoped to those 12 ids on purpose — prod carries ~500 hand
-- curation patches and an unscoped comparison would report every one of them as a difference.)
SELECT e.internal_id, e.fields->>'Category' AS e_cat, r.specifics->>'Category' AS r_cat,
       e.fields->>'Key Skill' AS e_ks, r.specifics->>'Key Skill' AS r_ks
FROM entries e
JOIN raw_elements r ON r.internal_id = e.internal_id
WHERE e.internal_id IN (
  'ID_UNDR_MME_FOAMING_PLASTER_RITUAL',
  'ID_LAD_RITUAL_309', 'ID_LAD_RITUAL_309A', 'ID_LAD_RITUAL_314', 'ID_LAD_RITUAL_53',
  'ID_MARTIAL_ART_01', 'ID_MARTIAL_ART_09', 'ID_LAD_RITUAL_357',
  'ID_LAD_RITUAL_60', 'ID_LAD_RITUAL_256', 'ID_MARTIAL_ART_02', 'ID_FMP_RITUAL_314'
)
  AND (COALESCE(e.fields->>'Category', '') IS DISTINCT FROM COALESCE(r.specifics->>'Category', '')
    OR COALESCE(e.fields->>'Key Skill', '') IS DISTINCT FROM COALESCE(r.specifics->>'Key Skill', ''));

COMMIT;
