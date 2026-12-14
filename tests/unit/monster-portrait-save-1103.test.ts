/**
 * 0.8.349 (x9Lj8dFfKcZtDoZxi1G0 — "Custom Portraits Not Retained After Saving Imported Monsters"): a monster
 * from an imported .h4e-pack.json, opened in the Monster Builder, given a portrait and saved, came back without it —
 * on reopen and on the stat block.
 *
 * Root cause: the Review step saves `JSON.stringify(store.finalize())` as the entry's monsterData, and `finalize()`
 * listed every Monster field except `portraitUrl` since the upload arrived (0.8.083). So the portrait was dropped on
 * EVERY save, imported or built here.
 *
 * Driven the way the page does it: the pack file is parsed (parsePackExport), the imported entry's monsterData is
 * opened for editing (beginHomebrewEdit), the Basics step's upload result is set, and the save payload is built.
 *
 * Run: node --import tsx --test tests/unit/monster-portrait-save-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { createDefaultMonster } from '../../packages/shared/src/index.js';
import { parsePackExport } from '../../packages/client/src/utils/homebrewPackTransfer.js';
import { useMonsterBuilderStore } from '../../packages/client/src/stores/monsterBuilder.js';

const PORTRAIT = 'https://firebasestorage.googleapis.com/v0/b/x/o/monster-portraits%2Fu%2Fm.webp?alt=media';

function packFile(): string {
  const monster = { ...createDefaultMonster('someone-else'), id: 'mon-l19', name: 'Storm Warden', level: 19 };
  return JSON.stringify({
    format: 'heroic4e-pack', formatVersion: 1, exportedAt: '2026-10-21T00:00:00Z',
    pack: { name: 'Three Wardens', description: '', tags: [] },
    entries: [{ name: 'Storm Warden', category: 'monster', level: 19, fields: { monsterData: JSON.stringify(monster) } }],
  });
}

test('an imported monster keeps the portrait uploaded to it through the save payload and back', () => {
  setActivePinia(createPinia());
  const store = useMonsterBuilderStore();
  const imported = parsePackExport(packFile()).entries[0];
  store.beginHomebrewEdit('pack1', 'entry1', JSON.parse(imported.fields!.monsterData));
  // MonsterBasicsStep.onPortraitFramed's result:
  store.monster.portraitUrl = PORTRAIT;

  const saved = JSON.parse(JSON.stringify(store.finalize()));
  assert.equal(saved.portraitUrl, PORTRAIT, 'the saved monsterData carries the portrait');

  // Reopened: the page hands the saved monsterData back to beginHomebrewEdit.
  setActivePinia(createPinia());
  const reopened = useMonsterBuilderStore();
  reopened.beginHomebrewEdit('pack1', 'entry1', saved);
  assert.equal(reopened.monster.portraitUrl, PORTRAIT);
  assert.equal(reopened.finalize().portraitUrl, PORTRAIT, 'a second save keeps it too');
});

test('a monster with no portrait (or one removed) saves none — no empty key in the payload', () => {
  setActivePinia(createPinia());
  const store = useMonsterBuilderStore();
  store.beginHomebrewEdit('pack1', 'entry1', { ...createDefaultMonster('u'), portraitUrl: PORTRAIT } as never);
  store.monster.portraitUrl = undefined; // the Basics step's Remove button
  assert.equal('portraitUrl' in store.finalize(), false);
});
