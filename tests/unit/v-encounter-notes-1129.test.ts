/**
 * lane V (Discord): an encounter built the way a published adventure lays it out — tactics, terrain and
 * features, and a free note — saved with it, shown when it is opened, and carried into the Encounter Tracker when it
 * is imported there. Old saves (one `notes` field) keep it as the free note.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readEncounterNotes, hasEncounterNotes, briefingFrom, hydrateBriefing, briefingSections, ENCOUNTER_NOTE_MAX } from '../../packages/client/src/utils/encounterNotes.ts';

test('an encounter\'s three notes are read from its payload; an old save keeps its one note as the free note', () => {
  assert.deepEqual(readEncounterNotes({ tactics: 'Archers hang back', terrain: 'Rubble is difficult terrain', notes: 'Read aloud…', roster: [] }),
    { tactics: 'Archers hang back', terrain: 'Rubble is difficult terrain', notes: 'Read aloud…' });
  assert.deepEqual(readEncounterNotes({ notes: 'Old note', roster: [] }), { tactics: '', terrain: '', notes: 'Old note' });
  assert.deepEqual(readEncounterNotes(null), { tactics: '', terrain: '', notes: '' });
  assert.deepEqual(readEncounterNotes({ tactics: 5 }), { tactics: '', terrain: '', notes: '' });
  assert.equal(readEncounterNotes({ notes: 'x'.repeat(ENCOUNTER_NOTE_MAX + 50) }).notes.length, ENCOUNTER_NOTE_MAX);
});

test('the tracker gets a briefing only when there is something to read; it survives its storage slot', () => {
  assert.equal(briefingFrom('Goblin Ambush', { notes: '   ', roster: [] }), null);
  assert.ok(!hasEncounterNotes(readEncounterNotes({})));
  const b = briefingFrom('Goblin Ambush', { tactics: 'Hexer stays behind the blade', terrain: 'Brazier: push a creature in for 1d6 fire' })!;
  assert.equal(b.name, 'Goblin Ambush');
  assert.deepEqual(hydrateBriefing(JSON.parse(JSON.stringify(b))), b);
  assert.equal(hydrateBriefing('junk'), null);
  assert.deepEqual(briefingSections(b).map(s => s.label), ['Tactics', 'Terrain and features']);
});

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

test('the Encounter Builder saves, restores, clears and prints the notes', () => {
  const page = src('pages/EncounterBuilderPage.vue');
  assert.match(page, /roster: roster\.value, notes: encNotes\.value, tactics: encTactics\.value, terrain: encTerrain\.value,/);
  assert.match(page, /const n = readEncounterNotes\(p\);\s+encNotes\.value = n\.notes;\s+encTactics\.value = n\.tactics;\s+encTerrain\.value = n\.terrain;/);
  assert.match(page, /watch\(\[encName, partySize, partyLevel, roster, encNotes, encTactics, encTerrain(, encMap)?\]/);
  assert.match(page, /v-model="encTactics"/);
  assert.match(page, /v-model="encTerrain"/);
  assert.match(page, /tactics: encTactics\.value,\s+terrain: encTerrain\.value,\s+rows: roster\.value\.map/);
  assert.match(src('pages/PrintStatblocksPage.vue'), /briefingSections\(\{ tactics: encounter\.tactics/);
});

test('the Encounter Tracker shows the imported encounter\'s notes and clears them with the encounter', () => {
  const page = src('pages/EncounterTrackerPage.vue');
  assert.match(page, /draftBriefing = draft\.value \? briefingFrom\(draft\.value\.name, parsed\) : null;/);
  assert.match(page, /briefing: briefingFrom\(d\.name, d\.payload\),/);
  assert.match(page, /if \(draftBriefing\) setBriefing\(draftBriefing\);/);
  assert.match(page, /if \(enc\.briefing\) setBriefing\(enc\.briefing\);/);
  assert.match(page, /state\.value = newEncounter\(\);\s+clearPrompts\(\);\s+setBriefing\(null\);/);
  assert.match(page, /state\.value = endEncounter\(state\.value\);\s+clearPrompts\(\);\s+setBriefing\(null\);/);
  assert.match(page, /<section v-if="briefing" class="etr-briefing" data-testid="tracker-briefing">/);
});
