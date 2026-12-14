-- 073: Direbeast Shield (heroic / paragon / epic, Adventurer's Vault) lacks the
--      "Armor: Any shield" field that the other magic shields carry (Twilight
--      Shield, ID_TIV_MAGIC_ITEM_MME_ARMS_10-1, prints it). The arms slot itself
--      is correct — a magic shield is an arms slot item (PHB p.244; the
--      Compendium files both under Arms Slot Items) — but without the Armor
--      field the card never says it is a shield and the enchantment picker
--      (fields.Armor) cannot tell it from bracers. Reported by a user
--      (tracker cFbfgxKLU9nNui7xBESY, 2026-09-17).
--
-- Idempotent: only rows without an Armor field are touched.

BEGIN;

UPDATE entries
SET fields = COALESCE(fields, '{}'::jsonb) || '{"Armor": "Any shield"}'::jsonb
WHERE internal_id IN ('ID_FMP_MAGIC_ITEM_3218', 'ID_FMP_MAGIC_ITEM_3219', 'ID_FMP_MAGIC_ITEM_3220')
  AND NOT (COALESCE(fields, '{}'::jsonb) ? 'Armor');

UPDATE raw_elements
SET specifics = COALESCE(specifics, '{}'::jsonb) || '{"Armor": "Any shield"}'::jsonb
WHERE internal_id IN ('ID_FMP_MAGIC_ITEM_3218', 'ID_FMP_MAGIC_ITEM_3219', 'ID_FMP_MAGIC_ITEM_3220')
  AND NOT (COALESCE(specifics, '{}'::jsonb) ? 'Armor');

-- Verification: all three rows should now report 'Any shield'.
SELECT internal_id, name, fields->>'Armor' AS armor, fields->>'Item Slot' AS slot
FROM entries
WHERE internal_id IN ('ID_FMP_MAGIC_ITEM_3218', 'ID_FMP_MAGIC_ITEM_3219', 'ID_FMP_MAGIC_ITEM_3220')
ORDER BY internal_id;

COMMIT;
