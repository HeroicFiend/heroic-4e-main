-- 055: Wave-1 correctness sweep — dual-source-confirmed fixes only.
--
-- Every change here was verified BOTH against our prod data (wave1-findings.md)
-- and against the IWS errata-current reference (wave1-iws-check.md). Items where
-- IWS agrees with our stored values were NOT changed (16 of the 17 "missing
-- Augmentable" claims turned out book-correct as stored — the community claim
-- was wrong). Escalated conflicts (Silt Elemental skills line, Warforged
-- Resounder 1d81+) are parked pending book pages; IWS carries the same
-- corruption and cannot arbitrate.
--
-- Statement-level notes give IWS evidence ids. search_text is refreshed for
-- every touched row (052/053 rule).

CREATE TEMP TABLE _touched(id uuid);

-- A3: Isolating Slam (Swordmage 7, FRPG p30) missing Arcane keyword.
-- IWS power1728: "Encounter ✦ Arcane ✦ Weapon".
WITH u AS (
  UPDATE entries
  SET keywords = array_append(keywords, 'Arcane'),
      fields = jsonb_set(coalesce(fields,'{}'::jsonb), '{Keywords}', to_jsonb('Arcane, Weapon'::text))
  WHERE internal_id = 'ID_FMP_POWER_1728' AND NOT ('Arcane' = ANY(keywords))
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- A4: Beguiling Flash (Dragon 420) missing its Target line.
-- IWS power16644: "Ranged 10  Target: One creature".
WITH u AS (
  UPDATE entries
  SET fields = jsonb_set(coalesce(fields,'{}'::jsonb), '{Target}', to_jsonb('One creature'::text))
  WHERE internal_id = 'ID_TIV_POWER_DRAGON_420-1-1-1' AND fields->>'Target' IS NULL
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- A6: "Daring Shot" is really Daring Shout (Fighter Utility 6, PHH:S1) —
-- minor-action close-burst mark + temp HP; no shot anywhere. IWS power7395.
WITH u AS (
  UPDATE entries SET name = 'Daring Shout'
  WHERE name = 'Daring Shot' AND category = 'power'
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- A7: Gythka Novice (DSCS feat) references "gythka claw scoop"; the power is
-- Gythka Claw Swoop. IWS feat3212 + power12925. Fix description + short desc.
WITH u AS (
  UPDATE entries
  SET description = replace(description, 'claw scoop', 'claw swoop'),
      fields = jsonb_set(coalesce(fields,'{}'::jsonb), '{Short Description}',
        to_jsonb(replace(coalesce(fields->>'Short Description',''), 'claw scoop', 'claw swoop')))
  WHERE name = 'Gythka Novice' AND category = 'feat'
    AND (description LIKE '%claw scoop%' OR fields->>'Short Description' LIKE '%claw scoop%')
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- A8 (scope: exactly 2, per IWS): HotFK Wolf + Bear animal companions have
-- low-light vision (IWS associate1 / associate5). The other 13 companions
-- carry no vision line in IWS either — untouched.
WITH u AS (
  UPDATE entries
  SET fields = jsonb_set(coalesce(fields,'{}'::jsonb), '{Senses}', to_jsonb('Low-light vision'::text))
  WHERE internal_id IN ('ID_WOG_COMPANION_1', 'ID_WOG_COMPANION_2')
    AND fields->>'Senses' IS NULL
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- A11a: three sub-powers stored Daily that IWS labels At-Will inside their
-- parents (power13874 / power16702 / power16188).
WITH u AS (
  UPDATE entries
  SET power_usage = 'At-Will',
      fields = jsonb_set(coalesce(fields,'{}'::jsonb), '{Power Usage}', to_jsonb('At-Will'::text))
  WHERE category = 'power'
    AND name IN ('Darkwolf Form (Secondary Power)',
                 'Elemental Transformation Secondary Power',
                 'One Hundred Steps Secondary Power')
    AND power_usage <> 'At-Will'
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- A11b: the column/field disagreement set — column already At-Will, but the
-- rendered card reads fields."Power Usage" (Daily/Encounter). IWS labels all
-- 18 At-Will. Tight predicate = the explicit Secondary sub-power family only.
WITH u AS (
  UPDATE entries
  SET fields = jsonb_set(fields, '{Power Usage}', to_jsonb('At-Will'::text))
  WHERE category = 'power'
    AND power_usage = 'At-Will'
    AND fields->>'Power Usage' IN ('Daily', 'Encounter')
    AND name ~* 'secondary (power|attack)'
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- C17: Psychic Anomaly keyword crossover — Augmentable belongs on the BASE
-- power only (IWS power13320). Our rows have keywords[] and fields.Keywords
-- crossed: base lacks it in fields, sub-attack has it in fields.
WITH u AS (
  UPDATE entries
  SET fields = jsonb_set(fields, '{Keywords}',
        to_jsonb('Augmentable, Conjuration, Implement, Psionic, Psychic'::text))
  WHERE name = 'Psychic Anomaly' AND category = 'power'
    AND fields->>'Keywords' NOT LIKE '%Augmentable%'
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

WITH u AS (
  UPDATE entries
  SET fields = jsonb_set(fields, '{Keywords}',
        to_jsonb(trim(replace(fields->>'Keywords', 'Augmentable, ', ''))::text))
  WHERE name = 'Psychic Anomaly Attack' AND category = 'power'
    AND fields->>'Keywords' LIKE 'Augmentable, %'
  RETURNING id
) INSERT INTO _touched SELECT id FROM u;

-- Refresh search_text for every touched row (same recipe as 053: name +
-- source_book + non-internal field keys+values + tag-stripped description).
UPDATE entries e SET search_text = trim(regexp_replace(
  coalesce(e.name, '') || ' ' ||
  coalesce(e.source_book, '') || ' ' ||
  coalesce((SELECT string_agg(t.k || ' ' || t.v, ' ')
            FROM jsonb_each_text(coalesce(e.fields, '{}'::jsonb)) AS t(k, v)
            WHERE t.k NOT LIKE '\_%'), '') || ' ' ||
  regexp_replace(coalesce(e.description, ''), '<[^>]*>', ' ', 'g'),
  '\s+', ' ', 'g'))
WHERE e.id IN (SELECT DISTINCT id FROM _touched);

DROP TABLE _touched;
