/**
 * The ordinary VTT binds a weapliment without a builder visit.
 *
 * A campaign session reads the saved payload and never re-saves it, so a
 * character that has not been opened in the builder since the weapliment
 * marker started being derived would keep un-declared item rules there
 * forever — a bard's Songblade would simply not be his implement, and every
 * arcane power would quietly lose its +N.
 *
 * The VTT resolves the declaration live on character select, through the same
 * module the delve seat uses (utils/weaplimentRules.ts). These tests exercise
 * that module headlessly and then check the page actually calls it.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const LONGSWORD = '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330';
const SONGBLADE = '302415c5-d87d-4ced-b318-954348e550e0';
const MARKER = {
  tag: 'modify',
  attrs: {
    name: 'this', Field: '_ImplementForPower',
    value: 'ID_FMP_CLASS_104,ID_FMP_HYBRID_CLASS_441,PP ID_FMP_CLASS_104(Bard)',
    derivedFrom: 'Property',
  },
};

/** A bard saved before the marker existed: a Longsword wearing a Harsh
 *  Songblade +2, and neither row declaring anything. */
const oldSave = () => ({
  version: 3, level: 10, classInternalId: 'ID_FMP_CLASS_104', resolvedChoices: {},
  selectedEquipment: [{
    id: LONGSWORD, internalId: 'ID_FMP_WEAPON_19', name: 'Longsword',
    equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', rawRules: [],
    enchantment: {
      id: SONGBLADE, internalId: 'ID_FMP_MAGIC_ITEM_4769',
      name: 'Harsh Songblade +2', enhancement: 2, rawRules: [],
    },
  }],
});

function serve(opts: { reject?: boolean } = {}) {
  const real = globalThis.fetch;
  const calls: string[][] = [];
  globalThis.fetch = (async (input: unknown, init: { body?: string } = {}) => {
    const url = String(input);
    if (!url.includes('/api/interpreter/equipment-details')) throw new TypeError(`unexpected ${url}`);
    const ids: string[] = JSON.parse(init.body ?? '{}').ids ?? [];
    calls.push(ids);
    if (opts.reject) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({
      items: ids.map(id => ({ id, rawRules: id === SONGBLADE ? [MARKER] : [], implementEquiv: id === SONGBLADE ? 'Instrument' : null })),
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('a songblade saved with no declaration becomes the implement', async () => {
  const http = serve();
  try {
    const { resolveWeaplimentRules, withWeaplimentRules } = await import('../../packages/client/src/utils/weaplimentRules.js');
    const { selectHeldImplement } = await import('../../packages/client/src/composables/usePowerUsage.js');
    const build = oldSave();

    // Before: the saved payload declares nothing, so nothing binds.
    assert.equal(selectHeldImplement(build, ['Implement Proficiency (Wand)']), null);

    const resolved = await resolveWeaplimentRules(build);
    assert.equal(resolved.warning, undefined);
    assert.deepEqual(Object.keys(resolved.itemRules), [SONGBLADE],
      'only the row that actually declares is carried — the base Longsword is not');
    assert.deepEqual(resolved.itemImplementEquiv, { [SONGBLADE]: 'Instrument' },
      'and the implement TYPE the row counts as rides along');

    const seen = withWeaplimentRules(build, resolved);
    const held = selectHeldImplement(seen, ['Implement Proficiency (Wand)']);
    assert.equal(held?.name, 'Longsword', 'the bard holds his songblade as the implement');
    assert.equal(held?.enchantment?.enhancement, 2, 'and its +2 is what the implement powers get');

    // The payload itself is untouched — this surface never saves.
    assert.deepEqual((build.selectedEquipment[0] as { enchantment: { rawRules: unknown[] } }).enchantment.rawRules, [],
      'the saved build is a view source, not a write target');
  } finally { http.restore(); }
});

test('a failed lookup leaves the saved build alone and says so', async () => {
  const http = serve({ reject: true });
  try {
    const { resolveWeaplimentRules, withWeaplimentRules } = await import('../../packages/client/src/utils/weaplimentRules.js');
    const build = oldSave();
    const resolved = await resolveWeaplimentRules(build);
    assert.deepEqual(resolved.itemRules, {}, 'nothing is invented from a failed read');
    assert.deepEqual(resolved.itemImplementEquiv, {});
    assert.match(String(resolved.warning), /could not re-read this build's equipment rules/i);
    assert.equal(withWeaplimentRules(build, resolved), build, 'and the build is handed back unchanged');
  } finally { http.restore(); }
});

test('rows that need nothing are never asked about', async () => {
  const http = serve();
  try {
    const { resolveWeaplimentRules, unmarkedImplementCandidates } = await import('../../packages/client/src/utils/weaplimentRules.js');

    // Already declares.
    const declared = oldSave();
    (declared.selectedEquipment[0] as { enchantment: { rawRules: unknown[] } }).enchantment.rawRules = [MARKER];
    assert.deepEqual(unmarkedImplementCandidates(declared), []);

    // Carried, not held.
    const carried = oldSave();
    (carried.selectedEquipment[0] as { equippedSlot: string }).equippedSlot = 'head';
    assert.deepEqual(unmarkedImplementCandidates(carried), []);

    // Homebrew has no compendium row to ask about.
    const homebrew = oldSave();
    (homebrew.selectedEquipment[0] as { id: string }).id = 'homebrew:pack:blade';
    (homebrew.selectedEquipment[0] as { enchantment: { id: string } }).enchantment.id = 'homebrew:pack:song';
    assert.deepEqual(unmarkedImplementCandidates(homebrew), []);

    await resolveWeaplimentRules(declared);
    assert.deepEqual(http.calls, [], 'no request was made for any of them');
  } finally { http.restore(); }
});

test('the VTT calls it on character select, bounded and non-blocking', () => {
  const src = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  const fn = src.match(/async function selectCharacter[\s\S]*?\n}/)![0];
  assert.match(fn, /resolveWeaplimentRules\(/, 'the lookup happens on character select');
  assert.match(fn, /withWeaplimentRules\(/, 'and its result reaches the build the power math reads');
  assert.match(fn, /void resolveWeaplimentRules/,
    'backgrounded — the sheet is usable the instant the payload lands');
  assert.match(fn, /request !== characterSelectionRequest/,
    'and a late answer for a character the player already switched away from is dropped');
});

test('the implement TYPE reaches the sheet too, and the proficiency still gates it', async () => {
  // `_ImplementEquiv` is the other half of the same declaration — 170 corpus
  // rows whose implement typing exists nowhere in their rule nodes. A save
  // written before the field carries neither, and the VTT never re-saves, so
  // without this a Songbow's "Instrument" reached that surface from nowhere.
  const http = serve();
  try {
    const { resolveWeaplimentRules, withWeaplimentRules } = await import('../../packages/client/src/utils/weaplimentRules.js');
    const { selectHeldImplement } = await import('../../packages/client/src/composables/usePowerUsage.js');
    const build = oldSave();
    const seen = withWeaplimentRules(build, await resolveWeaplimentRules(build));
    const row = (seen as { selectedEquipment: Array<{ enchantment: { implementEquiv?: string } }> }).selectedEquipment[0];
    assert.equal(row.enchantment.implementEquiv, 'Instrument');

    // A bard is proficient with Instruments: the blade binds by TYPE even
    // where the declaration marker never reached (an API that predates it).
    const typedOnly = JSON.parse(JSON.stringify(seen));
    typedOnly.selectedEquipment[0].enchantment.rawRules = [];
    assert.equal(selectHeldImplement(typedOnly, ['Implement Proficiency (Instrument)'])?.name, 'Longsword');
    // …and a character without that proficiency still gets nothing.
    assert.equal(selectHeldImplement(typedOnly, ['Implement Proficiency (Holy Symbol)']), null);
  } finally { http.restore(); }
});

test('a typing the player already saved is never overwritten', async () => {
  const http = serve();
  try {
    const { resolveWeaplimentRules, withWeaplimentRules, unmarkedImplementCandidates } = await import('../../packages/client/src/utils/weaplimentRules.js');
    const build = oldSave();
    (build.selectedEquipment[0] as { enchantment: { implementEquiv?: string } }).enchantment.implementEquiv = 'Wand';
    assert.deepEqual(unmarkedImplementCandidates(build), [], 'a row that already types itself is not asked about');
    const seen = withWeaplimentRules(build, await resolveWeaplimentRules(build));
    assert.equal((seen as { selectedEquipment: Array<{ enchantment: { implementEquiv?: string } }> }).selectedEquipment[0].enchantment.implementEquiv, 'Wand');
    assert.deepEqual(http.calls, []);
  } finally { http.restore(); }
});
