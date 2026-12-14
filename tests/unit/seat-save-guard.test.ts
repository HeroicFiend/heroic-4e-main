// Phase 3 (saves, PLAYABLE-NOTES-PLAN): a guest seat's saving throw must answer a save prompt the engine opened. The
// engine keeps a bare RollSave legal for the DM's manual adjudication; the host refuses it from a seat, where it would
// be an extra save the rules never grant. The only seat path that sends RollSave carries the prompt's decision id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the host refuses a seat\'s saving throw that answers no save prompt', () => {
  const host = read('../../packages/client/src/composables/useEncounterHost.ts');
  const gate = host.match(/function seatMayIssue\([\s\S]*?\n {2}\}\n/)![0];
  assert.match(gate, /case 'RollSave':\n\s*return cmd\.decisionId \? null : 'a saving throw comes from a save prompt/);
});

test('the seat\'s only RollSave carries the save prompt\'s decision id', () => {
  const page = read('../../packages/client/src/pages/VttPage.vue');
  const sends = page.split('\n').filter(l => /type: 'RollSave'/.test(l));
  assert.ok(sends.length >= 1, 'a seat can still roll its saves');
  for (const l of sends) assert.match(l, /decisionId: d\.id/, l.trim());
});
