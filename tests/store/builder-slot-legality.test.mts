/**
 * Headless builder-store tests for what a saved character is allowed to carry
 * (pass69 community-corpus gaps A9 / A10 / A2 / A3).
 *
 *   A9  60 of 940 real saves hold a power pick in a slot the build never
 *       earned (a level-1 Sorcerer with a Utility:0 pick). It restored,
 *       re-serialised and was SEATED as a usable delve power, with nothing
 *       shown to the player.
 *   A10 30 hold more feats than feat slots, none of them with an override set.
 *   A2  a display-string backgroundName ("Elf - Urban Elf") joined the
 *       compendium-id list and made the whole derivation fail.
 *   A3  one unmatchable name-only equipment row refused the entire delve.
 *
 * Nothing a player saved is discarded by any of this: the extras stay in the
 * payload, and it is the sheet and the seat that leave them out.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const WIZARD = 'ID_FMP_CLASS_9';
const BATTLE_MAGE = 'ID_FMP_PARAGON_PATH_29';   // Wizard paragon path

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  return store;
}

const tick = () => new Promise(r => setTimeout(r, 50));
async function eventually<T>(fn: () => T, timeoutMs = 5000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return fn();
    await tick();
  }
}

const power = (n: string, name: string) => ({ id: `p${n}`, internalId: `ID_FMP_POWER_${n}`, name });

/** A level-1 Wizard carrying one pick in a slot a level-1 build never earns. */
const ORPHAN_PAYLOAD = {
  version: 3, level: 1,
  classInternalId: WIZARD,
  baseAbilities: { Str: 10, Con: 12, Dex: 14, Int: 18, Wis: 12, Cha: 10 },
  resolvedChoices: {}, trainedSkills: [], selectedEquipment: [], selectedFeats: [],
  selectedPowers: {
    'At-Will:0': power('900', 'Magic Missile'),
    'At-Will:1': power('901', 'Scorching Burst'),
    'Encounter:0': power('902', 'Burning Hands'),
    'Daily:0': power('903', 'Sleep'),
    // A level-1 wizard earns ONE encounter slot; this pick sits past it.
    // 0.8.349: a restore keeps every pick in the slot it was saved in, and
    // moves a stranded one only into an EMPTY earned slot (utils/slotKeys.ts)
    // — the one encounter slot is taken, so it stays at 'Encounter:5'.
    'Encounter:5': power('904', 'Shield of Fortune'),
  },
};

const ORPHAN_KEY = 'Encounter:5';

test('A9: a pick in a slot the build never earned is flagged, kept, and left off the seat', async () => {
  const store = await freshStore();
  assert.equal(await store.restoreFromPayload(structuredClone(ORPHAN_PAYLOAD), 'orphan pick', null), true,
    `restore failed — ${store.error}`);
  await eventually(() => store.powerSlots.length > 0 ? true : null);
  store.recompute();

  // Kept: the payload is not edited behind the player's back.
  assert.ok(store.selectedPowerMap[ORPHAN_KEY], 'the pick is still on the character');

  const unearned = store.unearnedSelections.powers;
  assert.deepEqual(unearned.map((p: { slotKey: string }) => p.slotKey), [ORPHAN_KEY],
    `only the orphan is flagged (got ${JSON.stringify(unearned)})`);

  const advisory = store.buildAdvisories.find((a: { id: string }) => a.id === `unearned-power-${ORPHAN_KEY}`);
  assert.ok(advisory, `the builder says so (advisories: ${JSON.stringify(store.buildAdvisories)})`);
  assert.match(advisory.message, /Shield of Fortune/);
  assert.match(advisory.message, /does not earn/);

  // Serialised: the pick survives, and the schedule rides along so every
  // consumer of the payload can tell earned from unearned.
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.ok(payload.selectedPowers[ORPHAN_KEY], 'the pick is still in the saved payload');
  assert.ok(payload.earnedPowerSlots, 'the earned schedule is written');
  assert.equal(payload.earnedPowerSlots['At-Will'], 2, 'a level-1 wizard earns two at-wills');
  assert.equal(payload.earnedPowerSlots['Encounter'], 1, 'and one encounter slot');

  // Read back the way the sheet and the delve seat read it.
  const { normalizeBuild } = await import('../../packages/client/src/utils/normalizeBuild.js');
  const names = normalizeBuild(payload)!.powers.map(p => p.name);
  assert.equal(names.includes('Shield of Fortune'), false, 'the orphan does not reach the seat');
  assert.equal(names.includes('Magic Missile'), true, 'every earned pick still does');
});

test('A9: a legal build flags nothing and still records its schedule', async () => {
  const store = await freshStore();
  const legal = structuredClone(ORPHAN_PAYLOAD) as Record<string, any>;
  delete legal.selectedPowers['Encounter:5'];
  const earnedPicks = Object.keys(legal.selectedPowers).length;
  assert.equal(await store.restoreFromPayload(legal, 'legal', null), true);
  await eventually(() => store.powerSlots.length > 0 ? true : null);
  store.recompute();

  assert.deepEqual(store.unearnedSelections.powers, [], 'nothing is flagged on a legal build');
  assert.deepEqual(store.unearnedSelections.feats, []);
  assert.equal(store.buildAdvisories.some((a: { id: string }) => a.id.startsWith('unearned-')), false);
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  const { normalizeBuild } = await import('../../packages/client/src/utils/normalizeBuild.js');
  assert.equal(normalizeBuild(payload)!.powers.length, earnedPicks, 'every earned pick reaches the seat');
});

test('A9: a usage the build earns through a CHOICE is never judged', async () => {
  // A Warlock's at-wills come from the pact, not from slots, so its schedule
  // holds no At-Will key at all. A pick parked under one is not evidence of
  // anything, and silence is the safe answer: claiming a zero there would
  // have thrown a real Eldritch Blast off the seat (pass49-equipment caught
  // exactly that).
  const store = await freshStore();
  const warlock = {
    ...structuredClone(ORPHAN_PAYLOAD),
    level: 12, classInternalId: 'ID_FMP_CLASS_7',
    selectedPowers: { 'At-Will:0': power('905', 'Eldritch Blast') },
  };
  assert.equal(await store.restoreFromPayload(warlock, 'warlock', null), true, `restore failed — ${store.error}`);
  await eventually(() => store.powerSlots.length > 0 ? true : null);
  store.recompute();

  assert.equal(Object.prototype.hasOwnProperty.call(store.earnedPowerSlotCounts, 'At-Will'), false,
    `the Warlock schedule claims nothing about at-wills (got ${JSON.stringify(store.earnedPowerSlotCounts)})`);
  assert.deepEqual(store.unearnedSelections.powers, [], 'so nothing is flagged');

  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  const { normalizeBuild } = await import('../../packages/client/src/utils/normalizeBuild.js');
  assert.deepEqual(normalizeBuild(payload)!.powers.map(p => p.name), ['Eldritch Blast'],
    'and the pact at-will still reaches the seat');
});

test('A9: a save that races the paragon-path bundle claims no schedule at all', async () => {
  // powerSlots reads paragonPathBundle / epicDestinyBundle, and both land
  // asynchronously — nothing makes a caller await setParagonPath. A save issued
  // in that window used to stamp a schedule assembled WITHOUT the bundle that
  // feeds it, and an under-counted schedule reads downstream as 'this legal
  // pick is illegal'. Whether a given path adds slots is data-dependent (Battle
  // Mage's own powers are grants, not selects); what is pinned here is the
  // claim itself — while a bundle is in flight none is made, and save() waits.
  const store = await freshStore();
  const payload = {
    ...structuredClone(ORPHAN_PAYLOAD), level: 12,
    selectedPowers: {
      ...structuredClone(ORPHAN_PAYLOAD).selectedPowers,
      'Utility:2': power('906', 'Shield of Paragons'),
    },
  };
  delete (payload.selectedPowers as Record<string, unknown>)['Encounter:5'];
  assert.equal(await store.restoreFromPayload(payload, 'paragon race', null), true, `restore failed — ${store.error}`);
  await eventually(() => store.powerSlots.length > 0 ? true : null);

  const settled = store.setParagonPath(BATTLE_MAGE);       // deliberately NOT awaited
  assert.equal(store.powerSlotScheduleKnown, false, 'the schedule is not claimed mid-flight');
  const duringSave = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.equal(duringSave.earnedPowerSlots, undefined, 'so the save stamps no schedule');
  assert.equal(duringSave.earnedFeatSlots, undefined);

  const { normalizeBuild } = await import('../../packages/client/src/utils/normalizeBuild.js');
  assert.equal(normalizeBuild(duringSave)!.powers.some(p => p.name === 'Shield of Paragons'), true,
    'a schedule-less save excludes nothing, so the paragon pick still seats');

  await settled;
  await store.settlePathBundles();
  store.recompute();
  await eventually(() => store.powerSlotScheduleKnown ? true : null);
  assert.equal(store.powerSlotScheduleKnown, true, 'once the bundle lands the schedule is claimable again');
  const afterSave = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.ok(afterSave.earnedPowerSlots, 'and the next save stamps one');
  assert.equal(normalizeBuild(afterSave)!.powers.some(p => p.name === 'Shield of Paragons'), true,
    'and with the path bundle in, the pick is still seated');
});

test('A10: feats past the feat-slot count are flagged and kept', async () => {
  const store = await freshStore();
  assert.equal(await store.restoreFromPayload(structuredClone(ORPHAN_PAYLOAD), 'feats', null), true);
  await eventually(() => store.featSlotCount > 0 ? true : null);
  const slots = store.featSlotCount;
  assert.ok(slots >= 1, `a level-1 wizard has at least one feat slot (got ${slots})`);

  const feats = Array.from({ length: slots + 2 }, (_, i) => ({
    id: `f${i}`, internalId: `ID_FMP_FEAT_90${i}`, name: `Filler Feat ${i}`,
  }));
  await store.setSelectedFeats(feats);
  store.recompute();

  const over = store.unearnedSelections.feats;
  assert.equal(over.length, 2, `two feats beyond ${slots} slots (got ${JSON.stringify(over)})`);
  assert.deepEqual(over.map((f: { name: string }) => f.name), [`Filler Feat ${slots}`, `Filler Feat ${slots + 1}`]);
  assert.ok(store.buildAdvisories.some((a: { id: string }) => a.id === `unearned-feat-ID_FMP_FEAT_90${slots}`),
    `the builder names the extra feat (${JSON.stringify(store.buildAdvisories.map((a: { id: string }) => a.id))})`);

  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  assert.equal(payload.selectedFeats.length, slots + 2, 'every feat is still on the character');
  assert.equal(payload.earnedFeatSlots, slots, 'the feat-slot count rides along');
  const { normalizeBuild } = await import('../../packages/client/src/utils/normalizeBuild.js');
  assert.equal(normalizeBuild(payload)!.feats.length, slots, 'the seat reads only the earned ones');
});

test('A2: a display-string backgroundName is never sent to the source as an id', async () => {
  const store = await freshStore();
  const requested: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (String(input).includes('/api/interpreter/entry-bundles')) requested.push(...(body?.ids ?? []));
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    const payload = { ...structuredClone(ORPHAN_PAYLOAD), backgroundName: 'Elf - Urban Elf', deityName: '', themeName: '' };
    assert.equal(await store.restoreFromPayload(payload, 'urban elf', null), true, `restore failed — ${store.error}`);
  } finally {
    globalThis.fetch = realFetch;
  }
  const leaked = requested.filter(id => !id.startsWith('ID_') && !id.startsWith('homebrew:'));
  assert.deepEqual(leaked, [], `non-id values were asked of the source: ${JSON.stringify(leaked)}`);
  assert.equal(store.backgroundName, 'Elf - Urban Elf', 'and the player keeps the background they typed');
});

test('A3: an unmatchable name-only equipment row is named, not fatal', async () => {
  const store = await freshStore();
  const payload = {
    ...structuredClone(ORPHAN_PAYLOAD),
    selectedEquipment: [{ name: 'Fire Titan Leather', equippedSlot: 'armor' }],
  };
  assert.equal(await store.restoreFromPayload(payload, 'bare row', null), true, `restore failed — ${store.error}`);
  await eventually(() => store.equipmentWarnings.length > 0 ? true : null);

  assert.equal(store.equipmentWarnings.length, 1, JSON.stringify(store.equipmentWarnings));
  assert.match(store.equipmentWarnings[0], /Fire Titan Leather/);
  assert.match(store.equipmentWarnings[0], /kept in your inventory/);
  assert.equal(store.selectedEquipmentList.length, 1, 'the row itself is kept');
  assert.equal(store.selectedEquipmentList[0].id, undefined, 'still unresolved, so it contributes nothing');
});

test('the builder has one list of notices, and the equipment warnings are in it', async () => {
  // equipmentWarnings had no reader: nothing in any .vue file touched it, so
  // the forced implement replacement and the dropped name-only row were
  // recorded and then shown to nobody. builderNotices is what BuilderSummary
  // renders, and it carries both kinds.
  const store = await freshStore();
  const payload = {
    ...structuredClone(ORPHAN_PAYLOAD),
    selectedEquipment: [{ name: 'Fire Titan Leather', equippedSlot: 'armor' }],
  };
  assert.equal(await store.restoreFromPayload(payload, 'both kinds', null), true, `restore failed — ${store.error}`);
  await eventually(() => store.powerSlots.length > 0 ? true : null);
  await eventually(() => store.equipmentWarnings.length > 0 ? true : null);
  store.recompute();

  const notices = store.builderNotices;
  const messages = notices.map((n: { message: string }) => n.message);
  assert.ok(messages.some((m: string) => /Shield of Fortune/.test(m)),
    `the unearned pick is in the list (${JSON.stringify(messages)})`);
  assert.ok(messages.some((m: string) => /Fire Titan Leather/.test(m)),
    `and so is the equipment warning (${JSON.stringify(messages)})`);
  assert.equal(notices.length, store.buildAdvisories.length + store.equipmentWarnings.length,
    'the list is exactly the two sources, nothing lost and nothing doubled');
  assert.equal(new Set(notices.map((n: { id: string }) => n.id)).size, notices.length,
    'every notice has its own key for the v-for');
});
