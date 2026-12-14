-- 065: Hybrid Cavalier + Hybrid Blackguard were missing their at-will Power
-- select (Reddit 2026-08-26: "hybrid Cav only gives you one at
-- will selection instead of two, and insists Paladin at wills aren't
-- eligible"). Every official FMP hybrid half carries
--   select Power "Power At-Will 1" Category="$$CLASS,at-will,1"
-- but the community-era CDJ Essentials hybrids shipped without it, so the
-- Cavalier/Blackguard half contributed no at-will pick at all. The $$CLASS
-- category resolves through the half's parent class (Cavalier -> Paladin,
-- 0.8.127 _ParentClass mapping), which is exactly the Dragon-article rule:
-- the pick comes from the paladin at-will list.
-- Hybrid Binder (40006) and Hybrid Executioner (40001) also lack Power
-- selects but their articles' at-will rules differ — deliberately NOT
-- touched until verified against the books.
-- Guarded: skips any row that already has a Power select. Idempotent.

UPDATE raw_elements
SET rules = rules || jsonb_build_array(jsonb_build_object(
  'tag', 'select',
  'attrs', jsonb_build_object(
    'name', 'Power At-Will 1',
    'type', 'Power',
    'number', '1',
    'Category', '$$CLASS,at-will,1'
  )
))
WHERE internal_id IN ('ID_CDJ_HYBRID_CLASS_40003', 'ID_CDJ_HYBRID_CLASS_40004')
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) elem
    WHERE elem->>'tag' = 'select' AND elem->'attrs'->>'type' = 'Power'
  );
