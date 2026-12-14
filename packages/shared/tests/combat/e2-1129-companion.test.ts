/**
 * 0.8.362 (lane E2) — a user's level 1 sentinel druid and its Wolf Companion (ticket MZCJpKooRgEWcgLIKSh3):
 * "won't let me control its movement … has a separate turn on the init tracker but it won't
 * take any actions on its own and will not respond to combined attack which moved the player character instead of the
 * companion". HotFL Wolf Companion: "You take actions so that it can act, and its initiative is the same as yours."
 * Combined Attack (ID_FMP_POWER_13506): "Effect: Your animal companion can take a free action to move up to its speed and
 * then use its animal attack."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e2-1129-companion.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { encounter, evs, monster, pc, runner, type Runner } from './harness.js';
import type { PowerDef } from '../../src/combat/types.js';

const COMBINED_ATTACK = {
  id: 'combined-attack', name: 'Combined Attack', usage: 'encounter', usageRaw: 'Encounter', actionType: 'Standard', attackType: 'Melee weapon',
  rangeLine: 'Melee weapon', keywords: ['Primal', 'Weapon'], className: 'Druid', level: 1, target: 'One creature', attackLine: 'Wisdom vs. AC',
  hitLine: '1[W] + Wisdom modifier damage.', missLine: null,
  effectLine: 'Your animal companion can take a free action to move up to its speed and then use its animal attack.',
  triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null, secondaryTargetLine: null,
  secondaryHitLine: null, secondaryMissLine: null, computedAttackBonus: 5, computedDamageExpression: '1d8+4', targetDefense: 'AC', type: 'Attack',
};
const compiled = () => compilePcPower(COMBINED_ATTACK as never, { level: 1, abilities: { str: 10, con: 14, dex: 12, int: 10, wis: 18, cha: 8 } } as never);
/** The wolf as heroSetup seats a sentinel's animal: owned, acting on its owner's turn, its Bite its melee basic attack. */
const BITE = { id: 'wolf:basic', name: 'Bite', kind: 'attack', action: 'standard', usage: { kind: 'atWill' }, keywords: [], area: { kind: 'melee', reach: 1 },
  targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 5, kind: 'melee' }, basic: 'melee',
  hit: [{ kind: 'damage', damage: { dice: '1d8', flat: 6, type: [] } }], miss: [], effect: [] };

function scene(orcAt: { x: number; y: number }, autoPlayerReactions = true): Runner {
  const r = runner(encounter({ combatants: [
    pc('druid', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [compiled().def as PowerDef], controller: 'player:u1' }),
    monster('wolf', { name: 'Wolf Companion', side: 'party', controller: 'player:u1', ownerId: 'druid', speed: 8, pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 0,
      companion: { kind: 'animal', acts: 'ownersTurn', label: 'Wolf Companion', sharedMovement: 'sentinel-animal' }, powers: [BITE as never] } as never),
    monster('orc', { pos: { ...orcAt, elev: 0 }, initiativeBonus: 0, maxHp: 200, controller: 'host' }),
  ], options: { autoPlayerReactions } }));
  r.start();
  return r;
}

describe('E2 item 2 — the sentinel druid\'s wolf companion', () => {
  it('Combined Attack compiles to a granted action of the COMPANION (move its speed, then its melee basic attack), nothing left unread', () => {
    const { def, notAutomated } = compiled();
    assert.deepEqual(notAutomated, []);
    assert.equal(def.effect.length, 1);
    const g = def.effect[0] as Extract<PowerDef['effect'][number], { kind: 'grantedAction' }>;
    assert.equal(g.kind, 'grantedAction');
    assert.equal(g.who, 'companion');
    assert.deepEqual(g.effects.map(e => e.kind), ['move', 'usePower']);
  });

  it('in play the wolf runs to the target and bites; the druid stays where it is', () => {
    const r = scene({ x: 3, y: 2 });
    r.d20(15, 15);
    r.do({ type: 'Attack', actorId: 'druid', powerId: 'combined-attack', targetIds: ['orc'] });
    assert.deepEqual(r.at('druid').pos, { x: 2, y: 2, elev: 0 });
    const wolf = r.at('wolf').pos;
    assert.ok(Math.max(Math.abs(wolf.x - 3), Math.abs(wolf.y - 2)) <= 1, `the wolf ends beside the orc (${JSON.stringify(wolf)})`);
    const swings = evs(r.log, 'AttackDeclared');
    assert.deepEqual(swings.map(x => [x.attackerId, x.powerName, x.targetIds]), [['druid', 'Combined Attack', ['orc']], ['wolf', 'Bite', ['orc']]]);
  });

  it('a seat that can be asked is offered the wolf\'s part (take it / decline) before it happens', () => {
    const r = scene({ x: 3, y: 2 }, false);
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'druid', powerId: 'combined-attack', targetIds: ['orc'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    assert.ok(d, 'the offer is open');
    assert.equal(d!.forId, 'druid');
  });

  it('the wolf has no turn of its own (initiative is the druid\'s), and a move of the wolf on the druid\'s turn is legal', () => {
    const r = scene({ x: 9, y: 9 }, false);
    const turns: string[] = [];
    for (let i = 0; i < 4; i++) { turns.push(String(r.turn())); r.endTurn(); }
    assert.deepEqual(turns, ['druid', 'orc', 'druid', 'orc']);
    assert.equal(r.turn(), 'druid');
    const mv = r.check({ type: 'Move', actorId: 'wolf', mode: 'walk', path: [{ x: 2, y: 7 }] });
    assert.equal(mv.legal, true, mv.legal ? '' : mv.reasons.join('; '));
  });
});
