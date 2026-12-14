-- 066: Arid Desert's unarmored clause gains the shield exclusion the
-- feature text promises. CB's compiled text reads "While you are wearing
-- cloth armor or no armor and not using a shield, you gain a +3 bonus to
-- AC and a +2 bonus to Reflex" — "not using a shield" governs BOTH
-- clauses, but the data's unarmored rules carried only not-wearing
-- "armor:" (a user's report; the 0.8.163 big-gate run confirmed the
-- bonus wrongly survives a lone shield). The engine now supports
-- multi-part not-wearing ("armor:; armor:shield" = no armor AND no
-- shield), so the data can finally say what the book says.
-- Guarded on the exact old value; idempotent.

UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
    CASE
      WHEN elem->>'tag' = 'statadd'
        AND elem->'attrs'->>'not-wearing' = 'armor:'
        AND elem->'attrs'->>'name' IN ('AC', 'Reflex Defense')
        THEN jsonb_set(elem, '{attrs,not-wearing}', '"armor:; armor:shield"')
      ELSE elem
    END)
  FROM jsonb_array_elements(rules) elem
)
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_4128'
  AND rules::text LIKE '%"not-wearing": "armor:"%';
