/**
 * 0.8.353 (lane T-WALLS2 — T-WALLS's by-hand / not-reached list): walls and zones, second pass.
 *
 * Prod cards (texts from /api/entries/<id>, read 2026-11-06, parsed the table's way — `parseCompendiumMonster`; the
 * fields below are its output):
 *   Azer Fireweaver               3baaf138-8f1c-46b1-b3a1-d9cb1a73a4b9  Ember Wall
 *   Chitine Web Crafter           537e7438-5ccf-47c3-9d74-36ba1cddeeab  Wall of Webs
 *   Frost Giant Ice Shaper        8cf406a4-41df-4175-ac12-11695b52fdeb  Wall of Frost   (range line printed in the Effect)
 *   Shantaira                     b2f1ae3e-0513-42a8-9b78-8fe8209720de  Wall of Fire    ("within 10;" in the Effect)
 *   Dragonborn Fire Adept         f432c749-4049-43d0-8bb9-809da5d72e2c  Fiery Denial    (the wall printed in the Miss line)
 *   Baphomet                      0ef68305-50f2-407a-b1ca-d76256402c9b  Abyssal Maze    (blocks enemies only)
 *   Lord Soth, Death Knight       d11f9f7b-5444-4e0d-a5c2-bd0242c18e1b  Wall of Ice     (solid: blocks movement and sight)
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-walls2-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, has, key, mba, pc, power, runner, type Command } from './harness.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { nextCommand, monsterPlaybook, runBrainTurn, commandSignature, reachableSquares } from '../../src/proving/brain.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { heavyObscuredConcealment } from '../../src/combat/heavyObscured1106.js';
import type { Combatant, Effect, PowerDef, Zone } from '../../src/combat/types.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

const EMBER_WALL = {
  name: 'Ember Wall', actionType: 'standard', usage: 'recharge', rechargeValue: 5, keywords: ['conjuration', 'fire'],
  attackType: 'area', range: 'Area wall 6 within 10',
  effect: "The azer conjures a wall of hot embers and thick smoke that lasts until the end of the azer's next turn. The wall can be up to 6 squares high. The wall is heavily obscured and blocks line of sight. Any creature that ends its turn in the wall takes 20 fire damage.",
} as const;
const WALL_OF_WEBS = {
  name: 'Wall of Webs', actionType: 'standard', usage: 'encounter', keywords: [],
  effect: "The web crafter creates an area wall 6 within 10 squares that lasts until the end of the encounter or until the wall is destroyed. The wall can be up to 3 squares high. The wall is blocking terrain, and it can be attacked. Any creature adjacent to the wall that hits it with a melee attack is immobilized (save ends). The wall has the web crafter's defenses, and each square of the wall has 10 hit points. The wall has vulnerable 5 fire.",
} as const;
const WALL_OF_FROST = {
  name: 'Wall of Frost', actionType: 'standard', usage: 'recharge', rechargeValue: 6, keywords: ['cold', 'conjuration'], attackType: 'area',
  effect: "Wall 8 within 10; the giant conjures a wall of swirling snow that lasts until the end of the giant's next turn. The wall can be up to 6 squares high, and it is lightly obscured and difficult terrain. A creature that starts its turn adjacent to the wall takes 5 cold damage, and a creature that enters the wall or starts its turn there takes 15 cold damage. A creature can take this damage only once per turn.",
} as const;
const SHANTAIRA_WALL = {
  name: 'Wall of Fire', actionType: 'standard', usage: 'encounter', keywords: ['conjuration', 'fire'], attackType: 'area', range: 'Area wall 8', targets: '4 high', sustainAction: 'minor',
  effect: "within 10; a wall of fire appears, blocking line of sight and rendering its space heavily obscured. It lasts until the end of Shantaira next turn. Any creature that starts its turn adjacent to the wall takes 1d6 + 5 fire damage. Entering the wall's space costs 3 extra squares of movement. If a creature moves into the wall's space or starts its turn there, that creature takes 3d6 + 5 fire damage.",
} as const;
const FIERY_DENIAL = {
  name: 'Fiery Denial', actionType: 'standard', usage: 'recharge', rechargeValue: 5, keywords: ['conjuration', 'fire'], attackType: 'area', range: 'Area wall 5 within 10',
  attackBonus: 18, defense: 'Reflex', hitDamage: '2d6+7 fire damage', sustainAction: 'minor',
  missEffect: "Half damage. This power creates a wall of contiguous squares filled with arcane fire. The wall can be up to 4 squares high and lasts until the end of the fire adept's next turn (sustain minor). Any creature that starts its turn adjacent to the wall takes 5 fire damage. If a creature moves into the wall's space or starts its turn there, it takes 10 fire damage. Entering a square occupied by the wal",
} as const;
const ABYSSAL_MAZE = {
  name: 'Abyssal Maze', actionType: 'minor', usage: 'at-will', keywords: ['illusion'], attackType: 'area', range: 'Area wall 4 within 10 squares',
  effect: 'the illusory wall occupies 4 contiguous squares and lasts until the end of the encounter. The wall cannot be destroyed or climbed. If Baphomet creates more than one wall, no part of the walls can be adjacent. The wall blocks movement and line of sight for enemies. Baphomet and his allies can move, see, and attack through the wall without penalty. If Baphomet or an ally moves into space within the wall that is adjacent to an enemy, that enemy can ignore the effects of that wall.',
} as const;
const SOTH_WALL_OF_ICE = {
  name: 'Wall of Ice', actionType: 'standard', usage: 'recharge', rechargeValue: 5, keywords: ['cold', 'conjuration'], attackType: 'area', range: 'Area wall 8 within 20 squares',
  effect: "Soth creates a wall of solid ice up to 4 squares high in unoccupied squares on the ground. The wall lasts until the end of the encounter or until it is destroyed. Any creature that starts its turn adjacent to the wall takes 15 cold damage. The wall blocks line of sight and line of effect, and it can be attacked. The wall has Soth's defenses, ignoring any temporary bonuses or penalties, and each square of the wall has 20 hit points. The wall is immune to cold and has vulnerable 15 fire.",
} as const;

function monsterWith(name: string, level: number, card: Partial<MonsterPower> & { name: string }, role = 'controller'): Monster {
  return {
    id: 'test', name, level, role, groupRole: 'standard',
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

const AZER = monsterWith('Azer Fireweaver', 18, EMBER_WALL as never);
const WEBS = monsterWith('Chitine Web Crafter', 6, WALL_OF_WEBS as never);
const cardOf = (m: Monster, name: string): PowerDef => compileMonster(m).powers.find(p => p.name === name)!;
const laidOf = (d: PowerDef): Effect[] => [...(d.before ?? []), ...d.effect].filter(e => e.kind === 'zone' || e.kind === 'conjure');
const column = (n: number, x = 7, y0 = 2) => Array.from({ length: n }, (_, i) => cell(x, y0 + i));

// ── 1. A counted target line on a card that lays an area ────────────────────
describe('T-WALLS2 1 — a counted area card on squares where nobody stands', () => {
  // The family the sweep found: "One creature in burst" area cards whose Effect makes a zone (Spirit Storm, Spirits of Mist,
  // Cyclone Scourge … 10 PC cards; no monster wall prints a counted line).
  const storm = power({
    id: 'pw-storm', name: 'Spirit Storm', keywords: ['primal', 'zone'], action: 'standard', usage: { kind: 'daily' },
    area: { kind: 'areaBurst', size: 2, within: 10 }, targets: { count: 'one', filter: 'creature', text: 'One creature in burst' },
    attack: { vs: 'will', bonus: 8, kind: 'area' },
    hit: [{ kind: 'damage', damage: { dice: '2d8', type: [] } }],
    effect: [{ kind: 'zone', shape: { kind: 'areaBurst', size: 2, within: 10 }, effects: { difficult: true }, duration: 'encounter', label: 'Spirit Storm' }],
  });
  const table = () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, powers: [storm] }),
      pc('orc', { side: 'enemy', pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 50 } as never),
    ] }));
    r.start();
    return r;
  };

  it('placed where nobody stands: legal with no target, and the zone is laid', () => {
    const r = table();
    const out = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-storm', origin: cell(6, 2), cells: [cell(6, 2)] } as Command);
    assert.equal(evs(out, 'ZoneCreated').length, 1);
    assert.equal(evs(out, 'DamageApplied').length, 0);
  });

  it('placed on a creature with no pick: still "choose a target" (the pick comes from the creatures in the area)', () => {
    const r = table();
    const res = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-storm', origin: cell(11, 5), cells: [cell(11, 5)] } as Command);
    assert.equal(res.legal, false);
    assert.match(res.reasons.join(' | '), /choose a target/);
    const picked = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-storm', origin: cell(11, 5), cells: [cell(11, 5)], targetIds: ['orc'] } as Command);
    assert.equal(picked.legal, true, picked.reasons.join('; '));
  });
});

// ── 3. The monster brain lays walls ─────────────────────────────────────────
describe('T-WALLS2 3 — the monster brain lays its wall cards', () => {
  /** A hall 20 x 11 split by a rock column at x = 10 with a 3-square gap (rows 4..6). */
  const hall = () => arena(20, 11, { blocked: [...[1, 2, 3, 7, 8, 9].map(y => key(10, y))] });
  const heroes = (n = 3) => Array.from({ length: n }, (_, i) => pc(`hero${i}`, { pos: { x: 3, y: 4 + i, elev: 0 }, initiativeBonus: 5 - i, controller: 'brain', maxHp: 60, powers: [mba(8, '1d8+4', { id: `mba${i}` })] }));

  it('the web crafter seals the gap with Wall of Webs (deterministic: the same squares from two seeds)', () => {
    const build = () => {
      const r = runner(encounter({ battlefield: hall(), combatants: [
        { ...monsterSetupFrom(WEBS, { id: 'webs', pos: { x: 15, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 20 } as never,
        ...heroes(),
      ] }));
      r.start();
      return r;
    };
    const a = nextCommand(build().state, 'webs', mulberry32(3), { playbook: monsterPlaybook('controller') });
    const b = nextCommand(build().state, 'webs', mulberry32(99), { playbook: monsterPlaybook('controller') });
    assert.ok(a && a.command.type === 'UsePower', JSON.stringify(a));
    assert.match(a!.rationale, /Wall of Webs.*seals the way/);
    assert.equal(commandSignature(a!.command), commandSignature(b!.command));
    // Laid, it seals: no hero can walk past the column any more.
    const r = build();
    r.do(a!.command);
    for (const id of ['hero0', 'hero1', 'hero2']) {
      const reach = reachableSquares(r.state, buildTerrain(r.state.battlefield, r.state.zones), r.at(id), 40);
      assert.ok(![...reach.values()].some(e => e.cell.x >= 12), `${id} still gets through`);
    }
  });

  it('the azer drops Ember Wall on the heroes standing in a line (catches all three)', () => {
    const r = runner(encounter({ battlefield: arena(20, 12), combatants: [
      { ...monsterSetupFrom(AZER, { id: 'azer', pos: { x: 12, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 20 } as never,
      ...heroes(),
    ] }));
    r.start();
    const step = nextCommand(r.state, 'azer', mulberry32(5), { playbook: monsterPlaybook('artillery') });
    assert.ok(step && step.command.type === 'UsePower', JSON.stringify(step));
    const cells = new Set((step!.command as { cells: Array<{ x: number; y: number }> }).cells.map(c => `${c.x},${c.y}`));
    for (const id of ['hero0', 'hero1', 'hero2']) assert.ok(cells.has(`${r.at(id).pos.x},${r.at(id).pos.y}`), `${id} is in the wall`);
    assert.match(step!.rationale, /Ember Wall — catches/);
  });

  it('sim: two rounds of the brain on both sides — the gap is sealed on round 1, no command is refused, the log repeats per seed', () => {
    const fight = (seed: number) => {
      const r = runner(encounter({ battlefield: hall(), combatants: [
        { ...monsterSetupFrom(WEBS, { id: 'webs', pos: { x: 15, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 20, controller: 'brain' } as never,
        ...heroes(),
      ], seed } as never), seed);
      r.start();
      const log: string[] = [];
      let rejected = 0;
      let guard = 0;
      while (r.state.phase === 'combat' && r.state.round <= 2 && guard++ < 60) {
        const id = r.turn();
        if (!id) break;
        const res = runBrainTurn(r.state, id, r.rng, mulberry32(seed * 31 + r.state.round), (c: Combatant) => c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role));
        r.state = res.state;
        r.log.push(...res.events);
        rejected += res.rejected;
        for (const c of res.commands) log.push(`${r.state.round}:${id}:${commandSignature(c.command)}:${c.legal ? 'ok' : 'REJ'}`);
        if (r.turn() === id && r.state.phase === 'combat') r.endTurn();
      }
      return { log, rejected, state: r.state, events: r.log };
    };
    const a = fight(17);
    assert.equal(a.rejected, 0, a.log.join('\n'));
    const conj = evs(a.events, 'Conjured');
    assert.equal(conj.length, 1);
    assert.match(a.log[0], /^1:webs:UsePower/);
    // Nobody walked through the web (every hero is still west of the column, or broke a square of it first).
    for (const id of ['hero0', 'hero1', 'hero2']) {
      const h = a.state.combatants[id];
      const gap = evs(a.events, 'ConjurationDamaged').some(d => d.squareDestroyed);
      assert.ok(h.pos.x < 12 || gap, `${id} at ${h.pos.x},${h.pos.y}`);
    }
    assert.deepEqual(fight(17).log, a.log);
  });
});

// ── 4. Per-square hit points, vulnerability, the web's immobilize, height, heavily obscured ──
describe('T-WALLS2 4 — what a wall does once it stands', () => {
  const fireBolt = power({
    id: 'pw-fire', name: 'Fire Bolt', keywords: ['fire', 'implement'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ref', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 3, type: ['fire'] } }],
  });
  const table = (heroAt = { x: 8, y: 5 }, extra: Record<string, unknown> = {}) => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      { ...monsterSetupFrom(WEBS, { id: 'webs', pos: { x: 2, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 20 } as never,
      pc('hero', { pos: { ...heroAt, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [mba(30, '1d8+4', { id: 'pw-mba' }), fireBolt], ...extra }),
    ] }));
    r.start();
    const webId = r.at('webs').powers.find(p => p.def.name === 'Wall of Webs')!.def.id;
    const out = r.do({ type: 'UsePower', actorId: 'webs', powerId: webId, origin: cell(7, 2), cells: column(6) } as Command);
    r.untilTurn('hero');
    return { r, cj: evs(out, 'Conjured')[0] };
  };

  it('each square has its own 10: a blow on one square opens a gap the hero can walk through; the rest stands', () => {
    const { r, cj } = table();
    r.d20(20);
    const hit = r.do({ type: 'AttackConjuration', actorId: 'hero', powerId: 'pw-mba', conjurationId: cj.conjurationId, cell: cell(7, 5) } as Command);
    const d = evs(hit, 'ConjurationDamaged')[0];
    assert.equal(d.cell, '7,5');
    assert.equal(d.squareDestroyed, true);
    assert.equal(d.destroyed, false);
    const wall = r.state.conjurations.find(c => c.id === cj.conjurationId)!;
    assert.equal(wall.cells.length, 5);
    assert.ok(!wall.cells.includes('7,5'));
    // The web's melee-hit immobilize: the hero is stuck where he stands this turn.
    assert.ok(has(r.at('hero'), 'immobilized'), 'a melee hit on the web immobilizes the attacker (save ends)');
  });

  it('a square named off the wall is refused; a ranged fire hit adds the vulnerability and does not immobilize', () => {
    const { r, cj } = table({ x: 11, y: 5 });
    const bad = r.check({ type: 'AttackConjuration', actorId: 'hero', powerId: 'pw-fire', conjurationId: cj.conjurationId, cell: cell(8, 5) } as Command);
    assert.equal(bad.legal, false);
    assert.match(bad.reasons.join(' | '), /not a square of Wall of Webs/);
    r.d20(15);
    const hit = r.do({ type: 'AttackConjuration', actorId: 'hero', powerId: 'pw-fire', conjurationId: cj.conjurationId, cell: cell(7, 4) } as Command);
    const d = evs(hit, 'ConjurationDamaged')[0];
    assert.equal(d.amount, 8, '3 fire + vulnerable 5 fire');
    assert.equal(d.hpAfter, 2);
    assert.equal(d.squareDestroyed, false);
    assert.ok(!has(r.at('hero'), 'immobilized'), 'a ranged hit leaves the hero free');
  });

  it('a flier above the web\'s 3 squares passes over it; one at height 2 is stopped', () => {
    const { r } = table({ x: 9, y: 5 }, { speeds: { fly: 8 } });
    const aloft = (h: number) => { const c = r.state.combatants.hero as Combatant & { moveMode?: string }; c.altitude = h; c.moveMode = 'fly'; };
    aloft(3);
    const over = r.check({ type: 'Move', actorId: 'hero', path: [cell(8, 5), cell(7, 5), cell(6, 5)], mode: 'fly', altitude: 3 } as Command);
    assert.equal(over.legal, true, over.reasons.join('; '));
    aloft(2);
    const under = r.check({ type: 'Move', actorId: 'hero', path: [cell(8, 5), cell(7, 5), cell(6, 5)], mode: 'fly', altitude: 2 } as Command);
    assert.equal(under.legal, false);
    assert.match(under.reasons.join(' | '), /Wall of Webs/);
  });

  it('Ember Wall is 6 squares high: a flier at height 6 ending its turn over it takes nothing, one at 5 takes 20', () => {
    const run = (altitude: number) => {
      const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
        { ...monsterSetupFrom(AZER, { id: 'azer', pos: { x: 2, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 20 } as never,
        pc('ally', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, speeds: { fly: 8 } }),
      ] }));
      r.start();
      const ally = r.state.combatants.ally as Combatant & { moveMode?: string };
      ally.altitude = altitude;
      ally.moveMode = 'fly';
      const id = r.at('azer').powers.find(p => p.def.name === 'Ember Wall')!.def.id;
      const out = r.do({ type: 'UsePower', actorId: 'azer', powerId: id, origin: cell(7, 2), cells: column(6) } as Command);
      assert.deepEqual(r.state.zones[0].band, { low: 0, high: 5 });
      assert.equal(evs(out, 'ZoneCreated').length, 1);
      r.untilTurn('ally');
      const hp0 = r.at('ally').hp;
      r.endTurn();
      return hp0 - r.at('ally').hp;
    };
    assert.equal(run(6), 0);
    assert.equal(run(5), 20);
  });

  it('heavily obscured: total concealment from a viewer two squares off, partial from an adjacent one; darkvision does not see through smoke', () => {
    const zone = { cells: ['8,5'], effects: { heavyObscured: true as const }, ownerId: 'azer' } as Pick<Zone, 'cells' | 'effects' | 'ownerId'>;
    const subject = { pos: { x: 8, y: 5 }, sizeCells: 1 };
    assert.equal(heavyObscuredConcealment([zone], { id: 'h', pos: { x: 3, y: 5 }, sizeCells: 1 }, subject), 'total');
    assert.equal(heavyObscuredConcealment([zone], { id: 'h', pos: { x: 7, y: 5 }, sizeCells: 1 }, subject), 'partial');
    assert.equal(heavyObscuredConcealment([zone], { id: 'h', pos: { x: 3, y: 5 }, sizeCells: 1 }, { pos: { x: 9, y: 5 }, sizeCells: 1 }), 'none');
    // In the attack roll: the hero's ranged attack on an orc standing in smoke takes −5; adjacent, a melee swing takes −2.
    const shot = power({ id: 'pw-shot', name: 'Shot', keywords: ['weapon'], area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }] });
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, powers: [mba(8, '1d8', { id: 'pw-mba' }), shot], passives: { vision: 'darkvision' } as never }),
      pc('orc', { side: 'enemy', pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 50 } as never),
    ] }));
    r.start();
    r.state.zones.push({ id: 'zn-smoke', label: 'Smoke', ownerId: 'orc', cells: ['8,5'], effects: { heavyObscured: true }, duration: { kind: 'encounter' } as never, enteredThisTurn: [], createdRound: 1 } as Zone);
    const far = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] } as Command);
    assert.equal(far.preview?.perTarget?.[0]?.concealment, 'total');
    r.state.combatants.hero.pos = { x: 7, y: 5, elev: 0 };
    const near = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] } as Command);
    assert.equal(near.preview?.perTarget?.[0]?.concealment, 'partial');
  });
});

// ── 5. The corpus's other wall cards ─────────────────────────────────────────
describe('T-WALLS2 5 — monster wall cards the 0.8.351 reader missed', () => {
  it('Frost Giant Ice Shaper: the range line printed in the Effect is the area; the beside-the-wall damage is a note, the in-wall 15 rides the zone', () => {
    const d = cardOf(monsterWith('Frost Giant Ice Shaper', 19, WALL_OF_FROST as never), 'Wall of Frost');
    assert.deepEqual(d.area, { kind: 'wall', length: 8, within: 10 });
    const [z] = laidOf(d);
    assert.ok(z && z.kind === 'zone');
    assert.equal(z.duration, 'eont');
    assert.equal(z.effects.height, 6);
    assert.equal(z.effects.difficult, true);
    assert.equal(z.effects.concealment, true);
    assert.deepEqual(z.effects.onStartTurn, [{ kind: 'damage', damage: { dice: '15', type: ['cold'], auto: true } }]);
    assert.match((d.notAutomated ?? []).join(' | '), /adjacent to the wall takes 5 cold damage — the squares beside the wall are by hand/);
  });

  it('Shantaira: "within 10;" in the Effect; "a wall of fire appears" makes it; heavily obscured, blocks sight, +3 squares to enter', () => {
    const d = cardOf(monsterWith('Shantaira', 12, SHANTAIRA_WALL as never), 'Wall of Fire');
    assert.deepEqual(d.area, { kind: 'wall', length: 8, within: 10 });
    const [z] = laidOf(d);
    assert.ok(z && z.kind === 'zone');
    assert.equal(z.duration, 'sustainMinor');
    assert.equal(z.effects.heavyObscured, true);
    assert.equal(z.effects.blocksSight, true);
    assert.equal(z.effects.extraCost, 3);
    assert.deepEqual(z.effects.onEnter, [{ kind: 'damage', damage: { dice: '3d6+5', type: ['fire'], auto: true } }]);
    assert.deepEqual(z.effects.onStartTurn, [{ kind: 'damage', damage: { dice: '3d6+5', type: ['fire'], auto: true } }]);
  });

  it('Fiery Denial: the wall printed after "Miss: Half damage." is the Effect (a wall stands hit or miss)', () => {
    const d = cardOf(monsterWith('Dragonborn Fire Adept', 15, FIERY_DENIAL as never), 'Fiery Denial');
    const [z] = laidOf(d);
    assert.ok(z && z.kind === 'zone');
    assert.ok(d.effect.includes(z), 'on the Effect, not the Miss');
    assert.equal(z.effects.height, 4);
    assert.deepEqual(z.effects.onEnter, [{ kind: 'damage', damage: { dice: '10', type: ['fire'], auto: true } }]);
    assert.ok(d.hit.some(e => e.kind === 'damage' && e.damage.halfOnMiss), 'the half damage on a miss is kept');
  });

  it('Baphomet\'s Abyssal Maze blocks only his enemies and cannot be attacked', () => {
    const d = cardOf(monsterWith('Baphomet', 28, ABYSSAL_MAZE as never), 'Abyssal Maze');
    const [cj] = laidOf(d);
    assert.ok(cj && cj.kind === 'conjure');
    assert.equal(cj.blocks, 'enemies');
    assert.equal(cj.attackable, undefined);
    assert.equal(cj.duration, 'encounter');
  });

  it('Lord Soth\'s Wall of Ice: a solid wall — blocking, attackable square by square, vulnerable 15 fire, and a sight-blocking zone on the same squares', () => {
    const d = cardOf(monsterWith('Lord Soth, Death Knight', 18, SOTH_WALL_OF_ICE as never), 'Wall of Ice');
    const laid = laidOf(d);
    const cj = laid.find(e => e.kind === 'conjure');
    const z = laid.find(e => e.kind === 'zone');
    assert.ok(cj && cj.kind === 'conjure' && z && z.kind === 'zone');
    assert.equal(cj.blocks, 'all');
    assert.equal(cj.height, 4);
    assert.deepEqual(cj.attackable, { defenses: 'owner', hp: 20, perSquare: true, vulnerable: [{ type: 'fire', amount: 15 }] });
    assert.deepEqual(z.effects, { blocksSight: true, wallSight: true, height: 4 });
    assert.equal(z.duration, 'encounter', 'it stands and ends with the wall');
    assert.equal(cj.duration, 'encounter');
    const notes = (d.notAutomated ?? []).join(' | ');
    assert.match(notes, /immune to cold — by hand/);
    assert.match(notes, /adjacent to the wall takes 15 cold damage/);
  });

  it('a square of the solid wall destroyed takes the sight-blocking zone off that square too', () => {
    const soth = monsterWith('Lord Soth, Death Knight', 18, SOTH_WALL_OF_ICE as never);
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      { ...monsterSetupFrom(soth, { id: 'soth', pos: { x: 2, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 20 } as never,
      pc('hero', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [mba(40, '30', { id: 'pw-mba' })] }),
    ] }));
    r.start();
    const id = r.at('soth').powers.find(p => p.def.name === 'Wall of Ice')!.def.id;
    const out = r.do({ type: 'UsePower', actorId: 'soth', powerId: id, origin: cell(7, 2), cells: column(6) } as Command);
    const cj = evs(out, 'Conjured')[0];
    r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'AttackConjuration', actorId: 'hero', powerId: 'pw-mba', conjurationId: cj.conjurationId, cell: cell(7, 5) } as Command);
    const zone = r.state.zones.find(z => z.label === 'Wall of Ice')!;
    assert.ok(zone, 'the sight zone stands');
    assert.ok(!zone.cells.includes('7,5'), 'and has the gap too');
  });
});
