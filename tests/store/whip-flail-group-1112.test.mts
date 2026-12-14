/**
 * 0.8.359 — (tracker PjcL3MPb2OOgDT7wnIh3): "the whip is listed in the description as being in the flail group
 * but in the program logic it's in the non-existent whip weapon group … I tested with Flail Expertise in a delve and it
 * wasn't applying to whip attacks."
 *
 * A fighter with Flail Expertise and a whip in hand, the equipment row as a character saved before the fix carries it
 * (`weaponGroup: 'Whip'`, the compendium's value on the day it was added). The row's group is read as the flail group,
 * so the feat's "weapon,flail group:attack" bucket answers the whip.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const WHIP = {
  id: '740dbcd1-182f-4186-b0e5-0d82d9577ce7', internalId: 'ID_FMP_WEAPON_31', name: 'Whip', equippedSlot: 'mainHand',
  weaponGroup: 'Whip', weaponCategory: 'Superior Melee', weaponProperties: 'Reach, Off-hand', handsRequired: 'One-Handed',
};

async function seatFighter(row: Record<string, unknown>) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1,
    classInternalId: 'ID_FMP_CLASS_3',   // Fighter
    raceInternalId: 'ID_FMP_RACE_7',     // Human
    baseAbilities: { Str: 18, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 8 },
    resolvedChoices: {},
    trainedSkills: [],
    selectedEquipment: [row],
    selectedFeats: [
      { internalId: 'ID_FMP_FEAT_3603', id: '7ac1e2af-ed74-4394-8326-5acc118e5e81', name: 'Flail Expertise' },
    ],
    selectedPowers: {},
  }, 'whip flail group', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  await new Promise(r => setTimeout(r, 2500));
  store.recompute();
  return store;
}

test('a whip saved with group "Whip" is held as a flail', async () => {
  const store = await seatFighter(WHIP);
  const mh = store.context.equipment?.mainHand as { name?: string; weaponGroups?: string[] } | undefined;
  assert.ok(mh, 'the whip is in the main hand');
  assert.deepEqual(mh!.weaponGroups, ['flail']);
});

test('Flail Expertise stamps its bucket, and the bucket is the flail group\'s', async () => {
  const store = await seatFighter(WHIP);
  const bucket = [...store.context.statBonuses.keys()].find(k => /flail group:attack/i.test(k));
  assert.ok(bucket, `the feat's bucket — ${[...store.context.statBonuses.keys()].filter(k => /attack/i.test(k)).join(' | ')}`);
});

test('a real flail is what it was', async () => {
  const store = await seatFighter({ ...WHIP, weaponGroup: 'Flail' });
  const mh = store.context.equipment?.mainHand as { weaponGroups?: string[] } | undefined;
  assert.deepEqual(mh!.weaponGroups, ['flail']);
});
