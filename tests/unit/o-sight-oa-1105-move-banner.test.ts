/**
 * 0.8.351 (lane O-SIGHT-OA, item 2) — the delve seat's banner for an interrupt a MOVE opened: a step of a walk, the end
 * of a move, a teleport's arrival. The engine now parks the walk on the window (it used to note "use it by hand"); the
 * banner names the mover and says its move waits for the answer.
 *
 * The `case 'reaction':` arm of VttPage.vue's banner model is EVALUATED (not grepped), with the real `describeTrigger`.
 *
 * Run: node --import tsx --test tests/unit/o-sight-oa-1105-move-banner.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeTrigger, describeActionCost, moveWindowWords } from '../../packages/client/src/components/proving/triggerText.ts';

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
  return model(d, { kind: 'decision', id: d.id }, { name: 'Thrain' }, nameOf, describeTrigger, describeActionCost) as { title: string; sub: string; options: Array<{ key: string }> };
};
const grasp = [{ powerId: 'grasp', label: "Warden's Grasp", actionCost: 'immediateInterrupt' }];

test('a walked step\'s interrupt: the banner names the mover and says the walk waits', () => {
  const b = banner({ id: 'dc-1', kind: 'reaction', forId: 'warden', trigger: 'enemyMovesAdjacent', phase: 'interrupt', subjectId: 'orc', otherId: 'orc', options: grasp });
  assert.equal(b.title, "Thrain's immediate interrupt — resolves before the trigger (one immediate per round): Warden's Grasp");
  assert.match(b.sub, /^Orc Raider moves next to you — its move waits for your answer\. Press Warden's Grasp to use it, or Let it go\.$/, b.sub);
});

test('the end of a move and a teleport\'s arrival say so', () => {
  assert.match(banner({ id: 'dc-2', kind: 'reaction', forId: 'warden', trigger: 'enemyEndsAdjacent', phase: 'interrupt', moveMoment: 'end', subjectId: 'orc', options: grasp }).sub,
    /^Orc Raider ends its move next to you — its move waits for your answer\./);
  assert.match(banner({ id: 'dc-3', kind: 'reaction', forId: 'warden', trigger: 'enemyMovesAdjacent', phase: 'interrupt', moveMoment: 'arrival', subjectId: 'orc', options: grasp }).sub,
    /^Orc Raider teleports next to you — its teleport waits for your answer\./);
  assert.equal(moveWindowWords({ trigger: 'moved', phase: 'interrupt', moverName: 'Orc Raider' }), 'Orc Raider is about to move — its move waits for your answer.');
  assert.equal(moveWindowWords({ trigger: 'enemyLeavesAdjacent', phase: 'interrupt', moverName: 'Orc Raider' }), 'Orc Raider is about to leave your side — its move waits for your answer.');
});

test('every other window keeps its words (a reaction after the move, the seat\'s own attack window)', () => {
  assert.match(banner({ id: 'dc-4', kind: 'reaction', forId: 'warden', trigger: 'enemyMovesAdjacent', phase: 'reaction', subjectId: 'orc', options: grasp }).sub, /^An enemy moves next to you /);
  assert.match(banner({ id: 'dc-5', kind: 'reaction', forId: 'warden', trigger: 'attacked', phase: 'interrupt', subjectId: 'warden', otherId: 'orc', options: grasp }).sub, /^You are being attacked /);
});
