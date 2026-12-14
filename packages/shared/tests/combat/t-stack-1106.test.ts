/**
 * 0.8.353 (T-STACK, V7japyTXATsjT8aTcaEB — "I can't click to attack the bat swarm because it's flying on top of
 * downed Battlebrain"): the Swarm keyword as the Bat Swarm card prints it (Dun211).
 *
 *   "The swarm can occupy the same space as another creature, and an enemy can enter its space, which is difficult
 *    terrain."  "Resist half damage against melee and ranged attacks; Vulnerable 10 against area and close attacks."
 *
 * The run's record showed the swarm's charge ending on the dying hero's square under the swarm rule (legitimate); the
 * engine half of the lane is the rest of the keyword, and that a creature that is not a swarm never ends on an occupied
 * square — flying, aloft, or past a swarm that shares one.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, monster, pc, power, runner, type Runner } from './harness.js';
import { buildTerrain, canOccupy, checkStep } from '../../src/combat/geometry.js';
import { compileMonster } from '../../src/combat/compileMonster.js';
import { reachableSquares } from '../../src/proving/brain.js';
import { SWARM_HALF, SWARM_PRINTED, swarmDefenseFeatures } from '../../src/combat/swarmRules1106.js';
import type { Command } from '../../src/combat/index.js';
import type { Monster } from '../../src/monsterTypes.js';

const SWARM = { passives: { traits: ['swarm', 'flying'] }, speed: 6, speeds: { fly: 10, hover: true } } as const;

/** The swarm first; a dying hero at (5,5), her friend at (4,6), the swarm at (7,5). */
function batOverDyingHero(extra: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(12, 12),
    combatants: [
      monster('bat', { name: 'Bat Swarm', pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, ...SWARM, ...extra } as Parameters<typeof monster>[1]),
      pc('brain', { name: 'Battlebrain', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 20 }),
      pc('ard', { name: 'Ardentia', pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 4 }),
      monster('ghoul', { name: 'Ghoul', pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1 }),
    ],
  }));
  r.start();
  // Battlebrain is dying: still in his square (RC p.201 — a creature at 0 hit points still occupies its space).
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'brain', effect: { kind: 'damage', damage: { flat: 25, type: [] } } } as Command);
  assert.equal(r.at('brain').status.dying, true, 'the setup leaves Battlebrain dying');
  return r;
}

describe('T-STACK: a swarm shares a square; nothing else ends on one', () => {
  it('the swarm ends its move on the dying hero\'s square (the record\'s charge was the swarm rule)', () => {
    const r = batOverDyingHero();
    assert.equal(r.turn(), 'bat');
    const res = r.tryDo({ type: 'Move', actorId: 'bat', path: [cell(6, 5), cell(5, 5)], mode: 'walk' } as Command);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    assert.deepEqual({ x: r.at('bat').pos.x, y: r.at('bat').pos.y }, { x: 5, y: 5 });
    assert.deepEqual({ x: r.at('brain').pos.x, y: r.at('brain').pos.y }, { x: 5, y: 5 });
  });

  it('a flier that is not a swarm cannot end on the dying hero\'s square — on the ground or aloft', () => {
    const r = batOverDyingHero({ passives: { traits: ['flying'] } } as Parameters<typeof monster>[1]);
    const t = buildTerrain(r.state.battlefield);
    assert.equal(canOccupy(r.state, t, r.at('bat'), cell(5, 5)).ok, false);
    const res = r.tryDo({ type: 'Move', actorId: 'bat', path: [cell(6, 5), cell(5, 5)], mode: 'walk' } as Command);
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' '), /occupied by Battlebrain/);
    // Up in the air it is the same answer (altitude never opens an occupied square).
    r.state.combatants.bat.altitude = 3;
    assert.equal(canOccupy(r.state, buildTerrain(r.state.battlefield), r.at('bat'), cell(5, 5)).ok, false);
  });

  it('a third creature that is not a swarm cannot end on a square a swarm and a hero share', () => {
    const r = batOverDyingHero();
    r.do({ type: 'Move', actorId: 'bat', path: [cell(6, 5), cell(5, 5)], mode: 'walk' } as Command);
    const t = buildTerrain(r.state.battlefield);
    // The ghoul (no swarm) — whichever occupant is found first, the hero is still there.
    assert.equal(canOccupy(r.state, t, r.at('ghoul'), cell(5, 5)).ok, false);
    // And the order of the roster does not change it: put the swarm first in the object.
    const reordered = { ...r.state, combatants: { bat: r.state.combatants.bat, ...r.state.combatants } };
    assert.equal(canOccupy(reordered, buildTerrain(reordered.battlefield), reordered.combatants.ghoul, cell(5, 5)).ok, false);
  });

  it('the brain\'s reach plans the same: a swarm may end on the hero, another monster may not', () => {
    const r = batOverDyingHero();
    const t = buildTerrain(r.state.battlefield);
    const swarmReach = reachableSquares(r.state, t, r.at('bat'), 10, { flying: true });
    assert.equal(swarmReach.get('5,5')?.endOk, true, 'the swarm may end on the hero');
    const ghoulReach = reachableSquares(r.state, t, r.at('ghoul'), 10);
    assert.notEqual(ghoulReach.get('5,5')?.endOk, true, 'the ghoul may not');
  });
});

describe('T-STACK: an enemy swarm\'s space is difficult terrain to enter', () => {
  it('a hero entering the swarm\'s square pays 2; the swarm\'s ally pays 1', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      combatants: [
        pc('ard', { name: 'Ardentia', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6 }),
        monster('bat', { name: 'Bat Swarm', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, ...SWARM } as Parameters<typeof monster>[1]),
        monster('ghoul', { name: 'Ghoul', pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1 }),
      ],
    }));
    r.start();
    assert.equal(r.turn(), 'ard');
    const t = buildTerrain(r.state.battlefield);
    // Into the swarm's square: 2 (difficult terrain). A creature cannot pass through an enemy's square — except a swarm's.
    const into = checkStep(r.state, t, r.at('ard'), cell(4, 5), cell(5, 5), false, false);
    assert.equal(into.ok, true, into.reason);
    assert.equal(into.cost, 2);
    assert.equal(into.difficult, true);
    assert.equal(checkStep(r.state, t, r.at('ard'), cell(3, 5), cell(4, 5), false, false).cost, 1);
    // A two-square walk into the swarm costs 3: a speed-2 creature cannot make it.
    r.state.combatants.ard.speed = 2;
    const short = r.check({ type: 'Move', actorId: 'ard', path: [cell(4, 5), cell(5, 5)], mode: 'walk' } as Command);
    assert.equal(short.legal, false, 'speed 2 does not pay 1 + 2');
    r.state.combatants.ard.speed = 6;
    // The walk through it: 1 + 2 + 1 = 4 squares of movement for three squares.
    const events = r.do({ type: 'Move', actorId: 'ard', path: [cell(4, 5), cell(5, 5), cell(6, 5)], mode: 'walk' } as Command);
    assert.ok(ev(events, 'Moved'));
    // The swarm's ally (the ghoul) walks through at 1 a square.
    const ghoulReach = reachableSquares(r.state, buildTerrain(r.state.battlefield), r.at('ghoul'), 10);
    const bat = r.at('bat');
    const viaSwarm = ghoulReach.get(`${bat.pos.x},${bat.pos.y}`);
    assert.ok(viaSwarm, 'the ghoul reaches the swarm\'s square');
    // Chebyshev distance from (9,9) to (5,5) is 4: plain squares all the way.
    assert.equal(viaSwarm.cost, 4);
  });
});

describe('T-STACK: the swarm\'s printed defences (Bat Swarm: half vs melee/ranged, vulnerable 10 vs close/area)', () => {
  const printed = { passives: { traits: ['swarm'], features: [SWARM_PRINTED, SWARM_HALF, 'swarmDefense:vuln:10'] } } as Parameters<typeof monster>[1];
  const melee = power({ id: 'pw-m', name: 'Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 14, type: [] } }] });
  const blast = power({ id: 'pw-b', name: 'Sweep', keywords: ['implement'], area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'ref', bonus: 20, kind: 'close', implement: true }, hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }] });
  function duel(orcOver: Parameters<typeof monster>[1]): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [melee, blast] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60, ...orcOver }),
    ] }));
    r.start();
    return r;
  }

  it('a melee hit of 14 deals 7 (half), not 9 (the tier resist 5)', () => {
    const r = duel(printed);
    r.d20(15);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-m', targetIds: ['orc'] } as Command), 'DamageApplied');
    assert.equal(d.amount, 7);
    assert.equal(d.intake.resisted, 0);
  });

  it('a close blast of 10 deals 20 (vulnerable 10), not 15 (the tier 5)', () => {
    const r = duel(printed);
    r.d20(15);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-b', origin: cell(3, 1) } as Command), 'DamageApplied');
    assert.equal(d.intake.vulnerable, 10);
    assert.equal(d.amount, 20);
  });

  it('a swarm read from a card that prints no defences takes none (Blood Raven Swarm\'s card has no Resist line)', () => {
    const r = duel({ passives: { traits: ['swarm'], features: [SWARM_PRINTED] } } as Parameters<typeof monster>[1]);
    r.d20(15);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-m', targetIds: ['orc'] } as Command), 'DamageApplied');
    assert.equal(d.amount, 14);
  });

  it('a swarm with no card behind it keeps the tier values (unchanged)', () => {
    const r = duel({ passives: { traits: ['swarm'] } } as Parameters<typeof monster>[1]);
    r.d20(15);
    const d = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-m', targetIds: ['orc'] } as Command), 'DamageApplied');
    assert.equal(d.intake.resisted, 5);
    assert.equal(d.amount, 9);
  });

  it('the printed rows become swarm flags (and leave the typed lists)', () => {
    const out = swarmDefenseFeatures(
      [{ type: 'half damage against melee and ranged attacks', value: 0 }, { type: 'fire', value: 5 }],
      [{ type: 'against area and close attacks', value: 10 }, { type: 'radiant', value: 5 }],
    );
    assert.deepEqual(out.features, [SWARM_HALF, 'swarmDefense:vuln:10']);
    assert.deepEqual(out.resist, [{ type: 'fire', value: 5 }]);
    assert.deepEqual(out.vulnerable, [{ type: 'radiant', value: 5 }]);
    const numbered = swarmDefenseFeatures([{ type: 'to melee and ranged attacks', value: 20 }], [{ type: 'to close and area attacks', value: 10 }]);
    assert.deepEqual(numbered.features, ['swarmDefense:resist:20', 'swarmDefense:vuln:10']);
  });

  it('compileMonster reads a swarm card: the flags, and no swarm rows left in the typed lists', () => {
    const m = {
      name: 'Bat Swarm', level: 2, role: 'skirmisher', groupRole: 'standard', size: 'medium', hp: 35, speed: 0,
      ac: 16, fortitude: 13, reflex: 16, will: 13, initiative: 6, perception: 6,
      resistances: [{ type: 'half damage against melee and ranged attacks', value: 0 }],
      vulnerabilities: [{ type: 'against area and close attacks', value: 10 }],
      immunities: [], powers: [],
      traits: [{ name: 'Swarm', description: 'The swarm can occupy the same space as another creature, and an enemy can enter its space, which is difficult terrain.' }],
    } as unknown as Monster;
    const c = compileMonster(m);
    assert.ok(c.passives.traits.includes('swarm'));
    assert.ok(c.passives.features.includes(SWARM_PRINTED));
    assert.ok(c.passives.features.includes(SWARM_HALF));
    assert.ok(c.passives.features.includes('swarmDefense:vuln:10'));
    assert.deepEqual(c.passives.resist, []);
    assert.deepEqual(c.passives.vulnerable, []);
  });
});
