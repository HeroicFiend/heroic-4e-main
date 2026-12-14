-- 093: hybrid executioner and hybrid blackguard data (0.8.351; lane B-HYB2, OWED-1105 item 26; a user's ticket
-- RFacxYZDQIPg6sgB6tak, a user's q3x1XcOywpW4uTX0gTuE).
--
-- 1. "Hybrid Poison Use 1". Poison Use (Hybrid) (ID_CDJ_CLASS_FEATURE_40012, Dragon 400): "You do not start with access to
--    any poison recipes. When you gain a daily attack power, you can instead opt to learn a poison recipe." A hybrid gains
--    a daily attack power at 1st level, but the compendium's daily-slot stand-ins start at 5 (ID_CDJ_POWER_40006 "Hybrid
--    Poison Use 5" … 40011 "… 29"), so a level-1 hybrid executioner could not take a recipe in its first daily slot.
--    Authored as a copy of the level-5 row (entries + raw_elements) with level 1 and the "Assassin Poison,1" recipe
--    select; internal id ID_H4E_POWER_HYBRID_POISON_USE_1 (not a CDJ number, so a later import cannot collide).
--
-- 2. The hybrid vices' at-will. Spirit of Vice (Hybrid) (ID_CDJ_CLASS_FEATURE_HYBRID_SPIRIT_OF_VICE): "You choose a vice
--    and gain the benefit of the Spirit of Vice class feature, except that the benefit applies only to your paladin
--    powers and paladin paragon path powers." The blackguard's Spirit of Vice is "You gain a benefit associated with your
--    vice"; its at-will is a SEPARATE class feature (Vice At-Will Power, ID_FMP_CLASS_FEATURE_3568: "You gain an at-will
--    attack power associated with your vice") that the hybrid's feature list (Dark Menace, Dread Smite, Spirit of Vice)
--    does not include. The CDJ hybrid vice packages nonetheless grant the vice's at-will (Vice of Fury (Hybrid) →
--    Ferocious Strike ID_FMP_POWER_13843; Vice of Domination (Hybrid) → Dominator's Strike ID_FMP_POWER_13837), and since
--    migration 065 the Hybrid Blackguard row also carries the PHB3 hybrid at-will select ("$$CLASS,at-will,1", one
--    paladin at-will) — three at-will attack powers for a hybrid, where PHB3 gives two (one from each class). The select is
--    the hybrid rule; the package grant is what the text does not give. Removed from the two hybrid packages only (the
--    full blackguard's packages, ID_FMP_TRAIT_PACKAGE_815 / 816, are untouched — the full class has Vice At-Will Power).
--    A hybrid blackguard who wants the vice's strike picks it in the paladin at-will slot (it is a paladin at-will).
--    The Hybrid Cavalier's virtue packages have the same shape (Vengeful Strike / Strike of Hope) — NOT touched here: the
--    Spirit of Virtue (Hybrid) text in the data is the full feature's ("Your choice of virtue determines some of your
--    class features"), so the book check is still owed.
--
-- Idempotent: each statement is guarded and a re-run changes 0 rows.

BEGIN;

-- 1a. entries (the picker reads class_name / level / power_usage / prereqs here).
INSERT INTO entries (
  internal_id, category, name, level, tier, source_book, source_book_id, keywords, action_type, power_usage, power_type,
  fields, flavor, description, rules_text, search_text, source_system, class_name, attack_type, display_text,
  short_description, prereqs, print_prereqs, is_homebrew
)
SELECT
  'ID_H4E_POWER_HYBRID_POISON_USE_1', e.category, 'Hybrid Poison Use 1', 1, e.tier, e.source_book, e.source_book_id,
  e.keywords, e.action_type, e.power_usage, e.power_type,
  (e.fields || jsonb_build_object(
    'Level', '1',
    'Special', 'This power grants access to the Level 1 Poison Use class feature for Hybrid Executioners. It has no other effect. Consider hiding it on your character sheet to avoid confusion.'
  )),
  e.flavor, e.description, e.rules_text,
  replace(replace(e.search_text, 'Hybrid Poison Use 5', 'Hybrid Poison Use 1'), 'Level 5', 'Level 1'),
  'h4e_authored', e.class_name, e.attack_type, e.display_text, e.short_description, e.prereqs, e.print_prereqs, false
FROM entries e
WHERE e.internal_id = 'ID_CDJ_POWER_40006'
  AND NOT EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_H4E_POWER_HYBRID_POISON_USE_1');

-- 1b. raw_elements (the interpreter bundle — its recipe select — is read here).
INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category, source_book, prereqs, print_prereqs, flavor,
  specifics, rules, category_refs, raw_xml
)
SELECT
  r.import_run_id, 'ID_H4E_POWER_HYBRID_POISON_USE_1', 'Hybrid Poison Use 1', r.element_type, r.category, r.source_book,
  r.prereqs, r.print_prereqs, r.flavor,
  (r.specifics || jsonb_build_object(
    'Level', '1',
    'Special', 'This power grants access to the Level 1 Poison Use class feature for Hybrid Executioners. It has no other effect. Consider hiding it on your character sheet to avoid confusion.'
  )),
  '[{"tag":"select","attrs":{"type":"Class Feature","number":"1","Category":"Assassin Poison,1"}}]'::jsonb,
  array_replace(r.category_refs, '5', '1'),
  '<!-- authored by Heroic4e migration 093: Dragon 400 Poison Use (Hybrid) at 1st level, copied from ID_CDJ_POWER_40006 -->'
FROM raw_elements r
WHERE r.internal_id = 'ID_CDJ_POWER_40006'
  AND EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_H4E_POWER_HYBRID_POISON_USE_1')
  AND NOT EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_H4E_POWER_HYBRID_POISON_USE_1');

-- 2a. raw_elements: drop the vice at-will grant from the two HYBRID vice packages.
UPDATE raw_elements r
SET rules = (
  SELECT COALESCE(jsonb_agg(n ORDER BY i), '[]'::jsonb)
  FROM jsonb_array_elements(r.rules) WITH ORDINALITY AS t(n, i)
  WHERE NOT (n->>'tag' = 'grant' AND n->'attrs'->>'type' = 'Power'
             AND n->'attrs'->>'name' IN ('ID_FMP_POWER_13843', 'ID_FMP_POWER_13837'))
)
WHERE r.internal_id IN ('ID_CDJ_TRAIT_PACKAGE_HYBRID_FURY', 'ID_CDJ_TRAIT_PACKAGE_HYBRID_DOMINATION')
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.rules) n
    WHERE n->>'tag' = 'grant' AND n->'attrs'->>'type' = 'Power'
      AND n->'attrs'->>'name' IN ('ID_FMP_POWER_13843', 'ID_FMP_POWER_13837')
  );

-- 2b. entries.rules_text (display only) — the same grant's words.
UPDATE entries
SET rules_text = NULLIF(regexp_replace(regexp_replace(rules_text, 'Grant: ID_FMP_POWER_138(43|37) \(Power\)(; )?', '', 'g'), ';\s*$', ''), '')
WHERE internal_id IN ('ID_CDJ_TRAIT_PACKAGE_HYBRID_FURY', 'ID_CDJ_TRAIT_PACKAGE_HYBRID_DOMINATION')
  AND rules_text ~ 'Grant: ID_FMP_POWER_138(43|37) \(Power\)';

COMMIT;
