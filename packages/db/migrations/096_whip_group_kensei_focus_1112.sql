-- 096: two weapon-data tickets from a user (0.8.359, 2026-11-12).
--
-- 1. tracker PjcL3MPb2OOgDT7wnIh3 — "Whip does not have a weapon group": the Whip (ID_FMP_WEAPON_31, Dragon Magazine
--    368) carries Group "Whip", a group the game does not have; its own printed text, in the same row, says
--    "Group: Flail (Weapons in the flail group have a flexible material…)", and Whip (Large) carries "Flail". Everything
--    that reads a weapon's groups (Flail Expertise, group-keyed feats and powers, the delve) read "whip" and matched
--    nothing. Checked against prod's API (2026-11-12): of 252 weapon rows this is the only one whose Group field
--    disagrees with the Group paragraph of its own Full Text.
--
-- 2. tracker YHOO8fLh1P5oWY97xtm8 — "Kusari-gama is not an option in the kensei weapon focus list": Kensei Focus
--    (ID_FMP_CLASS_FEATURE_452: "a +1 bonus to weapon attack rolls with a melee weapon of your choice") is a select
--    over one element per weapon ("Kensei Focus Longsword": +1 "<weapon>,weapon:attack"; +4 "<weapon>,weapon:damage"
--    with Kensei Mastery). The 84 elements prod serves are the list as the Character Builder last shipped it; melee
--    weapons that have no element cannot be chosen. This adds one for each melee weapon entry that has none
--    (22 — the "(Large)" copies and the secondary ends of double weapons follow the list as it stands, which has
--    neither):
--   Blade of Chaos  (ID_FMP_WEAPON_171, Heroes of the Elemental Chaos)
--   Boar Tusk  (ID_INTERNAL_WEAPON_BOAR_TUSK, Dragon Magazine 378)
--   Climbing Claw  (ID_INTERNAL_WEAPON_CLIMBING_CLAW, Adventurer's Vault)
--   Dragontooth Shield (heroic tier)  (ID_INTERNAL_WEAPON_DRAGONTOOTH_SHIELD_(HEROIC_TIER), Dragon Magazine 385)
--   Feral Armor Claw  (ID_INTERNAL_WEAPON_FERAL_ARMOR_CLAW, Dragon Magazine 369)
--   Fey Pact of the White Well Weapon  (ID_WOG_HEXBLADE_TRAIT_WEAPON_4, Player Essentials: Heroes of the Forgotten Kingdoms)
--   Fey Pact Weapon  (ID_WOG_HEXBLADE_TRAIT_WEAPON_1, Player Essentials: Heroes of the Forgotten Kingdoms)
--   Fighting Shield (heroic tier)  (ID_INTERNAL_WEAPON_FIGHTING_SHIELD_(HEROIC_TIER), Dragon Magazine 385)
--   Gloom Pact Weapon  (ID_FMP_WEAPON_163, Player Essentials: Heroes of Shadow)
--   Infernal Pact Weapon  (ID_WOG_HEXBLADE_TRAIT_WEAPON_2, Player Essentials: Heroes of the Forgotten Kingdoms)
--   Kusari-gama  (ID_FMP_WEAPON_D404_CAA_1, Dragon Magazine 404)
--   Lance  (ID_TIV_WEAPON_MORDS_MAG_EMP_03, Mordenkainen's Magnificent Emporium)
--   Light Mace  (ID_TIV_WEAPON_MORDS_MAG_EMP_01, Mordenkainen's Magnificent Emporium)
--   Pike  (ID_TIV_WEAPON_MORDS_MAG_EMP_05, Mordenkainen's Magnificent Emporium)
--   Rod of Seven Parts (Weapon)  (ID_INTERNAL_WEAPON_ROD_OF_SEVEN_PARTS_(WEAPON), Dungeon Master's Guide 2)
--   Serrated Pick  (ID_TIV_WEAPON_MORDS_MAG_EMP_04, Mordenkainen's Magnificent Emporium)
--   Shadowblade  (ID_INTERNAL_WEAPON_SHADOWBLADE, Dragon Magazine 379)
--   Short Spear  (ID_TIV_WEAPON_MORDS_MAG_EMP_02, Mordenkainen's Magnificent Emporium)
--   Soul Shield (paragon tier)  (ID_INTERNAL_WEAPON_SOUL_SHIELD_(PARAGON_TIER), Dragon Magazine 385)
--   Star Pact Weapon  (ID_WOG_HEXBLADE_TRAIT_WEAPON_3, Player Essentials: Heroes of the Forgotten Kingdoms)
--   Sun Shield (paragon tier)  (ID_INTERNAL_WEAPON_SUN_SHIELD_(PARAGON_TIER), Dragon Magazine 385)
--   Zadatl  (ID_FMP_WEAPON_158, Dragon Magazine 391)
--    Each is the Longsword element with the weapon's name in it — the same level, tier, source book and rule shape —
--    marked h4e_authored. The delve reads the pick by the weapon's NAME (riderChoice1106.ts), as it does for the 84.
--
-- Idempotent: every statement is guarded; a re-run changes 0 rows.
-- Expected on prod: 1 / 1 / 22 / 22 / 22; on a re-run 0 / 0 / 0 / 0 / 0.
BEGIN;

-- 1a. entries: the Whip's group.
UPDATE entries
SET fields = jsonb_set(fields, '{Group}', '"Flail"'::jsonb)
WHERE internal_id = 'ID_FMP_WEAPON_31' AND fields->>'Group' = 'Whip';

-- 1b. raw_elements (the interpreter bundle reads specifics).
UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Group}', '"Flail"'::jsonb)
WHERE internal_id = 'ID_FMP_WEAPON_31' AND specifics->>'Group' = 'Whip';

-- 2a. entries: one Kensei Focus element per weapon, copied from the Longsword's.
INSERT INTO entries (
  internal_id, category, name, level, tier, source_book, source_book_id, keywords, fields, description, rules_text,
  search_text, source_system, is_homebrew
)
SELECT
  v.id, e.category, 'Kensei Focus ' || v.weapon, e.level, e.tier, e.source_book, e.source_book_id, e.keywords, e.fields,
  v.descr,
  '+1 ' || v.weapon || ',weapon:attack; +4 ' || v.weapon || ',weapon:damage',
  'Kensei Focus ' || v.weapon || ' ' || e.source_book || ' Level 11 ' || v.descr,
  'h4e_authored', false
FROM entries e
CROSS JOIN (VALUES
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_BLADE_OF_CHAOS', 'Blade of Chaos', 'You gain a +1 bonus to weapon attack rolls with a Blade of Chaos.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_BOAR_TUSK', 'Boar Tusk', 'You gain a +1 bonus to weapon attack rolls with a Boar Tusk.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_CLIMBING_CLAW', 'Climbing Claw', 'You gain a +1 bonus to weapon attack rolls with a Climbing Claw.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_DRAGONTOOTH_SHIELD_HEROIC_TIER', 'Dragontooth Shield (heroic tier)', 'You gain a +1 bonus to weapon attack rolls with a Dragontooth Shield (heroic tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FERAL_ARMOR_CLAW', 'Feral Armor Claw', 'You gain a +1 bonus to weapon attack rolls with a Feral Armor Claw.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FEY_PACT_OF_THE_WHITE_WELL_WEAPON', 'Fey Pact of the White Well Weapon', 'You gain a +1 bonus to weapon attack rolls with a Fey Pact of the White Well Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FEY_PACT_WEAPON', 'Fey Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with a Fey Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FIGHTING_SHIELD_HEROIC_TIER', 'Fighting Shield (heroic tier)', 'You gain a +1 bonus to weapon attack rolls with a Fighting Shield (heroic tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_GLOOM_PACT_WEAPON', 'Gloom Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with a Gloom Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_INFERNAL_PACT_WEAPON', 'Infernal Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with an Infernal Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_KUSARI_GAMA', 'Kusari-gama', 'You gain a +1 bonus to weapon attack rolls with a Kusari-gama.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_LANCE', 'Lance', 'You gain a +1 bonus to weapon attack rolls with a Lance.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_LIGHT_MACE', 'Light Mace', 'You gain a +1 bonus to weapon attack rolls with a Light Mace.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_PIKE', 'Pike', 'You gain a +1 bonus to weapon attack rolls with a Pike.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_ROD_OF_SEVEN_PARTS_WEAPON', 'Rod of Seven Parts (Weapon)', 'You gain a +1 bonus to weapon attack rolls with a Rod of Seven Parts (Weapon).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SERRATED_PICK', 'Serrated Pick', 'You gain a +1 bonus to weapon attack rolls with a Serrated Pick.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SHADOWBLADE', 'Shadowblade', 'You gain a +1 bonus to weapon attack rolls with a Shadowblade.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SHORT_SPEAR', 'Short Spear', 'You gain a +1 bonus to weapon attack rolls with a Short Spear.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SOUL_SHIELD_PARAGON_TIER', 'Soul Shield (paragon tier)', 'You gain a +1 bonus to weapon attack rolls with a Soul Shield (paragon tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_STAR_PACT_WEAPON', 'Star Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with a Star Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SUN_SHIELD_PARAGON_TIER', 'Sun Shield (paragon tier)', 'You gain a +1 bonus to weapon attack rolls with a Sun Shield (paragon tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_ZADATL', 'Zadatl', 'You gain a +1 bonus to weapon attack rolls with a Zadatl.')
) AS v(id, weapon, descr)
WHERE e.internal_id = 'ID_INTERNAL_CLASS_FEATURE_KENSEI_FOCUS_LONGSWORD'
  AND NOT EXISTS (SELECT 1 FROM entries x WHERE x.internal_id = v.id)
  AND NOT EXISTS (SELECT 1 FROM entries x WHERE x.category = 'class-feature' AND lower(x.name) = lower('Kensei Focus ' || v.weapon));

-- 2b. raw_elements: the element the select lists (category_refs) and the rules the builder applies.
INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category, source_book, specifics, rules, category_refs, narrative_text, raw_xml
)
SELECT
  r.import_run_id, v.id, 'Kensei Focus ' || v.weapon, r.element_type, r.category, r.source_book, r.specifics,
  jsonb_build_array(
    jsonb_build_object('tag', 'statadd', 'attrs', jsonb_build_object('name', v.weapon || ',weapon:attack', 'value', '+1')),
    jsonb_build_object('tag', 'statadd', 'attrs', jsonb_build_object('name', v.weapon || ',weapon:damage', 'value', '+4', 'requires', 'Kensei Mastery'))
  ),
  r.category_refs, v.descr,
  '<!-- authored by Heroic4e migration 096: Kensei Focus for a melee weapon the Character Builder list lacks, copied from ID_INTERNAL_CLASS_FEATURE_KENSEI_FOCUS_LONGSWORD -->'
FROM raw_elements r
CROSS JOIN (VALUES
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_BLADE_OF_CHAOS', 'Blade of Chaos', 'You gain a +1 bonus to weapon attack rolls with a Blade of Chaos.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_BOAR_TUSK', 'Boar Tusk', 'You gain a +1 bonus to weapon attack rolls with a Boar Tusk.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_CLIMBING_CLAW', 'Climbing Claw', 'You gain a +1 bonus to weapon attack rolls with a Climbing Claw.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_DRAGONTOOTH_SHIELD_HEROIC_TIER', 'Dragontooth Shield (heroic tier)', 'You gain a +1 bonus to weapon attack rolls with a Dragontooth Shield (heroic tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FERAL_ARMOR_CLAW', 'Feral Armor Claw', 'You gain a +1 bonus to weapon attack rolls with a Feral Armor Claw.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FEY_PACT_OF_THE_WHITE_WELL_WEAPON', 'Fey Pact of the White Well Weapon', 'You gain a +1 bonus to weapon attack rolls with a Fey Pact of the White Well Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FEY_PACT_WEAPON', 'Fey Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with a Fey Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_FIGHTING_SHIELD_HEROIC_TIER', 'Fighting Shield (heroic tier)', 'You gain a +1 bonus to weapon attack rolls with a Fighting Shield (heroic tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_GLOOM_PACT_WEAPON', 'Gloom Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with a Gloom Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_INFERNAL_PACT_WEAPON', 'Infernal Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with an Infernal Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_KUSARI_GAMA', 'Kusari-gama', 'You gain a +1 bonus to weapon attack rolls with a Kusari-gama.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_LANCE', 'Lance', 'You gain a +1 bonus to weapon attack rolls with a Lance.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_LIGHT_MACE', 'Light Mace', 'You gain a +1 bonus to weapon attack rolls with a Light Mace.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_PIKE', 'Pike', 'You gain a +1 bonus to weapon attack rolls with a Pike.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_ROD_OF_SEVEN_PARTS_WEAPON', 'Rod of Seven Parts (Weapon)', 'You gain a +1 bonus to weapon attack rolls with a Rod of Seven Parts (Weapon).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SERRATED_PICK', 'Serrated Pick', 'You gain a +1 bonus to weapon attack rolls with a Serrated Pick.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SHADOWBLADE', 'Shadowblade', 'You gain a +1 bonus to weapon attack rolls with a Shadowblade.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SHORT_SPEAR', 'Short Spear', 'You gain a +1 bonus to weapon attack rolls with a Short Spear.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SOUL_SHIELD_PARAGON_TIER', 'Soul Shield (paragon tier)', 'You gain a +1 bonus to weapon attack rolls with a Soul Shield (paragon tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_STAR_PACT_WEAPON', 'Star Pact Weapon', 'You gain a +1 bonus to weapon attack rolls with a Star Pact Weapon.'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_SUN_SHIELD_PARAGON_TIER', 'Sun Shield (paragon tier)', 'You gain a +1 bonus to weapon attack rolls with a Sun Shield (paragon tier).'),
  ('ID_H4E_CLASS_FEATURE_KENSEI_FOCUS_ZADATL', 'Zadatl', 'You gain a +1 bonus to weapon attack rolls with a Zadatl.')
) AS v(id, weapon, descr)
WHERE r.internal_id = 'ID_INTERNAL_CLASS_FEATURE_KENSEI_FOCUS_LONGSWORD'
  AND EXISTS (SELECT 1 FROM entries x WHERE x.internal_id = v.id)
  AND NOT EXISTS (SELECT 1 FROM raw_elements x WHERE x.internal_id = v.id);

-- 2c. the compendium graph (the feature's "options" list on its entry page), as the 84 have it.
INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship, metadata)
SELECT ef.id, et.id, 'class_feature_of', '{}'::jsonb
FROM entries ef
JOIN entries et ON et.internal_id = 'ID_FMP_CLASS_FEATURE_452'
WHERE ef.internal_id LIKE 'ID\_H4E\_CLASS\_FEATURE\_KENSEI\_FOCUS\_%'
ON CONFLICT (from_entry_id, to_entry_id, relationship) DO NOTHING;

COMMIT;
