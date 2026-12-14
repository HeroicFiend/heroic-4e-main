/**
 * Lane T-ENGINE-MISC (0.8.353) — two of a user's tickets from one run (room 1).
 *
 *   1. p78UA0lDPPa3VWSS5vHR — "the Freezing Cloud is not ending because G Wizz is dead". RC p.226–227: an effect that lasts
 *      until the end of a creature's next turn ends when that turn would have ended, the creature there or not; a sustained
 *      effect its creator does not sustain ends at the end of the creator's next turn. A dead creature's slot passes
 *      (`passTurnOfTheFallen`); its SUSTAIN clocks now end there too (engine/fallenClocks1106.ts).
 *   2. AEUsXlGGS0zWK8bcRV50 — "Camel seems to be standing on top of other monsters". A Large creature's squeeze ended with its
 *      whole space on two monsters: the last step of a squeeze was judged as a step through, with the narrowed body only.
 *      A creature never ends a move with any square of its space on another creature (a swarm excepted, RC p.201); the
 *      brain never plans such a square (squeezeEnd1106.ts; movement.ts, walkRecheck.ts, brain.ts, patrols.ts).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-engine-misc-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, evs, has, key, mba, monster, monsterAttack, pc, power, runner, type PowerDef, type Runner,
} from './harness.js';
import type { Battlefield, Cell, Combatant, EncounterSetup, EncounterState } from '../../src/combat/index.js';
import { canEndSqueeze } from '../../src/combat/squeezeEnd1106.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { createEncounter } from '../../src/combat/setup.js';
import { execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import { delveOptions } from '../../src/proving/mapToEncounter.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { heroParty } from '../../src/proving/heroFixtures.js';

// ── 1. Clocks keyed to a creature that is not there to take its turn ───────────────────────────────────────────────────

/** Freezing Cloud's shape as the record compiled it: a sustain-minor zone, 5 cold on entering / starting a turn in it. */
function cloud(): PowerDef {
  return power({
    id: 'pw-cloud', name: 'Freezing Cloud', usage: { kind: 'daily' }, keywords: ['zone', 'cold'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
    sustain: 'minor',
    effect: [{ kind: 'zone', label: 'Freezing Cloud', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'sustainMinor',
      effects: { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['cold'] } }], filter: 'creature' } }],
  });
}
function sphere(): PowerDef {
  return power({
    id: 'pw-sphere', name: 'Flaming Sphere', usage: { kind: 'daily' }, keywords: ['conjuration', 'fire'],
    area: { kind: 'areaBurst', size: 0, within: 10 }, targets: { count: 'one', filter: 'creature' },
    sustain: 'minor',
    effect: [{ kind: 'conjure', label: 'Flaming Sphere', shape: { kind: 'areaBurst', size: 0, within: 10 }, duration: 'sustainMinor' }],
  });
}

/** The orc acts first, then the wizard, then the fighter (so the party is not wiped when the wizard falls). */
function party(orcDamage: string): Runner {
  const r = runner(encounter({ combatants: [
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, powers: [monsterAttack('Cleaver', 30, 'ac', orcDamage, { basic: 'melee' })] }),
    pc('wizard', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 30, powers: [cloud(), sphere()] }),
    pc('fighter', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  return r;
}
const orcHits = (r: Runner): void => { r.d20(15); r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['wizard'] }); };

describe('T-ENGINE-MISC 1: a sustain clock of a creature that is not there to take its turn', () => {
  it('a dead caster\'s sustain zone ends where his next turn would have ended (the record: Freezing Cloud, G Wizz)', () => {
    const r = party('100');
    assert.equal(r.turn(), 'orc');
    r.endTurn();
    assert.equal(r.turn(), 'wizard');
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'pw-cloud', origin: cell(8, 8) });
    assert.equal(r.state.zones.length, 1);
    r.untilTurn('orc');                                   // round 2
    orcHits(r);
    assert.ok(r.at('wizard').status.dead, 'the cleaver killed the wizard outright');
    assert.equal(r.state.zones.length, 1, 'still there on the orc\'s turn: the wizard\'s next turn has not come');
    const before = r.log.length;
    r.endTurn();                                          // the wizard's slot passes, then the fighter's turn starts
    const tail = r.log.slice(before);
    assert.equal(r.turn(), 'fighter');
    assert.equal(r.state.zones.length, 0, 'the cloud ended at the wizard\'s would-be turn end');
    const ended = evs(tail, 'ZoneEnded');
    assert.equal(ended.length, 1);
    assert.equal(ended[0].reason, 'notSustained');
    assert.ok(evs(tail, 'Note').some(n => /wizard is gone — its turn passes, and the effect timed to it ends/.test(n.text)), 'the log says why');
    assert.ok(!evs(tail, 'TurnStarted').some(e => e.combatantId === 'wizard'), 'the dead take no turn');
  });

  it('a dead caster\'s sustain conjuration ends the same way', () => {
    const r = party('100');
    r.endTurn();
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'pw-sphere', origin: cell(8, 8) });
    assert.equal(r.state.conjurations.length, 1);
    r.untilTurn('orc');
    orcHits(r);
    assert.ok(r.at('wizard').status.dead);
    r.endTurn();
    assert.equal(r.state.conjurations.length, 0);
  });

  it('a dying caster still takes his turns: the zone stands until the end of his own (real) next turn, then ends unsustained', () => {
    const r = party('35');                                // 30 hp → −5: dying, not dead
    r.endTurn();
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'pw-cloud', origin: cell(8, 8) });
    r.untilTurn('orc');
    orcHits(r);
    assert.ok(r.at('wizard').status.dying && !r.at('wizard').status.dead, 'dying');
    r.endTurn();
    assert.equal(r.turn(), 'wizard', 'a dying hero takes his turn');
    assert.equal(r.state.zones.length, 1, 'the zone is up at the start of his turn');
    r.d20(15);                                            // the death save
    const events = r.endTurn();
    assert.equal(r.state.zones.length, 0, 'ended at the end of his turn: he could not sustain it');
    assert.equal(evs(events, 'ZoneEnded')[0]?.reason, 'notSustained');
    assert.ok(!evs(events, 'Note').some(n => /is gone/.test(n.text)), 'a real turn, not a passed slot');
  });

  it('a living caster who sustains keeps the zone (control)', () => {
    const r = party('1');
    r.endTurn();
    const zoneId = (r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'pw-cloud', origin: cell(8, 8) }), r.state.zones[0].id);
    r.endTurn();
    r.untilTurn('wizard');
    r.do({ type: 'Sustain', actorId: 'wizard', effectId: zoneId });
    r.endTurn();
    assert.equal(r.state.zones.length, 1);
  });

  it('a removed monster is unchanged: its "until the end of its next turn" clock still ends when its slot passes (SB1)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, powers: [mba(30, '1d8+40')], initiativeBonus: 0 }),
      monster('cultist', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 10, initiativeBonus: 20,
        powers: [monsterAttack('Spiked Chain', 30, 'ac', '1d4', { hit: [{ kind: 'condition', condition: 'weakened', duration: 'eont', who: 'target' }] })] }),
      monster('bystander', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    r.d20(15); r.die(4, 2);
    r.do({ type: 'Attack', actorId: 'cultist', powerId: r.at('cultist').powers[0].def.id, targetIds: ['hero'] });
    r.endTurn();
    r.at('cultist').status.removed = true;                // gone from play (not dead)
    r.endTurn();                                          // bystander
    assert.ok(has(r.at('hero'), 'weakened'));
    const before = r.log.length;
    r.endTurn();                                          // round 2: the cultist's slot passes
    assert.ok(!has(r.at('hero'), 'weakened'));
    assert.ok(evs(r.log.slice(before), 'Note').some(n => /cultist is gone/.test(n.text)));
  });
});

// ── 2. A Large creature never ends a move with any square of its space on another creature ─────────────────────────────

/** A wall down x = 9 with a one-square gap at (9,6); open floor on both sides. */
function gapField(extra: Parameters<typeof monster>[1][] = [], heroAt: Cell = { x: 1, y: 1 }): Runner {
  const blocked = [] as string[];
  for (let y = 0; y < 16; y++) if (y !== 6) blocked.push(key(9, y));
  const r = runner(encounter({
    battlefield: arena(16, 16, { blocked }),
    combatants: [
      pc('hero', { pos: { x: heroAt.x, y: heroAt.y, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('ogre', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 0, size: 'large', maxHp: 90, speed: 6 }),
      ...extra.map(m => monster(m!.id as string, m)),
    ],
  }));
  r.start();
  r.untilTurn('ogre');
  return r;
}
const squeezeTo10 = { type: 'Move', actorId: 'ogre', path: [cell(8, 6), cell(9, 6), cell(10, 6)], mode: 'squeeze' } as const;
const spaceOf = (c: Combatant): string[] => { const out: string[] = []; for (let dx = 0; dx < c.sizeCells; dx++) for (let dy = 0; dy < c.sizeCells; dy++) out.push(key(c.pos.x + dx, c.pos.y + dy)); return out; };

// 0.8.354 (squeezeSpace1110.ts — a user's gHvMLTF6veC4YAFGjcww): a squeezing creature's SPACE is the narrowed body now
// (RC p.203), so "never ends a move with any square of its space on another creature" is judged with that body. In 0.8.353
// the whole 2×2 was still its space for every reader, and these first two cases were refused for that reason; the camel of
// that report now stands in one square BESIDE the creatures it was drawn on top of.
describe('T-ENGINE-MISC 2: a squeeze ends where its squeezed space is clear of creatures', () => {
  it('the record\'s shape: an allied monster where the rest of the whole body would be — the squeezer ends in ONE square beside it, and stays squeezed', () => {
    // (10,6) is free for the narrowed body; the whole body there would cover (11,7), where a goblin stands.
    const r = gapField([{ id: 'gob', pos: { x: 11, y: 7, elev: 0 }, initiativeBonus: -5 }]);
    const chk = r.check(squeezeTo10);
    assert.equal(chk.legal, true, chk.reasons.join('; '));
    r.do(squeezeTo10);
    const ogre = r.at('ogre');
    assert.deepEqual([ogre.pos.x, ogre.pos.y], [10, 6]);
    assert.equal(ogre.sizeCells, 1, 'its space is one square while it squeezes');
    assert.equal(ogre.squeezedFrom, 2, 'and its full size is kept');
    assert.deepEqual(spaceOf(ogre), [key(10, 6)]);
    assert.ok(has(ogre, 'squeezing'), 'the whole body does not fit here without covering the goblin: still squeezing');
    assert.ok(!spaceOf(ogre).includes(key(11, 7)), 'the goblin is beside it, not under it');
  });

  it('an enemy beside the squeezed body is beside it: the squeeze ends there and the enemy is in its reach', () => {
    const r = gapField([], { x: 11, y: 6 });
    assert.equal(r.check(squeezeTo10).legal, true, r.check(squeezeTo10).reasons.join('; '));
    r.do(squeezeTo10);
    const ogre = r.at('ogre');
    assert.deepEqual(spaceOf(ogre), [key(10, 6)]);
    assert.ok(has(ogre, 'squeezing'));
    const swing = { type: 'Attack', actorId: 'ogre', powerId: ogre.powers[0].def.id, targetIds: ['hero'] } as const;
    assert.equal(r.check(swing).legal, true, r.check(swing).reasons.join('; '));
  });

  it('the narrowed body itself never ends on a creature', () => {
    const r = gapField([{ id: 'gob', pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: -5 }]);
    assert.equal(r.check(squeezeTo10).legal, false);
  });

  it('where the whole body fits and covers nobody the squeeze is over, and the full space comes back', () => {
    const r = gapField();
    r.do(squeezeTo10);
    const ogre = r.at('ogre');
    assert.ok(!has(ogre, 'squeezing'));
    assert.equal(ogre.sizeCells, 2);
    assert.equal(ogre.squeezedFrom, undefined);
  });

  it('a clear end is accepted, and the squeezer stands on no one', () => {
    const r = gapField([{ id: 'gob', pos: { x: 13, y: 9, elev: 0 }, initiativeBonus: -5 }]);
    const chk = r.check(squeezeTo10);
    assert.equal(chk.legal, true, chk.reasons.join('; '));
    r.do(squeezeTo10);
    const ogre = r.at('ogre');
    for (const c of Object.values(r.state.combatants)) if (c.id !== 'ogre' && !c.status.dead) assert.ok(!spaceOf(ogre).includes(key(c.pos.x, c.pos.y)), `${c.id} under the ogre`);
  });

  it('a swarm may share the space (RC p.201)', () => {
    const r = gapField([{ id: 'bats', pos: { x: 11, y: 7, elev: 0 }, initiativeBonus: -5, passives: { auras: [], resist: [], vulnerable: [], immune: [], traits: ['swarm'], triggers: [], features: [] } as never }]);
    assert.equal(r.check(squeezeTo10).legal, true, r.check(squeezeTo10).reasons.join('; '));
  });

  it('passing an ally mid-squeeze is still allowed (only the end is judged whole)', () => {
    // The goblin stands IN the gap; the ogre's narrowed body passes it and ends clear at (10,6).
    const r = gapField([{ id: 'gob', pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: -5 }]);
    assert.equal(r.check(squeezeTo10).legal, true, r.check(squeezeTo10).reasons.join('; '));
  });

  it('a Large walk (no squeeze) already checks all four squares of its end (regression)', () => {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 10 }),
      monster('ogre', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, size: 'large', maxHp: 90 }),
      monster('gob', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start(); r.untilTurn('ogre');
    // (6,4) puts the body on (6..7, 4..5): the goblin's (7,5) is its far corner.
    assert.equal(r.check({ type: 'Move', actorId: 'ogre', path: [cell(5, 4), cell(6, 4)], mode: 'walk' }).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'ogre', path: [cell(5, 4)], mode: 'walk' }).legal, true);
  });

  it('canEndSqueeze: the narrowed body must fit the end (a wall there refuses), the rest of the body may lie on walls', () => {
    const r = gapField();
    const t = buildTerrain(r.state.battlefield);
    assert.equal(canEndSqueeze(r.state, t, r.at('ogre'), cell(9, 6)).ok, true, 'in the gap: the body overlaps the wall, as a squeeze does');
    assert.equal(canEndSqueeze(r.state, t, r.at('ogre'), cell(9, 5)).ok, false, 'on the wall itself');
  });
});

describe('T-ENGINE-MISC 2: the brain never plans a squeeze end on another creature', () => {
  /** A room (x 0–6) whose only way east is a one-wide corridor along y = 5 (x 7–9) into an open room (x ≥ 10). */
  function corridor(): Battlefield {
    const bf = arena(20, 11);
    for (let x = 7; x <= 9; x++) for (let y = 0; y <= 10; y++) if (y !== 5) bf.blocked.push(key(x, y));
    return bf;
  }
  function seated(): Runner {
    const r = runner(encounter({ battlefield: corridor(), combatants: [
      pc('archer', { pos: { x: 14, y: 5, elev: 0 }, initiativeBonus: -5, maxHp: 80 }),
      monster('ogre', { pos: { x: 5, y: 5, elev: 0 }, size: 'large', role: 'brute', initiativeBonus: 10, speed: 12, maxHp: 200, powers: [mba(12, '2d10+6')] }),
      // Allies at the corridor's mouth, where the old plan put the ogre's body.
      monster('gob1', { pos: { x: 13, y: 6, elev: 0 }, initiativeBonus: -9, maxHp: 30 }),
      monster('gob2', { pos: { x: 11, y: 6, elev: 0 }, initiativeBonus: -9, maxHp: 30 }),
    ] }));
    r.start(); r.untilTurn('ogre');
    return r;
  }

  it('the proposed squeeze ends clear: in one square beside the archer, on nobody (0.8.354: its squeezed space)', () => {
    const r = seated();
    const t = buildTerrain(r.state.battlefield);
    // 0.8.354: the square beside the archer is the squeezed body's to take — its space there is that one square. (In
    // 0.8.353 the whole 2×2 was still its space and lay over the archer, so this square was refused and the ogre stopped
    // a square short, out of its own reach.)
    assert.equal(canEndSqueeze(r.state, t, r.at('ogre'), cell(13, 5)).ok, true);
    const step = nextCommand(r.state, 'ogre', mulberry32(1));
    assert.ok(step, 'the ogre proposed nothing');
    assert.ok(step.command.type === 'Move' && step.command.mode === 'squeeze', step.rationale);
    {
      const end = step.command.path[step.command.path.length - 1];
      assert.equal(canEndSqueeze(r.state, t, r.at('ogre'), end).ok, true, `${end.x},${end.y}`);
      assert.equal(r.check(step.command).legal, true, r.check(step.command).reasons.join('; '));
      r.do(step.command);
      const ogre = r.at('ogre');
      for (const c of Object.values(r.state.combatants)) if (c.id !== 'ogre' && !c.status.dead) assert.ok(!spaceOf(ogre).includes(key(c.pos.x, c.pos.y)), `${c.id} under the ogre at ${ogre.pos.x},${ogre.pos.y}`);
    }
  });
});

describe('T-ENGINE-MISC 2: a squeezing patrol walker never stands with its body on a creature (generator v14)', () => {
  // The O-GEN2 map's H passage (y 5–6, x 13–27) runs into B (x = 12, one wide). A goblin stands on (13,6).
  const W = 30, H = 14;
  function field(): Battlefield {
    const floor = new Set<string>();
    for (let x = 0; x <= 4; x++) for (let y = 0; y <= 4; y++) floor.add(`${x},${y}`);
    for (let x = 5; x <= 12; x++) floor.add(`${x},2`);
    for (let y = 2; y <= 11; y++) floor.add(`12,${y}`);
    for (let x = 13; x <= 27; x++) for (const y of [5, 6]) floor.add(`${x},${y}`);
    const blocked: string[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!floor.has(`${x},${y}`)) blocked.push(`${x},${y}`);
    return { width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [], doors: [],
      rooms: [{ id: 'entrance', cells: [], status: 'cleared', members: [] }, { id: 'room-2', cells: [], status: 'held', members: ['walker', 'gob'] }] } as unknown as Battlefield;
  }
  it('the walker turns back rather than lay its 2×2 body over the goblin', () => {
    const route: Cell[] = [{ x: 16, y: 5 }, { x: 15, y: 5 }, { x: 14, y: 5 }, { x: 13, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 6 }, { x: 12, y: 7 }];
    const hero = heroParty(1, ['striker'], [{ x: 2, y: 2, elev: 0 }], { idPrefix: 'hero' });
    hero[0].controller = 'host';
    const walker = quickMonsterSetup(3, 'brute', 'standard', { id: 'walker', pos: { x: 16, y: 5, elev: 0 }, roomId: 'room-2', alerted: false });
    walker.size = 'large';
    walker.patrol = { route, i: 0, dir: 1, squeeze: true };
    const gob = quickMonsterSetup(3, 'soldier', 'standard', { id: 'gob', pos: { x: 13, y: 6, elev: 0 }, roomId: 'room-2', alerted: false });
    const setup: EncounterSetup = { seed: 5, battlefield: field(), combatants: [...hero, walker, gob], objects: [], options: delveOptions() };
    let s: EncounterState = execute(createEncounter(setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
    const rng = seededRng(9);
    const seen: string[] = [];
    for (let i = 0; i < 8 && s.phase === 'exploration'; i++) {
      const h = s.combatants[hero[0].id];
      const res = execute(s, { type: 'Explore', actorId: h.id, path: [{ x: h.pos.x === 1 ? 2 : 1, y: h.pos.y }] }, rng);
      assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
      s = res.state;
      const w = s.combatants['walker'];
      seen.push(`${w.pos.x},${w.pos.y}`);
      assert.ok(!spaceOf(w).includes('13,6'), `the walker's body covers the goblin at ${w.pos.x},${w.pos.y} (${seen.join(' ')})`);
    }
    assert.ok(seen.length > 0);
  });
});
