/**
 * 0.8.348 (lane D-SIGHT, item 7) — bursts and blasts re-judged after an interrupt moves a target.
 * HOTFIX-WATCH-DEFERRED A (open since 0.8.244): "bursts/blasts keep their declared area (a target that shifts out of a
 * declared burst is still in it)".
 *
 * RULES
 *   RC p.236 (Immediate interrupt): "An immediate interrupt lets you jump in when a certain trigger condition arises,
 *     acting before the trigger resolves. If an interrupt invalidates a triggering action, that action is lost."
 *   RC p.271 (Areas of effect): an area attack affects the creatures in its area — the squares it was declared on.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-sight-1103-burst-rejudge.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { outOfDeclaredArea } from '../../src/combat/engine/attack.js';

const BURST = monsterAttack('Thunder Stomp', 6, 'fort', '1d6+2', { area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' } });
const BLAST = monsterAttack('Fire Gout', 6, 'ref', '1d6+2', { area: { kind: 'closeBlast', size: 2 }, targets: { count: 'each', filter: 'enemy' } });

/** The ogre at (5,5); the hero beside it with an interrupt that sidesteps 2 squares when attacked. */
function field(attack = BURST, then: Record<string, unknown> = { effects: [{ kind: 'shift', squares: 2, who: 'self', destination: 'awayFromEnemies' }] }): Runner {
  const r = runner(encounter({ combatants: [
    monster('ogre', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, powers: [attack] }),
    pc('hero', {
      pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0,
      triggers: [{ when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', auto: true, label: 'Sidestep', interruptEffect: 'none', then: then as never }],
    }),
    pc('ally', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  return r;
}

describe('D-SIGHT 7 — an area attack re-judges who is in it once an interrupt has moved someone', () => {
  it('a hero who sidesteps out of a close burst 1 is not attacked; the ally still in it is', () => {
    const r = field();
    r.d20(20, 20, 20);
    const res = r.do({ type: 'Attack', actorId: 'ogre', powerId: r.at('ogre').powers[0].def.id });
    const hero = r.at('hero');
    assert.ok(Math.max(Math.abs(hero.pos.x - 5), Math.abs(hero.pos.y - 5)) > 1, 'the hero left the burst');
    const lost = evs(res, 'AttackLost');
    assert.equal(lost.length, 1);
    assert.equal(lost[0].targetId, 'hero');
    assert.match(lost[0].reason, /no longer in the area/);
    assert.equal(hero.hp, hero.maxHp, 'the hero took no damage');
    const resolved = evs(res, 'AttackResolved');
    assert.ok(resolved.some(x => x.targetId === 'ally'), 'the ally still in the burst is attacked');
    assert.ok(!resolved.some(x => x.targetId === 'hero'));
  });

  it('control: an interrupt that does not move the hero leaves it in the burst', () => {
    const r = field(BURST, { effects: [{ kind: 'condition', condition: 'concealed', duration: 'thisTurn', who: 'self' }] });
    r.d20(20, 20, 20);
    const res = r.do({ type: 'Attack', actorId: 'ogre', powerId: r.at('ogre').powers[0].def.id });
    assert.equal(evs(res, 'AttackLost').length, 0);
    assert.ok(evs(res, 'AttackResolved').some(x => x.targetId === 'hero'));
  });

  it('a close blast: a sidestep that stays inside the blast squares keeps the hero a target', () => {
    // A shift of 1 along the blast's long side keeps a square of the 2×2 blast.
    const r = field(BLAST, { effects: [{ kind: 'shift', squares: 1, who: 'self', destination: 'awayFromEnemies' }] });
    r.d20(20, 20, 20);
    const ogre = r.at('ogre');
    const res = r.do({ type: 'Attack', actorId: 'ogre', powerId: ogre.powers[0].def.id, origin: { x: 6, y: 5 } } as never);
    const hero = r.at('hero');
    const declared = evs(res, 'AttackDeclared')[0]?.areaCells ?? [];
    const stillIn = declared.some(c => c.x === hero.pos.x && c.y === hero.pos.y);
    const lostHero = evs(res, 'AttackLost').some(x => x.targetId === 'hero');
    assert.equal(lostHero, !stillIn, 'lost exactly when the hero left every declared square');
  });

  it('outOfDeclaredArea: a Large creature with one square still inside stays in the area', () => {
    const big = { name: 'Ogre', pos: { x: 6, y: 6, elev: 0 }, sizeCells: 2 } as never;
    assert.equal(outOfDeclaredArea(big, [{ x: 7, y: 7 }]), null);
    assert.match(outOfDeclaredArea(big, [{ x: 9, y: 9 }]) ?? '', /no longer in the area/);
    assert.equal(outOfDeclaredArea(big, []), null, 'no declared squares (an origin known only at resolution) — not judged');
  });
});
