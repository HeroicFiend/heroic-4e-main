/**
 * Rules battery — pass69 OBJECT TARGETS.
 *
 * The three 2026-09-07 reports, one cause:
 *   FpEwntQeCzR61319qS9o  "No such target, proving ward"
 *   ay6jCbEucil62Z7dQ8tH  cannot manually damage the arrow turret
 *   0tzBnRmYuL6SP9RaR7eQ  the ward stone heals itself when attacked
 *
 * Contract: every encounter object that declares hit points and is not a trap's attacker
 * is seated as a combatant of `kind: 'object'` with `objectTarget: true`. It is a legal
 * target for an attack whose target line admits objects and for a basic attack
 * (RC "Attacking Objects" / PHB p.64 — a power that targets creatures does not reach an
 * object unless it says so). It takes damage through the normal intake with an object's
 * immunities (DMG "Objects": necrotic, poison, psychic; no Will defense) and is destroyed
 * at 0 hit points, which ends what it was doing. It never takes a turn, never provokes,
 * never flanks, never occupies a square and is never counted for victory.
 *
 * `state.objects[id].hp` is a PROJECTION of that row, so the view, the feed and the map
 * mirror all read one number.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, encounter, ev, evs, monster, noEv, pc, power, runner, type Runner,
} from './harness.js';
import { view } from '../../src/combat/index.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { mapToEncounter, type ForgeMapInput } from '../../src/proving/mapToEncounter.js';
import type { EncounterObject } from '../../src/combat/index.js';

// ── fixtures ──────────────────────────────────────────────────────────────

/** The delve's Ward-stone, in the shape `mapToEncounter` builds: hit points, defenses
 *  copied off a statblock, and an attack buff for the side it serves. */
function wardStone(at: { x: number; y: number }, over: Partial<EncounterObject> = {}): EncounterObject {
  return {
    id: 'ward-stone', kind: 'ward', label: 'Ward-stone', cells: [at], hidden: false,
    hp: 30, maxHp: 30,
    defenses: { ac: 12, fort: 12, ref: 8, will: 12 },
    buff: { attack: 1, side: 'enemy' },
    roomId: null, xp: 0,
    ...over,
  };
}

/** Scenery: a lever has no hit points, so it is not a target and gets no row. */
const lever: EncounterObject = {
  id: 'lever-1', kind: 'lever', label: 'Rusted lever', cells: [{ x: 9, y: 9 }], hidden: false,
};

/** A melee BASIC attack — the standing permission to take a swing at a thing. */
const sledge = power({
  id: 'pw-sledge', name: 'Sledge', keywords: ['weapon'], basic: 'melee',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { dice: '10', type: [] } }],
});

/** The same swing, hard enough to break the stone in one blow. */
const maul = power({
  id: 'pw-maul', name: 'Maul', keywords: ['weapon'], basic: 'melee',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { dice: '60', type: [] } }],
});

/** A printed "one creature" power — Thri-Kreen Claws in the report. NOT basic. */
const claws = power({
  id: 'pw-claws', name: 'Thri-Kreen Claws', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { dice: '10', type: [] } }],
});

/** A burst whose target line names objects ("each creature or object in the burst"). */
const shatter = power({
  id: 'pw-shatter', name: 'Shatter', keywords: ['thunder'],
  area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'enemy', includesObjects: true },
  attack: { vs: 'fort', bonus: 20, kind: 'close' },
  hit: [{ kind: 'damage', damage: { dice: '8', type: ['thunder'] } }],
});

/** The same burst with an ordinary "each enemy" line: objects are the DM's call (RC), so
 *  the engine leaves the scenery alone rather than silently changing every burst. */
const blast = power({
  id: 'pw-blast', name: 'Thunder Blast', keywords: ['thunder'],
  area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'enemy' },
  attack: { vs: 'fort', bonus: 20, kind: 'close' },
  hit: [{ kind: 'damage', damage: { dice: '8', type: ['thunder'] } }],
});

/** A basic attack that deals necrotic damage — an object is immune (DMG). */
const witheringTouch = power({
  id: 'pw-wither', name: 'Withering Touch', keywords: ['necrotic'], basic: 'melee',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { dice: '10', type: ['necrotic'] } }],
});

/** A basic attack with a PUSH rider. The swing reaches the ward (RC "Attacking Objects"),
 *  but nothing in its target line says it moves objects. */
const shoveSwing = power({
  id: 'pw-shove', name: 'Shield Bash', keywords: ['weapon'], basic: 'melee',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [
    { kind: 'damage', damage: { dice: '2', type: [] } },
    { kind: 'forcedMove', move: 'push', squares: 3 },
  ],
});

/** The same rider on a power whose line NAMES objects: this one may shove the stone. */
const tidalSurge = power({
  id: 'pw-surge', name: 'Tidal Surge', keywords: ['thunder'],
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy', includesObjects: true },
  attack: { vs: 'fort', bonus: 20, kind: 'melee' },
  hit: [
    { kind: 'damage', damage: { dice: '2', type: [] } },
    { kind: 'forcedMove', move: 'push', squares: 3 },
  ],
});

/** A basic attack with a DAZE rider. */
const rattlingBlow = power({
  id: 'pw-rattle', name: 'Rattling Blow', keywords: ['weapon'], basic: 'melee',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [
    { kind: 'damage', damage: { dice: '2', type: [] } },
    { kind: 'condition', condition: 'dazed', duration: 'encounter' },
  ],
});

/** A basic attack with an ONGOING damage rider — a condition, not damage. */
const burningBrand = power({
  id: 'pw-brand', name: 'Burning Brand', keywords: ['fire'], basic: 'melee',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [
    { kind: 'damage', damage: { dice: '2', type: ['fire'] } },
    { kind: 'ongoing', amount: 5, type: 'fire' },
  ],
});

/** A basic attack carrying a Hunter's-Quarry-shaped designation rider. */
const quarryShot = power({
  id: 'pw-quarry', name: 'Quarry Shot', keywords: ['weapon'], basic: 'melee',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee' },
  hit: [
    { kind: 'damage', damage: { dice: '2', type: [] } },
    { kind: 'designate', which: 'quarry', who: 'target' },
  ],
});

/** A basic attack against Will — an object has none. */
const mindSpike = power({
  id: 'pw-spike', name: 'Mind Spike', keywords: ['psychic'], basic: 'ranged',
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'will', bonus: 20, kind: 'ranged' },
  hit: [{ kind: 'damage', damage: { dice: '10', type: [] } }],
});

/** A hero beside the Ward-stone, one orc in the room. */
function beside(objects: EncounterObject[] = [wardStone({ x: 6, y: 5 })], powers = [sledge]): Runner {
  return runner(encounter({
    battlefield: arena(12, 12),
    objects,
    combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers, weapon: null }),
      monster('orc', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
    ],
  }));
}

// ── seating ───────────────────────────────────────────────────────────────

describe('pass69 — which objects get a combatant row', () => {
  it('an object that declares hit points is seated; scenery is not', () => {
    const r = beside([wardStone({ x: 6, y: 5 }), lever]);
    const ward = r.state.combatants['ward-stone'];
    assert.ok(ward, 'the Ward-stone has a combatant row');
    assert.equal(ward.kind, 'object');
    assert.equal(ward.objectTarget, true);
    assert.equal(ward.hp, 30);
    assert.equal(ward.maxHp, 30);
    assert.equal(ward.defenses.ac, 12, 'the generator numbers are kept, not replaced');
    assert.equal(r.state.combatants['lever-1'], undefined, 'a lever has no hit points and no row');
  });

  it('a trap keeps exactly the row it had: an attacker, not a target', () => {
    const trapObject: EncounterObject = {
      id: 'plate-1', kind: 'trap', label: 'Spear Gauntlet', cells: [{ x: 8, y: 8 }], hidden: true,
      perceptionDc: 15,
      trap: {
        power: power({
          name: 'spear', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
          attack: { vs: 'ac', bonus: 6, kind: 'melee' },
          hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
        }),
        trigger: 'plate', armed: true,
      },
    };
    const r = beside([trapObject]);
    const attacker = r.state.combatants['plate-1'];
    assert.ok(attacker, 'the trap still has its stationary attacker');
    assert.equal(attacker.objectTarget, undefined, 'a trap attacker is not a destructible object');
    assert.equal(attacker.role, 'trap');
  });

  it('the real generator Ward-stone lands as a seated object', () => {
    const map = {
      width: 20, height: 20, cellSize: 50,
      tokens: [{
        id: 'ward-token', name: 'Ward-stone', x: 6, y: 5,
        encounterLabel: 'Delve Ward', maxHp: 40, currentHp: 40,
        monsterData: JSON.stringify({ name: 'Ward-stone', hp: 40, ac: 14, fortitude: 14, reflex: 8, will: 14, level: 3 }),
      }],
    } as unknown as ForgeMapInput;
    const conv = mapToEncounter(map, {});
    const wardObj = conv.objects.find(o => o.kind === 'ward');
    assert.ok(wardObj, 'the converter still makes a ward object');
    const r = runner(encounter({
      battlefield: conv.battlefield,
      objects: conv.objects,
      combatants: [pc('hero', { pos: { x: 5, y: 5, elev: 0 }, powers: [sledge], weapon: null })],
    }));
    const row = r.state.combatants[wardObj!.id];
    assert.ok(row, 'the generator ward gets a row with no extra wiring');
    assert.equal(row.objectTarget, true);
    assert.equal(row.hp, 40);
  });
});

// ── FpEwntQeCzR61319qS9o — "no such target, proving ward" ──────────────────

describe('pass69 — FpEwntQeCzR61319qS9o: the ward is a target, or says why not', () => {
  it('a basic attack may be aimed at the Ward-stone — no more "no such target"', () => {
    const r = beside();
    r.start();
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['ward-stone'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.reasons.some(x => /no such target/.test(x)), false);
  });

  it('a printed "one creature" power refuses it, and says what to do instead', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [claws]);
    r.start();
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-claws', targetIds: ['ward-stone'] });
    assert.equal(leg.legal, false);
    assert.equal(leg.reasons.some(x => /no such target/.test(x)), false, 'never the old lie');
    assert.equal(
      leg.reasons.some(x => /targets creatures, not objects/.test(x) && /basic attack/.test(x)),
      true, leg.reasons.join('; '),
    );
  });

  it('an attack against an object Will is refused: a stone has none (DMG)', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [mindSpike]);
    r.start();
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-spike', targetIds: ['ward-stone'] });
    assert.equal(leg.legal, false);
    assert.equal(leg.reasons.some(x => /no Will defense/.test(x)), true, leg.reasons.join('; '));
  });
});

// ── 0tzBnRmYuL6SP9RaR7eQ — damage sticks, on both books ───────────────────

describe('pass69 — 0tzBnRmYuL6SP9RaR7eQ: damage sticks and nothing paints it back', () => {
  it('the hit lands on the engine row AND on the object record — one number', () => {
    const r = beside();
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['ward-stone'] });
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.targetId, 'ward-stone');
    assert.equal(dmg.amount, 10);
    assert.equal(r.state.combatants['ward-stone'].hp, 20, 'the engine row moved');
    assert.equal(r.state.objects['ward-stone'].hp, 20, 'the object record followed it');
    assert.equal(r.state.objects['ward-stone'].destroyed, undefined);
  });

  it('what the seat is shown follows the engine, hit after hit', () => {
    const r = beside();
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['ward-stone'] });
    const after1 = view(r.state, 'party').objects.find(o => o.id === 'ward-stone');
    assert.equal(after1?.hp, 20);
    r.endTurn();
    r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['ward-stone'] });
    const after2 = view(r.state, 'party').objects.find(o => o.id === 'ward-stone');
    assert.equal(after2?.hp, 10, 'it goes down, never back up');
  });

  it('0 hit points destroys it, and the delve hears the event it listens for', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [maul]);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-maul', targetIds: ['ward-stone'] });
    const broken = ev(events, 'ObjectDamaged');
    assert.equal(broken.objectId, 'ward-stone');
    assert.equal(broken.destroyed, true);
    assert.equal(broken.hpAfter, 0);
    assert.equal(r.state.combatants['ward-stone'].hp, 0);
    assert.equal(r.state.combatants['ward-stone'].status.removed, true);
    assert.equal(r.state.objects['ward-stone'].destroyed, true);
    assert.equal(r.state.combatants['ward-stone'].status.dead, false, 'a stone does not die');
  });

  it('once broken it is out of the fight: no second swing lands on it', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [maul]);
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-maul', targetIds: ['ward-stone'] });
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-maul', targetIds: ['ward-stone'] });
    assert.equal(leg.legal, false);
  });

  it('breaking the ward ends the ward: its buff leaves the enemy attack roll', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      objects: [wardStone({ x: 6, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 90, powers: [maul], weapon: null }),
        monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
    r.start();
    r.untilTurn('orc');
    r.d20(10);
    const before = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    const rollBefore = evs(before, 'RollMade').find(x => x.kind === 'd20');
    assert.equal(rollBefore?.breakdown.some(t => t.label === 'Ward-stone'), true, 'the ward helps its side');
    r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-maul', targetIds: ['ward-stone'] });
    assert.equal(r.state.objects['ward-stone'].destroyed, true);
    r.untilTurn('orc');
    r.d20(10);
    const after = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    const rollAfter = evs(after, 'RollMade').find(x => x.kind === 'd20');
    assert.equal(rollAfter?.breakdown.some(t => t.label === 'Ward-stone'), false, 'a broken ward wards nothing');
  });
});

// ── an object's immunities ────────────────────────────────────────────────

describe('pass69 — an object takes damage like an object (DMG "Objects")', () => {
  it('necrotic does nothing to a stone, and says so rather than going quiet', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [witheringTouch]);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-wither', targetIds: ['ward-stone'] });
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.intake.immune, true);
    assert.equal(dmg.amount, 0);
    assert.equal(r.state.combatants['ward-stone'].hp, 30);
    assert.equal(r.state.objects['ward-stone'].hp, 30);
  });
});

// ── areas ─────────────────────────────────────────────────────────────────

describe('pass69 — areas reach an object only when the target line says so', () => {
  it('a burst printed "creature or object" catches the Ward-stone in its cells', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [shatter]);
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shatter' });
    const hits = evs(events, 'DamageApplied').filter(d => d.targetId === 'ward-stone');
    assert.equal(hits.length, 1, 'the stone is in the burst');
    assert.equal(r.state.combatants['ward-stone'].hp, 22);
  });

  it('an ordinary "each enemy" burst leaves the scenery alone (RC: the DM call)', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [blast]);
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-blast' });
    assert.equal(evs(events, 'DamageApplied').some(d => d.targetId === 'ward-stone'), false);
    assert.equal(r.state.combatants['ward-stone'].hp, 30);
  });
});

// ── what an object never does ─────────────────────────────────────────────

describe('pass69 — a seated object is still furniture to every other rule', () => {
  it('it never takes a turn', () => {
    const r = beside();
    r.start();
    assert.equal(r.state.order.includes('ward-stone'), false);
    for (let i = 0; i < 8; i++) {
      if (r.turn() === 'ward-stone') assert.fail('an object took a turn');
      r.endTurn();
    }
  });

  it('walking out of its reach provokes nothing', () => {
    const r = beside();
    r.start();
    const events = r.do({ type: 'Move', actorId: 'hero', to: { x: 4, y: 5, elev: 0 }, path: [{ x: 4, y: 5, elev: 0 }] });
    noEv(events, 'AttackResolved');
  });

  it('it occupies no square: a hero may walk through it', () => {
    const r = beside();
    r.start();
    const leg = r.check({ type: 'Move', actorId: 'hero', to: { x: 6, y: 5, elev: 0 }, path: [{ x: 6, y: 5, elev: 0 }] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('it does not keep the fight alive: the last monster down ends it', () => {
    const r = beside();
    r.start();
    const events = r.do({ type: 'SetHp', actorId: 'host', targetId: 'orc', hp: 0 });
    assert.equal(evs(events, 'EncounterEnded').length, 1, 'a standing ward is not a live enemy');
    assert.equal(r.state.combatants['ward-stone'].status.removed, undefined);
  });

  it('a monster own basic attack never picks the ward by itself', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      objects: [wardStone({ x: 6, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [sledge], weapon: null }),
        monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
    r.start();
    const leg = r.check({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: [] });
    // With nobody named, the candidate list is creatures only: no ward in it to pick.
    assert.equal(leg.legal, false, leg.reasons.join('; '));
  });
});

// ── ay6jCbEucil62Z7dQ8tH — the turret's manual damage ─────────────────────

describe('pass69 — ay6jCbEucil62Z7dQ8tH: manual damage to a turret sticks', () => {
  function turret(): EncounterObject {
    return {
      id: 'turret-arrow', kind: 'trap', label: 'Arrow Turret', cells: [{ x: 8, y: 5 }], hidden: false,
      hp: 20, maxHp: 20,
      defenses: { ac: 15, fort: 13, ref: 11, will: 30 },
      roomId: null, xp: 100,
      data: { level: 1, initiativeBonus: 2, turret: true },
      trap: {
        power: power({
          id: 'pw-arrow', name: 'turret attack', area: { kind: 'ranged', range: 10 },
          targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 6, kind: 'ranged' },
          hit: [{ kind: 'damage', damage: { dice: '1d8+1', type: [] } }],
        }),
        trigger: 'initiative', disarmDc: 12, disarmSkill: 'Thievery', armed: true, attackBonus: 6,
      },
    };
  }

  it('the host edit lands on the number the board reads', () => {
    const r = beside([turret()]);
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'turret-arrow', hp: 8 });
    assert.equal(r.state.combatants['turret-arrow'].hp, 8);
    assert.equal(r.state.objects['turret-arrow'].hp, 8, 'no second book to paint it back');
    // §19 withholds a turret's numbers from the party — what the seat reads is the wound,
    // and the wound now moves with the edit (it did not before: the record never changed).
    const seen = view(r.state, 'party').objects.find(o => o.id === 'turret-arrow');
    assert.equal(seen?.hp, undefined, 'a turret still keeps its numbers from the party');
    assert.equal(seen?.wound, 'bloodied', '8 of 20 reads as bloodied, not healthy');
  });

  it('set to 0 it breaks and retires, instead of rolling death saves', () => {
    const r = beside([turret()]);
    r.start();
    const events = r.do({ type: 'SetHp', actorId: 'host', targetId: 'turret-arrow', hp: 0 });
    assert.equal(ev(events, 'ObjectDamaged').destroyed, true);
    assert.equal(r.state.objects['turret-arrow'].destroyed, true);
    assert.equal(r.state.combatants['turret-arrow'].status.dying, false);
    assert.equal(r.state.order.includes('turret-arrow'), false, 'a broken turret is out of the order');
  });
});

// ── SetHp is scoped by the book, not by the kind (review item 3) ──────────

describe('pass69 — a pressure plate keeps its Session D behaviour under SetHp', () => {
  /** A plate's attacker carries a nominal 1 hp; the plate itself keeps no hit points. */
  function plate(): EncounterObject {
    return {
      id: 'plate-1', kind: 'trap', label: 'Spear Gauntlet', cells: [{ x: 3, y: 5 }], hidden: false,
      perceptionDc: 15,
      trap: {
        power: power({
          id: 'pw-spear', name: 'spear', area: { kind: 'melee', reach: 1 },
          targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 6, kind: 'melee' },
          hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
        }),
        trigger: 'plate', armed: true, disarmDc: 12, disarmSkill: 'Thievery',
      },
    };
  }

  it('the object branch is gated on the object having hit points, and a plate has none', () => {
    const r = beside([plate()]);
    r.start();
    assert.equal(r.state.objects['plate-1'].hp, undefined, 'the plate keeps no hit points');
    assert.equal(r.at('plate-1').hp, 1, 'its attacker carries a nominal 1');
    // Left legal, the edit fell through the creature path and killCombatant took the
    // attacker (bloodiedValue 0, so 0 <= -0) — a silent disarm of an armed trap.
    const res = r.tryDo({ type: 'SetHp', actorId: 'host', targetId: 'plate-1', hp: 0 });
    assert.equal(res.legality.legal, false);
    assert.equal(res.legality.reasons.some(x => /has no hit points to set/.test(x)), true, res.legality.reasons.join('; '));
    // Not destroyed, not disarmed, not retired — the trap is exactly as armed as it was.
    assert.equal(evs(res.events, 'ObjectDamaged').length, 0, 'no destroyed event for a plate');
    assert.equal(r.state.objects['plate-1'].destroyed, undefined);
    assert.equal(r.state.objects['plate-1'].hp, undefined, 'and it still has no hit points to invent');
    assert.equal(r.state.objects['plate-1'].trap?.armed, true, 'still armed');
    assert.equal(r.at('plate-1').status.removed, undefined, 'its attacker is still on the board');
    assert.equal(r.at('plate-1').status.dead, false, 'and it was not killed');
    assert.equal(r.at('plate-1').hp, 1, 'its nominal hit point is untouched');
  });

  it('and the trap still springs afterwards — SetHp did not disarm it', () => {
    const r = beside([plate()]);
    r.start();
    r.tryDo({ type: 'SetHp', actorId: 'host', targetId: 'plate-1', hp: 0 });
    r.d20(18);
    const events = r.do({ type: 'Move', actorId: 'hero', to: { x: 3, y: 5, elev: 0 }, path: [{ x: 4, y: 5, elev: 0 }, { x: 3, y: 5, elev: 0 }] });
    assert.equal(evs(events, 'TrapSprung').length, 1, 'the gauntlet still swings');
    assert.equal(ev(events, 'AttackResolved').attackerId, 'plate-1');
  });
});

// ── the generic effect layer (review item 2) ──────────────────────────────

describe('pass69 — the generic effect layer is fail-closed around objects', () => {
  it('a push rider on a power that does not name objects leaves the ward where it stands', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [shoveSwing]);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shove', targetIds: ['ward-stone'] });
    assert.equal(r.at('ward-stone').pos.x, 6, 'a ward stone is furniture, not something to shove');
    assert.equal(r.at('ward-stone').pos.y, 5);
    assert.equal(r.at('ward-stone').hp, 28, 'the swing still damaged it');
    const notes = evs(events, 'Note').map(n => n.text).join(' | ');
    assert.match(notes, /cannot be moved \(an object, and this power does not move objects\)/, notes);
  });

  it('a power whose line names objects DOES shove it — the opt-in is not dead code', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [tidalSurge]);
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-surge', targetIds: ['ward-stone'] });
    assert.equal(r.at('ward-stone').pos.x, 9, 'pushed 3 squares away from the hero at (5,5)');
  });

  it('a heal aimed at the ward does nothing, and says why', () => {
    const r = beside([wardStone({ x: 6, y: 5, }, { hp: 10 })]);
    r.start();
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ward-stone', effect: { kind: 'heal', amount: 20, who: 'target' } });
    assert.equal(r.at('ward-stone').hp, 10, 'a thing has hit points and no biology');
    assert.equal(r.state.objects['ward-stone'].hp, 10);
    const notes = evs(events, 'Note').map(n => n.text).join(' | ');
    assert.match(notes, /is an object and cannot be healed/, notes);
  });

  it('a daze rider on an object target adds no condition', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [rattlingBlow]);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rattle', targetIds: ['ward-stone'] });
    assert.equal(r.at('ward-stone').conditions.length, 0, 'a ward stone cannot be dazed');
    const notes = evs(events, 'Note').map(n => n.text).join(' | ');
    assert.match(notes, /is an object: dazed does not apply to it/, notes);
  });

  it('an ongoing-damage rider is a condition too, and does not stick to a thing', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [burningBrand]);
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-brand', targetIds: ['ward-stone'] });
    assert.equal(r.at('ward-stone').conditions.filter(c => c.kind === 'ongoing').length, 0);
  });

  // Review round 2: `applyMark` and `designate` are SEPARATE paths from `addCondition` —
  // each pushes its own condition entry and writes its own bookkeeping field — so each
  // needs its own guard. Combat Challenge is `auto` on every Fighter and already ships.
  it('a Fighter with Combat Challenge basic-attacks the ward: no mark, no condition, no event', () => {
    const feature = classFeaturesFor('fighter', 1, ['Combat Challenge'], { abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 13, cha: 8 } });
    const r = runner(encounter({
      battlefield: arena(12, 12),
      objects: [wardStone({ x: 6, y: 5 })],
      combatants: [
        pc('borin', {
          pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [sledge], weapon: null,
          triggers: feature.triggers, passives: { features: ['combatChallenge'] },
        } as never),
        monster('orc', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-sledge', targetIds: ['ward-stone'] });
    assert.equal(evs(events, 'MarkApplied').length, 0, 'a stone cannot be marked');
    assert.equal(r.at('ward-stone').marks.markedBy, null);
    assert.equal(r.at('ward-stone').marks.feature, null);
    assert.equal(r.at('ward-stone').conditions.filter(c => c.kind === 'marked').length, 0);
    assert.equal(evs(events, 'ConditionApplied').filter(c => c.targetId === 'ward-stone').length, 0);
    assert.equal(r.at('ward-stone').hp, 20, 'the swing still landed');
    const notes = evs(events, 'Note').map(n => n.text).join(' | ');
    assert.match(notes, /is an object: it cannot be marked/, notes);
  });

  it('the guard is narrow: a real enemy is still marked, and the stone does not disturb it', () => {
    const feature = classFeaturesFor('fighter', 1, ['Combat Challenge'], { abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 13, cha: 8 } });
    const r = runner(encounter({
      battlefield: arena(12, 12),
      objects: [wardStone({ x: 6, y: 5 })],
      combatants: [
        pc('borin', {
          pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [sledge], weapon: null,
          triggers: feature.triggers, passives: { features: ['combatChallenge'] },
        } as never),
        monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: -8, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-sledge', targetIds: ['orc'] });
    assert.equal(r.at('orc').marks.markedBy, 'borin', 'the real mark lands');
    r.endTurn(); r.untilTurn('borin');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-sledge', targetIds: ['ward-stone'] });
    // Not a regression guard for the object fix (applyMark never superseded another
    // creature's mark anyway): this is here so a too-broad guard cannot quietly break
    // Combat Challenge on the enemies it is supposed to work on.
    assert.equal(r.at('orc').marks.markedBy, 'borin', 'still marked after the fighter swings at the stone');
    assert.equal(r.at('orc').marks.feature, 'combatChallenge');
  });

  it('a designation rider does not spend the quarry on furniture', () => {
    const r = beside([wardStone({ x: 6, y: 5 })], [quarryShot]);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-quarry', targetIds: ['ward-stone'] });
    assert.equal(r.at('ward-stone').designations.quarryOf, null);
    assert.equal(r.at('ward-stone').conditions.filter(c => c.kind === 'quarry').length, 0);
    const notes = evs(events, 'Note').map(n => n.text).join(' | ');
    assert.match(notes, /is an object: it cannot be made a quarry/, notes);
  });

  it('a host ApplyEffect cannot stamp a condition on one either', () => {
    const r = beside();
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ward-stone', effect: { kind: 'condition', condition: 'prone', duration: 'encounter' } });
    assert.equal(r.at('ward-stone').conditions.length, 0);
  });

  it('a host forced move cannot shove one either (the default is closed)', () => {
    const r = beside();
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ward-stone', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'hero' });
    assert.equal(r.at('ward-stone').pos.x, 6);
    assert.equal(r.at('ward-stone').pos.y, 5);
  });
});

// ── the map mirror ────────────────────────────────────────────────────────

describe('pass69 — the map mirror draws the engine, not a stale record', () => {
  it('the token hit points follow the engine and never climb back', async () => {
    const { useEngineMirrors } = await import('../../../client/src/composables/useEngineMirrors.js');
    const tokens = [{
      id: 'ward-stone', name: 'Ward-stone', x: 6, y: 5, size: 'medium', color: 0, initials: 'W',
      currentHp: 30, maxHp: 30, statusEffects: [], elevation: 0, hidden: false,
    }];
    const pushed: Array<Record<string, unknown>> = [];
    const mirrors = useEngineMirrors({
      campaignId: 'test', uid: () => 'u1',
      tokens: () => tokens,
      pushTokenMove: async () => {},
      pushTokenUpdate: async (_id: string, patch: Record<string, unknown>) => { pushed.push(patch); },
      rebuildTokens: () => {},
      doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
      persistRuntime: () => {},
      recordLog: async () => {},
      ownerOf: () => null,
    } as never);

    const r = beside();
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['ward-stone'] });
    mirrors.mirrorTokens(r.state as never, new Set(['ward-stone']));
    assert.equal(tokens[0].currentHp, 20, 'the token takes the engine number');
    // The pass the report complained about: a second mirror with no new damage used to
    // copy the object record untouched 30 back over the token.
    mirrors.mirrorTokens(r.state as never, new Set());
    mirrors.mirrorTokens(r.state as never, new Set());
    assert.equal(tokens[0].currentHp, 20, 'and it stays there');
    assert.equal(pushed.every(p => (p.currentHp as number) <= 20), true, JSON.stringify(pushed));
  });
});
