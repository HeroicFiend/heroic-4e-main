-- 086: Practiced Study hands over its free martial practice (0.8.342; follow-up to 083, tracker KLfWOjlS0AFYYdHDIVVY).
--
-- 083 authored the feat as an `entries` row only — "You can master and perform martial practices. You learn one
-- martial practice of your level or lower." — so it unlocked the 32 martial practices on the Rituals step, but the
-- practice it gives was picked there like any other acquisition. A class's free rituals work through the class's own
-- `Free Rituals` textstring (the Rituals step reads it for the free-pick budget, the banner and the level cap); the
-- feat now carries the same kind of line for its practice, `Free Martial Practices`, in the rule row the interpreter
-- evaluates (it had none, so the taken feat was never evaluated or granted either). The value is the feat's own
-- benefit sentence; the step reads the count and "of your level or lower" off it.
--
-- Idempotent: the row is inserted only when absent, and the line appended only when the row lacks it.

BEGIN;

INSERT INTO raw_elements (
  import_run_id, internal_id, name, element_type, category,
  source_book, specifics, rules, raw_xml
)
SELECT
  (SELECT import_run_id FROM raw_elements WHERE internal_id = 'ID_FMP_FEAT_171' LIMIT 1),
  'ID_IWS_FEAT_MARTIALPOWER2-1', 'Practiced Study', 'Feat', 'feat',
  'Martial Power 2',
  '{"Tier": "Heroic", "Short Description": "Master and perform martial practices"}'::jsonb,
  '[{"tag":"textstring","attrs":{"name":"Free Martial Practices","value":"You learn one martial practice of your level or lower."}}]'::jsonb,
  '<!-- authored by Heroic4e migration 086; Martial Power 2, Practiced Study (entries row: migration 083) -->'
WHERE EXISTS (SELECT 1 FROM entries WHERE internal_id = 'ID_IWS_FEAT_MARTIALPOWER2-1')
  AND NOT EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_IWS_FEAT_MARTIALPOWER2-1')
  -- An empty database lacks the row copied from; the data pack carries this row there.
  AND EXISTS (SELECT 1 FROM raw_elements WHERE internal_id = 'ID_FMP_FEAT_171');

UPDATE raw_elements
SET rules = COALESCE(rules, '[]'::jsonb) || '[{"tag":"textstring","attrs":{"name":"Free Martial Practices","value":"You learn one martial practice of your level or lower."}}]'::jsonb
WHERE internal_id = 'ID_IWS_FEAT_MARTIALPOWER2-1'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(rules, '[]'::jsonb)) n
    WHERE n->>'tag' = 'textstring' AND n->'attrs'->>'name' = 'Free Martial Practices'
  );

COMMIT;
