/**
 * 0.8.351 (T-LOE) — tracker 2SBds7wncleXorNQEah5 (seed 3204708319, gen v12, room 3,
 * round 2): "How am I able to attack through the wall here".
 *
 * The moment (filed while the window was open): Boring Fighter on 32,28, the Hive Worker diagonally below-right on 33,29.
 * A thin wall runs along the bottom of the fighter's square and on along the top of the Worker's (32,28|32,29 and
 * 33,28|33,29); its west end is the fighter's bottom-left corner (32,29), with an open door below that point. The Worker
 * walked away; the engine said that "provoked" the fighter, refused his basic attack ("cannot make its melee basic attack
 * here") and opened the opportunity-attack window anyway with Combat Agility in it.
 *
 * ROOT CAUSE. Provocation (`threatReasonFrom`, engine/movement.ts) was judged on reach and SIGHT. Sight is the corner rule
 * (PHB p.273): from his bottom-left corner — the wall's end — a line passes under the wall into the Worker's square, so he
 * saw it (0.8.330, by design). A melee swing needs line of effect, which the engine judges by centre lines (`targetProblem`,
 * "a wall is between you"): neither of the two squares a diagonal swing could pass is open (one behind the wall, one
 * walled off from the Worker), so the basic attack was refused (0.8.342: "each still sees the other past the wall's end, and
 * neither can strike through the wall"). With the basic attack refused, the cards that answer a provocation (Combat
 * Agility) still made the step "provoke" and the window opened. Now the taker must also have the swing's line of effect to
 * the square the mover left.
 *
 * The room is drawn from the seed's map around that spot, shifted by (-27, -24): the fighter on (5,4), the Worker on (6,5),
 * the Street Entertainer on (4,4). Run: node --import tsx --test packages/shared/tests/combat/t-loe-1105.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, longsword, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Battlefield, Command, Decision, PowerDef } from '../../src/combat/index.js';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { buildTerrain, combatantsSee, hasLineOfEffect, stepBlocked } from '../../src/combat/geometry.js';
import { propose } from '../../src/combat/engine.js';

const FIGHTER = { str: 18, con: 12, dex: 12, int: 10, wis: 12, cha: 8 };

/** Combat Agility as the compendium prints it (prod entry af84e350-…, ID_FMP_POWER_10469). */
const CA_FIELDS: Record<string, string> = {
  ' Hit': '1[W] + Strength modifier damage, and you knock the target prone.\rLevel 21: 2[W] + Strength modifier damage.',
  'Effect': 'After the triggering enemy completes the action, you shift a number of squares equal to your Dexterity modifier. You must end the shift closer to the target than you were when you began the shift. Then make the following attack.',
  ' Attack': 'Strength vs. AC',
  ' Target': 'The triggering enemy',
  'Trigger': 'An enemy adjacent to you takes an action that provokes an opportunity attack',
};
function combatAgility(): PowerDef {
  const input = {
    id: 'pw-ca', name: 'Combat Agility', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Opportunity Action',
    attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'], className: 'Fighter', level: 1,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: CA_FIELDS['Effect'], triggerLine: CA_FIELDS['Trigger'],
    specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: 8, computedDamageExpression: null, targetDefense: null, type: 'Attack',
    ...stageLinesFrom(CA_FIELDS),
  } as PcPowerInput;
  return { ...compilePcPower(input, { level: 1, abilities: FIGHTER, weaponDieExpr: '1d8' }).def, id: 'pw-ca' };
}

type Wall = { a: { x: number; y: number }; b: { x: number; y: number } };
const w = (ax: number, ay: number, bx: number, by: number): Wall => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
/** The wall segments of the seed's map in x 29–36, y 26–31, shifted by (-27, -24). */
const ROOM_WALLS: Wall[] = [
  w(5, 2, 5, 3), w(4, 3, 4, 4), w(3, 4, 3, 5), w(2, 5, 2, 6), w(6, 6, 6, 7), w(7, 6, 7, 7), w(9, 6, 9, 7), w(2, 5, 3, 5),
  w(3, 4, 4, 4), w(4, 3, 5, 3), w(5, 2, 6, 2), w(5, 7, 6, 7), w(7, 7, 8, 7), w(8, 7, 9, 7), w(2, 7, 3, 7), w(2, 6, 2, 7),
  w(5, 5, 5, 6), w(6, 5, 6, 6), w(5, 4, 5, 5), w(6, 3, 6, 4), w(6, 4, 6, 5), w(6, 4, 7, 4), w(5, 3, 6, 3), w(7, 5, 7, 6),
  w(7, 6, 8, 6),
];
const ROOM_BLOCKED = ['2,2', '3,2', '4,2', '5,2', '2,3', '3,3', '4,3', '2,4', '3,4', '2,5', '6,7', '7,7', '9,7'];
/** The open door below the wall's west end (31,29 | 32,29 on the seed's map). */
const ROOM_DOOR = { id: 'door-8y', cells: [], edge: { a: { x: 4, y: 5 }, b: { x: 5, y: 5 } }, state: 'open', lockDc: 20, forceDc: 20, rooms: [] };

const FIGHTER_SQ = { x: 5, y: 4 }, WORKER_SQ = { x: 6, y: 5 }, ENTERTAINER_SQ = { x: 4, y: 4 };
/** The wall between the fighter's square and the one below it (32,28 | 32,29). */
const isFightersFloorWall = (s: Wall): boolean => s.a.x === 5 && s.a.y === 4 && s.b.x === 5 && s.b.y === 5;

function room(walls: Wall[] = ROOM_WALLS): Battlefield {
  return arena(12, 10, { blocked: ROOM_BLOCKED, walls, doors: [ROOM_DOOR] } as Partial<Battlefield>);
}

/** The fighter's seat answers its own windows; `first` acts first. */
function table(first: 'worker' | 'entertainer', walls?: Wall[]): Runner {
  const r = runner(encounter({
    battlefield: room(walls),
    combatants: [
      monster('worker', { name: 'Hive Worker', pos: { ...WORKER_SQ, elev: 0 }, initiativeBonus: first === 'worker' ? 20 : 2, maxHp: 1, speed: 6 }),
      monster('entertainer', { name: 'Human Street Entertainer', pos: { ...ENTERTAINER_SQ, elev: 0 }, initiativeBonus: first === 'entertainer' ? 20 : 1, maxHp: 60, speed: 6 }),
      pc('fighter', {
        name: 'Boring Fighter', pos: { ...FIGHTER_SQ, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', speed: 5, abilities: FIGHTER,
        powers: [mba(9, '1d10+4', { id: 'pw-mba' }), combatAgility()], weapon: longsword,
      }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  assert.equal(r.turn(), first);
  return r;
}
/** The Worker's walk from the run, shifted: 32,29 → 31,30 → 30,31. */
const WORKER_WALK: Command = { type: 'Move', actorId: 'worker', path: [cell(5, 5), cell(4, 6), cell(3, 7)], mode: 'walk' };
/** The Entertainer's first step in round 3, shifted: 31,28 → 32,29 (it left the square beside him, no wall between). */
const ENTERTAINER_WALK: Command = { type: 'Move', actorId: 'entertainer', path: [cell(5, 5)], mode: 'walk' };

describe('T-LOE — the fighter above the wall, the Hive Worker diagonally below it (2SBds7wn)', () => {
  it('the geometry as the engine reads it: seen past the wall\'s west end (the corner rule), but no swing reaches', () => {
    const t = buildTerrain(room());
    const r = table('worker');
    // PHB p.273: from his bottom-left corner — the end of the wall — a line passes under the wall into the Worker's square.
    assert.equal(combatantsSee(t, r.at('fighter'), r.at('worker')), true, 'the corner rule sees past the wall\'s end');
    // A melee swing's line of effect: both squares a diagonal swing could pass are cut off (one behind the wall, one
    // walled off from the Worker), so no centre line from his square reaches the Worker's.
    assert.equal(hasLineOfEffect(t, FIGHTER_SQ, WORKER_SQ, 1), false);
    assert.equal(stepBlocked(t, FIGHTER_SQ, WORKER_SQ), true, 'and nobody steps that diagonal either');
    // The Entertainer beside him (no wall on that edge) is in reach of a swing.
    assert.equal(hasLineOfEffect(t, FIGHTER_SQ, ENTERTAINER_SQ, 1), true);
  });

  it('the Worker walking away: the window offers his basic attack too, swung around the wall\'s end (0.8.353 T-LOE2)', () => {
    // 0.8.353 (T-LOE2, plan decision 14 — superseded: "provokes nothing … no window"): melee line of effect is the corner
    // rule now (meleeLine.ts), the same rule sight uses — from his bottom-left corner, the wall's end, a line reaches the
    // Worker's square. So the provocation is real again, and this time his BASIC ATTACK is offered (with cover; see
    // t-loe2-1106), not Combat Agility alone through a wall no swing could cross.
    const r = table('worker');
    const preview = propose(r.state, WORKER_WALK);
    assert.equal(preview.legal, true);
    assert.ok(preview.provokes.some(p => p.by === 'fighter'), 'the move preview names him');
    const events = r.do(WORKER_WALK);
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'fighter'));
    const d = ev(events, 'DecisionOpened').decision as Extract<Decision, { kind: 'opportunityAttack' }>;
    assert.equal(d.kind, 'opportunityAttack');
    assert.equal(r.state.suspended?.kind, 'move', 'the walk waits on his answer');
  });

  it('the same walk with the wall under his square taken away provokes, and the window offers Combat Agility', () => {
    const r = table('worker', ROOM_WALLS.filter(s => !isFightersFloorWall(s)));
    const events = r.do(WORKER_WALK);
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'fighter' && e.moverId === 'worker'));
    const d = ev(events, 'DecisionOpened').decision as Extract<Decision, { kind: 'opportunityAttack' }>;
    assert.equal(d.kind, 'opportunityAttack');
    assert.equal(d.forId, 'fighter');
    assert.ok((d.options ?? []).some(o => o.powerId === 'pw-ca'), 'Combat Agility rides the window');
  });

  it('the Street Entertainer beside him (no wall between) still provokes when it walks off — his round-3 swing', () => {
    const r = table('entertainer');
    const events = r.do(ENTERTAINER_WALK);
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'fighter' && e.moverId === 'entertainer'));
    const d = ev(events, 'DecisionOpened').decision as Extract<Decision, { kind: 'opportunityAttack' }>;
    assert.equal(d.kind, 'opportunityAttack');
    assert.equal(d.againstId, 'entertainer');
  });
});
