/**
 * Lane 1 probe — Combat Superiority edge cases the lane brief calls out beyond fix-0.8.314-oa-stops-movement.test.ts:
 * whether a stopped CHARGE still spends the standard action (3b), that a shift never provokes at all so it can
 * never be stopped (3c), and that forced movement runs an entirely separate code path so it too cannot be
 * stopped by an opportunity attack (3d).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane1-oa-superiority.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, mba, monster, pathTo, pc, power, runner, type PowerDef, type Runner } from './harness.js';

function seatedFighter(): Runner {
  const r = runner(encounter({
    combatants: [
      monster('bruiser', { name: 'Blackscale Bruiser', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 90 }),
      pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', features: ['combatSuperiority'] }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  return r;
}

describe('0.8.314 lane 1 probe 3b — a stopped charge still spends the standard action', () => {
  it('the charger loses the standard whether or not it reaches its target', () => {
    const r = runner(encounter({
      combatants: [
        monster('bruiser', { name: 'Blackscale Bruiser', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 90 }),
        pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', features: ['combatSuperiority'] }),
        pc('draemond', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u2', features: [] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    const before = r.at('bruiser').actions.standard;
    const opened = ev(r.do({ type: 'Charge', actorId: 'bruiser', targetId: 'draemond', path: pathTo(cell(3, 2), cell(7, 2)) }), 'DecisionOpened');
    r.d20(19);
    r.do({ type: 'TakeOA', actorId: 'glint', decisionId: opened.decision.id });
    assert.deepEqual(r.at('bruiser').pos, { x: 3, y: 2, elev: 0 }, 'the charger never crossed the room');
    assert.equal(r.at('bruiser').actions.standard, before - 1,
      'the standard action is spent up front by executeCharge, before the move even runs — it is NOT refunded ' +
      'when Combat Superiority stops the charge partway');
    // No charge attack happened: the only attack in the log is Glint's own opportunity attack.
    const declared = evs(r.log, 'AttackDeclared');
    assert.equal(declared.filter(d => d.actorId === 'bruiser').length, 0, 'the charge attack never fired');
  });
});

describe('0.8.314 lane 1 probe 3c — a shift never provokes, so Combat Superiority cannot touch it', () => {
  it('shifting past the fighter draws no opportunity-attack window at all', () => {
    const r = seatedFighter();
    // A shift is exactly 1 square (RC p.291); the bruiser starts adjacent to Glint, so this is the exact
    // moment a WALK would provoke Glint's Combat Superiority window.
    const events = r.do({ type: 'Move', actorId: 'bruiser', path: [{ x: 4, y: 2 }], mode: 'shift' });
    assert.equal(evs(events, 'DecisionOpened').length, 0, 'a shift opens no OA decision');
    assert.equal(evs(events, 'OAProvoked').length, 0, 'a shift provokes nothing to stop');
    assert.deepEqual(r.at('bruiser').pos, { x: 4, y: 2, elev: 0 }, 'the shift completes in full');
  });
});

describe('0.8.314 lane 1 probe 3d — forced movement is a separate code path Combat Superiority never reaches', () => {
  /** `forcedMove` (effects.ts) never calls `oaTakersFor` at all — RC p.271 says forced movement doesn't
   *  provoke, and the code enforces it structurally (a wholly separate function from `executeMove`'s OA loop),
   *  not as a special case of the same one. This attack pushes the bruiser 3 squares past a SECOND fighter
   *  (sentinel) with Combat Superiority standing beside the push lane, to prove no window opens for her either. */
  const shove: PowerDef = power({
    id: 'pw-shove', name: 'Shoving Blow', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'target' }],
  } as never);

  it('a push past a SECOND creature with Combat Superiority draws no opportunity-attack window', () => {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', features: ['combatSuperiority'], powers: [mba(9, '1d8+4'), shove] }),
        monster('bruiser', { name: 'Blackscale Bruiser', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 90 }),
        pc('sentinel', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u2', features: ['combatSuperiority'] }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(18);
    const opening = r.do({ type: 'Attack', actorId: 'glint', powerId: 'pw-shove', targetIds: ['bruiser'] });
    // A push with no fixed destination opens a `forcedMoveDestination` chooser for the attacker — not an
    // opportunity-attack window. Pick the candidate that runs straight past sentinel's square (5,3).
    const opened = ev(opening, 'DecisionOpened').decision;
    assert.equal(opened.kind, 'forcedMoveDestination');
    const dest = { x: 5, y: 2 };
    assert.ok((opened as { candidates: Array<{ x: number; y: number }> }).candidates.some(c => c.x === dest.x && c.y === dest.y),
      `(5,2) is not offered: ${JSON.stringify((opened as { candidates: unknown }).candidates)}`);
    const events = r.do({ type: 'ChooseForcedMoveDestination', actorId: 'glint', decisionId: opened.id, cell: dest });
    const forced = ev(events, 'ForcedMoved');
    assert.ok(forced.path.some(c => c.x === 5 && c.y === 2), `push path never entered sentinel's adjacent square: ${JSON.stringify(forced.path)}`);
    assert.equal(evs(events, 'DecisionOpened').filter(d => d.decision.kind === 'opportunityAttack').length, 0,
      'forced movement never opens an opportunity-attack window, even for a bystander with Combat Superiority');
    assert.equal(evs(events, 'OAProvoked').length, 0, 'forced movement provokes nothing (RC p.271)');
  });
});
