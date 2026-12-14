/**
 * 0.8.351 (lane T-WALLS — owed by U-VERIFY-VTT item 12): a monster's wall card lays a wall.
 *
 * The four prod cards U-VERIFY-VTT drove (texts verbatim from /api/entries/<id>, parsed the table's way —
 * `parseCompendiumMonster`, the fields below are its output):
 *   Harken's Heart Druid  5d7e32c3-6d57-4ddc-a831-a6d794ed43d0  Wall of Thorns (Zone keyword — already a zone)
 *   Azer Fireweaver       3baaf138-8f1c-46b1-b3a1-d9cb1a73a4b9  Ember Wall     (was: 20 fire at once, no wall)
 *   Vandariel             d0ab20b6-cdb1-4793-9f80-2e929db8b413  Blade Barrier  (was: nothing at all)
 *   Chitine Web Crafter   537e7438-5ccf-47c3-9d74-36ba1cddeeab  Wall of Webs   (was: a personal power, no wall)
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-walls-1105.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, pc, power, runner } from './harness.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { Effect, PowerDef } from '../../src/combat/types.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

const WALL_OF_THORNS = {
  name: 'Wall of Thorns', actionType: 'standard', usage: 'recharge', rechargeCondition: 'when first bloodied', keywords: ['zone'],
  attackType: 'area', range: 'Area burst wall 8 within 10', targets: 'creatures in the wall', requirement: 'The druid must be in humanoid form.',
  attackBonus: 10, defense: 'Reflex', attackText: 'Area burst wall 8 within 10 (creatures in the wall); +10 vs. Reflex',
  hitDamage: '1d10 + 5 damage', hitEffect: 'ongoing 5 damage (save ends).',
  effect: 'The wall creates a zone up to 4 squares high that lasts until the end of the encounter. The zone is difficult terrain for creatures without forest walk. Any creature without forest walk that enters the zone or ends its turn there takes 5 damage.',
} as const;
const EMBER_WALL = {
  name: 'Ember Wall', actionType: 'standard', usage: 'recharge', rechargeValue: 5, keywords: ['conjuration', 'fire'],
  attackType: 'area', range: 'Area wall 6 within 10',
  effect: "The azer conjures a wall of hot embers and thick smoke that lasts until the end of the azer's next turn. The wall can be up to 6 squares high. The wall is heavily obscured and blocks line of sight. Any creature that ends its turn in the wall takes 20 fire damage.",
} as const;
const BLADE_BARRIER = {
  name: 'Blade Barrier', actionType: 'standard', usage: 'daily', keywords: ['conjuration', 'implement'],
  attackType: 'area', range: 'Area wall 5 within 10', sustainAction: 'minor',
  effect: "Vandariel conjures a wall of spinning blades that lasts until the end of her next turn. The wall can be 5 squares long and 2 squares high. The squares it occupies are difficult terrain. If a creature enters the barrier's space or starts its turn there, it takes 3d6 + 5 damage and ongoing 5 damage (save ends, with a -2 penalty to the saving throw).",
} as const;
const WALL_OF_WEBS = {
  name: 'Wall of Webs', actionType: 'standard', usage: 'encounter', keywords: [],
  effect: "The web crafter creates an area wall 6 within 10 squares that lasts until the end of the encounter or until the wall is destroyed. The wall can be up to 3 squares high. The wall is blocking terrain, and it can be attacked. Any creature adjacent to the wall that hits it with a melee attack is immobilized (save ends). The wall has the web crafter's defenses, and each square of the wall has 10 hit points. The wall has vulnerable 5 fire.",
} as const;

function monsterWith(name: string, level: number, card: Partial<MonsterPower> & { name: string }): Monster {
  return {
    id: 'test', name, level, role: 'controller', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 300, bloodiedValue: 150, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [{ id: 'p1', sortOrder: 0, ...card } as MonsterPower],
    traits: [],
  } as Monster;
}

const DRUID = monsterWith("Harken's Heart Druid", 7, WALL_OF_THORNS as never);
const AZER = monsterWith('Azer Fireweaver', 18, EMBER_WALL as never);
const VANDARIEL = monsterWith('Vandariel, the Voice of Pain', 10, BLADE_BARRIER as never);
const WEBS = monsterWith('Chitine Web Crafter', 6, WALL_OF_WEBS as never);

const cardOf = (m: Monster, name: string): PowerDef => compileMonster(m).powers.find(p => p.name === name)!;
const effectsOf = (d: PowerDef): Effect[] => [...(d.before ?? []), ...d.effect];
/** A wall of six squares down column 7 from row 2 (rows 2..2+n-1). */
const column = (n: number, x = 7) => Array.from({ length: n }, (_, i) => cell(x, 2 + i));

describe('T-WALLS — the monster compiler reads a wall card as a wall', () => {
  it('Wall of Thorns (Zone keyword) keeps the zone it already had', () => {
    const d = cardOf(DRUID, 'Wall of Thorns');
    assert.deepEqual(d.area, { kind: 'wall', length: 8, within: 10 });
    const z = effectsOf(d).find(e => e.kind === 'zone');
    assert.ok(z && z.kind === 'zone');
    // 0.8.353 (T-WALLS2): "a zone up to 4 squares high" is the zone's height.
    assert.deepEqual(z.effects, { height: 4, difficult: true, onEnter: [{ kind: 'damage', damage: { dice: '5', type: [], auto: true } }], onEndTurn: [{ kind: 'damage', damage: { dice: '5', type: [], auto: true } }], filter: 'creature' });
    assert.equal(z.duration, 'encounter');
  });

  it('Ember Wall: a zone on the wall\'s squares — blocks sight, heavily obscured, 20 fire at the end of a turn there, until the end of the azer\'s next turn; nothing lands at once', () => {
    const d = cardOf(AZER, 'Ember Wall');
    assert.deepEqual(d.area, { kind: 'wall', length: 6, within: 10 });
    assert.deepEqual(d.effect, [{
      kind: 'zone', shape: { kind: 'wall', length: 6, within: 10 },
      // 0.8.353 (T-WALLS2): "heavily obscured" is its own tier (heavyObscured1106.ts), and the wall is 6 squares high.
      effects: { blocksSight: true, heavyObscured: true, onEndTurn: [{ kind: 'damage', damage: { dice: '20', type: ['fire'], auto: true } }], filter: 'creature', height: 6 },
      duration: 'eont', label: 'Ember Wall',
    }]);
    assert.deepEqual(d.notAutomated ?? [], []);
  });

  it('Blade Barrier: difficult terrain; entering or starting a turn there deals 3d6 + 5 and ongoing 5 (save ends, -2 to the save); sustained by a minor action', () => {
    const d = cardOf(VANDARIEL, 'Blade Barrier');
    const tick = [{ kind: 'damage', damage: { dice: '3d6+5', type: [], auto: true } }, { kind: 'ongoing', amount: 5, type: 'untyped', duration: { kind: 'saveEnds', saveBonus: -2 } }];
    assert.deepEqual(d.effect, [{
      kind: 'zone', shape: { kind: 'wall', length: 5, within: 10 },
      effects: { difficult: true, onEnter: tick, onStartTurn: tick, filter: 'creature', height: 2 },
      duration: 'sustainMinor', label: 'Blade Barrier',
    }]);
    assert.deepEqual(d.notAutomated ?? [], []);
  });

  it('Wall of Webs: the Effect\'s own "area wall 6 within 10" is the card\'s area; blocking terrain that can be attacked is a blocking, attackable conjuration; what it cannot do stays a note', () => {
    const d = cardOf(WEBS, 'Wall of Webs');
    assert.deepEqual(d.area, { kind: 'wall', length: 6, within: 10 });
    assert.deepEqual(d.effect, [{
      kind: 'conjure', label: 'Wall of Webs', shape: { kind: 'wall', length: 6, within: 10 }, duration: 'encounter', blocks: 'all',
      // 0.8.353 (T-WALLS2): the three notes are read — each square's 10 hit points, the immobilize on a melee hit,
      // vulnerable 5 fire — and the wall is 3 squares high.
      attackable: { defenses: 'owner', onMeleeHit: [{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' }], hp: 10, perSquare: true, vulnerable: [{ type: 'fire', amount: 5 }] },
      height: 3,
    }]);
    assert.deepEqual(d.notAutomated ?? [], []);
  });

  it('a card that only mentions a wall in passing is not read as one (a melee card stays a melee card)', () => {
    const m = monsterWith('Ogre', 8, { name: 'Smash', actionType: 'standard', usage: 'at-will', keywords: [], attackType: 'melee', range: 'Melee 2', targets: 'One creature', attackBonus: 13, defense: 'AC', hitDamage: '2d8 + 6 damage', effect: 'The ogre pushes the target against the wall.' } as never);
    assert.ok(!effectsOf(cardOf(m, 'Smash')).some(e => e.kind === 'zone' || e.kind === 'conjure'));
  });
});

describe('T-WALLS — the walls at the table (squares placed with nobody in them)', () => {
  const shot = power({
    id: 'pw-shot', name: 'Shot', keywords: ['weapon'],
    area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
  });
  const table = (m: Monster, heroAt = { x: 12, y: 5 }, allyAt = { x: 8, y: 5 }) => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      { ...monsterSetupFrom(m, { id: 'mon', pos: { x: 2, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 20 } as never,
      pc('hero', { pos: { ...heroAt, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [mba(30, '1d8+4', { id: 'pw-mba' }), shot] }),
      pc('ally', { pos: { ...allyAt, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  };
  const idOf = (r: ReturnType<typeof table>, name: string): string => r.at('mon').powers.find(p => p.def.name === name)!.def.id;

  it('Wall of Thorns as an ATTACK on empty squares is legal and lays its zone (the 0-target confirm the seat now sends)', () => {
    const r = table(DRUID);
    const cells = Array.from({ length: 8 }, (_, i) => cell(6, 1 + i)).filter(c => !(c.x === 8 && c.y === 5));
    const out = r.do({ type: 'Attack', actorId: 'mon', powerId: idOf(r, 'Wall of Thorns'), origin: cells[0], cells, targetIds: [] } as never);
    const made = evs(out, 'ZoneCreated');
    assert.equal(made.length, 1);
    assert.equal(made[0].cells.length, 8);
  });

  it('Ember Wall on empty squares: the zone stands, the hero cannot see through it, and the ally who ends its turn in it takes 20 fire', () => {
    const r = table(AZER);
    const cells = column(6);
    const out = r.do({ type: 'UsePower', actorId: 'mon', powerId: idOf(r, 'Ember Wall'), origin: cells[0], cells } as never);
    const made = evs(out, 'ZoneCreated');
    assert.equal(made.length, 1);
    assert.deepEqual([...made[0].cells].sort(), cells.map(c => `${c.x},${c.y}`).sort());
    assert.equal(evs(out, 'DamageApplied').length, 0, 'nothing lands at once');
    r.untilTurn('hero');
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['mon'] });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /sight|see/i);
    r.untilTurn('ally');
    const hp0 = r.at('ally').hp;
    r.do({ type: 'Move', actorId: 'ally', path: [cell(7, 5)], mode: 'walk' });
    r.endTurn();
    assert.equal(hp0 - r.at('ally').hp, 20);
  });

  it('Blade Barrier: entering the wall deals its damage and an ongoing 5 with the -2 save penalty; it is difficult terrain', () => {
    const r = table(VANDARIEL);
    const cells = column(5);
    const out = r.do({ type: 'UsePower', actorId: 'mon', powerId: idOf(r, 'Blade Barrier'), origin: cells[0], cells } as never);
    assert.equal(evs(out, 'ZoneCreated')[0]?.cells.length, 5);
    r.untilTurn('ally');
    const hp0 = r.at('ally').hp;
    r.do({ type: 'Move', actorId: 'ally', path: [cell(7, 5)], mode: 'walk' });
    assert.ok(hp0 - r.at('ally').hp >= 8, 'the 3d6 + 5 lands on entry');
    const og = r.at('ally').conditions.find(c => c.kind === 'ongoing');
    assert.ok(og, 'ongoing damage');
    assert.equal(og.duration.kind, 'saveEnds');
    assert.equal((og.duration as { saveBonus?: number }).saveBonus, -2);
  });

  it('Wall of Webs: a blocking wall — the hero cannot walk through it, and attacking it ends it', () => {
    const r = table(WEBS, { x: 8, y: 5 }, { x: 12, y: 8 });
    const cells = column(6);
    const out = r.do({ type: 'UsePower', actorId: 'mon', powerId: idOf(r, 'Wall of Webs'), origin: cells[0], cells } as never);
    const cj = evs(out, 'Conjured');
    assert.equal(cj.length, 1);
    assert.equal(cj[0].cells.length, 6);
    r.untilTurn('hero');
    const walk = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(7, 5), cell(6, 5)], mode: 'walk' });
    assert.equal(walk.legality.legal, false, 'the web blocks the walk');
    assert.match(walk.legality.reasons.join(' | '), /Wall of Webs/);
    r.d20(20);
    const hit = r.do({ type: 'AttackConjuration', actorId: 'hero', powerId: 'pw-mba', conjurationId: cj[0].conjurationId });
    // 0.8.353 (T-WALLS2): each square has its own 10 — the crit takes the square nearest the hero, and the wall stands with
    // a gap.
    const dmg = evs(hit, 'ConjurationDamaged')[0];
    assert.equal(dmg?.squareDestroyed, true, 'a crit of 12 takes that square\'s 10 hit points');
    assert.equal(dmg?.destroyed, false, 'the rest of the wall stands');
  });
});
