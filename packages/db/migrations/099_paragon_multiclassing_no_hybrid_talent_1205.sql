-- 099: Paragon Multiclassing gives a hybrid no Hybrid Talent (0.8.363; tracker zkYg1hhH2lfP9l3oyxiW —
-- "If the character is a hybrid, selecting paragon multiclassing brings up the same selection as paragon hybrid, i.e.,
-- you can select a hybrid talent feat instead of switching an at-will power", 2026-11-30).
--
-- The two options, as printed:
--  - Paragon Multiclassing (Player's Handbook p.209; ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING): "At 11th level,
--    you can choose to replace one of your at-will powers with an at-will power from your second class. In place of
--    the paragon path encounter power gained at 11th level, you can select any encounter power of 7th level or lower
--    from your second class." (utility 10 at 12th, daily 19 at 20th; the psionic variants). Nothing about Hybrid Talent.
--  - Paragon Tier Hybrids (Player's Handbook 3 p.135, Rules Compendium p.87; ID_INTERNAL_PARAGON_PATH_PARAGON_HYBRID):
--    "At 11th level, you gain Hybrid Talent as a bonus feat, even if you already have it." — this option alone.
-- The Paragon Multiclassing element carries `grant ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT type=Feat Level=11
-- requires=ID_INTERNAL_CLASS_HYBRID`, so a hybrid who took it was handed Paragon Hybrid Talent's "$$HYBRID" Class
-- Feature pick on the Paragon step — the Paragon Hybrid option's choice — beside the at-will swap the book gives.
-- This drops that one grant (the swap, the three power picks and the psionic rules stay). A hybrid's at-will swap
-- still keeps PHB3's "you must retain at least one power from both of your classes": with one at-will from each
-- class there is nothing to swap; a third at-will (a human's bonus at-will) can be.
--
-- A hybrid character already saved with a Paragon Hybrid Talent pick under Paragon Multiclassing keeps the answer in
-- its saved choices; with the grant gone the pick is no longer asked for and applies nothing.
--
-- Static data: the element is served by /api/interpreter/entry-bundle (not the exported scaffolding); no re-export.
--
-- Idempotent: each statement is guarded; a re-run changes 0 rows. Expected on prod: 1 / 1 / 0-1; on a re-run 0 / 0 / 0.
BEGIN;

-- 1. raw_elements (the interpreter bundle): drop the hybrid-gated Paragon Hybrid Talent grant.
UPDATE raw_elements
SET rules = (
  SELECT COALESCE(jsonb_agg(r ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(r, ord)
  WHERE NOT (r->>'tag' = 'grant' AND r->'attrs'->>'name' = 'ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT')
)
WHERE internal_id = 'ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) r
    WHERE r->>'tag' = 'grant' AND r->'attrs'->>'name' = 'ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT'
  );

-- 2. entries.rules_text (display only): the same grant's words.
UPDATE entries
SET rules_text = NULLIF(regexp_replace(regexp_replace(rules_text, 'Grant: ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT \(Feat\)(; )?', '', 'g'), ';\s*$', ''), '')
WHERE internal_id = 'ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING'
  AND rules_text ~ 'Grant: ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT \(Feat\)';

-- 3. The compendium graph row (the entry page lists Paragon Hybrid Talent under what Paragon Multiclassing grants).
DELETE FROM entry_relationships er
USING entries ef, entries et
WHERE er.from_entry_id = ef.id AND er.to_entry_id = et.id AND er.relationship = 'grants'
  AND ef.internal_id = 'ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING'
  AND et.internal_id = 'ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT';

COMMIT;
