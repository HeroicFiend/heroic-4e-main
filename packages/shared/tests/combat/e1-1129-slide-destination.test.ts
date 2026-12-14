/**
 * Lane E1 (after 0.8.361) — tracker qQ8gR3ln (adventurer L3, three heroes): "Sometimes
 * movement powers would result in creatures moving to the wrong square … I attempted to move the target SW but it moved NE.
 * I think a slide with Beguiling Flash maybe. Or maybe Sun Strike."
 *
 * What the run's engine record shows (read Nov 29):
 *  - Beguiling Flash (slide up to 3): the seat picked (39,15); the orc ended on (39,15). Correct.
 *  - Then Thunder of Judgment (push 3): the push window was left to the engine (`ResolveDecision default`), which pushed the
 *    orc from (39,15) back to (39,12) — away from the invoker at (39,22), the only way a push may go. Not a bug, but it
 *    undid the slide south a moment later ("moved NE").
 *  - Sun Strike missed (no slide).
 *  - Footwork Lure (Burkis, the fighter: "You can shift 1 square and slide the target 1 square into the space you left"):
 *    the fighter stayed put — and the orc was slid from (40,15) into (40,16), the square his move of an EARLIER turn began
 *    in. THAT is a creature moved to a wrong square: "the space you left" read a stale move record
 *    (`history.lastMovePath`), kept as long as the mover still stood at its end.
 *
 * Fix: every move a card makes starts a fresh record, so a move not taken leaves none (`selfVacatedCell` → null).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-slide-destination.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, Decision, PowerDef } from '../../src/combat/index.js';

const AB = { str: 18, con: 14, dex: 12, int: 10, wis: 16, cha: 12 } as Record<AbilityKey, number>;
function card(over: Partial<PcPowerInput> & { name: string }): PowerDef {
  return compilePcPower({
    id: `pw-${over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Fighter', level: 1, target: 'One creature',
    attackLine: 'Strength vs. AC', missLine: null, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: 30, computedDamageExpression: '1d10+4', targetDefense: 'AC', type: 'Attack', ...over,
  } as PcPowerInput, { level: 3, abilities: AB } as never).def;
}
const FOOTWORK_LURE = card({ name: 'Footwork Lure', hitLine: '1[W] + Strength modifier damage. You can shift 1 square and slide the target 1 square into the space you left.' });
const BEGUILING_FLASH = card({ name: 'Beguiling Flash', usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Minor Action', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
  keywords: [], className: 'Sorcerer', attackLine: 'Charisma vs. Will', targetDefense: 'Will', computedDamageExpression: null,
  hitLine: 'You slide the target up to 3 squares. Until the end of your next turn, you have partial concealment from the target.' });

function table(p: PowerDef, heroAt = { x: 5, y: 6 }, orcAt = { x: 6, y: 5 }): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { name: 'Burkis', pos: { ...heroAt, elev: 0 }, initiativeBonus: 30, maxHp: 60, controller: 'player:u1', abilities: AB, powers: [p, mba(30, '1d8+4', { id: 'mba-h' })] }),
    monster('orc', { name: 'Orc', pos: { ...orcAt, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
  ], options: { autoPlayerReactions: false } }));
  r.start();
  assert.equal(r.turn(), 'hero');
  return r;
}
const pending = (r: Runner, kind: Decision['kind']) => r.state.pendingDecisions.find(d => d.kind === kind);

describe('E1 — "slide the target into the space you left" after a move of an earlier turn', () => {
  it('the fighter walked last turn and stays put now: the orc is NOT slid into the square that walk began in', () => {
    const r = table(FOOTWORK_LURE, { x: 5, y: 7 }, { x: 6, y: 6 });
    // An earlier move: (5,7) → (5,6). Its record would name (5,7) as "the space you left".
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 5, y: 6 }], mode: 'walk' });
    r.endTurn(); r.untilTurn('hero');
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [5, 6]);
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: FOOTWORK_LURE.id, targetIds: ['orc'] });
    const shift = pending(r, 'moveDestination');
    assert.ok(shift, 'the shift is the seat\'s to aim');
    // The seat keeps the fighter where he is.
    const events = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: shift!.id, cell: { x: 5, y: 6 } } as never);
    const slid = evs(events, 'ForcedMoved').filter(f => f.targetId === 'orc');
    assert.ok(!slid.some(f => f.to.x === 5 && f.to.y === 7), `slid into the stale square: ${JSON.stringify(slid)}`);
    assert.ok(evs(events, 'Note').some(n => /has not left a square/.test(n.text)), 'said why there is no space left');
  });

  it('the fighter shifts now: the orc is slid into the square he just left', () => {
    const r = table(FOOTWORK_LURE, { x: 5, y: 7 }, { x: 6, y: 6 });
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 5, y: 6 }], mode: 'walk' });
    r.endTurn(); r.untilTurn('hero');
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: FOOTWORK_LURE.id, targetIds: ['orc'] });
    const shift = pending(r, 'moveDestination')!;
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: shift.id, cell: { x: 4, y: 6 } } as never);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [4, 6]);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [5, 6], 'into the space the fighter left this turn');
  });
});

describe('E1 — a seat-aimed slide ends on the square picked (Beguiling Flash, as reported)', () => {
  for (const [dir, cell] of [['south-west', { x: 7, y: 9 }], ['north-east', { x: 10, y: 3 }], ['west', { x: 6, y: 6 }], ['south', { x: 9, y: 9 }]] as const) {
    it(`slide up to 3 to the ${dir}: the orc ends on (${cell.x},${cell.y})`, () => {
      const r = table(BEGUILING_FLASH, { x: 2, y: 6 }, { x: 9, y: 6 });
      r.d20(18);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: BEGUILING_FLASH.id, targetIds: ['orc'] });
      const w = pending(r, 'forcedMoveDestination') as Extract<Decision, { kind: 'forcedMoveDestination' }> | undefined;
      assert.ok(w, 'the slide is the seat\'s to aim');
      assert.ok(w!.candidates.some(c => c.x === cell.x && c.y === cell.y), `(${cell.x},${cell.y}) offered`);
      r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: w!.id, cell });
      assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [cell.x, cell.y]);
    });
  }
});
