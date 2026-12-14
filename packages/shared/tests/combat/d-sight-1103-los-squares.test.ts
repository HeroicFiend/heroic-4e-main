/**
 * 0.8.348 (lane D-SIGHT, item 5) — line of sight to a SQUARE by the same rule as sight to a creature.
 * Owed since 0.8.318: "Line of sight to a square and the monster AI's sight planning are still flat" — a cloud that
 * reaches only so high (`Zone.band`) hid a square from a flyer above it, though it no longer hid a creature standing
 * there (`combatantsSee` reads both columns since 0.8.318; corner lines since 0.8.330).
 *
 * RULES
 *   PHB p.273 / RC p.219, Line of Sight: trace a line from a corner of your space to any part of the target's space —
 *     the same procedure whether the target is a creature or a square (an area burst's origin square, RC p.272).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-sight-1103-los-squares.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, key, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { buildTerrain, combatantsSee, hasLineOfSight, sightToSquare } from '../../src/combat/geometry.js';
import type { Zone } from '../../src/combat/types.js';

const FIREBALL = power({
  name: 'Fireball', usage: { kind: 'atWill' }, keywords: ['arcane', 'fire', 'implement'],
  area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'creature' },
  attack: { vs: 'ref', bonus: 7, kind: 'area' }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'] } }],
});

/** The wizard at (2,5); a fog bank on the ground (band −1..1) at (3,5); an orc at (9,5) and nothing else on the line. */
function board(band: Zone['band'] | undefined, altitude = 0): Runner {
  const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
    pc('wiz', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, className: 'wizard', powers: [FIREBALL, mba(5)], speeds: { fly: 6 } as never }),
    monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  r.state.zones.push({ id: 'zfog', label: 'Fog', ownerId: 'orc', cells: [key(3, 4), key(3, 5), key(3, 6)], effects: { blocksSight: true } as Zone['effects'],
    duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true, ...(band ? { band } : {}) } as never);
  r.at('wiz').altitude = altitude;
  r.state.combatants.orc.status.seenBy = ['party', 'enemy'];
  return r;
}
const burstAt = (r: Runner, x: number, y: number) => r.check({ type: 'Attack', actorId: 'wiz', powerId: r.at('wiz').powers[0].def.id, origin: { x, y } });

describe('D-SIGHT 5 — line of sight to a square reads heights the way sight to a creature does', () => {
  it('a flyer 6 up sees the square beyond a ground fog bank — the area burst origin is legal (it was refused, flat)', () => {
    const r = board({ low: -1, high: 1 }, 6);
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    // The flat question (no heights) still says no; the creature question already said yes; the square now agrees.
    assert.equal(hasLineOfSight(t, r.at('wiz').pos, 1, { x: 8, y: 5 }, 1, 'wiz'), false, 'flat: blocked');
    assert.equal(combatantsSee(t, r.at('wiz'), r.at('orc')), true, 'the orc itself is seen over the fog');
    assert.equal(sightToSquare(t, r.at('wiz'), { x: 8, y: 5 }, 0), true, 'the square beside it too');
    const leg = burstAt(r, 8, 5);
    assert.ok(!leg.reasons.includes('no line of sight to the origin square'), leg.reasons.join(' | '));
  });

  it('on the ground the fog still hides the square (refused in the same words)', () => {
    const r = board({ low: -1, high: 1 }, 0);
    assert.ok(burstAt(r, 8, 5).reasons.includes('no line of sight to the origin square'));
  });

  it('a fog with no band (a saved zone) hides the square at every height, as before', () => {
    const r = board(undefined, 6);
    assert.ok(burstAt(r, 8, 5).reasons.includes('no line of sight to the origin square'));
  });

  it('a burst centred on a creature up in the air is judged at its height (burstOriginLevel)', () => {
    const r = board({ low: -1, high: 1 }, 0);
    // The orc hovers 6 up behind the fog; the wizard on the ground: the line rises over the fog only late — still hidden.
    r.at('orc').altitude = 6;
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    assert.equal(sightToSquare(t, r.at('wiz'), { x: 9, y: 5 }, 6), combatantsSee(t, r.at('wiz'), r.at('orc')), 'the square at the orc\'s height answers as the orc does');
  });

  it('a teleport destination beyond the fog: legal from 6 up, refused from the ground', () => {
    const high = board({ low: -1, high: 1 }, 6);
    high.at('wiz').speeds = { ...high.at('wiz').speeds, teleport: 8 };
    const tp = (r: Runner) => r.check({ type: 'Move', actorId: 'wiz', mode: 'teleport', path: [{ x: 7, y: 5 }] });
    assert.ok(!tp(high).reasons.includes('no line of sight to the destination'), tp(high).reasons.join(' | '));
    const low = board({ low: -1, high: 1 }, 0);
    low.at('wiz').speeds = { ...low.at('wiz').speeds, teleport: 8 };
    assert.ok(tp(low).reasons.includes('no line of sight to the destination'));
  });
});
