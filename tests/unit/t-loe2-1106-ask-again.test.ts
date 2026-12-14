/**
 * 0.8.353 (lane T-LOE2, plan decision 10) — a move's own interrupt window offers "ask me again this move".
 *
 * The engine now asks a seat once per move: letting a move's interrupt window go (`walkPass` on the window) means it is not
 * asked again during that move, unless the seat picks "… — ask me again this move" (`DeclineReaction.askAgain`), which is
 * remembered for the move (`askAgain` on the later windows: then the plain decline keeps asking).
 *
 * The `case 'reaction':` arm of VttPage.vue's banner model is EVALUATED (with the real `describeTrigger`); the send code is
 * pinned by source.
 *
 * Run: node --import tsx --test tests/unit/t-loe2-1106-ask-again.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeTrigger, describeActionCost } from '../../packages/client/src/components/proving/triggerText.ts';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}':`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}':`.length);
  const end = rest.search(/\n\s*(case '|default:)/);
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

const banner = (d: Record<string, unknown>) => {
  const arm = caseArm(script, 'reaction', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'me', 'nameOf', 'describeTrigger', 'describeActionCost',
    `switch (d.kind) { case 'reaction':${arm}
 }`);
  const nameOf = (id: string) => ({ orc: 'Orc Raider', warden: 'Thrain' } as Record<string, string>)[id] ?? id;
  return model(d, { kind: 'decision', id: d.id }, { name: 'Thrain' }, nameOf, describeTrigger, describeActionCost) as { title: string; sub: string; options: Array<{ key: string; label: string }> };
};
const grasp = [{ powerId: 'grasp', label: "Warden's Grasp", actionCost: 'immediateInterrupt' }];

test('a move\'s interrupt window offers "Let it go — ask me again this move" beside the plain decline', () => {
  const b = banner({ id: 'dc-1', kind: 'reaction', forId: 'warden', trigger: 'enemyMovesAdjacent', phase: 'interrupt', subjectId: 'orc', options: grasp, walkPass: true });
  assert.deepEqual(b.options.map(o => o.key), ['grasp', 'decline', 'decline-again']);
  assert.equal(b.options[2].label, 'Let it go — ask me again this move');
});

test('remembered for the move (askAgain): no second button — the plain decline keeps asking', () => {
  const b = banner({ id: 'dc-2', kind: 'reaction', forId: 'warden', trigger: 'enemyMovesAdjacent', phase: 'interrupt', subjectId: 'orc', options: grasp, walkPass: true, askAgain: true });
  assert.deepEqual(b.options.map(o => o.key), ['grasp', 'decline']);
});

test('every other window keeps its two buttons', () => {
  const b = banner({ id: 'dc-3', kind: 'reaction', forId: 'warden', trigger: 'attacked', phase: 'interrupt', subjectId: 'warden', otherId: 'orc', options: grasp });
  assert.deepEqual(b.options.map(o => o.key), ['grasp', 'decline']);
});

test('the send code: "decline-again" (and a remembered window\'s decline) sends DeclineReaction with askAgain', () => {
  assert.match(script, /cmd = key === 'decline' \|\| key === 'decline-again'\s*\n\s*\? \{ type: 'DeclineReaction', actorId, decisionId: d\.id, \.\.\.\(d\.kind === 'reaction' && \(key === 'decline-again' \|\| d\.askAgain\) \? \{ askAgain: true \} : \{\}\) \}/);
});
