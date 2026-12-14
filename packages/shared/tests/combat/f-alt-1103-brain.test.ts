/**
 * 0.8.348 (F-ALT) — fliers use their height (proving/brainAltitude.ts), and the flying lines the grammar reads.
 *
 *  - A flier that fights from range climbs out of the walkers' reach once its standard is spent (`riseOutOfReach`).
 *  - A flier up in the air with only a melee attack in hand dives at an enemy and comes down into reach on the way
 *    (`diveIntoReach`, a `Move` with `altitude`), then swings.
 *  - "against flying creatures", "while you are flying", "the target is flying" → `target.flying` / `self.flying`;
 *    a stat block's "fly 6 (clumsy, altitude limit 2)" → the limit and the clumsy −4 while flying.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/f-alt-1103-brain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, key, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { scopePredicate } from '../../src/combat/effectText.js';
import { evalPredicate } from '../../src/combat/modifiers.js';
import { compileMonster } from '../../src/combat/compileMonster.js';
import type { Command, EvalContext, RoomDef } from '../../src/combat/types.js';
import type { Monster } from '../../src/monsterTypes.js';

function room(ceiling: number) {
  const bf = arena(16, 16);
  const cells: string[] = [];
  for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) cells.push(key(x, y));
  bf.rooms = [{ id: 'room-1', cells, status: 'alerted', members: [], ceiling } as RoomDef];
  return bf;
}

const bolt = monsterAttack('Shock Bolt', 12, 'ref', '2d6', { id: 'bolt', area: { kind: 'ranged', range: 10 } });
const claw = monsterAttack('Claw', 12, 'ac', '1d8+4', { id: 'claw', basic: 'melee' });

function artillery(opts: { ceiling?: number; heroReach?: number; heroFly?: number } = {}): Runner {
  const r = runner(encounter({ battlefield: opts.ceiling != null ? room(opts.ceiling) : arena(16, 16), combatants: [
    monster('harpy', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, role: 'artillery', powers: [claw, bolt], speeds: { fly: 6 } }),
    pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, reach: opts.heroReach ?? 1, ...(opts.heroFly ? { speeds: { fly: opts.heroFly } } : {}) }),
  ] }));
  r.start();
  return r;
}

describe('F-ALT brain — an artillery flier rises out of the walkers\' reach after it attacks', () => {
  it('standard spent, a reach-1 fighter beside it: it climbs to 2 (one square past the reach)', () => {
    const r = artillery({ ceiling: 4 });
    r.state.combatants.harpy.actions.standard = 0;
    const step = nextCommand(r.state, 'harpy', mulberry32(3));
    assert.equal(step?.command.type, 'ChangeAltitude', JSON.stringify(step));
    assert.equal((step!.command as Extract<Command, { type: 'ChangeAltitude' }>).altitude, 2);
    r.d20(1);
    r.do(step!.command);
    assert.equal(r.at('harpy').altitude, 2);
    assert.equal(r.check({ type: 'Attack', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, targetIds: ['harpy'] }).legal, false, 'the fighter cannot swing at it');
  });

  it('a reach-3 enemy under a 4-square ceiling: no height is out of reach, so it does not bother', () => {
    const r = artillery({ ceiling: 4, heroReach: 3 });
    r.state.combatants.harpy.actions.standard = 0;
    const step = nextCommand(r.state, 'harpy', mulberry32(3));
    assert.notEqual(step?.command.type, 'ChangeAltitude', JSON.stringify(step));
  });

  it('an enemy that can fly too: no point climbing', () => {
    const r = artillery({ heroFly: 6 });
    r.state.combatants.harpy.actions.standard = 0;
    const step = nextCommand(r.state, 'harpy', mulberry32(3));
    assert.notEqual(step?.command.type, 'ChangeAltitude', JSON.stringify(step));
  });

  it('a soldier flier does not kite', () => {
    const r = artillery();
    r.state.combatants.harpy.role = 'soldier';
    r.state.combatants.harpy.actions.standard = 0;
    assert.notEqual(nextCommand(r.state, 'harpy', mulberry32(3))?.command.type, 'ChangeAltitude');
  });
});

describe('F-ALT brain — a melee flier up in the air dives into reach and swings', () => {
  it('3 up, the hero 4 squares off: one flight down and across, then the claw', () => {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('stirge', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, powers: [claw], speeds: { fly: 6 } }),
      pc('hero', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.state.combatants.stirge.altitude = 3;
    const first = nextCommand(r.state, 'stirge', mulberry32(5));
    assert.equal(first?.command.type, 'Move', JSON.stringify(first));
    const mv = first!.command as Extract<Command, { type: 'Move' }>;
    assert.equal(mv.mode, 'fly');
    assert.ok(mv.altitude != null && mv.altitude <= 1, `ends within reach: ${JSON.stringify(mv)}`);
    r.do(mv);
    const second = nextCommand(r.state, 'stirge', mulberry32(5));
    assert.equal(second?.command.type, 'Attack', JSON.stringify(second));
    assert.equal(r.check(second!.command).legal, true);
  });
});

describe('F-ALT grammar — flying predicates and the stat block\'s flight brackets', () => {
  const ctxFor = (attackerAlt: number, targetAlt: number): EvalContext => {
    const r = artillery();
    r.state.combatants.harpy.altitude = attackerAlt;
    r.state.combatants.fighter.altitude = targetAlt;
    return { attacker: r.at('harpy'), target: r.at('fighter'), state: r.state, power: null, weapon: null, ca: false, flanking: false } as unknown as EvalContext;
  };

  it('"against flying creatures" is the target flying; "while you are flying" is the creature itself', () => {
    assert.deepEqual(scopePredicate('against flying creatures'), { kind: 'target.flying' });
    assert.deepEqual(scopePredicate('the target is flying'), { kind: 'target.flying' });
    assert.deepEqual(scopePredicate('while you are flying'), { kind: 'self.flying' });
    assert.deepEqual(scopePredicate('while flying or hovering'), { kind: 'self.flying' });
  });

  it('flying = up in the air (a fly speed on the floor is not flying)', () => {
    assert.equal(evalPredicate({ kind: 'target.flying' }, ctxFor(0, 2)).applies, true);
    assert.equal(evalPredicate({ kind: 'target.flying' }, ctxFor(0, 0)).applies, false);
    assert.equal(evalPredicate({ kind: 'self.flying' }, ctxFor(1, 0)).applies, true);
    assert.equal(evalPredicate({ kind: 'self.flying' }, ctxFor(0, 0)).applies, false);
  });

  it('"fly 6 (clumsy, altitude limit 2)" → the limit, and −4 to attacks and defenses while flying', () => {
    const m = {
      id: 'test', name: 'Clumsy Bat', level: 3, role: 'skirmisher', groupRole: 'standard', origin: 'natural', type: 'beast', size: 'medium', keywords: [],
      abilities: { str: 10, con: 10, dex: 16, int: 2, wis: 12, cha: 6 }, hp: 40, bloodiedValue: 20, ac: 17, fortitude: 14, reflex: 16, will: 13,
      speed: 2, speedModifiers: ['fly 6 (clumsy, altitude limit 2)'], initiative: 5, actionPoints: 0, savingThrows: 0,
      resistances: [], immunities: [], vulnerabilities: [], perception: 2, senses: [], languages: [], skills: {}, equipment: [], alignment: 'unaligned',
      xp: 150, tags: [], createdBy: 'test', createdAt: 0, updatedAt: 0, powers: [], traits: [],
    } as unknown as Monster;
    const out = compileMonster(m) as unknown as { setup: { speeds?: { fly?: number; altitudeLimit?: number; clumsyFly?: boolean } }; modifiers: Array<{ source: string; applies: string; value: number; predicate: { kind: string } }> };
    assert.equal(out.setup.speeds?.fly, 6);
    assert.equal(out.setup.speeds?.altitudeLimit, 2);
    assert.equal(out.setup.speeds?.clumsyFly, true);
    const clumsy = out.modifiers.filter(x => x.source === 'Clumsy while flying');
    assert.deepEqual(clumsy.map(x => [x.applies, x.value, x.predicate.kind]).sort(), [['attack', -4, 'self.flying'], ['defense', -4, 'self.flying']]);
  });
});
