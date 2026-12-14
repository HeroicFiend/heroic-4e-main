/**
 * (QmCJr3ng): "Feats with 'Associated Powers' should highlight any such powers you know" and "If you switch
 * from the feat list back to your power list, the feat page goes back to its default settings". The feat list (server)
 * now carries each feat's printed Associated Powers; the row and the feat's detail say which ones the character has
 * (or that it has none of them); the Feats step remembers its search, category, letter, focused feat and scroll.
 *
 * Run: node --import tsx --test tests/unit/feat-associated-powers-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { associatedPowerVerdict, characterPowerNames, parseAssociatedPowers } from '../../packages/client/src/utils/featAssociatedPowers.ts';
import { rememberFeatList, recallFeatList, forgetFeatList, pagesToRestore } from '../../packages/client/src/utils/featListMemory.ts';

// Champion of Raam's field as the compendium prints it (lower-case words included).
const RAAM = 'Otherwind stride, Sign of ill omen, Dark reach of Xevut, Strand of fate, Dark transport, Envoy of Nihal';

test('the known associated powers are marked, by name, ignoring case and spacing', () => {
  const v = associatedPowerVerdict(RAAM, ['Otherwind Stride', 'Magic Missile', '  dark  reach of xevut ']);
  assert.ok(v);
  assert.equal(v!.knownCount, 2);
  assert.deepEqual(v!.powers.filter(p => p.known).map(p => p.name), ['Otherwind stride', 'Dark reach of Xevut']);
  assert.equal(v!.summary, 'You know 2 of its 6 associated powers: Otherwind stride, Dark reach of Xevut');
});

test('none known says so; no field means no line', () => {
  assert.equal(associatedPowerVerdict(['Eldritch Rain'], ['Magic Missile'])!.summary, 'You know none of its 1 associated power');
  assert.equal(associatedPowerVerdict(null, ['x']), null);
  assert.equal(associatedPowerVerdict('', ['x']), null);
  assert.deepEqual(parseAssociatedPowers('A, B ,C'), ['A', 'B', 'C']);
});

test('the character\'s powers: slot picks and granted names', () => {
  const names = characterPowerNames({ selectedPowerMap: { a: { name: 'Eldritch Blast' }, b: null }, grantedNames: new Set(['Second Wind', 'Dark transport']) });
  assert.deepEqual(names, ['Eldritch Blast', 'Second Wind', 'Dark transport']);
});

test('the Feats step\'s memory is per character and restores enough pages', () => {
  forgetFeatList();
  rememberFeatList({ owner: 'draft-1', search: 'raam', category: 'general', letter: null, focusedId: 'e1', loadedOffset: 600, listScroll: 420, pageScroll: 0 });
  assert.equal(recallFeatList('draft-2'), null, 'another character starts clean');
  const m = recallFeatList('draft-1');
  assert.equal(m!.search, 'raam');
  assert.equal(m!.focusedId, 'e1');
  assert.equal(pagesToRestore(600, 200), 2);
  assert.equal(pagesToRestore(200, 200), 0);
  assert.equal(pagesToRestore(5000, 200), 4, 'capped');
});

test('wiring: server sends associatedPowers; the row and the detail mark them; the step saves and restores its state', () => {
  const server = fs.readFileSync(new URL('../../packages/server/src/services/builder.ts', import.meta.url), 'utf8');
  assert.match(server, /e\.fields->>'Associated Powers' AS associated_powers/);
  assert.match(server, /\.\.\.\(associatedPowers\?\.length \? \{ associatedPowers \} : \{\}\)/);
  const feats = fs.readFileSync(new URL('../../packages/client/src/components/builder/steps/FeatsStep.vue', import.meta.url), 'utf8');
  assert.match(feats, /data-testid="feat-assoc"/);
  assert.match(feats, /const featMemory = recallFeatList\(store\.draftId\);/);
  assert.match(feats, /const searchQuery = ref\(featMemory\?\.search \?\? ''\);/);
  assert.match(feats, /onBeforeUnmount\(\(\) => \{\n\s*const list = [^\n]*\n\s*rememberFeatList\(/);
  const drawer = fs.readFileSync(new URL('../../packages/client/src/components/builder/EntryDetailDrawer.vue', import.meta.url), 'utf8');
  assert.match(drawer, /key === 'Associated Powers' && associatedVerdict/);
});
