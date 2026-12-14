/**
 * Saved characters and the weapliment marker they were saved without.
 *
 * A save snapshots each item's `rawRules` at equip time. The weapliment
 * declaration ("Bards can use this blade as an implement for bard powers")
 * only became a rule node when the equipment-details service started deriving
 * one — so every character saved before that keeps rules with no marker in
 * them, and the bard whose report started this (tracker JHhqTb2p83JS511SnInX)
 * still had no implement after the fix shipped.
 *
 * The builder brings those rows forward ONCE on load, records the service
 * revision it brought them to, and never asks again.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const BARD = 'ID_FMP_CLASS_104';
/** Retained rows, by entry uuid — the shape a save carries. */
const LONGSWORD = '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330';   // ID_FMP_WEAPON_19
const SONGBLADE = '302415c5-d87d-4ced-b318-954348e550e0';   // ID_FMP_MAGIC_ITEM_4769

/** What the equipment-details service derives from the Songblade's own
 *  Property sentence — base class, its hybrid rows, the paragon-path segment. */
const MARKER = {
  tag: 'modify',
  attrs: {
    name: 'this', Field: '_ImplementForPower',
    value: 'ID_FMP_CLASS_104,ID_FMP_HYBRID_CLASS_441,PP ID_FMP_CLASS_104(Bard)',
    derivedFrom: 'Property',
  },
};

/** A save written before the marker existed: a Longsword wearing a Harsh
 *  Songblade +2, both rows carrying the rules they had at equip time (none),
 *  and no `itemRulesRev` at all. */
const oldSave = (over: Record<string, unknown> = {}) => ({
  version: 3,
  level: 10,
  classInternalId: BARD,
  baseAbilities: { Str: 10, Con: 12, Dex: 14, Int: 11, Wis: 10, Cha: 18 },
  resolvedChoices: {},
  trainedSkills: [],
  selectedPowers: {},
  selectedFeats: [],
  selectedEquipment: [{
    id: LONGSWORD, internalId: 'ID_FMP_WEAPON_19', name: 'Longsword',
    equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed',
    rawRules: [],
    enchantment: {
      id: SONGBLADE, internalId: 'ID_FMP_MAGIC_ITEM_4769', name: 'Harsh Songblade +2',
      enhancement: 2, rawRules: [],
    },
  }],
  ...over,
});

/** The equipment-details the CURRENT service returns for those two rows: the
 *  Songblade declares, the base Longsword does not. Every other request is
 *  handed back to the harness. Returns the call log so a test can assert the
 *  refresh did — or did not — happen. */
function serveEquipmentDetails(opts: { reject?: boolean; omit?: string[] } = {}) {
  const real = globalThis.fetch;
  const calls: string[][] = [];
  const detail = (id: string) => ({
    id,
    internalId: id === SONGBLADE ? 'ID_FMP_MAGIC_ITEM_4769' : 'ID_FMP_WEAPON_19',
    name: id === SONGBLADE ? 'Harsh Songblade +2' : 'Longsword',
    category: id === SONGBLADE ? 'item' : 'weapon',
    weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed',
    enhancement: id === SONGBLADE ? 2 : null,
    property: id === SONGBLADE ? 'Bards can use this blade as an implement for bard powers and bard paragon path powers.' : null,
    rawRules: id === SONGBLADE ? [MARKER] : [],
  });
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(typeof input === 'string' ? input : input.url);
    if (url.includes('/api/interpreter/equipment-details')) {
      const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
      calls.push(ids);
      // A network blip, as the browser reports one.
      if (opts.reject) throw new TypeError('Failed to fetch');
      // A row the service does not know (deleted, homebrew-turned-official,
      // an id the corpus moved) — it simply is not in the response.
      const served = ids.filter(id => !opts.omit?.includes(id));
      return new Response(JSON.stringify({ items: served.map(detail) }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/interpreter/item-sets')) {
      return new Response(JSON.stringify({ membership: {}, sets: [] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    return real(input, init);
  }) as typeof globalThis.fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}

const tick = (ms = 50) => new Promise(r => setTimeout(r, ms));

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  return store;
}

/** The songblade row's declaration, as the builder holds it. */
const marker = (store: any) => {
  const row = store.selectedEquipmentList.find((e: any) => e.id === LONGSWORD);
  return [...(row?.rawRules ?? []), ...(row?.enchantment?.rawRules ?? [])]
    .find((n: any) => (n?.attrs?.Field ?? n?.attrs?.field) === '_ImplementForPower') ?? null;
};

test('an old-shape save seats its songblade as the implement after load', async () => {
  const http = serveEquipmentDetails();
  try {
    const store = await freshStore();
    assert.equal(await store.restoreFromPayload(oldSave(), 'songblade bard', null), true,
      `restore failed — ${store.error}`);

    // The refresh runs in the background on load; nothing about it is
    // user-visible, so the test waits for it the way the UI does.
    for (let i = 0; i < 60 && !marker(store); i++) await tick();

    const found = marker(store);
    assert.ok(found, 'the Songblade\'s implement declaration reached the saved row');
    assert.equal(found.attrs.value, MARKER.attrs.value);

    // Nothing the player chose moved: same one row, same slot, same
    // enchantment, same enhancement.
    const rows = store.selectedEquipmentList;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].equippedSlot, 'mainHand');
    assert.equal(rows[0].name, 'Longsword');
    assert.equal(rows[0].enchantment.name, 'Harsh Songblade +2');
    assert.equal(rows[0].enchantment.enhancement, 2);

    // …and the sheet's own resolver, reading the refreshed payload, binds it.
    const payload = JSON.parse(JSON.stringify(store.serializePayload()));
    const { selectHeldImplement } = await import('../../packages/client/src/composables/usePowerUsage.js');
    const held = selectHeldImplement(payload, ['Implement Proficiency (Wand)', 'Weapon Proficiency (Longsword)']);
    assert.equal(held?.name, 'Longsword',
      'a bard with no blade implement proficiency still holds the songblade as the implement');
    assert.equal(held?.enchantment?.enhancement, 2, 'and its +2 is what the implement powers get');

    // The save records the revision it was brought to, so the next load is free.
    assert.equal(payload.itemRulesRev, 1);
    // …and the heal announces itself, so the page can re-baseline its
    // unsaved-changes hash instead of quietly cloud-saving a document the
    // player only opened (tests/unit/builder-autosave-heal.test.ts).
    assert.ok(store.payloadHealedAt > 0, 'the refresh signalled that it moved the payload');
    assert.ok(http.calls.some(ids => ids.includes(LONGSWORD) && ids.includes(SONGBLADE)),
      'the refresh asked the service about the base row AND its enchantment — '
      + 'a composed weapliment carries its declaration on the enchantment');
  } finally { http.restore(); }
});

test('a save already carrying the current revision is not re-fetched', async () => {
  const http = serveEquipmentDetails();
  try {
    const store = await freshStore();
    // The same character, re-saved: its rows already carry the marker and the
    // save says which revision they came from.
    const current = oldSave({ itemRulesRev: 1 });
    (current.selectedEquipment as any)[0].rawRules = [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }];
    (current.selectedEquipment as any)[0].enchantment.rawRules = [MARKER];
    assert.equal(await store.restoreFromPayload(current, 'songblade bard', null), true,
      `restore failed — ${store.error}`);
    for (let i = 0; i < 10; i++) await tick();

    assert.ok(marker(store), 'the declaration it was saved with is still there');
    // The discriminating observation: the service returns NO rules for the
    // base Longsword, so a second refresh would have replaced this row's
    // `_AlternateSlot` node with an empty list. It is still here, so the rev
    // gate held. (The equipment-details endpoint is still called — the
    // Property-effect backfill has always re-read it — but the rules are not
    // touched.)
    assert.deepEqual(store.selectedEquipmentList[0].rawRules,
      [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }],
      'the base row\'s own rules were not replaced');
    assert.equal(JSON.parse(JSON.stringify(store.serializePayload())).itemRulesRev, 1,
      'and the save still records the revision it already had');
  } finally { http.restore(); }
});

// ── when the service cannot be read ───────────────────────────────────────

test('a failed refresh keeps the saved rules and does not record the revision', async () => {
  const http = serveEquipmentDetails({ reject: true });
  try {
    const store = await freshStore();
    const saved = oldSave();
    (saved.selectedEquipment as any)[0].rawRules = [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }];
    assert.equal(await store.restoreFromPayload(saved, 'songblade bard', null), true,
      `restore failed — ${store.error}`);
    for (let i = 0; i < 20; i++) await tick();

    // The rows are exactly what the player saved.
    const rows = store.selectedEquipmentList;
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].rawRules,
      [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }]);
    assert.deepEqual(rows[0].enchantment.rawRules, [], 'and the enchantment keeps its own');
    assert.equal(rows[0].equippedSlot, 'mainHand');
    assert.equal(rows[0].enchantment.enhancement, 2);

    // The revision stays behind, so the NEXT load tries again rather than
    // recording a refresh that never happened.
    assert.equal(JSON.parse(JSON.stringify(store.serializePayload())).itemRulesRev, 0);

    // The player is told, in a place the builder already renders.
    assert.ok(store.equipmentWarnings.some((w: string) => /could not re-read this character's equipment rules/i.test(w)),
      `expected an equipment warning, got ${JSON.stringify(store.equipmentWarnings)}`);
    assert.ok(store.builderNotices.some((n: { message: string }) => /equipment rules/i.test(n.message)),
      'and it reaches the notices the builder renders');
  } finally { http.restore(); }
});

test('a row the service does not return is left exactly as it was saved', async () => {
  // The Songblade resolves; the base Longsword does not come back at all.
  const http = serveEquipmentDetails({ omit: [LONGSWORD] });
  try {
    const store = await freshStore();
    const saved = oldSave();
    (saved.selectedEquipment as any)[0].rawRules = [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }];
    assert.equal(await store.restoreFromPayload(saved, 'songblade bard', null), true,
      `restore failed — ${store.error}`);
    for (let i = 0; i < 20; i++) await tick();

    // fetchHydrationEquipmentDetails refuses a partial response outright, so
    // the whole pass degrades: nothing is half-applied, the saved rules stand,
    // and the revision stays behind for the next load to retry.
    const rows = store.selectedEquipmentList;
    assert.deepEqual(rows[0].rawRules,
      [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }],
      'the unresolved row is untouched');
    assert.equal(JSON.parse(JSON.stringify(store.serializePayload())).itemRulesRev, 0);
    assert.ok(store.equipmentWarnings.some((w: string) => /could not re-read/i.test(w)));
  } finally { http.restore(); }
});

test('the delve seat never runs the broad refresh, so it cannot fail on one', async () => {
  // The headless runtime tracks EVERY request it makes: a rejection lands in
  // runtime.failures whatever this function catches, deriveCharacterSnapshot
  // returns `unresolved`, and loadHeroSetup throws on that. The broad pass
  // touches every equipped row of every behind-rev character, so it is the
  // builder's alone; the seat resolves the declaration itself, bounded and
  // degrading, in loadHeroSources.
  //
  // The service is HEALTHY here on purpose: if the broad pass ran, it would
  // advance the revision and rewrite these rules. Neither happens.
  const http = serveEquipmentDetails();
  try {
    const { createCharacterSnapshotData } = await import('../../packages/client/src/api/characterSnapshotData.js');
    const { createBuilderV3State } = await import('../../packages/client/src/stores/builder-v3.js');
    const { effectScope, proxyRefs, nextTick } = await import('vue');
    const runtime = createCharacterSnapshotData({});
    const scope = effectScope(true);
    try {
      // Rows that already HAVE rules, so the long-standing empty-rules pass
      // has nothing to do and only the new broad pass could fire.
      const saved: any = JSON.parse(JSON.stringify(oldSave()));
      saved.selectedEquipment[0].rawRules = [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }];
      saved.selectedEquipment[0].enchantment.rawRules = [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }];

      const state = scope.run(() => proxyRefs(createBuilderV3State(runtime)))!;
      await state.init();
      assert.equal(await state.restoreFromPayload(saved, '', null), true,
        `headless restore failed — ${state.error}`);
      await runtime.drain(nextTick);
      state.recompute();
      await runtime.drain(nextTick);

      const payload: any = JSON.parse(JSON.stringify(state.serializePayload()));
      assert.equal(payload.itemRulesRev, 0, 'the seat did not record a refresh');
      assert.deepEqual(payload.selectedEquipment[0].rawRules,
        [{ tag: 'modify', attrs: { name: 'this', Field: '_AlternateSlot', value: 'Feet' } }],
        'and did not rewrite the saved rules — the broad pass never ran');
      assert.deepEqual(runtime.failures, [], 'the derivation is clean, so the seat opens');
    } finally { scope.stop(); runtime.dispose(); }
  } finally { http.restore(); }
});

test('an equipment-details outage degrades the derivation instead of refusing it', async () => {
  // Both of the snapshot runtime's equipment-details reads are load-time
  // RE-READS of what the save already carries — the item rules and the parsed
  // Property effects. Treating either as a failure made the derivation
  // `unresolved`, and `loadHeroSetup` throws on unresolved: one outage took
  // the delve seat away from every character holding an official item.
  const http = serveEquipmentDetails({ reject: true });
  try {
    const { createCharacterSnapshotData } = await import('../../packages/client/src/api/characterSnapshotData.js');
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');

    const derived = await deriveCharacterSnapshot(JSON.parse(JSON.stringify(oldSave())));
    assert.equal(derived.status, 'resolved',
      `the seat must still open: ${JSON.stringify((derived as { reasons?: unknown }).reasons)}`);
    if (derived.status !== 'resolved') return;

    // The character kept what it was saved with …
    const rows = (derived.payload.selectedEquipment as any[]);
    assert.deepEqual(rows[0].rawRules, []);
    assert.deepEqual(rows[0].enchantment.rawRules, []);
    // … and the failure is carried as a WARNING, named, not swallowed.
    assert.ok((derived.warnings ?? []).some(w => /equipment-details/.test(w.stage)),
      `expected a named enrichment warning, got ${JSON.stringify(derived.warnings)}`);

    // And the classification is on the runtime itself, not on this one caller.
    const runtime = createCharacterSnapshotData({});
    runtime.fail('/api/interpreter/equipment-details', new Error('boom'));
    runtime.fail('bundles', new Error('boom'));
    assert.deepEqual(runtime.failures.map(f => f.stage), ['bundles'],
      'a required stage still fails the derivation');
    assert.deepEqual(runtime.warnings.map(f => f.stage), ['/api/interpreter/equipment-details']);
    runtime.dispose();
  } finally { http.restore(); }
});
