/**
 * 0.8.353 (B-RULES4 item 4; 2rUtimNyqVmzBRgUIc8G): a delve seat BUILT with Templar's Mastery.
 *
 * A level-10 PHB cleric with Templar's Domain (Sun Domain package, ID_FMP_TRAIT_PACKAGE_708) and Templar's Mastery
 * (prod ID_FMP_FEAT_3591: "You gain the 10th-level domain feature associated with the domain you chose for your
 * Templar's Domain feat."), through the real store → the delve's headless derivation → the seat's sources and setup
 * (proving/heroSetup — the same path a delve Start takes). The seat carries the Level 10 Sun Domain Feature and its
 * standing combat-advantage modifier (B-RULES4: usedPowerStanding.ts); Healer's Lore is gone (B-RULES3's drop).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules4-templars-mastery-seat-1106.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

const TEMPLARS_DOMAIN = { internalId: 'ID_FMP_FEAT_3589', name: "Templar's Domain", id: 'ID_FMP_FEAT_3589' };
const TEMPLARS_MASTERY = { internalId: 'ID_FMP_FEAT_3591', name: "Templar's Mastery", id: 'ID_FMP_FEAT_3591' };
const PAYLOAD = {
  version: 3, level: 10, classInternalId: 'ID_FMP_CLASS_2',
  baseAbilities: { Str: 12, Con: 12, Dex: 10, Int: 10, Wis: 18, Cha: 14 },
  resolvedChoices: { 'Class Feature:ID_INTERNAL_GRANTS_CLERIC': 'ID_FMP_CLASS_FEATURE_395', 'Trait Package:ID_FMP_FEAT_3589': 'ID_FMP_TRAIT_PACKAGE_708' },
  trainedSkills: [], selectedFeats: [TEMPLARS_DOMAIN, TEMPLARS_MASTERY], selectedPowers: {}, selectedEquipment: [],
};

test("a level-10 Templar's seat: the Sun domain's level-10 feature, its combat advantage, no Healer's Lore", async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(structuredClone(PAYLOAD));
  assert.equal(derived.status, 'resolved', JSON.stringify(derived.warnings ?? derived));
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 10)]);
  const names = sources.features.map((f: Any) => f.name);
  assert.ok(names.includes("Templar's Mastery"), `the feat is on the seat (${names.join(', ')})`);
  assert.ok(names.includes('Level 10 Sun Domain Feature'), `the Sun domain's level-10 feature is on the seat (${names.join(', ')})`);
  assert.ok(!names.includes("Healer's Lore"), "Templar's Domain dropped Healer's Lore");

  const built: Any = buildHeroSetup({ name: 'Templar', level: 10, className: 'Cleric', payload: derived.payload }, derived.stamp, details,
    { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Templar' } as Any, sources);
  const sunLines = built.lines.filter((l: Any) => l.source === 'Level 10 Sun Domain Feature');
  assert.ok(sunLines.length > 0, 'a sheet line for the feature');
  assert.ok(sunLines.every((l: Any) => l.verdict === 'automated'), JSON.stringify(sunLines));
  const ca = (built.setup.modifiers ?? []).filter((m: Any) => m.applies === 'combatAdvantage' && m.source === 'Level 10 Sun Domain Feature');
  assert.equal(ca.length, 1, 'the seat carries the standing combat-advantage modifier');
  assert.deepEqual(ca[0].predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['radiant'] }, { kind: 'keyword', any: ['divine'] }, { kind: 'usage', any: ['encounter'] }] });
});
