/**
 * 0.8.351 (lane O-GEN; Nov 5 decision 10) — the objective room: a Use action → a treasure roll + board points + a
 * legend/log note, and the run card says it. The engine half (UseObject, ObjectUsed, the points and the verifier) is
 * packages/shared/tests/combat/o-gen-1105-objective.test.ts; this file pins the delve's build, the seat's button, the
 * run card's lines, the legend and the host's wiring.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDelve, DELVE_OBJECTIVES_V13 } from '../../packages/client/src/proving/delve.ts';
import { legendInPlay, objectiveHudLine, objectiveInReach, objectiveUseLabel } from '../../packages/client/src/components/proving/engineUi.ts';

const stub = { async randomMonster() { return null; }, async randomItem(level: number) { return { name: `Test Blade +${Math.ceil(level / 5)}`, level }; } };
const build = (seed: number, genVersion: number) => buildDelve({ seed, level: 5, partySize: 3, tier: 'veteran', hostUid: 'unit', name: `obj-${seed}`, fetchers: stub, genVersion });

test('v13 objectives are used: the kind list has the lever, and each carries a treasure rolled with the chest model', async () => {
  assert.deepEqual(DELVE_OBJECTIVES_V13.map(o => o.kind), ['altar', 'prisoner', 'chest', 'lever']);
  let seen = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const d = await build(seed, 13);
    if (!d.objective) continue;
    seen++;
    assert.equal(d.objective.usable, true);
    assert.equal(d.objective.treasure?.length, 2);
    assert.match(d.objective.treasure![0].name, /^Test Blade/, 'a magic item a level above the party');
    assert.equal(d.objective.treasure![0].note, 'Level 6 magic item');
    assert.match(d.objective.treasure![1].name, /^\d+ gp in mixed coin$/);
    assert.ok(d.objective.cells.includes(`${d.objective.at.x},${d.objective.at.y}`), 'the object stands in its room');
    const again = await build(seed, 13);
    assert.deepEqual(again.objective, d.objective, 'one seed, one objective and one treasure');
  }
  assert.ok(seen >= 8, `most delves carry an objective (${seen}/12)`);
});

test('v12 objectives stay "reach the room" (no Use, no treasure)', async () => {
  for (let seed = 1; seed <= 6; seed++) {
    const d = await build(seed, 12);
    if (!d.objective) continue;
    assert.equal(d.objective.usable, undefined);
    assert.equal(d.objective.treasure, undefined);
    assert.notEqual(d.objective.kind, 'lever');
  }
});

test('the seat\'s button: an unused objective beside the hero, with the verb of its kind', () => {
  const objects = [
    { id: 'proving-objective', label: 'the strongbox', cells: [{ x: 5, y: 5 }], objective: 'chest', used: false },
    { id: 'trap-1', label: 'Pit Trap', cells: [{ x: 4, y: 4 }] },
  ];
  assert.equal(objectiveInReach(objects, { pos: { x: 4, y: 5 } })?.id, 'proving-objective');
  assert.equal(objectiveInReach(objects, { pos: { x: 5, y: 5 } })?.id, 'proving-objective', 'standing on it');
  assert.equal(objectiveInReach(objects, { pos: { x: 2, y: 5 } }), null, 'two squares away');
  assert.equal(objectiveInReach([{ ...objects[0], used: true }], { pos: { x: 4, y: 5 } }), null, 'used already');
  assert.equal(objectiveInReach(objects, { pos: { x: 3, y: 3 }, sizeCells: 2 })?.id, 'proving-objective', 'a Large hero reaches from its far squares');
  assert.equal(objectiveUseLabel('chest', 'the strongbox'), 'Open the strongbox');
  assert.equal(objectiveUseLabel('altar', 'the defiled altar'), 'Cleanse the defiled altar');
  assert.equal(objectiveUseLabel('prisoner', 'the captive'), 'Free the captive');
  assert.equal(objectiveUseLabel('lever', 'the old lever'), 'Pull the old lever');
});

test('the run card says it — while running and at the end — and v12 lines are unchanged', () => {
  const v13 = { line: 'Open the strongbox the garrison guards (stand beside it and Use it while exploring).', name: 'the strongbox', reached: false, reachedBy: null, usable: true, used: false, usedBy: null, treasure: ['Test Blade +2', '200 gp in mixed coin'], points: 5000 };
  assert.equal(objectiveHudLine(v13, 'running'), 'Optional objective: Open the strongbox the garrison guards (stand beside it and Use it while exploring). Worth +5,000 board points.');
  assert.equal(objectiveHudLine(v13, 'end'), 'Objective not done: the strongbox.');
  const done = { ...v13, used: true, usedBy: 'Vultryx', reached: true };
  assert.equal(objectiveHudLine(done, 'running'), 'Objective done — Vultryx used the strongbox — Test Blade +2, 200 gp in mixed coin (+5,000 board points).');
  assert.equal(objectiveHudLine(done, 'end'), 'Objective done: the strongbox — Test Blade +2, 200 gp in mixed coin (+5,000 board points).');
  const v12 = { line: 'Reach the defiled altar.', name: 'the defiled altar', reached: false, reachedBy: null };
  assert.equal(objectiveHudLine(v12, 'running'), 'Optional objective: Reach the defiled altar.');
  assert.equal(objectiveHudLine({ ...v12, reached: true, reachedBy: 'Kael' }, 'running'), 'Objective reached — Kael found the defiled altar.');
  assert.equal(objectiveHudLine(v12, 'end'), 'Objective not reached: the defiled altar.');
});

test('the map legend lists the objective\'s gold label only on a run that has one', () => {
  assert.ok(legendInPlay(['objective']).inPlay.some(l => l.label === 'Objective'));
  assert.ok(!legendInPlay(['difficult']).inPlay.some(l => l.label === 'Objective'));
});

test('the host wires it: the engine object at Start, the log/telemetry on ObjectUsed, the result from the engine', () => {
  const src = readFileSync(new URL('../../packages/client/src/composables/useDelveRun.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(delve\.objective\?\.usable\) \{[\s\S]{0,400}extraObjects\.push\(\{ id: DELVE_OBJECTIVE_ID/);
  assert.match(src, /case 'ObjectUsed':\s+if \(b\.objectId === DELVE_OBJECTIVE_ID\) await onObjectiveUsed\(state, b\.byId\);/);
  assert.match(src, /\.\.\.\(objectiveUsedOf\(state\) \? \{ objectiveUsed: true \} : \{\}\)/);
  assert.match(src, /deps\.log\(`Objective done: \$\{who\} \$\{verb\} \$\{obj\.name\}\./);
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /case 'useObjective': if \(button\.objectId\) cmd = \{ type: 'UseObject', actorId: me\.id, objectId: button\.objectId \}; break;/);
  const server = readFileSync(new URL('../../packages/server/src/routes/proving.ts', import.meta.url), 'utf8');
  assert.match(server, /objectiveUsed: objectiveUsedOf\(st\)/);
  assert.match(server, /const objectiveUsed = verification === 'replay' && !!r\.objectiveUsed;/);
  assert.match(server, /rankScoreOf\(r\.roomsCleared, r\.rounds, r\.surgesSpent, objectiveUsed\)/);
  const board = readFileSync(new URL('../../packages/client/src/pages/GauntletBoardPage.vue', import.meta.url), 'utf8');
  assert.match(board, /◆ used the delve's objective/);
});
