/**
 * .dnd4e import — choices answered by NESTING in the builder's construction tree (0.8.316).
 *
 * The flat RulesElementTally cannot say which option answered which choice; the tree can: a child directly
 * under a non-Grants element is that element's select answer. Two saves the offline Character Builder wrote
 * itself pin it: CB_Gold_L25_Witch.dnd4e (Quick Character → Auto Build, Human Witch 25) and
 * CB_Gold_L1_Human_Fighter.dnd4e. The mapping to the builder store's `resolvedChoices` keys is the same
 * `${selectionType}:${sourceEntryId}` the store writes for its own picks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { parseDnd4eFile, treeChoicesToResolved } from '../../packages/client/src/utils/importDnd4e.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const witch = readFileSync(here('../parity/files/CB_Gold_L25_Witch.dnd4e'), 'utf8');
const fighter = readFileSync(here('../parity/files/CB_Gold_L1_Human_Fighter.dnd4e'), 'utf8');

test('the witch: the familiar answers the Arcane Familiar feat, the coven option answers Moon Coven, Heroic Effort answers Human Power Selection', () => {
  const parsed = parseDnd4eFile(witch);
  const by = (type: string, parent: string) => parsed.treeChoices.filter(c => c.type === type && c.parentInternalId === parent);
  assert.deepEqual(by('Familiar', 'ID_FMP_FEAT_738').map(c => c.internalId), ['ID_FMP_FAMILIAR_92']);
  assert.deepEqual(by('Class Feature', 'ID_FMP_CLASS_FEATURE_4148').map(c => c.internalId), ['ID_FMP_CLASS_FEATURE_4150']);
  assert.deepEqual(by('Racial Trait', 'ID_FMP_RACIAL_TRAIT_2966').map(c => c.internalId), ['ID_FMP_RACIAL_TRAIT_2965']);
  // Nothing under a Grants block is a choice: the class features granted by the Witch's Grants element
  // must not appear as answers of the Grants element.
  assert.ok(!parsed.treeChoices.some(c => c.parentInternalId === 'ID_INTERNAL_GRANTS_WITCH'));
});

test('the fighter: the class build answers the class', () => {
  const parsed = parseDnd4eFile(fighter);
  const build = parsed.treeChoices.find(c => c.type === 'Build');
  assert.ok(build, 'a Build choice is read');
  assert.equal(build!.parentInternalId, 'ID_FMP_CLASS_3');
  assert.equal(build!.internalId, 'ID_FMP_BUILD_4');
  // The Fighter Talents option nests under its parent feature, not under the class.
  const talent = parsed.treeChoices.find(c => c.type === 'Class Feature' && c.internalId !== 'ID_FMP_BUILD_4');
  assert.ok(talent && talent.parentType === 'Class Feature');
});

test('resolved-choice keys: bare key for the first answer, indexed keys for every answer, non-ID ids skipped', () => {
  const out = treeChoicesToResolved([
    { type: 'Familiar', internalId: 'ID_FMP_FAMILIAR_92', parentType: 'Feat', parentInternalId: 'ID_FMP_FEAT_738', index: 0 },
    { type: 'Class Feature', internalId: 'ID_X_1', parentType: 'Class Feature', parentInternalId: 'ID_P', index: 0 },
    { type: 'Class Feature', internalId: 'ID_X_2', parentType: 'Class Feature', parentInternalId: 'ID_P', index: 1 },
    { type: 'Build', internalId: 'homebrew:abc', parentType: 'Class', parentInternalId: 'ID_FMP_CLASS_3', index: 0 },
  ]);
  assert.deepEqual(out, {
    'Familiar:ID_FMP_FEAT_738': 'ID_FMP_FAMILIAR_92',
    'Familiar:ID_FMP_FEAT_738:0': 'ID_FMP_FAMILIAR_92',
    'Class Feature:ID_P': 'ID_X_1',
    'Class Feature:ID_P:0': 'ID_X_1',
    'Class Feature:ID_P:1': 'ID_X_2',
  });
});

test('a file with no construction tree parses with an empty choice list', () => {
  const parsed = parseDnd4eFile('<D20Character><CharacterSheet><Details><name>x</name><Level>1</Level></Details></CharacterSheet></D20Character>');
  assert.deepEqual(parsed.treeChoices, []);
});
