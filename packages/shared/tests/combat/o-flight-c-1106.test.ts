/**
 * 0.8.353 (O-FLIGHT-C) — O-FLIGHT / O-FLIGHT-B's leftovers (OWED-0.8.351-after.md):
 *
 *  - the Orb of Indisputable Gravity answers on the general any-attack hit moment (`TriggerDef.filter.anyAttack`);
 *  - a seat's opportunity-attack window opened by an aimed flight's climb parks the flight (the climb and the walk go on
 *    once it is answered), and a card's soft landing is reached after such a parked flight;
 *  - falls a seat would be asked about (the Acrobatics check, Buoyancy of Thought, Hop Down) open a window where the flow
 *    can wait; Mighty Leap and Tree Runner read;
 *  - the brain: first legs of any legal length, a mid-flight attack with an enemy already in reach, the breather waiting
 *    out of reach for its breath.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-flight-c-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { arena, encounter, evs, mba, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { flybySplit } from '../../src/combat/engine/flightB1105.js';
import { flybyShape } from '../../src/proving/brainFlight.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { readFlybyNoProvoke } from '../../src/combat/flightTextB1105.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import type { Command, Decision, Effect, MonsterSetup, PcSetup, PowerDef, RoomDef } from '../../src/combat/types.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { ownFlightSquares } from '../../src/combat/view.js';
import { withinReach } from '../../src/combat/geometry.js';

function parsed(slug: string) {
  const html = readFileSync(new URL(`./fixtures/${slug}.html`, import.meta.url), 'utf8');
  return parseCompendiumMonster({ id: slug, name: slug, level: null, fields: {}, description: html })!;
}
function fixtureMonster(slug: string, over: Partial<MonsterSetup>): MonsterSetup {
  return { ...monsterSetupFrom(parsed(slug), { id: 'flier', pos: { x: 5, y: 5, elev: 0 } }), initiativeBonus: 20, ...over } as MonsterSetup;
}
const hero = (id: string, x: number, y: number, over: Partial<PcSetup> = {}): PcSetup => pc(id, { pos: { x, y, elev: 0 }, initiativeBonus: 1, maxHp: 300, ...over });
const flyby = (r: Runner): string => r.at('flier').powers.find(p => flybyShape(p.def))!.def.id;
const pending = (r: Runner, kind: string): { id: string; forId?: string; kind: string } | undefined =>
  r.state.pendingDecisions.find(d => d.kind === kind) as { id: string; forId?: string; kind: string } | undefined;

describe('O-FLIGHT-C — a seat\'s window on the climb parks the flight', () => {
  it('the Blood Hawk\'s climb provokes the guard\'s seat: the hawk waits on the ground; declined, it climbs and flies on', () => {
    const r = runner(encounter({ battlefield: arena(20, 20), options: { autoPlayerReactions: false },
      combatants: [fixtureMonster('blood-hawk', { maxHp: 400 }), hero('hero', 6, 5), hero('guard', 4, 5)] }));
    r.start();
    r.d20(15, 15, 15, 15);
    r.do({ type: 'UsePower', actorId: 'flier', powerId: flyby(r), targetIds: ['hero'], options: { flight: { to: { x: 5, y: 9 }, altitude: 2 } } } as Command);
    const w = pending(r, 'opportunityAttack');
    assert.ok(w && w.forId === 'guard', JSON.stringify(r.state.pendingDecisions));
    assert.equal(r.at('flier').altitude ?? 0, 0, 'no climb before the answer');
    assert.deepEqual({ x: r.at('flier').pos.x, y: r.at('flier').pos.y }, { x: 5, y: 5 });
    r.do({ type: 'DeclineOA', actorId: 'guard', decisionId: w!.id } as Command);
    assert.equal(r.at('flier').altitude, 2, 'the climb is made once the window is answered');
    assert.deepEqual({ x: r.at('flier').pos.x, y: r.at('flier').pos.y }, { x: 5, y: 9 }, 'and the walk goes on');
    assert.equal(r.state.suspended, null);
  });

  it('taken: the guard\'s opportunity attack lands before the climb, then the flight goes on', () => {
    const r = runner(encounter({ battlefield: arena(20, 20), options: { autoPlayerReactions: false },
      combatants: [fixtureMonster('blood-hawk', { maxHp: 400 }), hero('hero', 6, 5), hero('guard', 4, 5, { powers: [mba(30)] })] }));
    r.start();
    r.d20(15, 15, 15, 15, 15);
    r.do({ type: 'UsePower', actorId: 'flier', powerId: flyby(r), targetIds: ['hero'], options: { flight: { to: { x: 5, y: 9 }, altitude: 2 } } } as Command);
    const w = pending(r, 'opportunityAttack')!;
    const hp = r.at('flier').hp;
    const events = r.do({ type: 'TakeOA', actorId: 'guard', decisionId: w.id } as Command);
    assert.ok(evs(events, 'AttackResolved').some(a => a.attackerId === 'guard'), 'the guard swung');
    assert.ok(r.at('flier').hp < hp);
    assert.equal(r.at('flier').altitude, 2);
  });
});

describe('O-FLIGHT-C — the soft landing after a parked flight (Windwalker shape)', () => {
  const windwalk = (): PowerDef => power({ name: 'Windwalk', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'move', mode: 'fly', squares: 8, who: 'self', softLanding: true } as Effect] });

  it('the climb parks on the guard\'s window; answered, the walker flies on and floats down unhurt (no fly speed)', () => {
    const card = windwalk();
    const r = runner(encounter({ battlefield: arena(20, 20), options: { autoPlayerReactions: false },
      combatants: [monster('walker', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300, powers: [mba(5), card] }), hero('guard', 4, 5)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'walker', powerId: card.id, targetIds: ['walker'], options: { flight: { to: { x: 5, y: 10 }, altitude: 3 } } } as Command);
    const w = pending(r, 'opportunityAttack');
    assert.ok(w, 'the climb asked the guard');
    assert.equal(r.at('walker').altitude ?? 0, 0);
    const events = r.do({ type: 'DeclineOA', actorId: 'guard', decisionId: w!.id } as Command);
    assert.deepEqual({ x: r.at('walker').pos.x, y: r.at('walker').pos.y }, { x: 5, y: 10 });
    assert.equal(r.at('walker').altitude ?? 0, 0, 'down on the ground');
    assert.equal(evs(events, 'Fell').filter(f => f.combatantId === 'walker' && f.damage > 0).length, 0, 'no falling damage');
    assert.ok(!r.at('walker').conditions.some(c => c.kind === 'prone'));
  });
});

describe('O-FLIGHT-C — the brain', () => {
  const claw = monsterAttack('Claw', 12, 'ac', '1d8+4', { id: 'claw', basic: 'melee' });
  const breath = monsterAttack('Breath Weapon', 12, 'ref', '2d6+4', { id: 'breath', area: { kind: 'closeBlast', size: 5 }, usage: { kind: 'recharge', value: 5 }, targets: { count: 'each', filter: 'enemy' } });
  const sky = (): ReturnType<typeof arena> => {
    const bf = arena(16, 16);
    const cells: string[] = [];
    for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) cells.push(`${x},${y}`);
    bf.rooms = [{ id: 'room-1', cells, status: 'alerted', members: [], ceiling: 12 } as RoomDef];
    return bf;
  };
  const dragon = (heroAt: { x: number; y: number }, heroReach = 1): Runner => {
    const r = runner(encounter({ battlefield: sky(), combatants: [
      monster('flier', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 80, role: 'soldier', powers: [claw, breath], speeds: { fly: 8 } }),
      pc('hero', { pos: { x: heroAt.x, y: heroAt.y, elev: 0 }, initiativeBonus: 1, maxHp: 200, reach: heroReach }),
    ] }));
    r.start();
    return r;
  };
  const step = (r: Runner, id = 'flier') => nextCommand(r.state, id, mulberry32(7));
  const spend = (r: Runner): void => { r.state.combatants.flier.powers.find(p => p.def.id === 'breath')!.expended = true; };

  it('breath spent, standard used: it climbs all the way out of a reach-4 walker\'s reach (no longer capped at blast − 1)', () => {
    const r = dragon({ x: 6, y: 5 }, 4);
    r.state.combatants.flier.actions.standard = 0;
    assert.notEqual(step(r)?.command.type, 'ChangeAltitude', 'breath ready: capped at 4 up, so no climb (O-FLIGHT)');
    spend(r);
    const s = step(r);
    assert.equal(s?.command.type, 'ChangeAltitude', JSON.stringify(s));
    assert.ok((s!.command as Extract<Command, { type: 'ChangeAltitude' }>).altitude > 4, JSON.stringify(s));
    assert.match(s!.rationale, /until its breath recharges/);
  });

  it('breath spent, out of reach up in the air: it waits there — no dive or flight down into melee', () => {
    const r = dragon({ x: 9, y: 5 });
    r.state.combatants.flier.altitude = 4;
    spend(r);
    // It may close in at its height (hovering over the fight); it never comes down into the walker's reach.
    for (let i = 0; i < 3; i++) {
      const s = step(r);
      if (!s || s.command.type === 'EndTurn') break;
      assert.ok(s.command.type !== 'Attack' && s.command.type !== 'ChangeAltitude' && !(s.command.type === 'Move' && s.command.altitude != null), `waits: ${JSON.stringify(s)}`);
      r.do(s.command);
      assert.equal(r.at('flier').altitude, 4, 'still up there');
    }
    // Breath back: it comes into the fight again.
    r.state.combatants.flier.powers.find(p => p.def.id === 'breath')!.expended = false;
    const back = step(r);
    assert.ok(back && back.command.type !== 'EndTurn', JSON.stringify(back));
  });

  it('breath back while it hangs too high: down to blast − 1 with the move action, then the breath', () => {
    const r = dragon({ x: 7, y: 5 });
    r.state.combatants.flier.altitude = 8;
    const s = step(r);
    assert.equal(s?.command.type, 'ChangeAltitude', JSON.stringify(s));
    assert.ok((s!.command as Extract<Command, { type: 'ChangeAltitude' }>).altitude <= 4, JSON.stringify(s));
    r.do(s!.command);
    const next = step(r);
    assert.match(next!.rationale, /Breath Weapon/, next!.rationale);
  });

  it('a Blood Hawk with a tough hero beside it and a weak one 4 squares off: the mid-flight claw at the weak one', () => {
    const r = runner(encounter({ battlefield: arena(20, 20), combatants: [
      fixtureMonster('blood-hawk', { maxHp: 400 }), hero('tough', 6, 5, { maxHp: 300 }), hero('weak', 9, 5, { maxHp: 12 }),
    ] }));
    r.start();
    const s = step(r);
    assert.equal(s?.command.type, 'UsePower', JSON.stringify(s));
    const cmd = s!.command as Extract<Command, { type: 'UsePower' }>;
    assert.deepEqual(cmd.targetIds, ['weak']);
    assert.ok(cmd.options?.flight?.attackAt, JSON.stringify(cmd));
    r.d20(15);
    const events = r.do(cmd);
    assert.ok(evs(events, 'AttackResolved').some(a => a.targetId === 'weak'));
  });

  it('the same hawk with only the tough hero in reach and nobody weaker: the claw at the start of the flight (as before)', () => {
    const r = runner(encounter({ battlefield: arena(20, 20), combatants: [fixtureMonster('blood-hawk', { maxHp: 400 }), hero('tough', 6, 5, { maxHp: 300 })] }));
    r.start();
    const s = step(r);
    const cmd = s!.command as Extract<Command, { type: 'UsePower' }>;
    assert.equal(cmd.type, 'UsePower', JSON.stringify(s));
    assert.equal(cmd.options?.flight?.attackAt, undefined);
  });

  it('a first leg priced above its floor distance (attackLegSquares) is split as planned; past the card\'s squares it is no split', () => {
    const card = power({ name: 'Flyby', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'usePower', power: '$mba' } as Effect, { kind: 'move', mode: 'fly', squares: 6, who: 'self' } as Effect] });
    const actor = { pos: { x: 5, y: 5, elev: 0 }, altitude: undefined } as never;
    const split = flybySplit(card, actor, { attackAt: { x: 8, y: 5 }, attackLegSquares: 5 })!;
    const legs = split.def.effect.filter(e => e.kind === 'move') as Array<Extract<Effect, { kind: 'move' }>>;
    assert.deepEqual(legs.map(l => l.squares), [5, 1]);
    assert.equal(flybySplit(card, actor, { attackAt: { x: 8, y: 5 }, attackLegSquares: 7 }), null);
    assert.deepEqual((flybySplit(card, actor, { attackAt: { x: 8, y: 5 } })!.def.effect.filter(e => e.kind === 'move') as Array<Extract<Effect, { kind: 'move' }>>).map(l => l.squares), [3, 3]);
  });
});

describe('O-FLIGHT-C — the green dragons\' "without provoking … from the target" (prod text re-read Nov 6)', () => {
  it('Adult Green Dragon (6ccc838b): the flight is exempt from the target only, nothing noted', () => {
    const m = fixtureMonster('adult-green-dragon', {});
    const def = m.powers.find(p => flybyShape(p))!;
    const mv = def.effect.find(e => e.kind === 'move') as Extract<Effect, { kind: 'move' }>;
    assert.equal(mv.noProvoke, 'target');
    assert.deepEqual(compileMonster(parsed('adult-green-dragon')).coverage.misses.filter(x => x.power === 'Flyby Attack'), []);
  });

  it('Antharosk\'s wording ("without provoking opportunity attacks from the target", 26418ed6) reads the same', () => {
    const effect: Effect[] = [{ kind: 'usePower', power: 'Bite' } as Effect, { kind: 'move', mode: 'fly', squares: 12, who: 'self' } as Effect];
    assert.ok(readFlybyNoProvoke(effect, 'Antharosk flies up to 12 squares and makes a bite attack at any point during the move without provoking opportunity attacks from the target.'));
    assert.equal((effect[1] as Extract<Effect, { kind: 'move' }>).noProvoke, 'target');
  });
});

describe('O-FLIGHT-C — the climb inside a card\'s own move (a self rise) provokes', () => {
  it('"fly up 4 squares vertically": the guard beside it swings before it rises; a forced lift of the target provokes nothing', () => {
    const lift = power({ name: 'Updraft', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'rise', squares: 4, who: 'self', hover: 'eont' } as Effect] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('riser', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 300, powers: [mba(5), lift] }),
      hero('guard', 6, 5, { powers: [mba(30)] }),
    ] }));
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'UsePower', actorId: 'riser', powerId: lift.id, targetIds: ['riser'] } as Command);
    assert.ok(evs(events, 'OAProvoked').some(o => o.byId === 'guard'), JSON.stringify(evs(events, 'OAProvoked')));
    assert.equal(r.at('riser').altitude, 4);
  });
});

describe('O-FLIGHT-C — a fall the seat is asked about (where the flow can wait)', () => {
  const buoyancy = (): PowerDef => power({ name: 'Buoyancy of Thought', action: 'immediateInterrupt', usage: { kind: 'encounter' }, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, fallGuard: { reduce: 5 } });
  const trip = (): PowerDef => mba(30, '1d4', { name: 'Trip', hit: [{ kind: 'damage', damage: { dice: '1d4', type: [] } }, { kind: 'condition', condition: 'prone', duration: 'permanent', who: 'target' }] as Effect[] });
  const crash = (): PowerDef => mba(30, '1d4', { name: 'Wing Clip', hit: [{ kind: 'damage', damage: { dice: '1d4', type: [] } }, { kind: 'drop', who: 'target' }] as Effect[] });
  const air = (auto: boolean, heroOver: Partial<PcSetup> = {}, attack: PowerDef = crash()): { r: Runner; attackId: string } => {
    const r = runner(encounter({ battlefield: arena(12, 12), options: { autoPlayerReactions: auto }, combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 300, speeds: { fly: 6 }, trainedSkills: [], powers: [mba(5), buoyancy()], ...heroOver }),
      monster('bird', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 300, initiativeBonus: 10, powers: [attack], reach: 12 }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 10;
    return { r, attackId: attack.id };
  };
  const hit = (r: Runner, attackId: string): ReturnType<Runner['do']> => r.do({ type: 'Attack', actorId: 'bird', powerId: attackId, targetIds: ['hero'] } as Command);
  const window = (r: Runner): Extract<Decision, { kind: 'chooseEffect' }> | undefined => r.state.pendingDecisions.find(d => d.kind === 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }> | undefined;
  const guardSpent = (r: Runner): boolean => r.at('hero').powers.find(p => p.def.fallGuard)!.expended;

  it('an attack that would knock the flier prone: the seat is asked first; Buoyancy used — no prone, no fall, the card spent', () => {
    const { r, attackId } = air(false, {}, trip());
    r.d20(15);
    r.die(4, 1);
    hit(r, attackId);
    const w = window(r);
    assert.ok(w, JSON.stringify(r.state.pendingDecisions));
    assert.equal(w!.forId, 'hero');
    assert.deepEqual(w!.options.map(o => o.label.split(' (')[0]), ['Use Buoyancy of Thought', 'Let it knock you prone']);
    assert.ok(r.state.suspended?.kind === 'attack', 'the attack waits on the window');
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: w!.id, option: '0' } as Command);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'prone'));
    assert.equal(r.at('hero').altitude, 10, 'still up in the air');
    assert.equal(guardSpent(r), true);
    assert.equal(r.state.suspended, null, 'the attack finished');
  });

  it('let it land: prone, the fall made at once (the card kept)', () => {
    const { r, attackId } = air(false, {}, trip());
    r.d20(15);
    r.die(4, 1);
    hit(r, attackId);
    const w = window(r)!;
    r.die(10, 6, 6);
    const events = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: w.id, option: '1' } as Command);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 12);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'prone'));
    assert.equal(guardSpent(r), false);
  });

  it('a crash (an attack\'s drop): the landing waits on the seat (damage shown); Buoyancy chosen — 5 off, on its feet, card spent', () => {
    const { r, attackId } = air(false);
    r.d20(15);
    r.die(4, 1);
    r.die(10, 6, 6);
    hit(r, attackId);
    const w = window(r);
    assert.ok(w, JSON.stringify(r.state.pendingDecisions));
    assert.match(w!.reason, /12 falling damage/);
    assert.deepEqual(w!.options.map(o => o.label.split(' (')[0]), ['Use Buoyancy of Thought', 'Take the fall']);
    assert.ok(r.state.suspended?.kind === 'attack', 'the attack waits on the window');
    const hp = r.at('hero').hp;
    const events = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: w!.id, option: '0' } as Command);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 7, '12 - 5');
    assert.equal(r.at('hero').hp, hp - 7);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'prone'), 'on its feet');
    assert.equal(guardSpent(r), true);
    assert.equal(r.state.suspended, null, 'the attack finished');
  });

  it('take the fall: the full damage and prone, the card kept', () => {
    const { r, attackId } = air(false);
    r.d20(15);
    r.die(4, 1);
    r.die(10, 6, 6);
    hit(r, attackId);
    const w = window(r)!;
    const events = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: w.id, option: '1' } as Command);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 12);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'prone'));
    assert.equal(guardSpent(r), false);
  });

  it('trained in Acrobatics too: four choices; the default (both) is what the engine does unasked', () => {
    const { r, attackId } = air(false, { trainedSkills: ['Acrobatics'], skills: { Acrobatics: 10 } });
    r.d20(15);
    r.die(4, 1);
    r.die(10, 6, 6);
    hit(r, attackId);
    const w = window(r)!;
    assert.equal(w.options.length, 4);
    r.d20(10);
    const events = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: w.id, option: '0' } as Command);
    // 12 - floor(20 / 2) = 2, then - 5 -> 0: lands standing.
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 0);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'prone'));
  });

  it('automatic reactions: no window — the guard is used at once (as before)', () => {
    const { r, attackId } = air(true);
    r.d20(15);
    r.die(4, 1);
    r.die(10, 6, 6);
    const events = hit(r, attackId);
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'chooseEffect').length, 0);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 7);
  });

  it('a fall that cannot wait (an ApplyEffect) still lands at once and says by hand', () => {
    const { r } = air(false);
    r.die(10, 6, 6);
    const events = r.do({ type: 'ApplyEffect', sourceId: 'bird', targetId: 'hero', effect: { kind: 'drop', who: 'target' } } as Command);
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'chooseEffect').length, 0);
    assert.ok(JSON.stringify(events).includes('by hand'));
  });
});

describe('O-FLIGHT-C — Hop Down, Tree Runner, Mighty Leap', () => {
  const pit = (auto: boolean, heroOver: Partial<PcSetup> = {}, depth = 2): Runner => {
    const r = runner(encounter({ battlefield: arena(12, 12, { fallDepth: { '4,2': depth } }), options: { autoPlayerReactions: auto }, combatants: [
      pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 300, trainedSkills: [], ...heroOver }),
      monster('ogre', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 300, initiativeBonus: 1 }),
    ] }));
    r.start();
    return r;
  };
  const walkIn = (r: Runner): ReturnType<Runner['do']> => r.do({ type: 'Move', actorId: 'hero', path: [{ x: 4, y: 2 }], mode: 'walk' } as Command);

  it('a seat steps into a 10-foot pit: the Move waits on Hop down / Just drop; a hop of 20 lands standing, unhurt', () => {
    const r = pit(false);
    r.die(10, 7);
    walkIn(r);
    const w = r.state.pendingDecisions.find(d => d.kind === 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.ok(w, JSON.stringify(r.state.pendingDecisions));
    assert.match(w.options[0].label, /^Hop down/);
    assert.match(w.options[1].label, /^Just drop \(7 falling damage/);
    assert.equal(r.state.suspended?.kind, 'move');
    r.d20(20);
    const events = r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: w.id, option: '0' } as Command);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 0);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'prone'));
    assert.equal(r.at('hero').hp, 300);
    assert.equal(r.state.suspended, null, 'the Move finished');
  });

  it('Just drop: 7 damage and prone, the move over', () => {
    const r = pit(false);
    r.die(10, 7);
    walkIn(r);
    const w = r.state.pendingDecisions.find(d => d.kind === 'chooseEffect')!;
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: w.id, option: '1' } as Command);
    assert.equal(r.at('hero').hp, 293);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'prone'));
    assert.equal(r.state.suspended, null);
  });

  it('nobody asked (automatic reactions): the hop is tried at once — a 2 fails and it falls', () => {
    const r = pit(true);
    r.die(10, 7);
    r.d20(2);
    const events = walkIn(r);
    assert.ok(JSON.stringify(events).includes('tries to hop down'), 'the hop was tried');
    assert.equal(r.at('hero').hp, 293);
  });

  it('a 5-foot pit asks nothing (no damage)', () => {
    const r = pit(false, {}, 1);
    walkIn(r);
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'chooseEffect').length, 0);
    assert.equal(r.at('hero').hp, 300);
  });

  it('Tree Runner reads as a jump-down condition (nothing noted); a 10-foot drop of its own under it: no roll, standing', () => {
    const p = parseEffectText('Until the end of your next turn, you can move at full speed while climbing or balancing, or you can jump a distance up to your speed. You do not grant combat advantage while climbing or balancing, and you can jump down a number of squares equal to your speed without having to make an Acrobatics check to reduce falling damage.');
    const jd = p.effects.find(e => e.kind === 'condition' && (e.data as { jumpDown?: string } | undefined)?.jumpDown === 'speed') as Extract<Effect, { kind: 'condition' }> | undefined;
    assert.ok(jd, JSON.stringify(p.effects));
    assert.equal(jd!.duration, 'eont');
    assert.ok(!p.effects.some(e => e.kind === 'skillCheck'), 'the clause is no longer a bare Acrobatics check');
    assert.ok(!p.notAutomated.some(n => /reduce falling damage/i.test(n)), JSON.stringify(p.notAutomated));
    const r = pit(false);
    r.do({ type: 'ApplyEffect', sourceId: 'hero', targetId: 'hero', effect: jd! } as Command);
    const events = walkIn(r);
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'chooseEffect').length, 0);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 0);
    assert.equal(r.at('hero').hp, 300);
  });

  it('Mighty Leap reads as Athletics against falls for this turn; an untrained creature then reduces a fall with Athletics', () => {
    const p = parseEffectText('Until the end of your turn, you gain a +5 power bonus to Athletics checks to jump. In addition, any jump you make is considered to have a running start, and you can make an Athletics check instead of an Acrobatics check to reduce falling damage.');
    const fc = p.effects.find(e => e.kind === 'condition' && (e.data as { fallCheck?: string } | undefined)?.fallCheck === 'Athletics') as Extract<Effect, { kind: 'condition' }> | undefined;
    assert.ok(fc, JSON.stringify(p.effects));
    assert.equal(fc!.duration, 'thisTurn');
    assert.ok(!p.effects.some(e => e.kind === 'skillCheck'), 'no bare Athletics check');
    const r = pit(true, { skills: { Athletics: 10 } });
    r.do({ type: 'ApplyEffect', sourceId: 'hero', targetId: 'hero', effect: fc! } as Command);
    r.state.combatants.hero.altitude = 6;
    r.die(10, 6, 6, 6);
    r.d20(10);
    const events = r.do({ type: 'ApplyEffect', sourceId: 'ogre', targetId: 'hero', effect: { kind: 'drop', who: 'target' } } as Command);
    assert.ok(JSON.stringify(events).includes('Athletics 20'), 'the check was Athletics');
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 18 - 10);
  });
});

describe('O-FLIGHT-C — the seat aims the height of a card\'s own flight', () => {
  const windCard = (): PowerDef => power({ name: 'Wind Step', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'move', mode: 'fly', squares: 6, who: 'self' } as Effect] });

  it('the view lists the squares a card flies its user (ownFlight); a plain attack has none', () => {
    assert.equal(ownFlightSquares(windCard()), 6);
    assert.equal(ownFlightSquares(mba(5)), 0);
  });

  it('a seat with no fly speed uses the card with a height of 2: the climb first, then its own square with the 4 squares left', () => {
    const card = windCard();
    const r = runner(encounter({ battlefield: arena(16, 16), options: { autoPlayerReactions: false }, combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: 300, powers: [mba(5), card] }),
      monster('ogre', { pos: { x: 12, y: 12, elev: 0 }, maxHp: 300, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: card.id, targetIds: ['hero'], options: { flight: { altitude: 2 } } } as Command);
    assert.equal(r.at('hero').altitude, 2, 'climbed');
    const w = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
    assert.ok(w, JSON.stringify(r.state.pendingDecisions));
    assert.equal(w!.squares, 4);
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: w!.id, cell: { x: 6, y: 3 } } as Command);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y, alt: r.at('hero').altitude }, { x: 6, y: 3, alt: 2 });
  });
});

describe('O-FLIGHT-C — bmXShsZXljjaa9rPTTeO: a flier that climbs out of reach is attacked before it climbs', () => {
  // One run, room 2, round 3: the Brass Dragon Wyrmling (Medium, fly 8, hover) at (11,15) bites the Core
  // Shield Fighter at (12,16) (a seat), then ChangeAltitude 2. The window opened, the dragon climbed at once, and the
  // fighter's TakeOA was refused three times: "the target is outside opportunity reach".
  const wyrmling = (): Runner => {
    const r = runner(encounter({ battlefield: arena(24, 24), options: { autoPlayerReactions: false }, combatants: [
      monster('dragon', { pos: { x: 11, y: 15, elev: 0 }, initiativeBonus: 20, maxHp: 300, speeds: { fly: 8, hover: true } }),
      hero('fighter', 12, 16, { powers: [mba(30)] }),
    ] }));
    r.start();
    return r;
  };

  it('ChangeAltitude 2 waits on the fighter\'s window with the dragon still on the ground; TakeOA is legal and swings at it there, then it climbs', () => {
    const r = wyrmling();
    r.do({ type: 'ChangeAltitude', actorId: 'dragon', altitude: 2 } as Command);
    const w = pending(r, 'opportunityAttack');
    assert.ok(w && w.forId === 'fighter', JSON.stringify(r.state.pendingDecisions));
    assert.equal(r.at('dragon').altitude ?? 0, 0, 'still on the ground while the window is open');
    assert.equal(r.state.suspended?.kind, 'move');
    const take = { type: 'TakeOA', actorId: 'fighter', decisionId: w!.id } as Command;
    assert.equal(r.check(take).legal, true, JSON.stringify(r.check(take).reasons));
    r.d20(15);
    const events = r.do(take);
    assert.ok(evs(events, 'AttackResolved').some(a => a.attackerId === 'fighter' && a.targetId === 'dragon'), 'the fighter swung');
    assert.equal(r.at('dragon').altitude, 2, 'then it climbed');
    assert.equal(r.state.suspended, null);
  });

  it('declined: the climb goes on at once; an automatic seat swings before the climb too', () => {
    const r = wyrmling();
    r.do({ type: 'ChangeAltitude', actorId: 'dragon', altitude: 2 } as Command);
    r.do({ type: 'DeclineOA', actorId: 'fighter', decisionId: pending(r, 'opportunityAttack')!.id } as Command);
    assert.equal(r.at('dragon').altitude, 2);
    const auto = runner(encounter({ battlefield: arena(24, 24), options: { autoPlayerReactions: true }, combatants: [
      monster('dragon', { pos: { x: 11, y: 15, elev: 0 }, initiativeBonus: 20, maxHp: 300, speeds: { fly: 8, hover: true } }),
      hero('fighter', 12, 16, { powers: [mba(30)] }),
    ] }));
    auto.start();
    auto.d20(15);
    const events = auto.do({ type: 'ChangeAltitude', actorId: 'dragon', altitude: 2 } as Command);
    assert.ok(evs(events, 'AttackResolved').some(a => a.attackerId === 'fighter'), 'swung before the climb');
    assert.equal(auto.at('dragon').altitude, 2);
  });

  it('reach in three dimensions: a Medium flier 1 up beside a Medium hero is within reach 1; 2 up is not', () => {
    const r = wyrmling();
    r.state.combatants.dragon.altitude = 1;
    assert.equal(withinReach(r.at('fighter'), r.at('dragon'), 1), true);
    r.state.combatants.dragon.altitude = 2;
    assert.equal(withinReach(r.at('fighter'), r.at('dragon'), 1), false);
  });
});
