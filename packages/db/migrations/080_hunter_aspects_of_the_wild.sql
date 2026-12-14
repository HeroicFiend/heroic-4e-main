-- 080: the Hunter's Aspects of the Wild pick lists all eleven aspects (0.8.336; tracker
-- JlkRshjTy5AmMQQqDyjm — "Did not give me the option Charging Ram, Hungry Shark, and Soaring Hawk").
--
-- The Hunter (HotFK) is community-authored class data: its level-1 feature "Aspects of the Wild (Hunter)"
-- (ID_DBB_CLASS_FEATURE_100014; also the level-7 and level-17 "one additional aspect" picks) is a
-- <select type="Power" number="2" category="ID_DBB_CLASS_FEATURE_100014"/>, and getCategoryOptions lists the powers
-- whose raw_elements.category_refs carry that id. Eight aspects carry it (Cunning Fox, Dancing Serpent, Lone Wolf,
-- Lurking Spider, Pack Wolf, Pouncing Lynx, Regal Lion, Seeking Falcon — ID_FMP_POWER_13589..13596). Three more
-- Hunter aspects in the same book — Aspect of the Charging Ram, Aspect of the Hungry Shark, Aspect of the Soaring
-- Hawk (ID_FMP_POWER_13620..13622; Ranger Utility, at-will stances, Class ID_FMP_CLASS_5, identical in shape to the
-- eight) — carry no link to the feature, so the Powers tab's pick never offered them and the official builder did.
--
-- The eight carry three links — the level-1 pick (ID_DBB_CLASS_FEATURE_100014), the level-7 "one additional aspect"
-- (ID_DBB_CLASS_FEATURE_100020) and the level-17 one (ID_DBB_CLASS_FEATURE_10000030); the three join all three, so
-- every aspect pick offers them. The feature's `Powers` listing is extended to match (informational; nothing reads
-- it — the picker reads category_refs). Idempotent: each statement is guarded.

BEGIN;

UPDATE raw_elements
SET category_refs = (
  SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(category_refs, '{}'::text[])
    || ARRAY['ID_DBB_CLASS_FEATURE_100014', 'ID_DBB_CLASS_FEATURE_100020', 'ID_DBB_CLASS_FEATURE_10000030']))
)
WHERE internal_id IN ('ID_FMP_POWER_13620', 'ID_FMP_POWER_13621', 'ID_FMP_POWER_13622')
  AND NOT (COALESCE(category_refs, '{}'::text[]) @> ARRAY['ID_DBB_CLASS_FEATURE_100014', 'ID_DBB_CLASS_FEATURE_100020', 'ID_DBB_CLASS_FEATURE_10000030']);

UPDATE raw_elements
SET specifics = jsonb_set(
  COALESCE(specifics, '{}'::jsonb),
  '{Powers}',
  to_jsonb(COALESCE(specifics->>'Powers', '') || ',ID_FMP_POWER_13620,ID_FMP_POWER_13621,ID_FMP_POWER_13622')
)
WHERE internal_id = 'ID_DBB_CLASS_FEATURE_100014'
  AND COALESCE(specifics->>'Powers', '') NOT LIKE '%ID_FMP_POWER_13620%';

COMMIT;
