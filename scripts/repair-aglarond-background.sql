-- Ky6Ph0HH06TOYqiYnzoa: complete only Aglarond's missing language/class skill.
-- Apply with prod-apply-migration.mjs; its outer transaction handles rollback.
DO $repair$
DECLARE
  original jsonb := $old$[{"tag":"statadd","attrs":{"name":"Perception Misc","type":"Background","value":"+1"}}]$old$::jsonb;
  repaired jsonb := $fixed$[{"tag":"grant","attrs":{"name":"ID_FMP_LANGUAGE_4","type":"Language"}},{"tag":"modify","attrs":{"name":"Perception","type":"Skill Training","Field":"UniversalClassSkill","value":"true"}},{"tag":"statadd","attrs":{"name":"Perception Misc","type":"Background","value":"+1"}}]$fixed$::jsonb;
  expected_benefit text := $benefit$You add Elven to your list of languages known, you add Perception to your class skill list, and you gain a +1 bonus to Perception checks.$benefit$;
  actual jsonb;
BEGIN
  SELECT rules INTO STRICT actual FROM raw_elements
  WHERE internal_id = 'ID_FMP_BACKGROUND_2' AND name = 'Aglarond'
    AND element_type = 'Background' FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM entries WHERE internal_id = 'ID_FMP_BACKGROUND_2'
      AND category = 'background' AND fields->>'Benefit' = expected_benefit
  ) THEN RAISE EXCEPTION 'Aglarond benefit changed; review required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM raw_elements WHERE internal_id = 'ID_FMP_LANGUAGE_4'
      AND name = 'Elven' AND element_type = 'Language'
  ) THEN RAISE EXCEPTION 'Elven grant target changed; review required'; END IF;
  IF actual = repaired THEN
    RAISE NOTICE 'Aglarond already repaired';
    RETURN;
  END IF;
  IF actual IS DISTINCT FROM original THEN
    RAISE EXCEPTION 'Aglarond rules changed; review required';
  END IF;
  UPDATE raw_elements SET rules = repaired WHERE internal_id = 'ID_FMP_BACKGROUND_2';
  RAISE NOTICE 'Aglarond repaired: Elven, Perception class skill, +1 Perception';
END;
$repair$;
