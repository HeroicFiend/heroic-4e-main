-- 020: Hybrid trained skills — 3, not 4 (PHB3 p.135).
--
-- "Trained Skills: You gain three trained skills, chosen from your list of
--  class skills." The CB data's internal Hybrid class scaffold carried a
-- Skill Training select with number="4", so every hybrid character got an
-- extra trained skill (reported by a user, dnd-discord, 2026-07-28).
-- Hybrid class entries that grant EXTRA skills do so via their own rules and
-- are unaffected by this correction.
--
-- Idempotent: rewrites the full rules array for the one scaffold entry.

UPDATE raw_elements
SET rules = '[{"tag": "select", "attrs": {"type": "Hybrid Class", "number": "2"}}, {"tag": "select", "attrs": {"type": "Skill Training", "number": "3", "Category": "$$HYBRID"}}]'::jsonb
WHERE internal_id = 'ID_INTERNAL_CLASS_HYBRID'
  AND rules::text LIKE '%"number": "4"%';
