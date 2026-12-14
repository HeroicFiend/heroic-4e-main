-- 077: the Assassin's Shade Form is the class feature an assassin has unless the player swaps it.
--
-- On the owed list since 2026-09-12: "ID_FMP_CLASS_466 does not grant the Shade Form feature
-- (ID_FMP_CLASS_FEATURE_1922); Assassin's Shroud and Shadow Step are granted." Read off prod 2026-09-23
-- (/api/interpreter/entry-bundle/ID_FMP_CLASS_466) and the local import — both carry the same node, so this is
-- the Character Builder source's own shape, not a curation slip:
--
--   ID_FMP_CLASS_466 (Assassin, Dragon 379) grants ID_INTERNAL_GRANTS_ASSASSIN, whose rules are
--     grant  ID_FMP_CLASS_FEATURE_1920  Assassin's Shroud
--     grant  ID_FMP_CLASS_FEATURE_1921  Guild Training
--     select type="Class Feature" number="1" Category="ID_FMP_CLASS_FEATURE_1922|ID_D401_CLASS_FEATURE_001"
--            → Shade Form | Black Flame Form
--     grant  ID_FMP_CLASS_FEATURE_1923  Shadow Step
--     …
--
-- So Shade Form is not missing, it sits behind a REQUIRED choice with Black Flame Form, and that choice is
-- printed: Dragon 401's Black Flame Form reads "You can gain the black flame form power instead of the shade
-- form power." Shade Form is what every assassin has (Dragon 379); Black Flame Form is the swap a player may
-- take. The builder asked "Choose Feature: Shade Form / Black Flame Form" on the Class step with nothing
-- chosen, and until a player answered it the character had neither — no Shade Form card on the sheet or at
-- the table.
--
-- THE FIX keeps the choice and names its default: `default="Shade Form"` on that one select node. CB's own
-- selects use the same attribute for the same meaning ("Ritual Caster", "[Default Paragon Path]"). The
-- interpreter already carries a select's default through (handlers/select.ts → PendingSelection.defaultChoice)
-- and the builder's choice renderer already answers a pending select with its default when the group first
-- appears (InlineChoices.vue, "Auto-resolve default choices"), matching the option by name or id. The player
-- can still pick Black Flame Form; a character that already chose either keeps its answer.
--
-- NOT CHANGED, on purpose:
--   * No grant of ID_FMP_CLASS_FEATURE_1922 is added. A plain grant would hand a Black Flame assassin BOTH
--     forms (the swap has no drop node to take Shade Form back), which the printed swap forbids.
--   * The select stays required (no optional="true"): the character must end up with exactly one of the two.
--   * entries is not touched: ID_INTERNAL_GRANTS_ASSASSIN is a scaffolding row with no entries row (resolve-id
--     answers {"id":null}); the rules live only in raw_elements, which is what the interpreter bundle reads.
--
-- WHAT THIS COSTS: nothing on the server — the default is read on the client only. A saved assassin that never
-- answered the choice gets Shade Form the next time its Class step is open in the builder (and is then saved
-- with it); until that happens its sheet still shows neither form.
--
-- Idempotent: the UPDATE fires only while the select node exists without a default; re-running is a no-op.

BEGIN;

UPDATE raw_elements
SET rules = (
  SELECT jsonb_agg(
           CASE
             WHEN n->>'tag' = 'select'
              AND n->'attrs'->>'type' = 'Class Feature'
              AND n->'attrs'->>'Category' = 'ID_FMP_CLASS_FEATURE_1922|ID_D401_CLASS_FEATURE_001'
              AND NOT (n->'attrs' ? 'default')
             THEN jsonb_set(n, '{attrs,default}', '"Shade Form"')
             ELSE n
           END
           ORDER BY ord)
  FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(n, ord)
)
WHERE internal_id = 'ID_INTERNAL_GRANTS_ASSASSIN'
  AND rules @> '[{"tag":"select","attrs":{"type":"Class Feature","Category":"ID_FMP_CLASS_FEATURE_1922|ID_D401_CLASS_FEATURE_001"}}]'::jsonb
  AND NOT rules @> '[{"tag":"select","attrs":{"Category":"ID_FMP_CLASS_FEATURE_1922|ID_D401_CLASS_FEATURE_001","default":"Shade Form"}}]'::jsonb;

-- V1: the select after the fact — expect exactly one row, default 'Shade Form', the two options unchanged.
SELECT r.internal_id, n->'attrs'->>'Category' AS options, n->'attrs'->>'default' AS default_choice,
       n->'attrs'->>'number' AS number, n->'attrs'->>'optional' AS optional
FROM raw_elements r, jsonb_array_elements(r.rules) AS n
WHERE r.internal_id = 'ID_INTERNAL_GRANTS_ASSASSIN'
  AND n->>'tag' = 'select'
  AND n->'attrs'->>'type' = 'Class Feature';

-- V2: nothing else in the Assassin grants moved — expect the same node count as before (16 on prod and on a
-- fresh import) and the four class-feature grants/selects in their printed order.
SELECT jsonb_array_length(rules) AS node_count,
       (SELECT string_agg(COALESCE(n->'attrs'->>'name', n->'attrs'->>'Category'), ' / ' ORDER BY ord)
          FROM jsonb_array_elements(rules) WITH ORDINALITY AS t(n, ord)
         WHERE n->'attrs'->>'type' = 'Class Feature') AS class_features
FROM raw_elements
WHERE internal_id = 'ID_INTERNAL_GRANTS_ASSASSIN';

COMMIT;
