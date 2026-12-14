/**
 * 0.8.351 — O-LEADERS item 2: Battle Chaplain's Battle Chant class feature — its trigger head was "not understood".
 *
 * PRINTED TEXT (prod compendium, read 2026-11-05)
 *   Battle Chant (class feature, Divine Power, 99d945ba-015d-40be-989e-04b6bc786d28): "Whenever an ally hits an enemy that is
 *     adjacent to you, you can mark that enemy. The mark lasts until the end of your next turn. If the enemy marked by you
 *     makes an attack that does not include you as a target, you can shift 1 square as a free action."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders-1105-chant.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { AbilityKey } from '../../src/combat/types.js';
import { encounter, mba, monster, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 10, int: 10, wis: 16, cha: 14 };
const CHANT = 'Whenever an ally hits an enemy that is adjacent to you, you can mark that enemy. The mark lasts until the end of your next turn. If the enemy marked by you makes an attack that does not include you as a target, you can shift 1 square as a free action.';
const chant = () => compileFeature({ id: 'Battle Chant', name: 'Battle Chant', kind: 'pathFeature', text: CHANT, level: 11 } as never, { level: 11, abilities: AB, className: 'cleric' } as never);

describe("O-LEADERS — Battle Chaplain's Battle Chant: an ally's hit on an enemy beside you marks it", () => {
  it('the head reads (an ally\'s hit, the adjacency measured to the creature hit) and the mark carries its clock; nothing noted', () => {
    assert.deepEqual(parseTriggerText('Whenever an ally hits an enemy that is adjacent to you'), { when: 'allyHits', who: 'ally', filter: { adjacent: true, rangeTo: 'target' } });
    const c = chant();
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.triggers[0].then.effects, [{ kind: 'mark', duration: 'eont', who: 'triggering' }]);
    assert.equal(c.triggers[1].when, 'enemyAttacksOther');
  });
  it('in play: the fighter (not beside the chaplain) hits the orc beside the chaplain → marked by the chaplain; a hit on a far orc marks nothing', () => {
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 30, powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
      pc('chaplain', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, level: 11, abilities: AB, triggers: chant().triggers }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      monster('far', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['far'] });
    assert.notEqual(r.at('far').marks.markedBy, 'chaplain', 'the far orc is not beside the chaplain');
    r.endTurn();
    r.untilTurn('fighter');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    assert.equal(r.at('orc').marks.markedBy, 'chaplain');
  });
});
