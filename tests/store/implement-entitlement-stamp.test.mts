/**
 * The implement stamp carries an ENTITLEMENT, not a held item.
 *
 * `cachedStats.implementInternalId` was written straight from
 * `context.equipment.implement.internalId` — the item the interpreter seated.
 * A staff, rod, wand, orb, tome or totem is an implement item in ITSELF, so
 * the interpreter seats it for whoever carries it, proficient or not; the
 * sheet then read the stamp as a declaration and paid the enhancement. A
 * non-proficient Warlock's Magic Staff +3 was worth its full +3 and its crit
 * dice (pass49-equipment "nonproficient Warlock receives no staff
 * enhancement", 17 → 20). A heavy blade never showed it, because a heavy blade
 * is not itself an implement — which is why the sibling Swordmage check went
 * on passing and the unit tests saw nothing.
 *
 * The stamp now carries only the case a reader of the saved character cannot
 * work out for itself: a weapon one of the character's own FEATURES or FEATS
 * names. Proficiency-by-type is `proficiencies` plus the row's own fields, and
 * the item's own declaration is in its `rawRules`; both already reach the
 * sheet without a stamp.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const WIZARD = 'ID_FMP_CLASS_9';
const WARLOCK = 'ID_FMP_CLASS_7';
const FIGHTER = 'ID_FMP_CLASS_3';
const ROGUE = 'ID_FMP_CLASS_6';
const CLERIC = 'ID_FMP_CLASS_2';
/** "You can wield a longsword as an implement when using wizard powers."
 *  `modify Longsword _ImplementForPower value="ID_FMP_CLASS_9"`. */
const ELADRIN_SWORD_WIZARDRY = 'ID_FMP_FEAT_1128';

/** An equipped row of a given implement type, hand-built so no fixture is
 *  needed — the shape `setSelectedEquipment` takes. */
const implementRow = (magicItemType: string, name: string, internalId: string) => ({
  id: `eq-${internalId}`, internalId, name, equippedSlot: 'implement',
  magicItemType, enhancement: 3, rawRules: [],
});

const LONGSWORD_ROW = {
  id: 'eq-sword', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword',
  equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed',
  enhancement: 0, rawRules: [],
};

/** The hand-built rows below carry ids no fixture knows; item sets are
 *  irrelevant to an implement entitlement, so answer them emptily rather than
 *  let the store log a stack per row. */
function quietItemSets() {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    if (String(typeof input === 'string' ? input : input.url).includes('/api/interpreter/item-sets')) {
      return new Response(JSON.stringify({ membership: {}, sets: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return real(input, init);
  }) as typeof globalThis.fetch;
  return () => { globalThis.fetch = real; };
}

async function seat(classId: string, rows: Array<Record<string, unknown>>, feats: Array<{ id: string; internalId: string; name: string }> = []) {
  setActivePinia(createPinia());
  localStorage.clear();
  const restoreFetch = quietItemSets();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(classId);
  if (feats.length) {
    store.setSelectedFeats(feats);
    // Feat bundles load in the background; the marker only reaches the
    // context once they have.
    for (let i = 0; i < 40 && store.implementGrantTargets.size === 0; i++) await new Promise(r => setTimeout(r, 100));
  }
  store.setSelectedEquipment(rows);
  store.recompute();
  const stamp = JSON.parse(JSON.stringify(store.cachedStatsSnapshot()));
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  const { selectHeldImplement } = await import('../../packages/client/src/composables/usePowerUsage.js');
  restoreFetch();
  return {
    store, stamp, payload,
    held: selectHeldImplement(payload, stamp.proficiencies, stamp.implementInternalId),
    profs: (stamp.proficiencies ?? []) as string[],
    seated: store.context.equipment?.implement?.internalId ?? null,
  };
}

const hasImplementProf = (profs: string[], type: string) =>
  profs.some(p => new RegExp(`implement proficiency\\s*\\(\\s*${type}`, 'i').test(p));

// ── the refusal side: the inherently-implement item types ─────────────────

for (const [label, classId, type, name, internalId] of [
  ['a non-proficient Warlock', WARLOCK, 'Staff', 'Magic Staff +3', 'ID_FMP_MAGIC_ITEM_902'],
  ['a Fighter', FIGHTER, 'Orb', 'Orb of Inevitable Continuance +3', 'ID_FMP_MAGIC_ITEM_845'],
  ['a Rogue', ROGUE, 'Wand', 'Magic Wand +3', 'ID_FMP_MAGIC_ITEM_3'],
] as const) {
  test(`${label} holding a ${type} is entitled to nothing by holding it`, async () => {
    const s = await seat(classId, [implementRow(type, name, internalId)]);

    assert.equal(hasImplementProf(s.profs, type), false,
      `${label} must not be proficient with ${type} — got ${JSON.stringify(s.profs.filter(p => /implement/i.test(p)))}`);
    // The interpreter DOES seat it: that is what the bug rode in on.
    assert.equal(s.seated, internalId, 'the interpreter still seats an implement item for whoever holds it');
    // The stamp does not repeat that as an entitlement…
    assert.equal(s.stamp.implementInternalId, undefined,
      'the stamp carries an entitlement, and holding an implement is not one');
    // …so the sheet refuses it.
    assert.equal(s.held, null, `${label} gets no ${type} enhancement on the sheet`);
  });
}

// ── the grant side, by printed proficiency ────────────────────────────────

for (const [label, classId, types] of [
  ['a Wizard', WIZARD, ['Orb', 'Staff', 'Wand']],
  ['a Warlock', WARLOCK, ['Rod', 'Wand']],
  ['a Cleric', CLERIC, ['Holy Symbol']],
] as const) {
  test(`${label} holds ${types.join(' / ')} as implements, without a stamp`, async () => {
    for (const type of types) {
      const internalId = `ID_TEST_${type.replace(/\s+/g, '_').toUpperCase()}`;
      const s = await seat(classId, [implementRow(type, `${type} +3`, internalId)]);
      assert.ok(hasImplementProf(s.profs, type.split(' ')[0]),
        `${label} is proficient with ${type} — got ${JSON.stringify(s.profs.filter(p => /implement/i.test(p)))}`);
      assert.equal(s.held?.name, `${type} +3`,
        `${label} binds the ${type} through proficiency`);
      assert.equal(s.stamp.implementInternalId, undefined,
        'and needs no stamp for it: the type and the proficiency are both already on the save');
    }
  });
}

// ── the grant side, by feature marker ─────────────────────────────────────

test('a Wizard with Eladrin Sword Wizardry holds the longsword the FEAT names', async () => {
  // The feature case is the whole reason the stamp exists: nothing on the
  // item says it, and the sheet cannot walk the grant graph.
  const s = await seat(WIZARD, [LONGSWORD_ROW], [
    { id: ELADRIN_SWORD_WIZARDRY, internalId: ELADRIN_SWORD_WIZARDRY, name: 'Eladrin Sword Wizardry' },
  ]);
  assert.ok(s.store.implementGrantTargets.has('longsword'),
    `the feat's marker reached the context — got ${JSON.stringify([...s.store.implementGrantTargets])}`);
  assert.equal(s.stamp.implementInternalId, 'ID_FMP_WEAPON_19',
    'the stamp names the weapon the feat names');
  assert.equal(s.held?.name, 'Longsword', 'and the sheet binds it');
  assert.equal(hasImplementProf(s.profs, 'Heavy Blade'), false,
    'through the feat, not through any blade proficiency');
});

test('the same wizard WITHOUT the feat gets nothing from the same blade', async () => {
  const s = await seat(WIZARD, [LONGSWORD_ROW]);
  assert.equal(s.stamp.implementInternalId, undefined);
  assert.equal(s.held, null, 'a longsword is not an implement on its own');
});
