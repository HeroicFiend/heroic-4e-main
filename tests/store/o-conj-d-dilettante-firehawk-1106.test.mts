/**
 * 0.8.353 lane O-CONJ-D (9nSCH171vRGEqjICQaGR — owed from O-CONJ-A: "Fire Hawk Attack for a Dilettante pick not
 * confirmed on the bar (the ticket has no character payload)"). Prod Fire Hawk (ID_FMP_POWER_9634, Druid Attack 1) prints
 * rulesText "Grant: ID_FMP_POWER_9635 (Power)" (Fire Hawk Attack; read 2026-11-06). The ticket says the hawk came "as
 * dilettante" — the half-elf's Dilettante racial power (ID_FMP_RACIAL_TRAIT_643: an at-will of another class, used as an
 * encounter power).
 *
 * The character's SHAPE only (no names, no reporter data): a level-1 Half-Elf Bard whose Dilettante pick is Fire Hawk —
 * built through the REAL builder store, saved, derived and seated the way the delve seats a hero.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/o-conj-d-dilettante-firehawk-1106.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const FIRE_HAWK = 'ID_FMP_POWER_9634';
const FIRE_HAWK_ATTACK = 'ID_FMP_POWER_9635';

const PAYLOAD: Any = {
  version: 3,
  level: 1,
  raceInternalId: 'ID_FMP_RACE_6',
  classInternalId: 'ID_FMP_CLASS_104',
  baseAbilities: { Str: 8, Cha: 16, Con: 14, Int: 10, Wis: 16, Dex: 12 },
  resolvedChoices: {
    'Class Feature:ID_INTERNAL_GRANTS_BARD': 'ID_FMP_CLASS_FEATURE_4139',
    // The Dilettante pick: Fire Hawk (a druid at-will).
    'Power:ID_FMP_RACIAL_TRAIT_643': FIRE_HAWK,
    'Racial Trait:ID_FMP_RACIAL_TRAIT_3482': 'ID_FMP_RACIAL_TRAIT_643',
    'Language:ID_FMP_RACE_6': 'ID_FMP_LANGUAGE_2',
    'Class Feature:ID_FMP_CLASS_FEATURE_4139:1': 'ID_FMP_CLASS_FEATURE_4143',
    'Class Feature:ID_FMP_CLASS_FEATURE_4139:0': 'ID_FMP_CLASS_FEATURE_4140',
    'Class Feature:ID_FMP_CLASS_FEATURE_700': 'ID_FMP_CLASS_FEATURE_1124',
    'Race Ability Bonus:ID_FMP_RACE_6': 'Charisma',
  },
  trainedSkills: ['Bluff', 'Diplomacy', 'Religion', 'Streetwise'],
  selectedPowers: {
    'At-Will:0': { name: 'Misdirected Mark', id: 'a0ad4cc1-979d-4c23-af16-dd5b400755eb', className: 'Bard', internalId: 'ID_FMP_POWER_2365' },
    'At-Will:1': { name: 'Vicious Mockery', id: 'f437106a-e776-4d11-a849-962aee3d6a87', className: 'Bard', internalId: 'ID_FMP_POWER_2780' },
    'Encounter:0': { name: "Thunder's Calling", id: '9ad1495a-ce24-4d63-827a-f90424fbb02b', className: 'Bard', internalId: 'ID_FMP_POWER_6608' },
    'Daily:0': { name: 'Stirring Shout', id: '9f48bef5-6095-4f56-9a67-f7eb38ca6e30', className: 'Bard', internalId: 'ID_FMP_POWER_4989' },
  },
  selectedFeats: [],
  classBaseKeyAbilities: 'Charisma, Intelligence, Constitution',
  buildKeyAbilities: '',
  alignment: 'Good',
  selectedEquipment: [],
};

async function store(): Promise<Any> {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const s: Any = useBuilderV3Store();
  await s.init();
  const ok = await s.restoreFromPayload(JSON.parse(JSON.stringify(PAYLOAD)), 'o-conj-d dilettante fire hawk', null);
  assert.equal(ok, true, `restore failed — ${s.error}`);
  for (let i = 0; i < 60 && s.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  s.recompute();
  for (let i = 0; i < 100 && ![...s.grantedIds].includes(FIRE_HAWK_ATTACK); i++) await new Promise(r => setTimeout(r, 50));
  return s;
}

async function seated(s: Any): Promise<Any> {
  const payload = JSON.parse(JSON.stringify(s.serializePayload()));
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(payload);
  assert.ok(derived.stamp, `derive: ${derived.status} ${JSON.stringify(derived.reasons ?? derived.error)}`);
  const [details, sources] = await Promise.all([
    fetchPowerDetails(derived.payload, derived.stamp.grantedPowers),
    loadHeroSources(derived.payload, 1),
  ]);
  return buildHeroSetup({ name: 'Bard', level: 1, className: 'Bard', payload: derived.payload }, derived.stamp, details, { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Bard' } as Any, sources);
}

test('the builder grants Fire Hawk Attack with a Dilettante Fire Hawk, and the stamp carries it', async () => {
  const s = await store();
  assert.ok([...s.grantedIds].includes(FIRE_HAWK_ATTACK), `granted: ${[...s.grantedIds].filter((x: string) => /POWER/.test(x)).join(', ')}`);
  const stamp = s.cachedStatsSnapshot();
  assert.ok((stamp.grantedPowers ?? []).some((g: Any) => g.id === FIRE_HAWK_ATTACK), JSON.stringify(stamp.grantedPowers));
});

test('the delve seat puts Fire Hawk (encounter, from Dilettante) and Fire Hawk Attack (an opportunity action bound by the hit) on the bar', async () => {
  const built = await seated(await store());
  const names = built.setup.powers.map((p: Any) => p.name);
  const hawk = built.setup.powers.find((p: Any) => p.name === 'Fire Hawk');
  const child = built.setup.powers.find((p: Any) => p.name === 'Fire Hawk Attack');
  assert.ok(hawk, `Fire Hawk on the bar: ${names.join(', ')}`);
  assert.equal(hawk.usage?.kind, 'encounter', 'Dilettante: used as an encounter power');
  assert.ok(child, `Fire Hawk Attack on the bar: ${names.join(', ')}`);
  assert.equal(child.trigger?.when, 'enemyProvokes');
  assert.equal(child.trigger?.actionCost, 'opportunity');
  assert.equal(child.trigger?.filter?.onlySubject, 'target', 'answers only the creature Fire Hawk hit');
  const grant = hawk.hit.find((e: Any) => e.kind === 'grantTrigger');
  assert.equal(grant?.fromCard, 'Fire Hawk Attack', JSON.stringify(hawk.hit));
  assert.ok(child.attack?.bonus > 0, `Fire Hawk Attack rolls the sheet's number: ${child.attack?.bonus}`);
});
