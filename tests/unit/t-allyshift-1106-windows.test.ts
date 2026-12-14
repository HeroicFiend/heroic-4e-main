/**
 * 0.8.353 — lane T-ALLYSHIFT (fWUPGgSDiIzQrlbQuXwg "Ardent Alacrity sent my party flying in random directions";
 * xN7tLYiMkn63JwAEpy3P Blurred Step). The client half: no client file changed — these pin that the delve already renders
 * what the engine now sends.
 *
 *  - Ardent Alacrity opens, ally by ally, a `chooseEffect` window for that ally (`forId` = the ally; a host seat running the
 *    whole party gets every one — `decisionsForMe` covers every hero the seat controls) whose `reason` names the ally
 *    ("Ardent Alacrity — Psionica"), then a `moveDestination` window for the ally's square (its own square lit as Stay put).
 *  - The engine's own square at a moment that cannot pause (Blurred Step inside an enemy's shift) arrives as a `NotAutomated`
 *    line on the hero — the by-hand panel's intake (`usePlayableNotes`) reads `NotAutomated` for the seat's own creatures.
 *
 * The engine halves are in packages/shared/tests/combat/t-allyshift-1106.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moveDestinationBanner } from '../../packages/client/src/components/proving/engineUi.js';
import type { Decision } from '@heroic4e/shared/combat/types.js';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The text of one `case '<kind>':` arm after `after`, up to the next case label. */
function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}':`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}':`.length);
  const end = rest.search(/\n\s*(case '|default:)/);
  assert.ok(end > 0);
  return rest.slice(0, end);
}

// The window exactly as the engine opens it for the first ally (shared engine/effects.ts, `choose` case).
const branch = {
  id: 'dc-3w', kind: 'chooseEffect', forId: 'psionica', reason: 'Ardent Alacrity — Psionica',
  options: [
    { key: '0', label: 'Shift 1 square' },
    { key: '1', label: 'Move half your speed (a move: it can provoke)' },
    { key: '2', label: 'Stay put' },
  ],
  defaultChoice: 'first',
};

test('the delve banner names the ally whose free action it is and offers shift / move / stay put', () => {
  const arm = caseArm(script, 'chooseEffect', 'const provingDecisionBeatBase');
  const model = new Function('d', 'base', `switch (d.kind) { case 'chooseEffect':${arm} }`);
  const beat = model(branch, { kind: 'decision', id: branch.id });
  assert.equal(beat.title, 'Ardent Alacrity — Psionica');
  assert.deepEqual(beat.options.slice(0, 3).map((o: { key: string; label: string }) => [o.key, o.label]), [
    ['0', 'Shift 1 square'], ['1', 'Move half your speed (a move: it can provoke)'], ['2', 'Stay put'],
  ]);
  assert.equal(beat.options[beat.options.length - 1].key, 'engine');
});

test('pressing Stay put sends ChooseEffect with that branch', () => {
  const arm = caseArm(script, 'chooseEffect', 'async function provingBannerChoose');
  const choose = new Function('d', 'key', 'actorId', `let cmd; switch (d.kind) { case 'chooseEffect':${arm} } return cmd;`);
  assert.deepEqual(choose(branch, '2', 'psionica'), { type: 'ChooseEffect', actorId: 'psionica', decisionId: 'dc-3w', option: '2' });
});

test('the ally\'s square window: titled with the ally, its own square is Stay put, the rest lit', () => {
  const move: Extract<Decision, { kind: 'moveDestination' }> = {
    id: 'dc-3x', kind: 'moveDestination', forId: 'psionica', moverId: 'psionica', mode: 'shift', squares: 1,
    reason: 'Ardent Alacrity — Psionica',
    candidates: [{ x: 29, y: 11 }, { x: 28, y: 10 }, { x: 29, y: 10 }, { x: 30, y: 12 }],
    defaultChoice: 'engine', pending: {} as Extract<Decision, { kind: 'moveDestination' }>['pending'],
  };
  const beat = moveDestinationBanner(move, { x: 29, y: 11 });
  assert.match(beat.title, /^Ardent Alacrity — Psionica: shift up to 1 square/);
  assert.equal(beat.options.find(o => o.key === '29,11')?.label, 'Stay put');
  assert.ok(beat.options.some(o => o.key === '30,12'));
});

test('the by-hand panel takes the engine-square line: usePlayableNotes reads NotAutomated for the seat\'s own creatures', () => {
  const notes = readFileSync(new URL('../../packages/client/src/composables/usePlayableNotes.ts', import.meta.url), 'utf8');
  assert.match(notes, /b\.type !== 'NotAutomated' \|\| !b\.combatantId \|\| !deps\.mine\(\)\.has\(b\.combatantId\)/);
});

test('a host seat gets every hero\'s window (decisionsForMe filters by the seat\'s creatures, host heroes included)', () => {
  const client = readFileSync(new URL('../../packages/client/src/composables/useEncounterClient.ts', import.meta.url), 'utf8');
  assert.match(client, /hostSeat && c\.controller === 'host' && c\.side !== 'enemy'/);
  assert.match(client, /filter\(d => myCombatantIds\.value\.has\(d\.forId\)\)/);
});
