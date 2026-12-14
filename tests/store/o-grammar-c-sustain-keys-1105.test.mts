/**
 * 0.8.351 lane O-GRAMMAR-C item 5: the sheet passes EVERY Sustain key to the compile. Feylights (ID_FMP_POWER_3544, Evermeet
 * Warlock Utility 12 — prod text read Nov 5) prints two:
 *   "Sustain Minor: The zone lasts until the end of your next turn, but its radius shrinks by 1 square (to a minimum of burst 1)."
 *   "Sustain Standard: The zone lasts until the end of your next turn, and its radius increases by 1 square."
 * heroSetup passed the first key alone, so the Standard line never reached the compile (O-GRAMMAR-A's report).
 *
 * The seat is the real pipeline — the builder store's psion (O-CONJ-B's recorded fixtures), its derived stamp, the power
 * details the sheet fetches, `buildHeroSetup` — with Feylights added to the build's selected powers and its prod fields to the
 * details map (the card's class and level are not built here: the test is about the card's fields reaching the compile).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/o-grammar-c-sustain-keys-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;

const STATIC_MOTE = { id: 'e7e4e88a-599e-4c48-a6f7-8ce9382e2110', internalId: 'ID_FMP_POWER_13462', name: 'Static Mote', className: 'Psion' };
const MIND_THRUST = { id: 'd75b65e4-ddac-4fdb-9207-6d0630584a0f', internalId: 'ID_FMP_POWER_8228', name: 'Mind Thrust', className: 'Psion' };
const FEYLIGHTS = { id: '61ceee8e-292c-41d8-9caa-03475e3a678e', internalId: 'ID_FMP_POWER_3544', name: 'Feylights', className: 'Evermeet Warlock' };
const FEYLIGHTS_FIELDS: Record<string, string> = {
  Class: 'ID_FMP_PARAGON_PATH_88', Level: '12', Display: 'Evermeet Warlock Utility 12', Keywords: 'Arcane, Zone', 'Power Type': 'Utility',
  'Action Type': 'Minor Action', 'Attack Type': 'Close burst 3', 'Power Usage': 'Daily',
  Effect: 'You create a zone of bright light until the end of your next turn. All insubstantial creatures lose that quality while in the zone. All effects of concealment (including invisibility) are negated within the zone.',
  'Sustain Minor': 'The zone lasts until the end of your next turn, but its radius shrinks by 1 square (to a minimum of burst 1).',
  'Sustain Standard': 'The zone lasts until the end of your next turn, and its radius increases by 1 square.',
};

async function seat(): Promise<Any> {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass('ID_FMP_CLASS_437');
  store.recompute();
  for (let i = 0; i < 100 && !store.powerSlots.length; i++) await new Promise(r => setTimeout(r, 50));
  const atWill = store.powerSlots.filter((s: Any) => /at-?will/i.test(s.usage));
  await store.setSelectedPower(`${atWill[0].usage}:0`, STATIC_MOTE);
  await store.setSelectedPower(`${atWill[1].usage}:1`, MIND_THRUST);
  store.recompute();
  for (let i = 0; i < 100 && ![...store.grantedIds].includes('ID_FMP_POWER_13463'); i++) await new Promise(r => setTimeout(r, 50));
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  payload.baseAbilities = { Str: 8, Con: 12, Dex: 12, Int: 18, Wis: 10, Cha: 14 };
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(payload);
  assert.ok(derived.stamp, `derive: ${derived.status}`);
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 1)]);
  // Feylights on the sheet: a selected power whose details are its prod fields.
  derived.payload.selectedPowers = { ...(derived.payload.selectedPowers ?? {}), 'daily-utility:0': { ...FEYLIGHTS } };
  details.set(FEYLIGHTS.id, { fields: { ...FEYLIGHTS_FIELDS } });
  details.set(FEYLIGHTS.internalId, { fields: { ...FEYLIGHTS_FIELDS } });
  return buildHeroSetup({ name: 'Psi', level: 12, className: 'Psion', payload: derived.payload }, derived.stamp, details, { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Psi' } as Any, sources);
}

test('Feylights on the seat: both Sustain lines reach the compile — the Minor shrinks the zone, the Standard grows it', async () => {
  const { sustainLinesOf } = await import('../../packages/client/src/proving/heroSetup.js');
  assert.deepEqual(sustainLinesOf(FEYLIGHTS_FIELDS), [
    'Sustain Minor: The zone lasts until the end of your next turn, but its radius shrinks by 1 square (to a minimum of burst 1).',
    'Sustain Standard: The zone lasts until the end of your next turn, and its radius increases by 1 square.',
  ]);
  assert.equal(sustainLinesOf({ ' Sustain Minor': 'The zone persists.' })[0], 'Sustain Minor: The zone persists.', 'a nested key too');
  const built = await seat();
  const fey = built.setup.powers.find((p: Any) => p.name === 'Feylights');
  assert.ok(fey, `Feylights on the bar: ${built.setup.powers.map((p: Any) => p.name).join(', ')}`);
  const zone = fey.effect.find((e: Any) => e.kind === 'zone');
  assert.ok(zone, JSON.stringify(fey.effect));
  assert.equal(zone.duration, 'sustainMinor');
  assert.deepEqual(zone.onSustain, [{ kind: 'resizeZone', by: -1, min: 1 }]);
  assert.deepEqual(zone.sustainAlt, [{ action: 'standard', onSustain: [{ kind: 'resizeZone', by: 1 }] }]);
  assert.ok(!(fey.notAutomated ?? []).some((n: string) => /^Sustain/.test(n)), JSON.stringify(fey.notAutomated));
});
