/**
 * 0.8.353 (B-RULES4 item 6; owed from B-RULES3 item 5): a homebrew path copy healed while a delve runs is not rebuilt
 * into the running fight — the engine setup is seeded once at Start and only AddCombatant (a new combatant) changes it
 * mid-run (proving/midRunHeal.ts has the reasoning); the seat's log says the next Start reads it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { midRunPathHealNote } from '../../packages/client/src/proving/midRunHeal.ts';

const party = [
  { name: 'Vex', homebrewIds: ['homebrew:abc:path1', 'homebrew:abc:feat9'] },
  { name: 'Orla', homebrewIds: [] },
];

test('the note names the seated heroes whose sheet uses the healed copy, only while a run is active', () => {
  const note = midRunPathHealNote('homebrew:abc:path1', true, party);
  assert.ok(note);
  assert.match(note!, /^Vex: /);
  assert.match(note!, /keeps the setup it started with; the next delve start reads the refreshed path/);
  assert.equal(midRunPathHealNote('homebrew:abc:path1', false, party), null, 'no running delve: nothing to say');
  assert.equal(midRunPathHealNote('homebrew:zzz:other', true, party), null, 'no seated sheet uses it');
});

test('useDelveRun listens for the heal and logs; the setup still comes only from Start / AddCombatant', () => {
  const src = readFileSync(new URL('../../packages/client/src/composables/useDelveRun.ts', import.meta.url), 'utf8');
  assert.match(src, /const offPathHeal = onPathCopyHealed\(\(rootId\) => \{[\s\S]{0,300}midRunPathHealNote\(rootId, deps\.proving\.value\?\.state === 'active'/);
  assert.match(src, /if \(getCurrentScope\(\)\) onScopeDispose\(offPathHeal\);/);
  assert.match(src, /await deps\.host\.start\(setup, \{/);
  assert.match(src, /deps\.host\.dispatch\(\{ type: 'AddCombatant', actorId: 'host', setup: built\.setup \}\)/);
});
