/**
 * 0.8.351 lane O-CONJ-B (a user's psion, owed from 0.8.348 F-CONJ "Honest gaps"): does the builder hand Static Mote
 * Attack (ID_FMP_POWER_13463) to a psion who picks Static Mote (ID_FMP_POWER_13462)? Prod Static Mote's rulesText is
 * "Grant: ID_FMP_POWER_13463 (Power)" (read Nov 5).
 *
 * Found: it does — the grant reaches the stamp, and the delve seat puts Static Mote Attack on the bar from its own row
 * (augment tiers 1 and 2, the sheet's attack bonus, fired by Static Mote). The parent's summary fallback is for a bar
 * that lacks the child; that path is pinned too (the stamp's grant taken out): it now carries the child's tiers (its card
 * fetched through the parent's Grant) and a sibling's attack bonus instead of +0.
 *
 * The character's SHAPE only: a level-1 human psion, Int 18, Static Mote and Mind Thrust in the augmented at-will slots.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/o-conj-b-static-mote-grant-1105.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;

const STATIC_MOTE = { id: 'e7e4e88a-599e-4c48-a6f7-8ce9382e2110', internalId: 'ID_FMP_POWER_13462', name: 'Static Mote', className: 'Psion' };
const MIND_THRUST = { id: 'd75b65e4-ddac-4fdb-9207-6d0630584a0f', internalId: 'ID_FMP_POWER_8228', name: 'Mind Thrust', className: 'Psion' };
const STATIC_MOTE_ATTACK = 'ID_FMP_POWER_13463';

async function psion(): Promise<Any> {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass('ID_FMP_CLASS_437');
  store.recompute();
  for (let i = 0; i < 100 && !store.powerSlots.length; i++) await new Promise(r => setTimeout(r, 50));
  // A slot's key is "<usage>:<index among that usage>" (the builder's own `selectedPowerMap` keys).
  const atWill = store.powerSlots.filter((s: Any) => /at-?will/i.test(s.usage));
  assert.ok(atWill.length >= 2, `two at-will slots: ${store.powerSlots.map((s: Any) => s.usage).join(', ')}`);
  await store.setSelectedPower(`${atWill[0].usage}:0`, STATIC_MOTE);
  await store.setSelectedPower(`${atWill[1].usage}:1`, MIND_THRUST);
  store.recompute();
  for (let i = 0; i < 100 && ![...store.grantedIds].includes(STATIC_MOTE_ATTACK); i++) await new Promise(r => setTimeout(r, 50));
  return store;
}

async function seated(store: Any, opts: { dropGrant?: boolean } = {}) {
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  payload.baseAbilities = { Str: 8, Con: 12, Dex: 12, Int: 18, Wis: 10, Cha: 14 };
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(payload);
  assert.ok(derived.stamp, `derive: ${derived.status} ${JSON.stringify(derived.reasons ?? derived.error)}`);
  if (opts.dropGrant) derived.stamp.grantedPowers = (derived.stamp.grantedPowers ?? []).filter((g: Any) => g.id !== STATIC_MOTE_ATTACK);
  const [details, sources] = await Promise.all([
    fetchPowerDetails(derived.payload, derived.stamp.grantedPowers),
    loadHeroSources(derived.payload, 1),
  ]);
  return buildHeroSetup({ name: 'Psi', level: 1, className: 'Psion', payload: derived.payload }, derived.stamp, details, { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Psi' } as Any, sources);
}

test('the builder grants Static Mote Attack with Static Mote, and the stamp carries it', async () => {
  const store = await psion();
  assert.ok([...store.grantedIds].includes(STATIC_MOTE_ATTACK), `granted: ${[...store.grantedIds].filter((x: string) => /POWER/.test(x)).join(', ')}`);
  const stamp = store.cachedStatsSnapshot();
  assert.ok((stamp.grantedPowers ?? []).some((g: Any) => g.id === STATIC_MOTE_ATTACK), JSON.stringify(stamp.grantedPowers));
});

test('the delve seat puts Static Mote Attack on the bar from its own row: tiers 1 and 2, the sheet\'s bonus, fired by Static Mote', async () => {
  const built = await seated(await psion());
  const names = built.setup.powers.map((p: Any) => p.name);
  const child = built.setup.powers.find((p: Any) => p.name === 'Static Mote Attack');
  assert.ok(child, `Static Mote Attack on the bar: ${names.join(', ')}`);
  assert.equal(child.firedBy, 'Static Mote');
  assert.deepEqual((child.augments ?? []).map((a: Any) => a.cost), [1, 2]);
  const mt = built.setup.powers.find((p: Any) => p.name === 'Mind Thrust');
  assert.equal(child.attack?.bonus, mt.attack?.bonus, 'Intelligence vs. Reflex rolls what Intelligence vs. Will does');
  assert.ok(child.attack.bonus > 0);
  const one = child.augments.find((a: Any) => a.cost === 1);
  assert.equal(one.hit.find((e: Any) => e.kind === 'forcedMove')?.oneTarget, true, 'Augment 1 pulls one target');
});

test('a bar without the child: the fallback carries the child\'s own tiers and a sibling\'s attack bonus (not +0)', async () => {
  const built = await seated(await psion(), { dropGrant: true });
  assert.equal(built.setup.powers.some((p: Any) => p.name === 'Static Mote Attack'), false, 'the child is not on the bar');
  const mote = built.setup.powers.find((p: Any) => p.name === 'Static Mote');
  const cj = mote.effect.find((e: Any) => e.kind === 'conjure');
  const fb = cj.thenUse?.fallback;
  assert.ok(fb, 'the fallback is attached');
  assert.deepEqual((fb.augments ?? []).map((a: Any) => a.cost), [1, 2]);
  const mt = built.setup.powers.find((p: Any) => p.name === 'Mind Thrust');
  assert.equal(fb.attack?.bonus, mt.attack?.bonus);
  assert.ok(!(fb.notAutomated ?? []).some((n: string) => /no computed attack bonus/.test(n)), JSON.stringify(fb.notAutomated));
});
