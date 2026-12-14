/**
 * 0.8.369 (WHpMxJ74 — a user asked for a quick way to make their own Sources choices match a campaign's, and for named
 * presets on the account): utils/sourcePresets.ts.
 *  1. Preset names: trimmed, one space for any run of spaces or control characters, at most 40 characters; at most 12
 *     presets; the same name (any case) updates in place; rename refuses a name already taken; stored junk is cleaned.
 *  2. Applying a preset: what turns on and off is counted; a name the preset lists that is no longer a source (a removed
 *     homebrew pack) is skipped and counted; a shorthand row that follows its book is neither switched nor missing.
 *  3. Matching a campaign uses the campaign's own check (campaignVerdict): a book is off exactly when the campaign
 *     says its book is off; homebrew keeps the person's choice; names the campaign lists that are gone are counted.
 *  4. The wording of the counts.
 * Invented source names only.
 *
 * Run: node --import tsx --test tests/unit/source-presets-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanPresetName, normalizeSourcePresets, savePreset, renamePreset, deletePreset, planPreset, planCampaignMatch,
  planSourceChange, campaignAsDisabled, describeSourceChange, MAX_SOURCE_PRESETS, MAX_PRESET_NAME, type SourceRow,
} from '../../packages/client/src/utils/sourcePresets.ts';
import { campaignVerdict, normalizeCampaignSourceRules } from '../../packages/client/src/utils/campaignSourceRules.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const ROWS: SourceRow[] = [
  { name: 'Book of Lanterns' },
  { name: 'Book of Tides' },
  { name: 'Atlas of Cinders' },
  { name: 'Gazette 101' },
  { name: 'Homebrew: Moth Court', isHomebrew: true },
];
const FOLLOWERS = new Set(['BoL']);

test('a preset name is trimmed, flattened and cut at 40 characters', () => {
  assert.equal(cleanPresetName('  Low   magic\ttable \n'), 'Low magic table');
  assert.equal(cleanPresetName('a'.repeat(60)).length, MAX_PRESET_NAME);
  assert.equal(cleanPresetName('   '), '');
  assert.equal(cleanPresetName(42), '');
  assert.equal(cleanPresetName('<b>bold</b>'), '<b>bold</b>', 'kept as plain text; the page never reads it as markup');
});

test('save, update in place, the cap of 12, rename and delete', () => {
  let r = savePreset([], 'Core only', ['Atlas of Cinders']);
  assert.ok(r.ok);
  let list = r.ok ? r.presets : [];
  r = savePreset(list, 'CORE ONLY', ['Gazette 101']);
  assert.ok(r.ok);
  list = r.ok ? r.presets : [];
  assert.equal(list.length, 1, 'the same name in another case updates the preset');
  assert.deepEqual(list[0], { name: 'CORE ONLY', disabled: ['Gazette 101'] });
  assert.equal(savePreset(list, '   ', []).ok, false, 'a name is needed');

  for (let i = 1; i < MAX_SOURCE_PRESETS; i++) {
    const next = savePreset(list, `Set ${i}`, []);
    assert.ok(next.ok);
    list = next.ok ? next.presets : list;
  }
  assert.equal(list.length, MAX_SOURCE_PRESETS);
  const over = savePreset(list, 'One too many', []);
  assert.equal(over.ok, false, 'no thirteenth preset');
  assert.ok(savePreset(list, 'set 3', ['Book of Tides']).ok, 'a full list still updates a preset it has');

  const taken = renamePreset(list, 'Set 1', 'set 2');
  assert.equal(taken.ok, false, 'rename refuses a name another preset has');
  const renamed = renamePreset(list, 'Set 1', '  Friday group ');
  assert.ok(renamed.ok && renamed.presets.some(p => p.name === 'Friday group'));
  assert.equal(deletePreset(list, 'Set 1').length, MAX_SOURCE_PRESETS - 1);
});

test('stored presets are read back clean: junk dropped, repeats dropped, at most 12', () => {
  const raw = [
    { name: ' Kept ', disabled: ['Book of Tides', 'Book of Tides', 7, ''] },
    { name: 'kept', disabled: [] },
    { name: '', disabled: [] },
    null, 'text', { disabled: ['x'] },
    ...Array.from({ length: 20 }, (_, i) => ({ name: `P${i}`, disabled: [] })),
  ];
  const list = normalizeSourcePresets(raw);
  assert.equal(list.length, MAX_SOURCE_PRESETS);
  assert.deepEqual(list[0], { name: 'Kept', disabled: ['Book of Tides'] });
  assert.deepEqual(normalizeSourcePresets('nonsense'), []);
});

test('applying a preset: counts, a removed source skipped and counted, a shorthand row left alone', () => {
  const current = ['Book of Tides', 'Old name nobody has'];
  const preset = { name: 'Lean', disabled: ['Atlas of Cinders', 'Gazette 101', 'Homebrew: Gone Pack', 'BoL'] };
  const plan = planPreset(current, preset, ROWS, FOLLOWERS);
  assert.deepEqual(plan.turnOn, ['Book of Tides']);
  assert.deepEqual(plan.turnOff, ['Atlas of Cinders', 'Gazette 101']);
  assert.deepEqual(plan.missing, ['Homebrew: Gone Pack'], 'the removed pack is skipped and counted; the shorthand row is not missing');
  assert.deepEqual(plan.next, ['Old name nobody has', 'Atlas of Cinders', 'Gazette 101'], 'a name that is not a row is left as it was');
  const again = planPreset(plan.next, preset, ROWS, FOLLOWERS);
  assert.equal(again.turnOn.length + again.turnOff.length, 0, 'applying it twice changes nothing more');
});

test('matching a campaign reads the campaign rule itself; homebrew keeps the person\'s choice', () => {
  const rules = normalizeCampaignSourceRules({ excludedBooks: ['Atlas of Cinders', 'Gazette 101', 'Retired Almanac'] });
  const current = ['Book of Lanterns', 'Homebrew: Moth Court'];
  const plan = planCampaignMatch(current, rules, ROWS, FOLLOWERS);
  assert.deepEqual(plan.turnOn, ['Book of Lanterns']);
  assert.deepEqual(plan.turnOff, ['Atlas of Cinders', 'Gazette 101']);
  assert.deepEqual(plan.missing, ['Retired Almanac'], 'a book the campaign names that is gone is skipped and counted');
  assert.ok(plan.next.includes('Homebrew: Moth Court'), 'the campaign does not rule on homebrew: the person\'s choice stays');
  // After matching, every book is off exactly when the campaign's own check says its book is off.
  const off = new Set(plan.next);
  for (const r of ROWS.filter(x => !x.isHomebrew)) {
    assert.equal(off.has(r.name), campaignVerdict(rules, { sourceBook: r.name }) === 'book-off', r.name);
  }
  assert.deepEqual(campaignAsDisabled(current, rules, ROWS, FOLLOWERS), plan.next, 'save-as-preset keeps what matching would give');
  const homebrewOff = planCampaignMatch(['Homebrew: Moth Court'], normalizeCampaignSourceRules({ excludedBooks: [] }), ROWS);
  assert.ok(homebrewOff.next.includes('Homebrew: Moth Court'));
});

test('a plan with nothing to do, and the wording of the counts', () => {
  const none = planSourceChange(['Book of Tides'], ['Book of Tides'], ROWS);
  assert.equal(describeSourceChange(none), 'Your sources already match.');
  assert.equal(describeSourceChange({ turnOn: ['a'], turnOff: ['b', 'c'], missing: [] }), '1 source turns on and 2 turn off.');
  assert.equal(describeSourceChange({ turnOn: ['a', 'b'], turnOff: ['c'], missing: [] }), '2 sources turn on and 1 turns off.');
  assert.equal(describeSourceChange({ turnOn: ['a', 'b'], turnOff: [], missing: ['x'] }),
    '2 sources turn on. 1 source it names is no longer in the list and is skipped.');
  assert.equal(describeSourceChange({ turnOn: [], turnOff: ['a', 'b', 'c'], missing: ['x', 'y'] }, 'did'),
    '3 sources turned off. 2 sources it names are no longer in the list and are skipped.');
});

test('the page shows names as text: no v-html in the new controls', () => {
  for (const f of ['packages/client/src/components/SourcePresetsSection.vue', 'packages/client/src/components/campaign/CampaignSourcesCard.vue']) {
    assert.ok(!/v-html/.test(read(f)), f);
  }
});
