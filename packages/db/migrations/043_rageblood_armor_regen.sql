-- 043: Rageblood Armor's regen rider on Rage powers (a user's barbarian).
--
-- Property (all tiers): "When you use any barbarian rage power, you regain
-- hit points equal to 10 + your Constitution modifier." The healing channel
-- now runs scoped riders on non-Healing-keyword powers, so a rage-scoped
-- textstring surfaces this on every Rage power card. APPEND to the existing
-- enhancement rules; idempotent via the marker check.

BEGIN;

UPDATE raw_elements
SET rules = rules || '[{"tag":"textstring","attrs":{"name":"rage:healing","value":"When you use any barbarian rage power, you regain hit points equal to 10 + your Constitution modifier (Rageblood Armor)"}}]'::jsonb
WHERE internal_id IN ('ID_FMP_MAGIC_ITEM_4718','ID_FMP_MAGIC_ITEM_4719','ID_FMP_MAGIC_ITEM_4720','ID_FMP_MAGIC_ITEM_4721')
  AND rules::text NOT LIKE '%rage:healing%';

COMMIT;
