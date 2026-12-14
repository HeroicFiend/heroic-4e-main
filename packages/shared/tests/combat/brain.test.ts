/**
 * The brain on the engine — micro-tests ported from net-proving-sim v1
 * plus the engine-era properties: every command the brain issues is
 * legal, turns are deterministic for a seed, dominated creatures act
 * against their own side, and the fairness throttle holds.
 *
 *   npx tsx --test packages/shared/tests/combat/brain.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { arena, before, encounter, evs, mba, monster, pc, rect, runner, type Command } from './harness.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { commandSignature, monsterPlaybook, nextCommand, reachableSquares, runBrainTurn } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32, seedFrom } from '../../src/proving/rng.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import type { Combatant, EncounterState } from '../../src/combat/types.js';

const big = () => arena(24, 18);

function playbookFor(c: Combatant) {
  return c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role);
}

/** Run one combatant's turn with the brain; return the commands it issued. */
function turn(r: ReturnType<typeof runner>, id: string, seed = 1) {
  r.untilTurn(id);
  const res = runBrainTurn(r.state, id, r.rng, mulberry32(seed), playbookFor);
  r.state = res.state;
  r.log.push(...res.events);
  return res;
}

describe('brain — the v1 micro-tests on the engine', () => {
  it('a brute nine squares out closes with a charge', () => {
    const st = encounter({ battlefield: big(), combatants: [pc('hero', { pos: { x: 4, y: 13, elev: 0 }, initiativeBonus: -5 }), quickMonsterSetup(5, 'brute', 'standard', { id: 'brute', pos: { x: 13, y: 13, elev: 0 } })] });
    const r = runner(st); r.start();
    const res = turn(r, 'brute');
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const types = res.commands.map(c => c.command.type);
    assert.ok(types.includes('Charge'), `expected a Charge, got ${types.join(' > ')}`);
    assert.ok(evs(res.events, 'AttackResolved').length >= 1, 'the charge attacks');
  });

  it('a hurt brute sixteen squares out double-moves to close', () => {
    const st = encounter({ battlefield: big(), combatants: [pc('hero', { pos: { x: 3, y: 13, elev: 0 }, initiativeBonus: -5 }), quickMonsterSetup(5, 'brute', 'standard', { id: 'brute', pos: { x: 19, y: 13, elev: 0 } })] });
    const r = runner(st); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'brute', hp: r.at('brute').maxHp - 5 });
    const res = turn(r, 'brute');
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const move = res.commands.find(c => c.command.type === 'Move');
    assert.ok(move, 'the brute moves');
    const moved = evs(res.events, 'Moved')[0];
    assert.ok(moved && moved.squares > 6, `moved ${moved?.squares} squares (double move expected)`);
  });

  it('never stun-locks a lone stunned hero (fairness throttle)', () => {
    const st = encounter({ battlefield: big(), combatants: [pc('hero', { pos: { x: 4, y: 13, elev: 0 }, initiativeBonus: -5 }), quickMonsterSetup(5, 'controller', 'standard', { id: 'gazer', pos: { x: 8, y: 13, elev: 0 } }, { stunner: true })] });
    const r = runner(st); r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'stunned', duration: 'saveEnds' } });
    const res = turn(r, 'gazer');
    assert.equal(res.rejected, 0);
    const used = evs(res.events, 'PowerUsed').map(p => p.powerName);
    assert.ok(!used.includes('Stunning Gaze'), `used ${used.join(', ')}`);
  });

  it('a leader steadies a bloodied ally with its minor heal', () => {
    const st = encounter({ battlefield: big(), combatants: [
      pc('hero', { pos: { x: 3, y: 13, elev: 0 }, initiativeBonus: -5 }),
      quickMonsterSetup(5, 'soldier', 'standard', { id: 'leader', pos: { x: 15, y: 13, elev: 0 } }, { leaderHeal: true }),
      quickMonsterSetup(5, 'brute', 'standard', { id: 'hurt', pos: { x: 16, y: 13, elev: 0 } }),
    ] });
    const r = runner(st); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hurt', hp: Math.floor(r.at('hurt').maxHp / 4) });
    const res = turn(r, 'leader');
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const healed = evs(res.events, 'Healed');
    assert.ok(healed.some(h => h.targetId === 'hurt'), `expected a heal; commands ${res.commands.map(c => c.command.type).join(' > ')}`);
  });

  it('a minor-action jab rides the standard attack', () => {
    const st = encounter({ battlefield: big(), combatants: [pc('hero', { pos: { x: 4, y: 13, elev: 0 }, initiativeBonus: -5 }), quickMonsterSetup(5, 'brute', 'standard', { id: 'drake', pos: { x: 6, y: 13, elev: 0 } }, { minorJab: true })] });
    const r = runner(st); r.start();
    const res = turn(r, 'drake');
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const used = evs(res.events, 'PowerUsed').map(p => p.powerName);
    assert.ok(used.includes('Tail Jab'), `used ${used.join(', ')}`);
    assert.ok(used.length >= 2, 'standard and minor both fire');
  });

  it('reachability never enters hazardous terrain and counts difficult terrain double', () => {
    const bf = arena(24, 18, { difficult: ['6,13', '7,13'], hazard: ['9,12'] });
    for (let x = 4; x <= 12; x++) { bf.blocked.push(`${x},12`); bf.blocked.push(`${x},14`); }
    bf.blocked = [...new Set(bf.blocked)];
    const st = encounter({ battlefield: bf, combatants: [pc('hero', { pos: { x: 2, y: 2, elev: 0 } }), quickMonsterSetup(5, 'brute', 'standard', { id: 'brute', pos: { x: 5, y: 13, elev: 0 } })] });
    const t = buildTerrain(st.battlefield, st.zones);
    const reach = reachableSquares(st, t, st.combatants['brute'], 6);
    assert.equal(reach.get('9,13')?.cost, 6, 'two difficult squares cost 4 of 6');
    assert.ok(!reach.has('10,13'), 'the seventh square is out of reach');
    assert.ok(!reach.has('9,12'), 'hazard cells are never entered');
  });

  it('a push rider prefers the target beside the fire', () => {
    const bf = arena(24, 18, { hazard: ['12,13'] });
    const st = encounter({ battlefield: bf, combatants: [
      pc('west', { pos: { x: 9, y: 13, elev: 0 }, initiativeBonus: -5 }),
      pc('east', { pos: { x: 11, y: 13, elev: 0 }, initiativeBonus: -6 }),
      quickMonsterSetup(5, 'brute', 'standard', { id: 'shover', pos: { x: 10, y: 13, elev: 0 } }, { pusher: true }),
    ] });
    st.combatants['shover'].powers = st.combatants['shover'].powers.filter(p => p.def.name === 'Shoving Slam');
    const r = runner(st); r.start();
    const step = nextCommand(r.state, 'shover', mulberry32(6), { playbook: monsterPlaybook('brute') });
    assert.ok(step && step.command.type === 'Attack', `expected an attack, got ${step?.command.type}`);
    assert.deepEqual((step!.command as Extract<Command, { type: 'Attack' }>).targetIds, ['east']);
  });

  it('a dominated monster attacks its own side', () => {
    const st = encounter({ battlefield: big(), combatants: [
      pc('hero', { pos: { x: 3, y: 13, elev: 0 }, initiativeBonus: -5 }),
      quickMonsterSetup(3, 'brute', 'standard', { id: 'thrall', pos: { x: 10, y: 13, elev: 0 } }),
      quickMonsterSetup(3, 'soldier', 'standard', { id: 'buddy', pos: { x: 11, y: 13, elev: 0 } }),
    ] });
    const r = runner(st); r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'thrall', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'hero' });
    r.d20(20, 20);
    const res = turn(r, 'thrall');
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const attacks = evs(res.events, 'AttackResolved');
    assert.ok(attacks.some(a => a.attackerId === 'thrall' && a.targetId === 'buddy'), `attacks: ${attacks.map(a => `${a.attackerId}>${a.targetId}`).join(', ')}`);
  });
});

describe('brain — engine-era properties', () => {
  function fight(seed: number, rounds = 6): { rejected: number; damage: number; log: string[]; state: EncounterState } {
    const st = encounter({
      battlefield: arena(24, 18, { difficult: ['12,13', '13,13'], hazard: ['15,12'] }),
      combatants: [
        pc('fighter', { pos: { x: 3, y: 4, elev: 0 }, role: 'defender', controller: 'brain', initiativeBonus: 1, powers: [mba(8, '1d8+4', { id: 'f-mba' })] }),
        pc('ranger', { pos: { x: 3, y: 6, elev: 0 }, role: 'striker', controller: 'brain', initiativeBonus: 3, powers: [mba(7, '1d10+3', { id: 'r-mba' })] }),
        quickMonsterSetup(1, 'brute', 'standard', { id: 'm-brute', pos: { x: 19, y: 3, elev: 0 } }),
        quickMonsterSetup(1, 'artillery', 'standard', { id: 'm-arty', pos: { x: 19, y: 5, elev: 0 } }),
        quickMonsterSetup(1, 'skirmisher', 'minion', { id: 'm-min', pos: { x: 16, y: 4, elev: 0 } }),
      ],
      seed,
    });
    const r = runner(st, seed);
    r.start();
    let rejected = 0;
    const log: string[] = [];
    let guard = 0;
    while (r.state.phase === 'combat' && r.state.round <= rounds && guard++ < 200) {
      const id = r.turn();
      if (!id) break;
      const res = runBrainTurn(r.state, id, r.rng, mulberry32(seedFrom(seed, r.state.round, id)), playbookFor);
      r.state = res.state;
      r.log.push(...res.events);
      rejected += res.rejected;
      for (const c of res.commands) log.push(`${r.state.round}:${id}:${commandSignature(c.command)}:${c.legal ? 'ok' : 'REJ ' + c.reasons.join(';')}`);
      if (r.turn() === id && r.state.phase === 'combat') r.endTurn(); // safety: never hang on a turn
    }
    const damage = evs(r.log, 'DamageApplied').reduce((s, d) => s + d.amount, 0);
    return { rejected, damage, log, state: r.state };
  }

  it('every command in a mixed fight is legal by construction', () => {
    const f = fight(11);
    assert.equal(f.rejected, 0, f.log.filter(l => l.includes('REJ')).join('\n'));
    assert.ok(f.damage > 0, 'the fight draws blood');
    for (const c of Object.values(f.state.combatants)) assert.ok(Number.isFinite(c.hp), `${c.name} hp is ${c.hp}`);
  });

  it('the same seed produces the same command log', () => {
    const a = fight(23), b = fight(23);
    assert.deepEqual(a.log, b.log);
    assert.deepEqual(a.state.rngLog, b.state.rngLog);
  });
});

// ── Session E: the brain reaches for the new verbs ────────────────────────

describe('brain — the Session E verbs', () => {
  it('a lurker that ends its move in concealment hides', () => {
    // GIVEN — a shadow-hung hall; the lurker closes on the hero through it (0.8.340: TOTAL concealment — RC p.152,
    // plain concealment keeps a creature hidden but no longer lets it hide in the first place)
    const bf = arena(24, 18, { totalConcealment: rect(6, 10, 20, 16) });
    const st = encounter({ battlefield: bf, combatants: [
      pc('hero', { pos: { x: 8, y: 13, elev: 0 }, initiativeBonus: -5, perception: 0, maxHp: 60 }),
      quickMonsterSetup(5, 'lurker', 'standard', { id: 'stalker', pos: { x: 15, y: 13, elev: 0 } }),
    ] });
    st.combatants['stalker'].stealth = 25;
    const r = runner(st); r.start();
    // WHEN
    const res = turn(r, 'stalker');
    // THEN
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const types = res.commands.map(c => c.command.type);
    assert.ok(types.includes('Hide'), `expected a Hide, got ${types.join(' > ')}`);
    assert.equal(evs(res.events, 'Hidden').length, 1);
    assert.equal(r.at('stalker').status.hidden, true);
  });

  it('a soldier in the same cover does not bother hiding', () => {
    // GIVEN — the same hall, a soldier instead of a lurker
    const bf = arena(24, 18, { concealment: rect(6, 10, 20, 16) });
    const st = encounter({ battlefield: bf, combatants: [
      pc('hero', { pos: { x: 8, y: 13, elev: 0 }, initiativeBonus: -5, perception: 0, maxHp: 60 }),
      quickMonsterSetup(5, 'soldier', 'standard', { id: 'guard', pos: { x: 15, y: 13, elev: 0 } }),
    ] });
    const r = runner(st); r.start();
    // WHEN
    const res = turn(r, 'guard');
    // THEN
    assert.equal(res.commands.map(c => c.command.type).includes('Hide'), false);
  });

  it('a brute with a pit behind its target bull rushes instead of swinging', () => {
    // GIVEN — hero at (10,13) with a four-square pit right behind it
    const bf = arena(24, 18, { fallDepth: { '11,13': 4 } });
    const st = encounter({ battlefield: bf, combatants: [
      pc('hero', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: -5, maxHp: 60 }),
      monster('brute', { pos: { x: 9, y: 13, elev: 0 }, role: 'brute', initiativeBonus: 10, maxHp: 60, powers: [mba(8, '1d10+4', { id: 'brute-slam', name: 'Slam' })] }),
    ] });
    const r = runner(st); r.start();
    // WHEN
    const step = nextCommand(r.state, 'brute', mulberry32(4), { playbook: monsterPlaybook('brute') });
    // THEN
    assert.ok(step, 'the brute acts');
    assert.equal(step!.command.type, 'BullRush', `${step!.command.type}: ${step!.rationale}`);
    assert.equal((step!.command as Extract<Command, { type: 'BullRush' }>).targetId, 'hero');
  });

  it('with open floor behind the target the brute does not shove', () => {
    // GIVEN — the same fight, no pit
    const st = encounter({ battlefield: arena(24, 18), combatants: [
      pc('hero', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: -5, maxHp: 60 }),
      monster('brute', { pos: { x: 9, y: 13, elev: 0 }, role: 'brute', initiativeBonus: 10, maxHp: 60, powers: [mba(8, '1d10+4', { id: 'brute-slam', name: 'Slam' })] }),
    ] });
    const r = runner(st); r.start();
    // WHEN
    const step = nextCommand(r.state, 'brute', mulberry32(4), { playbook: monsterPlaybook('brute') });
    // THEN
    assert.ok(step);
    assert.notEqual(step!.command.type, 'BullRush', `${step!.command.type}: ${step!.rationale}`);
  });

  it('a grabber spends its minor keeping the grip', () => {
    // GIVEN — the monster grabbed the hero last round
    const st = encounter({ battlefield: big(), combatants: [
      pc('hero', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: -5, maxHp: 60 }),
      monster('grappler', { pos: { x: 11, y: 13, elev: 0 }, role: 'soldier', initiativeBonus: 10, maxHp: 60, abilities: { str: 20, con: 14, dex: 12, int: 8, wis: 10, cha: 8 }, powers: [mba(8, '1d8+4', { id: 'grip-slam', name: 'Slam' })] }),
    ] });
    const r = runner(st); r.start();
    r.untilTurn('grappler');
    r.d20(20);
    r.do({ type: 'Grab', actorId: 'grappler', targetId: 'hero' });
    assert.deepEqual(r.at('grappler').status.grabbing, ['hero']);
    r.endTurn();
    r.untilTurn('grappler');
    // WHEN
    const step = nextCommand(r.state, 'grappler', mulberry32(5), { playbook: monsterPlaybook('soldier') });
    // THEN
    assert.ok(step, 'the grappler acts');
    assert.equal(step!.command.type, 'Sustain', `${step!.command.type}: ${step!.rationale}`);
    const held = r.at('hero').conditions.find(c => c.kind === 'grabbed');
    assert.equal((step!.command as Extract<Command, { type: 'Sustain' }>).effectId, held?.id);
  });

  it('artillery shifts out of melee once it has shot', () => {
    // GIVEN — the archer starts the turn adjacent to the hero
    const st = encounter({ battlefield: big(), combatants: [
      pc('hero', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: -5, maxHp: 80 }),
      quickMonsterSetup(5, 'artillery', 'standard', { id: 'archer', pos: { x: 11, y: 13, elev: 0 } }),
    ] });
    const r = runner(st); r.start();
    // WHEN
    const res = turn(r, 'archer');
    // THEN
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const d = Math.max(Math.abs(r.at('archer').pos.x - r.at('hero').pos.x), Math.abs(r.at('archer').pos.y - r.at('hero').pos.y));
    assert.ok(d > 1, `the archer ended ${d} squares from the hero`);
  });

  it('artillery walks clear when no single step escapes melee', () => {
    // GIVEN — two heroes pin the archer between them, so every neighbouring
    // square is still adjacent to one of them
    const st = encounter({ battlefield: big(), combatants: [
      pc('west', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: -5, maxHp: 80 }),
      pc('east', { pos: { x: 12, y: 13, elev: 0 }, initiativeBonus: -6, maxHp: 80 }),
      quickMonsterSetup(5, 'artillery', 'standard', { id: 'archer', pos: { x: 11, y: 13, elev: 0 } }),
    ] });
    st.combatants['archer'].hp = 200;
    st.combatants['archer'].maxHp = 200;
    const r = runner(st); r.start();
    // WHEN
    const res = turn(r, 'archer');
    // THEN
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const moved = evs(res.events, 'Moved').filter(m => m.combatantId === 'archer');
    assert.ok(moved.some(m => m.mode === 'walk' && m.squares >= 2), `expected a walk out of melee, saw ${moved.map(m => `${m.mode}/${m.squares}`).join(', ') || '(none)'}`);
    const dw = Math.max(Math.abs(r.at('archer').pos.x - 10), Math.abs(r.at('archer').pos.y - 13));
    const de = Math.max(Math.abs(r.at('archer').pos.x - 12), Math.abs(r.at('archer').pos.y - 13));
    assert.ok(Math.min(dw, de) > 1, `the archer ended ${Math.min(dw, de)} squares from the nearest hero`);
  });
});

describe('brain — the coup de grace doctrine (Session E)', () => {
  /** A downed hero, optionally a standing one, beside the same monster. */
  function bedside(coup: boolean, withStanding: boolean) {
    const combatants = [
      pc('down', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: -5, maxHp: 30 }),
      ...(withStanding ? [pc('up', { pos: { x: 11, y: 14, elev: 0 }, initiativeBonus: -6, maxHp: 40 })] : []),
      monster('killer', { pos: { x: 11, y: 13, elev: 0 }, role: 'brute', initiativeBonus: 10, maxHp: 60, powers: [mba(10, '1d8+4', { id: 'killer-claw', name: 'Claw' })] }),
    ];
    const st = encounter({ battlefield: big(), combatants, options: coup ? { monstersCoupDeGrace: true } : {} });
    const r = runner(st); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'down', hp: 0 });
    assert.equal(r.at('down').status.dying, true);
    return r;
  }

  it('at Adventurer the monster turns to the standing hero and leaves the dying one alone', () => {
    // GIVEN
    const r = bedside(false, true);
    // WHEN
    const res = turn(r, 'killer');
    // THEN
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const attacked = evs(res.events, 'AttackResolved').map(a => a.targetId);
    assert.ok(attacked.length > 0, 'it attacks somebody');
    assert.equal(attacked.includes('down'), false, `attacked ${attacked.join(', ')}`);
  });

  it('with only a dying hero left it does not attack at all', () => {
    // GIVEN
    const r = bedside(false, false);
    // WHEN
    const res = turn(r, 'killer');
    // THEN
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    assert.equal(evs(res.events, 'AttackResolved').length, 0, 'the dying hero is left to its death saves');
  });

  it('at Legend the monster declares the coup de grace', () => {
    // GIVEN
    const r = bedside(true, false);
    // WHEN
    const step = nextCommand(r.state, 'killer', mulberry32(9), { playbook: monsterPlaybook('brute') });
    // THEN
    assert.ok(step, 'the killer acts');
    assert.equal(step!.command.type, 'Attack', `${step!.command.type}: ${step!.rationale}`);
    const cmd = step!.command as Extract<Command, { type: 'Attack' }>;
    assert.deepEqual(cmd.targetIds, ['down']);
    assert.equal(cmd.options?.coupDeGrace, true);
    // AND — the engine honours the declaration
    r.d20(15);
    const events = r.do(cmd);
    assert.equal(evs(events, 'CoupDeGrace').length, 1);
  });
});

describe('brain — line of effect mirrors the engine', () => {
  /** A wall on x = 6 with a door in the gap at (6,5). */
  function walled(doorState: 'closed' | 'open') {
    const bf = arena(14, 12);
    for (let y = 1; y <= 10; y++) if (y !== 5) bf.blocked.push(`6,${y}`);
    bf.blocked = [...new Set(bf.blocked)];
    bf.doors = [{ id: 'door-1', cells: [{ x: 6, y: 5 }], state: doorState, rooms: ['west', 'east'] }];
    return bf;
  }

  function pike(doorState: 'closed' | 'open') {
    const st = encounter({ battlefield: walled(doorState), combatants: [
      pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: -5, maxHp: 60 }),
      monster('reacher', { pos: { x: 5, y: 5, elev: 0 }, role: 'soldier', initiativeBonus: 10, speed: 5, maxHp: 60, powers: [
        mba(10, '1d10+4', { id: 'reach-pike', name: 'Pike', area: { kind: 'melee', reach: 2, weapon: true } }),
      ] }),
    ] });
    const r = runner(st); r.start();
    return r;
  }

  it('a reach-2 monster does not swing through the closed door leaf', () => {
    // GIVEN — the hero is two squares away, with the door between
    const r = pike('closed');
    assert.equal(r.check({ type: 'Attack', actorId: 'reacher', powerId: 'reach-pike', targetIds: ['hero'] }).legal, false);
    // WHEN
    const res = turn(r, 'reacher');
    // THEN — every command was legal, and the door was opened before anything
    // swung through the doorway (never a pike through the stone)
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const types = res.commands.map(c => c.command.type);
    assert.ok(types.includes('OpenDoor'), `expected the door to be opened, got ${types.join(' > ')}`);
    if (evs(res.events, 'AttackDeclared').length) before(res.events, 'DoorOpened', 'AttackDeclared');
  });

  it('with the door open the same monster attacks', () => {
    // GIVEN
    const r = pike('open');
    // WHEN
    const res = turn(r, 'reacher');
    // THEN
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    assert.ok(evs(res.events, 'AttackDeclared').length >= 1, 'the pike reaches through the doorway');
  });
});
