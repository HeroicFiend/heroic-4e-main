/**
 * (B6DEiPSb): "Updating an Encounter Makes a New Copy in the Campaign Manager." The Encounter Builder
 * restores its working encounter from localStorage on every visit, but the id of the saved doc lived only in a page
 * ref — so coming back from the campaign page showed the saved encounter with no id, the button read "Save to Cloud",
 * and saving created a second doc. The id is now kept beside each draft (encounter, skill challenge, trap), confirmed
 * against the owner's saved list, and the campaign's Encounter Library opens a saved doc in the builder with its id.
 *
 * Run: node --import tsx --test tests/unit/encounter-resave-identity-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PREP_DRAFT_ID_KEYS, readDraftDocId, confirmDraftDocId, prepOpenQuery, parsePrepOpenQuery,
  duplicateGroups, olderCopyIds,
} from '../../packages/client/src/utils/prepDocIdentity.ts';

const page = fs.readFileSync(new URL('../../packages/client/src/pages/EncounterBuilderPage.vue', import.meta.url), 'utf8');
const card = fs.readFileSync(new URL('../../packages/client/src/components/campaign/EncounterLibraryCard.vue', import.meta.url), 'utf8');

test('a stored draft id is read back; junk is not', () => {
  assert.equal(readDraftDocId('aB3dE5fG7hJ9kL1mN2pQ'), 'aB3dE5fG7hJ9kL1mN2pQ');
  assert.equal(readDraftDocId(null), null);
  assert.equal(readDraftDocId(''), null);
  assert.equal(readDraftDocId('../x'), null);
});

test('the id is kept only while it names one of the saved docs', () => {
  const saved = [{ id: 'A1' }, { id: 'B2' }];
  assert.equal(confirmDraftDocId('A1', saved), 'A1');
  assert.equal(confirmDraftDocId('gone', saved), null);
  assert.equal(confirmDraftDocId(null, saved), null);
});

test('the draft ids never share a key with the draft payload the tracker imports', () => {
  assert.equal(PREP_DRAFT_ID_KEYS.encounter, 'heroic4e_encounter_draft_doc');
  assert.notEqual(PREP_DRAFT_ID_KEYS.encounter, 'heroic4e_encounter_draft');
  // snapshotEncounter (the saved payload and the draft) carries no id
  const snap = page.slice(page.indexOf('function snapshotEncounter'), page.indexOf('function restoreEncounter'));
  assert.ok(!/encId/.test(snap), 'the payload must not carry the doc id');
});

test('the builder restores each draft WITH its id and writes the id when it changes', () => {
  assert.match(page, /restoreEncounter\(JSON\.parse\(d\)\); encId\.value = readDraftDocId\(localStorage\.getItem\(PREP_DRAFT_ID_KEYS\.encounter\)\)/);
  assert.match(page, /restoreChallenge\(JSON\.parse\(s\)\); scId\.value = readDraftDocId/);
  assert.match(page, /restoreTrap\(JSON\.parse\(t\)\); trapId\.value = readDraftDocId/);
  assert.match(page, /localStorage\.setItem\(PREP_DRAFT_ID_KEYS\[kind\], v\)/);
  assert.match(page, /encId\.value = confirmDraftDocId\(encId\.value, savedEncounters\.value\)/);
});

test('the Encounter Library opens a saved doc in the builder by id', () => {
  assert.equal(prepOpenQuery('encounter', 'X9'), 'encounter:X9');
  assert.deepEqual(parsePrepOpenQuery('encounter:X9'), { kind: 'encounter', id: 'X9' });
  assert.deepEqual(parsePrepOpenQuery('skillChallenge:Y'), { kind: 'skillChallenge', id: 'Y' });
  assert.equal(parsePrepOpenQuery('monster:X9'), null);
  assert.equal(parsePrepOpenQuery(['encounter:X9']), null);
  assert.match(card, /:to="openTo\(d\)"/);
  assert.match(page, /parsePrepOpenQuery\(route\.query\.open\)/);
});

test('copies the old bug left are grouped by name, newest first; nothing is removed without asking', () => {
  const ts = (s: number) => ({ toMillis: () => s * 1000 });
  const docs = [
    { id: 'old', name: 'Goblin Ambush', updatedAt: ts(100) },
    { id: 'new', name: 'goblin  ambush ', updatedAt: ts(200) },
    { id: 'solo', name: 'Bridge Trolls', updatedAt: ts(150) },
  ];
  const groups = duplicateGroups(docs);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].map(d => d.id), ['new', 'old']);
  assert.deepEqual([...olderCopyIds(docs)], ['old']);
  // the removal sits behind a confirm
  const fn = card.slice(card.indexOf('async function removeOlderCopies'), card.indexOf('async function remove(d'));
  assert.ok(fn.indexOf('confirmDialog') >= 0 && fn.indexOf('confirmDialog') < fn.indexOf('deletePrepDoc'));
});
