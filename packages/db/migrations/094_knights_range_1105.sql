-- 094: Knights of Unyielding Valor's range (0.8.351, lane O-CONJ-C; O-CONJ-B reported "prod's card has no range").
--
-- What prod serves (heroic4e.com/api/entries/821ee63a-2db1-4bfe-972c-066998bc7a5e, read 2026-11-05), ID_FMP_POWER_957, Cleric
-- Utility 10, Player's Handbook:
--   fields."Attack Type"   = "Ranged 10"                                  <- the card's real range, imported intact
--   fields." Attack Type"  = "You move each knights up to 2 squares."     <- the card's Move Action line, under a mis-keyed
--                                                                            name (a leading space; Guardian Archons'
--                                                                            same line is keyed " Move Action")
--   attack_type            = "You move each knights up to 2 squares."     <- the importer trims spec names, so the second
--                                                                            key overwrote the first (normalizer.ts reads
--                                                                            s['Attack Type'])
--   attack_type_base       = NULL
-- The client builds the card's range line from attack_type (the API's attackTypeDetail), so the four knights had no range
-- and stood as one conjuration beside the caster. The data supports the fix: the range is already in the entry's own
-- fields; nothing is invented. The move line is re-keyed as Guardian Archons' is, so the compiler reads it as the
-- conjurations' move ("You move each guardian up to 3 squares" → move 3, a move action).
--
-- Idempotent: every statement is guarded on the old value, so a re-run touches 0 rows. entries table only.

BEGIN;

-- 1. The range columns, from the entry's own "Attack Type" field.
UPDATE entries
SET attack_type = 'Ranged 10', attack_type_base = 'Ranged'
WHERE internal_id = 'ID_FMP_POWER_957'
  AND fields->>'Attack Type' = 'Ranged 10'
  AND attack_type = 'You move each knights up to 2 squares.';

-- 2. The move line, re-keyed from " Attack Type" to " Move Action" (text kept as printed in the data).
UPDATE entries
SET fields = (fields - ' Attack Type') || jsonb_build_object(' Move Action', fields->>' Attack Type')
WHERE internal_id = 'ID_FMP_POWER_957'
  AND fields ? ' Attack Type'
  AND fields->>' Attack Type' = 'You move each knights up to 2 squares.'
  AND NOT fields ? ' Move Action';

COMMIT;
