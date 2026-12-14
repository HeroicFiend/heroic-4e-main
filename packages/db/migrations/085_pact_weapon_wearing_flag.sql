-- 085: a Hexblade's pact weapon says it is held (0.8.342; level-15 infernal-pact hexblade, Blade of
-- Annihilation: Soul Eater read 1d12+8 where the Character Builder reads +21 and 1d12+22).
--
-- The pact-weapon class features carry the weapon's whole share of the implement: "Your pact weapon shares your
-- implement's enhancement bonus" is `ID_WOG_HEXBLADE_TRAIT_WEAPON_2:attack, off-hand enhancement, +Offhand Implement
-- Bonus`, and the rod/wand expertise, focus and superior-implement lines ride the same weapon. Every one of them is
-- gated `requires="WearingPactBlade&…"`. In the Character Builder that flag is granted by the pact weapon ITEM
-- (Blade of Annihilation, ID_WOG_HEXBLADE_TRAIT_WEAPON_2_ITEM: `<grant name="WearingPactBlade" type="Category"/>`),
-- which is the thing the character holds. Here the character holds the item's base WEAPON row (the item is added as
-- the weapon it names, under the item's own name — builder-v3 ensureGrantedEquipment), and that row carries no
-- rules at all, so the flag was never set and every pact-weapon bonus was skipped.
--
-- Fix: the six pact weapons' base rows grant the same Category flag their items grant. All six rows are
-- internal-only (`InternalOnly 1`) — they exist only as pact weapons, so the flag means exactly "the pact weapon is
-- in hand". Equipped rows saved with empty rules are re-read on load (refreshItemRawRules), so existing characters
-- pick it up without a re-save. Idempotent: appended only when absent.
--
--   ID_WOG_HEXBLADE_TRAIT_WEAPON_1  Fey Pact Weapon                    (Blade of Winter's Mourning)
--   ID_WOG_HEXBLADE_TRAIT_WEAPON_2  Infernal Pact Weapon               (Blade of Annihilation)
--   ID_WOG_HEXBLADE_TRAIT_WEAPON_3  Star Pact Weapon                   (Starshadow Blade)
--   ID_WOG_HEXBLADE_TRAIT_WEAPON_4  Fey Pact of the White Well Weapon  (Sword of the White Well)
--   ID_FMP_WEAPON_163               Gloom Pact Weapon                  (Scourge of Exquisite Agony)
--   ID_FMP_WEAPON_171               Blade of Chaos                     (Blade of Chaos, the elemental pact)

BEGIN;

UPDATE raw_elements
SET rules = COALESCE(rules, '[]'::jsonb) || '[{"tag":"grant","attrs":{"name":"WearingPactBlade","type":"Category"}}]'::jsonb
WHERE internal_id IN (
    'ID_WOG_HEXBLADE_TRAIT_WEAPON_1',
    'ID_WOG_HEXBLADE_TRAIT_WEAPON_2',
    'ID_WOG_HEXBLADE_TRAIT_WEAPON_3',
    'ID_WOG_HEXBLADE_TRAIT_WEAPON_4',
    'ID_FMP_WEAPON_163',
    'ID_FMP_WEAPON_171'
  )
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(rules, '[]'::jsonb)) n
    WHERE n->>'tag' = 'grant' AND n->'attrs'->>'name' = 'WearingPactBlade'
  );

COMMIT;
