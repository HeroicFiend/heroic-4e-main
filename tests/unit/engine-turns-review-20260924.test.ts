/**
 * 0.8.317 round 2 — the review round of lane E2: the CLIENT halves (the engine halves are pinned in
 * packages/shared/tests/combat/fix-0.8.317-e2-review.test.ts).
 *
 *   - review 1: a potion CARD the belt carries is taken out and drunk in one press (`beltDraw`) — the delve card
 *     button sent no `draw`, so the engine paid the draw out of whatever was left and nothing was drunk;
 *   - review 11: a brain that throws during a turn (a dominated hero's, say) no longer stalls the host's pump — the
 *     error is logged and that creature's turn ends cleanly;
 *   - review 13: the hero card offers Sustain for what the hero keeps up (there was no Sustain control in a delve at
 *     all), and a levitation's sustain also offers its up-or-down move.
 *
 * Run: node --import tsx --test tests/unit/engine-turns-review-20260924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beltDraw, sustainControls } from '../../packages/client/src/components/proving/engineUi.js';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const vtt = read('../../packages/client/src/pages/VttPage.vue');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

test('review 1 — a belt potion card is drawn with the press in a fight; in hand, or out of a fight, nothing is added', () => {
  const belt = [{ id: 'pot', uses: 1 }, { id: 'held', uses: 1, inHand: true }, { id: 'empty', uses: 0 }];
  assert.deepEqual(beltDraw(belt, 'pot', true), { draw: true });
  assert.deepEqual(beltDraw(belt, 'held', true), {}, 'already in hand');
  assert.deepEqual(beltDraw(belt, 'pot', false), {}, 'out of combat the draw is free anyway');
  assert.deepEqual(beltDraw(belt, 'empty', true), {}, 'nothing left on the belt');
  assert.deepEqual(beltDraw(belt, 'card-only', true), {}, 'a card with no belt twin');
  assert.deepEqual(beltDraw(undefined, 'pot', true), {});
});

test('review 1 — both the button\'s own command and the one it sends carry the draw', () => {
  assert.match(script, /add\('useConsumable', cc\.label, \{ type: 'UseItemPower', actorId: me\.id, powerId: cc\.id, targetIds: \[me\.id\], \.\.\.beltDraw\(me\.consumables, cc\.id, inCombat\) \}/);
  assert.match(script, /case 'useConsumable': \{[\s\S]*?cmd = \{ type: 'UseItemPower', actorId: me\.id, powerId: button\.powerId, targetIds: \[me\.id\], \.\.\.beltDraw\(me\.consumables, button\.powerId, phase === 'combat' \|\| phase === 'surprise'\) \};/);
});

test('review 11 — a brain turn that throws is caught, logged, and its turn ended', () => {
  const host = read('../../packages/client/src/composables/useEncounterHost.ts');
  assert.match(host, /case 'brainTurn': \{\s*\n[\s\S]*?try \{ await brainTurn\(step\.actorId\); \}\s*\n\s*catch \(e\) \{[\s\S]*?telemetry\?\.\('brain_error'[\s\S]*?if \(!\(await endStuckTurn\(step\.actorId\)\)\) return;/);
  assert.match(host, /async function endStuckTurn\(actorId: string\): Promise<boolean> \{/);
  // Through a parked command's windows if it must, as the autoEndTurn step does.
  assert.match(host, /async function endStuckTurn[\s\S]*?ResolveDecision[\s\S]*?type: 'EndTurn', actorId \}\);/);
});

test('review 13 — Sustain controls: one per effect not yet sustained this round, plus a levitation\'s move', () => {
  const out = sustainControls([
    { effectId: 'zn-1', label: 'Wall of Fog', action: 'minor', sustained: false },
    { effectId: 'gr-1', label: 'Grab', action: 'minor', sustained: true },
    { effectId: 'hv-1', label: 'Levitate', action: 'move', sustained: false, rise: 3, altitude: 2, limit: 4 },
  ]);
  assert.deepEqual(out.map(o => o.label), [
    'Sustain Wall of Fog',
    'Sustain Levitate',
    'Sustain Levitate, rise to ↑4',
    'Sustain Levitate, drop to the ground',
  ]);
  assert.equal(out.find(o => o.label.endsWith('↑4'))!.altitude, 4, 'up 3 would be 5: the limit is 4');
  assert.equal(out.find(o => o.label.endsWith('the ground'))!.altitude, 0);
  assert.equal(out[1].altitude, undefined, 'the plain sustain stays where it is');
  assert.match(out[0].hint, /^Minor action: keeps Wall of Fog up/);
  assert.deepEqual(sustainControls(undefined), []);
});

test('review 13 — the hero card wires Sustain on its turn, and the panel keys every button apart', () => {
  assert.match(script, /for \(const s of sustainControls\(me\.sustainables\)\) add\('sustain', s\.label, \{ type: 'Sustain', actorId: me\.id, effectId: s\.effectId/);
  assert.match(script, /case 'sustain': if \(button\.effectId\) cmd = \{ type: 'Sustain', actorId: me\.id, effectId: button\.effectId/);
  const panel = read('../../packages/client/src/components/proving/EngineActorPanel.vue');
  assert.match(panel, /:key="`\$\{b\.kind\}:\$\{b\.targetId \?\? b\.objectId \?\? b\.effectId \?\? b\.powerId \?\? ''\}:\$\{b\.altitude \?\? ''\}`"/);
});
