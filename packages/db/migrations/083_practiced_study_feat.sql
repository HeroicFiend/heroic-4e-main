-- 083: the Practiced Study feat (0.8.341; tracker KLfWOjlS0AFYYdHDIVVY).
--
-- Martial Power 2's gateway feat for martial practices is absent from the Character Builder data this compendium is
-- built from, while the 32 martial practices themselves are present (category "Martial Practice" under rituals) and the
-- builder's Rituals step already gates them on a feat of this name. Authored here from the book's summary — "You can
-- master and perform martial practices. You learn one martial practice of your level or lower." — with its
-- prerequisite ("Any martial class"); the chosen practice is picked on the Rituals step like a Ritual Caster's. Idempotent.

BEGIN;

INSERT INTO entries (
  id, internal_id, name, category, source_system, source_book, tier,
  fields, short_description, description, prereqs, print_prereqs, is_homebrew
)
SELECT
  gen_random_uuid(), 'ID_IWS_FEAT_MARTIALPOWER2-1', 'Practiced Study', 'feat',
  'h4e_iws_authored', 'Martial Power 2', 'heroic',
  '{"Tier": "Heroic", "Short Description": "Master and perform martial practices"}'::jsonb,
  'Master and perform martial practices',
  'You can master and perform martial practices. You learn one martial practice of your level or lower.',
  'Any martial class',
  'Any martial class',
  false
WHERE NOT EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_IWS_FEAT_MARTIALPOWER2-1')
  AND NOT EXISTS (SELECT 1 FROM entries WHERE category = 'feat' AND lower(name) = 'practiced study');

COMMIT;
