/**
 * 0.8.317 round 2 (lane B1): which feat fills a Human's Bonus Feat, and which skill its Bonus Skill, is a
 * recorded choice (utils/raceBonusPicks.ts) — written when the player changes feats or skills, changeable, and
 * never evaluated a second time: the feat still applies exactly once, through the feat list.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const ABILITIES = { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 10 };
const BONUS_FEAT = 'Feat:ID_FMP_RACIAL_TRAIT_29';
const BONUS_SKILL = 'Skill Training:ID_FMP_RACIAL_TRAIT_34';
const TOUGHNESS = { id: 'uuid-toughness', internalId: 'ID_FMP_FEAT_171', name: 'Toughness' };
const UNDEAD_HUNTER = { id: 'uuid-undead', internalId: 'ID_FMP_FEAT_1101', name: 'Undead Hunter' };

async function humanFighter(extra: Record<string, unknown> = {}) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1, raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3',
    baseAbilities: { ...ABILITIES },
    resolvedChoices: { 'Race Ability Bonus:ID_FMP_RACE_7': 'Str' },
    trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
    ...extra,
  }, 'race bonus picks', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

test('a Human has a Bonus Feat and a Bonus Skill select, and a load writes no record (absent = default)', async () => {
  const store = await humanFighter({ selectedFeats: [TOUGHNESS, UNDEAD_HUNTER], trainedSkills: ['Athletics', 'Endurance', 'Heal', 'Intimidate'] });
  const keys = store.raceBonusPicks;
  assert.deepEqual(keys.feats.map(f => f.key), [BONUS_FEAT]);
  assert.deepEqual(keys.skills.map(s => s.key), [BONUS_SKILL]);
  assert.equal(store.resolvedChoices[BONUS_FEAT], undefined, 'restoring a save never writes a record');
  assert.equal(store.resolvedChoices[BONUS_SKILL], undefined);
  // …but the answer still reads as the default.
  assert.equal(keys.feats[0].value, TOUGHNESS.internalId);
  assert.equal(keys.skills[0].value, 'Intimidate', 'the pick past the Fighter\'s three');
});

test('picking feats records the Bonus Feat (default: the first feat); the player can move it; the feat applies once', async () => {
  const store = await humanFighter();
  const hpBefore = store.hp;
  await store.setSelectedFeats([TOUGHNESS, UNDEAD_HUNTER]);
  assert.equal(store.resolvedChoices[BONUS_FEAT], TOUGHNESS.internalId, 'recorded on the player\'s change');
  const hpWithToughness = store.hp;
  assert.equal(hpWithToughness - hpBefore, 5, 'Toughness +5 at heroic, once');
  assert.ok(store.grantedIds.has(TOUGHNESS.internalId), 'still granted through the feat pass');

  store.setRaceBonusPick(BONUS_FEAT, UNDEAD_HUNTER.internalId);
  store.recompute();
  assert.equal(store.resolvedChoices[BONUS_FEAT], UNDEAD_HUNTER.internalId);
  assert.equal(store.hp, hpWithToughness, 'moving the record changes no number');
  assert.ok(store.grantedIds.has(TOUGHNESS.internalId) && store.grantedIds.has(UNDEAD_HUNTER.internalId));

  // A feat the character does not have is refused.
  store.setRaceBonusPick(BONUS_FEAT, 'ID_FMP_FEAT_196');
  assert.equal(store.resolvedChoices[BONUS_FEAT], UNDEAD_HUNTER.internalId);

  // Dropping the recorded feat re-defaults to what is left.
  await store.setSelectedFeats([TOUGHNESS]);
  assert.equal(store.resolvedChoices[BONUS_FEAT], TOUGHNESS.internalId);
  await store.setSelectedFeats([]);
  assert.equal(store.resolvedChoices[BONUS_FEAT], undefined, 'nothing to hold, no record');
});

test('picking skills records the Bonus Skill; the player can move it to another pick', async () => {
  const store = await humanFighter();
  store.setTrainedSkills(['Athletics', 'Endurance', 'Heal', 'Intimidate']);
  assert.equal(store.resolvedChoices[BONUS_SKILL], 'Intimidate');
  store.setRaceBonusPick(BONUS_SKILL, 'Heal');
  assert.equal(store.resolvedChoices[BONUS_SKILL], 'Heal');
  store.setRaceBonusPick(BONUS_SKILL, 'Arcana');
  assert.equal(store.resolvedChoices[BONUS_SKILL], 'Heal', 'not a pick — refused');
  // The record is a name, never evaluated: every pick still counts as a pick, none as class-granted.
  assert.ok(![...store.grantedIds].includes('ID_INTERNAL_SKILL_TRAINING_HEAL'));
  store.setTrainedSkills(['Athletics', 'Endurance', 'Intimidate']);
  assert.equal(store.resolvedChoices[BONUS_SKILL], 'Intimidate', 'Heal dropped: back to the default (short of the quota, the last pick)');
});

test('the records ride the save payload, and a reload keeps them and applies each feat once', async () => {
  const store = await humanFighter();
  await store.setSelectedFeats([TOUGHNESS, UNDEAD_HUNTER]);
  store.setRaceBonusPick(BONUS_FEAT, UNDEAD_HUNTER.internalId);
  const hp = store.hp;
  const payload = store.serializePayload() as { resolvedChoices?: Record<string, string> };
  assert.equal(payload.resolvedChoices?.[BONUS_FEAT], UNDEAD_HUNTER.internalId);
  const again = await humanFighter(payload as Record<string, unknown>);
  for (let i = 0; i < 40 && !again.grantedIds.has(TOUGHNESS.internalId); i++) await new Promise(r => setTimeout(r, 50));
  again.recompute();
  assert.equal(again.resolvedChoices[BONUS_FEAT], UNDEAD_HUNTER.internalId);
  assert.equal(again.hp, hp, 'no feat doubled or lost on the way back');
});
