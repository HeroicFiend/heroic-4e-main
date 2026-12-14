-- ============================================================
-- Migration 015: Page-Verified Item Corrections
--
-- While contributing our Cairn of the Winter King and Dragon 427
-- entries to the community compendium project, we verified them
-- line-by-line against the actual book pages and found errors in
-- our own data (2026-07-12). This migration applies the verified
-- text. Each UPDATE is guarded so re-application is a no-op.
--
--   1. Ice Scepter (ID_PA_MAGIC_ITEM_1002 / -2 / -3):
--      Critical is "+1d8 cold damage per plus" per Cairn p.8
--      (we had "+2d8 cold damage"); encounter power reads
--      "...for the attack rolls and the damage roll."
--   2. Crown of Winter (ID_PA_MAGIC_ITEM_1004): the item has TWO
--      powers per Cairn p.29 — our data was missing the entire
--      Power (Encounter ✦ Cold, Psychic) immediate reaction; the
--      daily effect reads "You reroll the attack roll and use the
--      new result"; flavor reads "appears to be made of ice".
--   3. Bound Soul (ID_DRAG427_SOUL), per Dragon 427 p.14: the
--      Minor Action is At-Will (1/round); the standard action
--      carries Necrotic, Radiant keywords; the base Hit line reads
--      "your Intelligence, Wisdom, or Charisma modifier" (the
--      Level 21 line omits "modifier" exactly as printed).
--
-- Applies to entries.fields and raw_elements.specifics.
-- ============================================================

-- 1. Ice Scepter: Critical line (three implement variants)
UPDATE entries
SET fields = jsonb_set(fields, '{Critical}', '"+1d8 cold damage per plus"')
WHERE internal_id IN ('ID_PA_MAGIC_ITEM_1002', 'ID_PA_MAGIC_ITEM_1002-2', 'ID_PA_MAGIC_ITEM_1002-3')
  AND fields->>'Critical' = '+2d8 cold damage';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Critical}', '"+1d8 cold damage per plus"')
WHERE internal_id IN ('ID_PA_MAGIC_ITEM_1002', 'ID_PA_MAGIC_ITEM_1002-2', 'ID_PA_MAGIC_ITEM_1002-3')
  AND specifics->>'Critical' = '+2d8 cold damage';

-- 1b. Ice Scepter: encounter power wording
UPDATE entries
SET fields = jsonb_set(fields, '{Power}',
  to_jsonb(replace(fields->>'Power',
    'for the attack rolls and damage roll', 'for the attack rolls and the damage roll')))
WHERE internal_id IN ('ID_PA_MAGIC_ITEM_1002', 'ID_PA_MAGIC_ITEM_1002-2', 'ID_PA_MAGIC_ITEM_1002-3')
  AND fields->>'Power' LIKE '%for the attack rolls and damage roll%';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Power}',
  to_jsonb(replace(specifics->>'Power',
    'for the attack rolls and damage roll', 'for the attack rolls and the damage roll')))
WHERE internal_id IN ('ID_PA_MAGIC_ITEM_1002', 'ID_PA_MAGIC_ITEM_1002-2', 'ID_PA_MAGIC_ITEM_1002-3')
  AND specifics->>'Power' LIKE '%for the attack rolls and damage roll%';

-- 2. Crown of Winter: add the missing encounter power + corrected daily
UPDATE entries
SET fields = jsonb_set(fields, '{Power}',
  to_jsonb('Power (Encounter ✦ Cold, Psychic): Immediate Reaction. Trigger: An enemy damages you. Effect: The triggering enemy takes 5 cold and psychic damage, and it is immobilized until the end of its next turn.' || chr(9) ||
           'Power (Daily): Free Action. Trigger: You make an attack roll for a cold power and dislike the result. Effect: You reroll the attack roll and use the new result.'))
WHERE internal_id = 'ID_PA_MAGIC_ITEM_1004'
  AND fields->>'Power' NOT LIKE '%Cold, Psychic%';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Power}',
  to_jsonb('Power (Encounter ✦ Cold, Psychic): Immediate Reaction. Trigger: An enemy damages you. Effect: The triggering enemy takes 5 cold and psychic damage, and it is immobilized until the end of its next turn.' || chr(9) ||
           'Power (Daily): Free Action. Trigger: You make an attack roll for a cold power and dislike the result. Effect: You reroll the attack roll and use the new result.'))
WHERE internal_id = 'ID_PA_MAGIC_ITEM_1004'
  AND specifics->>'Power' NOT LIKE '%Cold, Psychic%';

-- 2b. Crown of Winter: flavor per the book
UPDATE entries
SET flavor = 'This imposing crown appears to be made of ice and is chilly to the touch.'
WHERE internal_id = 'ID_PA_MAGIC_ITEM_1004'
  AND flavor = 'This imposing crown is made of ice and is chilly to the touch.';

-- 3. Bound Soul: minor action 1/round
UPDATE entries
SET fields = jsonb_set(fields, '{Minor Action}',
  to_jsonb('(At-Will, 1/round)' || substring(fields->>'Minor Action' from 10)))
WHERE internal_id = 'ID_DRAG427_SOUL'
  AND fields->>'Minor Action' LIKE '(At-Will)%'
  AND fields->>'Minor Action' NOT LIKE '%1/round%';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Minor Action}',
  to_jsonb('(At-Will, 1/round)' || substring(specifics->>'Minor Action' from 10)))
WHERE internal_id = 'ID_DRAG427_SOUL'
  AND specifics->>'Minor Action' LIKE '(At-Will)%'
  AND specifics->>'Minor Action' NOT LIKE '%1/round%';

-- 3b. Bound Soul: standard action keywords + hit-line text per D427 p.14
UPDATE entries
SET fields = jsonb_set(fields, '{Standard Action}',
  to_jsonb(replace(replace(replace(fields->>'Standard Action',
    '(At-Will)', '(At-Will ✦ Necrotic, Radiant)'),
    '1d10 + your intelligence, Wisdom, or Charisma necrotic', '1d10 + your Intelligence, Wisdom, or Charisma modifier necrotic'),
    '2d10 + your intelligence, Wisdom, or Charisma necrotic', '2d10 + your Intelligence, Wisdom, or Charisma necrotic')))
WHERE internal_id = 'ID_DRAG427_SOUL'
  AND fields->>'Standard Action' LIKE '(At-Will)%'
  AND fields->>'Standard Action' LIKE '%your intelligence%';

UPDATE raw_elements
SET specifics = jsonb_set(specifics, '{Standard Action}',
  to_jsonb(replace(replace(replace(specifics->>'Standard Action',
    '(At-Will)', '(At-Will ✦ Necrotic, Radiant)'),
    '1d10 + your intelligence, Wisdom, or Charisma necrotic', '1d10 + your Intelligence, Wisdom, or Charisma modifier necrotic'),
    '2d10 + your intelligence, Wisdom, or Charisma necrotic', '2d10 + your Intelligence, Wisdom, or Charisma necrotic')))
WHERE internal_id = 'ID_DRAG427_SOUL'
  AND specifics->>'Standard Action' LIKE '(At-Will)%'
  AND specifics->>'Standard Action' LIKE '%your intelligence%';

-- Verify:
-- SELECT internal_id, fields->>'Critical' FROM entries WHERE internal_id LIKE 'ID_PA_MAGIC_ITEM_1002%';
-- SELECT fields->>'Power' FROM entries WHERE internal_id = 'ID_PA_MAGIC_ITEM_1004';
-- SELECT fields->>'Minor Action', fields->>'Standard Action' FROM entries WHERE internal_id = 'ID_DRAG427_SOUL';
