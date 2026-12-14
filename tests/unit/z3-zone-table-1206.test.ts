/**
 * 0.8.365 (lane Z3): a zone's actions and its drop event at the by-hand table (packages/client/src/utils/zoneActs1206Table.ts)
 * — the steps the table's own tools take, read by kind from the shared zone reader. Cards carry test names; nothing reads a
 * power's name.
 *
 * Run: TSX_TSCONFIG_PATH=<a tsconfig mapping @heroic4e/shared/* to packages/shared/src/*> node --import tsx --test tests/unit/z3-zone-table-1206.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { zoneActPlan1206, zoneDropSteps1206, zoneMovedCells1206 } from '../../packages/client/src/utils/zoneActs1206Table.ts';
import { zoneTimingOf } from '../../packages/client/src/utils/zoneTiming.ts';

const CLOCK = 'The burst creates a zone that lasts until the end of the encounter.';
const cells = ['4,4', '5,4', '6,4', '4,5', '5,5', '6,5', '4,6', '5,6', '6,6'];
const zone = (text: string) => ({ id: 'z1', cells, description: `${CLOCK} ${text}`, label: 'Test Zone', ownerTokenId: 'hero', ownerPc: true });
const hero = { id: 'hero', cells: ['1,1'], pc: true };
const ally = { id: 'ally', cells: ['5,6'], pc: true };
const orc = { id: 'orc', cells: ['5,5'], pc: false };
const far = { id: 'far', cells: ['12,12'], pc: false };
const tokens = [hero, ally, orc, far];

test('"cause each creature in the zone to take 5 damage and fall prone": a Roll & apply and prone for each creature inside', () => {
  const plan = zoneActPlan1206(zone('As a standard action, you can cause each creature in the zone to take 5 damage and fall prone.'), 0, hero, tokens, []);
  assert.equal(plan?.kind, 'steps');
  const steps = plan!.kind === 'steps' ? plan!.steps : [];
  assert.deepEqual(steps.filter(s => s.kind === 'damage').map(s => s.tokenId).sort(), ['ally', 'orc']);
  assert.ok(steps.some(s => s.kind === 'damage' && s.expr === '5'));
  assert.deepEqual(steps.filter(s => s.kind === 'condition').map(s => s.kind === 'condition' && s.conditionId), ['prone', 'prone']);
});

test('"slide one creature within the zone 2 squares" asks for the one creature, and slides only one inside', () => {
  const z = zone('As a minor action, you can slide one creature within the zone 2 squares.');
  const none = zoneActPlan1206(z, 0, hero, tokens, [far]);
  assert.equal(none?.kind === 'steps' && none.none, 'select the creature in the zone it is for');
  const one = zoneActPlan1206(z, 0, hero, tokens, [orc]);
  assert.equal(one?.kind === 'steps' && one.steps.length, 1);
  assert.match(one?.kind === 'steps' ? (one.steps[0] as { text: string }).text : '', /slide it 2 squares/);
});

test('"As a move action, you can move the zone 3 squares": a move of at most 3, toward the pinned template', () => {
  const plan = zoneActPlan1206(zone('As a move action, you can move the zone 3 squares.'), 0, hero, tokens, []);
  assert.deepEqual(plan && plan.kind === 'move' ? { z: plan.zoneId, n: plan.squares } : null, { z: 'z1', n: 3 });
  const moved = zoneMovedCells1206(cells, [{ x: 14, y: 5 }], 3);
  assert.ok(moved.includes('8,5') && moved.includes('9,4') && !moved.includes('4,5'), moved.join(' '));
});

test('an enemy that drops to 0 inside the zone: each ally inside regains 10 (an Apply prompt each)', () => {
  const z = zone('When any enemy within the zone drops to 0 hit points, each ally within the zone regains 10 hit points.');
  const steps = zoneDropSteps1206([z], orc, tokens);
  assert.deepEqual(steps, [{ kind: 'heal', tokenId: 'ally', amount: 10, label: 'Test Zone' }]);
  assert.deepEqual(zoneDropSteps1206([z], far, tokens), [], 'outside the zone: nothing');
  assert.deepEqual(zoneDropSteps1206([z], ally, tokens), [], 'an ally dropping: nothing');
});

test('an event the table does not watch stays with the DM in the zone\'s words; a drop event does not', () => {
  const hit = zoneTimingOf(`${CLOCK} When any ally within the zone hits an enemy, that ally regains 10 hit points.`);
  assert.match(hit.byHand?.[0] ?? '', /hits an enemy, that ally regains 10 hit points — by hand at this table/);
  const drop = zoneTimingOf(`${CLOCK} When any enemy within the zone drops to 0 hit points, each ally within the zone regains 10 hit points.`);
  assert.equal(drop.byHand, undefined);
  assert.equal(drop.standing, true);
});
