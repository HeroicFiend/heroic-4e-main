/**
 * 0.8.353 (B-HYB3 — OWED-0.8.351-after B-HYB2): through the REAL builder derivation and the delve seat
 * (deriveCharacterSnapshot → loadHeroSources → buildHeroSetup), on prod-recorded data:
 *
 *  - Which poisons an Executioner prepares is the character's saved choice (`preparedPoisons`, a top-level character
 *    field the seat reads beside the payload): the seat carries the chosen vial, not the first recipe learned; a choice
 *    the vials cannot hold is refused with the reason; no choice saved = the old default plus a line saying how to
 *    choose. The vials carry the assassin mark the engine reads ("only you", "one per item").
 *  - Attack Finesse (Hybrid Executioner)'s "assassin paragon path attack power": a hybrid holding Guild Executioner
 *    (prerequisite "Executioner") has the path's powers in its assassin channel.
 *  - Dread Smite (Hybrid)'s "an additional use of the power if you select it again": one card with two uses, not two
 *    cards; and PHB3's hybrid power rule said on the Start when a saved build's encounter picks break it.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-hyb3-1106.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

type Any = any;
const HYBRID = 'ID_INTERNAL_CLASS_HYBRID';
const HUMAN = 'ID_FMP_RACE_7';
const BLOODROOT = 'ID_HOS_CLASS_FEATURE_BLOODROOT_RECIPE';
const GREENBLOOD = 'ID_HOS_CLASS_FEATURE_GREENBLOOD_RECIPE';
const DAGGER = { internalId: 'ID_FMP_WEAPON_3', name: 'Dagger', quantity: 1 };

function executioner(level: number, preparedPoisons?: string[]) {
  return {
    version: 3, level, classInternalId: 'ID_FMP_CLASS_811', raceInternalId: HUMAN,
    baseAbilities: { Str: 10, Con: 12, Dex: 18, Int: 10, Wis: 10, Cha: 14 },
    resolvedChoices: {
      [`Race Ability Bonus:${HUMAN}`]: 'Dexterity',
      'Class Feature:ID_INTERNAL_GRANTS_EXECUTIONER': 'ID_FMP_CLASS_FEATURE_3533',
      'Class Feature:ID_FMP_CLASS_FEATURE_3531': 'ID_FMP_CLASS_FEATURE_3531-1',
      'Class Feature:ID_FMP_CLASS_FEATURE_3534': 'ID_FMP_CLASS_FEATURE_3535',
      'Class Feature:ID_FMP_CLASS_FEATURE_3538:0': BLOODROOT,
      'Class Feature:ID_FMP_CLASS_FEATURE_3538:1': GREENBLOOD,
    },
    trainedSkills: ['Stealth', 'Thievery', 'Acrobatics', 'Bluff', 'Insight'], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [DAGGER], grantedEquipmentSeen: [],
    ...(preparedPoisons ? { preparedPoisons } : {}),
  };
}

async function seatOf(payload: Any) {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(structuredClone(payload));
  assert.notEqual(derived.status, 'unresolved');
  // loadHeroSetup lays the character doc's top-level `preparedPoisons` over the derived payload; the same here.
  const forSources = payload.preparedPoisons ? { ...derived.payload, preparedPoisons: payload.preparedPoisons } : derived.payload;
  const [details, sources] = await Promise.all([
    fetchPowerDetails(derived.payload, derived.stamp.grantedPowers),
    loadHeroSources(forSources, payload.level),
  ]);
  const built = buildHeroSetup({ name: 'X', level: payload.level, className: payload.className ?? 'X', payload: derived.payload }, derived.stamp, details, { id: 's', characterId: 'c', uid: 'u', name: 'X' } as Any, sources);
  return { built, sources };
}

test('Executioner L1 who prepared Greenblood Oil carries Greenblood, not the first recipe learned; Bloodroot is known, not carried', async () => {
  const { built, sources } = await seatOf(executioner(1, [GREENBLOOD]));
  assert.deepEqual(sources.poison.carried, [{ name: 'Greenblood Oil (heroic tier)', count: 1 }]);
  assert.equal(sources.poison.chosen, true);
  assert.deepEqual(sources.poison.notCarried, ['Bloodroot Poison Recipe']);
  assert.ok(built.lines.some((l: Any) => l.verdict === 'automated' && /Prepared poisons on the belt: Greenblood Oil \(heroic tier\) \(the poisons you prepared\)/.test(l.text)), JSON.stringify(built.lines.filter((l: Any) => l.source === 'Poison Use')));
  const vial = built.setup.powers.find((p: Any) => /^Greenblood Oil/.test(p.name));
  assert.equal(vial.assassinPoison, true, 'the vial carries the assassin mark');
  assert.ok(built.setup.consumables.some((c: Any) => /^Greenblood/.test(c.name) && c.assassinPoison === true));
});

test('a choice the vials cannot hold is refused with the reason (one vial a day at 1st level)', async () => {
  const { built, sources } = await seatOf(executioner(1, [GREENBLOOD, BLOODROOT]));
  assert.equal(sources.poison.carried.length, 1);
  assert.equal(sources.poison.refused.length, 1);
  assert.match(sources.poison.refused[0], /only 1 vial a day/);
  assert.ok(built.lines.some((l: Any) => l.verdict === 'noted' && /Prepared poison not carried/.test(l.text)));
});

test('no choice saved: the seat carries its default and the Start says where to choose', async () => {
  const { built, sources } = await seatOf(executioner(1));
  assert.equal(sources.poison.chosen, false);
  assert.deepEqual(sources.poison.carried, [{ name: 'Bloodroot Poison (heroic tier)', count: 1 }]);
  assert.ok(built.lines.some((l: Any) => l.verdict === 'noted' && /choose which poisons you prepare on your character sheet/.test(l.text)));
});

test('Hybrid Executioner|Fighter L12 with Guild Executioner (prerequisite "Executioner"): the path\'s powers join Attack Finesse\'s assassin channel', async () => {
  const payload = {
    version: 3, level: 12, classInternalId: HYBRID, raceInternalId: HUMAN, paragonPathInternalId: 'ID_FMP_PARAGON_PATH_812',
    baseAbilities: { Str: 14, Con: 12, Dex: 18, Int: 10, Wis: 10, Cha: 12 },
    resolvedChoices: {
      [`Hybrid Class:${HYBRID}:0`]: 'ID_CDJ_HYBRID_CLASS_40001', [`Hybrid Class:${HYBRID}:1`]: 'ID_FMP_HYBRID_CLASS_353',
      [`Race Ability Bonus:${HUMAN}`]: 'Dexterity',
      'Class Feature:ID_CDJ_HYBRID_CLASS_40001': 'ID_INTERNAL_CLASS_FEATURE_HYBRID_EXECUTIONER_FORTITUDE',
      'Class Feature:ID_CDJ_CLASS_FEATURE_40003': 'ID_FMP_CLASS_FEATURE_HYBRID_LEAGUE_OF_WHISPERS',
    },
    trainedSkills: ['Stealth', 'Thievery', 'Athletics'], selectedFeats: [],
    selectedPowers: { 'Encounter:3': { id: '05d356b7-ded8-4dd5-b222-436622db1f62', internalId: 'ID_FMP_POWER_13810', name: 'Daring Escape', className: 'Guild Executioner' } },
    selectedEquipment: [DAGGER], grantedEquipmentSeen: [],
  };
  const { built } = await seatOf(payload);
  const assassin = ((built.setup.triggers ?? []) as Any[]).find(t => t.label === 'Attack Finesse' && t.filter.powerClass);
  assert.ok(assassin, 'the assassin-powers channel is seated');
  assert.ok(assassin.filter.powerClass.includes('assassin'));
  assert.ok(assassin.filter.powerClass.includes('guild executioner') && assassin.filter.powerClass.includes('id_fmp_paragon_path_812'), assassin.filter.powerClass.join(', '));
  const daring = built.setup.powers.find((p: Any) => p.name === 'Daring Escape');
  assert.ok(daring, 'the path power is on the bar');
  assert.ok(assassin.filter.powerClass.includes(String(daring.className ?? '').toLowerCase()), `Daring Escape's class "${daring.className}" is matched`);
});

test('Blackguard|Warlord: Dread Smite picked twice is one card with two uses; L3 with only the two Dread Smites says the hybrid rule is broken', async () => {
  const pw = (id: string, internalId: string, name: string, className: string) => ({ id, internalId, name, className });
  const DREAD = pw('e870e186-1758-4baa-a977-8065f8372ed6', 'ID_FMP_POWER_13815', 'Dread Smite', 'Paladin');
  const DREAD2 = pw('650ac0bf-958d-403c-bb89-e1b8e03ca63f', 'ID_CDJ_POWER_DREAD_SMITE_II', 'Dread Smite (Second Use)', 'Paladin');
  const MARK = pw('uuid-ID_FMP_POWER_10942', 'ID_FMP_POWER_10942', 'On My Mark', 'Warlord');
  const build = (level: number, powers: Record<string, unknown>) => ({
    version: 3, level, classInternalId: HYBRID, raceInternalId: 'ID_FMP_RACE_53', className: 'Hybrid Blackguard|Warlord',
    baseAbilities: { Str: 16, Con: 12, Dex: 10, Int: 10, Wis: 11, Cha: 16 },
    resolvedChoices: { [`Hybrid Class:${HYBRID}:0`]: 'ID_CDJ_HYBRID_CLASS_40003', [`Hybrid Class:${HYBRID}:1`]: 'ID_FMP_HYBRID_CLASS_359' },
    trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: powers,
  });
  const seven = await seatOf(build(7, { 'Encounter:0': DREAD, 'Encounter:1': DREAD2, 'Encounter:2': MARK }));
  const cards = seven.built.setup.powers.filter((p: Any) => /^Dread Smite/.test(p.name));
  assert.equal(cards.length, 1, cards.map((c: Any) => c.name).join(', '));
  assert.equal(cards[0].usage.kind, 'encounter');
  assert.equal(cards[0].usage.uses, 2);
  assert.ok(seven.built.lines.some((l: Any) => l.source === 'Dread Smite (Second Use)' && l.verdict === 'automated'));
  assert.ok(!seven.built.lines.some((l: Any) => l.source === 'Hybrid rules'), 'Dread Smite + On My Mark keeps the rule');
  const three = await seatOf(build(3, { 'Encounter:0': DREAD, 'Encounter:1': DREAD2 }));
  assert.ok(three.built.lines.some((l: Any) => l.source === 'Hybrid rules' && l.verdict === 'noted' && /at least one from each class/.test(l.text)));
});

test('the derivation stamps the recipes and vials a day (cachedStats.poisonUse); the campaign table reads them as by-hand vial cards with the saved choice', async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const derived: Any = await deriveCharacterSnapshot(structuredClone(executioner(1)));
  const pu = derived.stamp.poisonUse;
  assert.ok(pu, 'a build that knows recipes carries the stamp');
  assert.deepEqual(pu.slots, [1], 'Poison Use: one vial of a 1st-level poison');
  assert.deepEqual(pu.recipes.map((r: Any) => [r.recipeName, r.itemName, r.level]).sort(), [
    ['Bloodroot Poison Recipe', 'Bloodroot Poison (heroic tier)', 1], ['Greenblood Oil Recipe', 'Greenblood Oil (heroic tier)', 1]]);
  const { tablePoisonVials, poisonItemFields } = await import('../../packages/client/src/utils/tablePoisonVials.js');
  const cards = await tablePoisonVials({ cachedStats: derived.stamp, preparedPoisons: [GREENBLOOD] }, poisonItemFields);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].cardId, 'consumed:poison:ID_FMP_MAGIC_ITEM_10055');
  assert.equal(cards[0].itemName, 'Greenblood Oil (heroic tier) (assassin poison)');
  assert.equal(cards[0].actionType, 'Minor');
  assert.equal(cards[0].quantity, 1);
  assert.match(cards[0].text, /10 extra poison damage/);
  assert.doesNotMatch(cards[0].text, /drink|plate of food/i, 'the weapon application, not the food-and-drink use');
  const none = await tablePoisonVials({ cachedStats: { ...derived.stamp, poisonUse: undefined } }, poisonItemFields);
  assert.deepEqual(none, [], 'a character saved before 0.8.353 (no stamp) gets no vials until it is saved again');
});
