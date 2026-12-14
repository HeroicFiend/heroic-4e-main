-- 084: Desert Wind's Mental Crucible raises a fire resistance the monk already has (0.8.342; 
-- tracker nUgmfqTn94fXdiVRtvhQ — a Tiefling Desert Wind monk with the Devil's Pawn theme).
--
-- Heroes of the Elemental Chaos, Desert Wind: "Mental Crucible: You gain resist 5 fire. The resistance increases to 10
-- at 11th level and 15 at 21st level. If you already have fire resistance that is equal to or higher than this value,
-- increase it by 2." The element's rules carry the first sentence as a zero-gated row (`resist:fire +Mental Crucible
-- zero="true"`: applies only while the character has no fire resistance) and nothing for the second, so a monk who
-- already resists fire (every Tiefling) got nothing from the feature.
--
-- Fix: the missing row, in the data's own idiom — `non-zero="true"` applies only when the character already has fire
-- resistance as the element is evaluated. The data cannot say "equal to or higher than"; a resistance LOWER than the
-- Mental Crucible value (no playable race has one) would read +2 where the book gives the higher value. Idempotent.

BEGIN;

UPDATE raw_elements
SET rules = rules || '[{"tag":"statadd","attrs":{"name":"resist:fire","value":"+2","type":"Class Feature","non-zero":"true"}}]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_4331'
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(rules) n
    WHERE n->>'tag' = 'statadd' AND n->'attrs'->>'name' = 'resist:fire' AND n->'attrs'->>'non-zero' = 'true'
  );

COMMIT;
