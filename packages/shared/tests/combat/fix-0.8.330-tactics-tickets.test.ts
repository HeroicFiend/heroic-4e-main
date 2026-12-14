/**
 * 0.8.330 — a user's tactics tickets (tracker WsWmnyiuDTrt46rdx9X6, rVbW4vGDYo5ojsYDCW32).
 *
 * The room is the finale of YQ1b rebuilt from its seed (delve generator v11): an 8×7 hall (x 5–12, y 7–13) entered
 * from the south through a double door (x 9–10) at the head of a corridor four squares wide (x 8–11). The corridor is
 * wider than the doorway, so a stub of wall runs above each of its outer columns — between (8,13) and (8,14), and
 * between (11,13) and (11,14) — with floor on both sides. Bianxy hid in the corridor beside the doorway; the Id Fiend
 * (Large) stood in the hall to the north-west.
 *
 * RULES (quoted)
 *   PHB p.273 / RC, Line of Sight: "Pick a corner of your space and trace an imaginary line from that corner to any part
 *     of the target's space."
 *   RC p.219, Determining Cover: "Choose a corner of a square you occupy (or a corner of your attack's origin square) and
 *     trace imaginary lines from that corner to every corner of any one square the target occupies. If one or two of
 *     those lines are blocked by an obstacle or an enemy, the target has cover." … "A line isn't blocked if it runs
 *     along the edge of an obstacle's or an enemy's square."
 *   PHB p.279 (Combat Advantage): a defender "unable to see the attacker" grants combat advantage; RC p.217: "A
 *     creature must be able to see a target to gain combat advantage against it."
 *   RC, Stealth — Remaining Hidden: "Keep Out of Sight: If you no longer have any cover or concealment against an
 *     enemy, you don't remain hidden from that enemy." "Keep Still: If you move more than 2 squares during an action,
 *     you must make a new Stealth check with a −5 penalty." "Don't Attack: If you attack, you don't remain hidden."
 *   Sneak Attack (PHB Rogue): "Once per turn, when you have combat advantage against an enemy and hit that enemy with an
 *     attack using a weapon from the light blade, the crossbow, or the sling weapon group, you can deal extra damage."
 *   Deft Strike (PHB Rogue Attack 1): "Special: Before the attack, you can move up to 2 squares."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-tactics-tickets.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { buildTerrain, combatantsSee, coverFor, footprintCells, lineClear } from '../../src/combat/geometry.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Battlefield, Combatant, EncounterSetup, EncounterOptions, PowerDef, WeaponInfo, MonsterSetup, PcSetup } from '../../src/combat/types.js';
import { evs, monster, pc, power, runner, type EncounterEvent, type Runner } from './harness.js';

// ── The hall and its corridor (YQ1b, room 3) ────────────────────────────────────────────────────────────────

function hall(): Battlefield {
  const W = 16, H = 22;
  const open = new Set<string>();
  for (let y = 7; y <= 13; y++) for (let x = 5; x <= 12; x++) open.add(`${x},${y}`);
  for (let y = 14; y <= 19; y++) for (let x = 8; x <= 11; x++) open.add(`${x},${y}`);
  const blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!open.has(`${x},${y}`)) blocked.push(`${x},${y}`);
  // As the delve's map converter lays them: a wall segment on every edge between floor and rock, and the two stubs
  // between floor and floor where the wide corridor meets the narrower doorway. The doorway itself (x 9–10) is open.
  const walls: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }> = [];
  for (const k of open) {
    const [x, y] = k.split(',').map(Number);
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) if (!open.has(`${x + dx},${y + dy}`)) walls.push({ a: { x, y }, b: { x: x + dx, y: y + dy } });
  }
  walls.push({ a: { x: 8, y: 13 }, b: { x: 8, y: 14 } }, { a: { x: 11, y: 13 }, b: { x: 11, y: 14 } });
  return { width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: [], walls };
}

const HAND_CROSSBOW: WeaponInfo = { name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], properties: ['load free'], ranged: { normal: 10, long: 20 }, enhancement: 0 };
const SHORT_SWORD: WeaponInfo = { name: 'Short Sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 0 };
const ROGUE_ABILITIES = { str: 10, con: 12, dex: 18, int: 10, wis: 12, cha: 14 };

/** A ranged at-will with the hand crossbow (Sly Flourish's ranged half, as the sheet compiles it). */
function crossbowShot(): PowerDef {
  return power({
    id: 'crossbow-shot', name: 'Crossbow Shot', keywords: ['weapon'], kind: 'attack',
    area: { kind: 'ranged', range: 10, long: 20, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d6+4', type: [] } }],
  });
}

/** Deft Strike as the sheet compiles it for a rogue with a hand crossbow in hand (the "Ranged" half). */
function deftStrike(): PowerDef {
  return compilePcPower({
    id: 'deft-strike', name: 'Deft Strike', usage: 'At-Will', actionType: 'Standard Action',
    attackType: 'Ranged', rangeLine: 'Melee or Ranged weapon', keywords: ['Martial', 'Weapon'], className: 'Rogue',
    target: 'One creature', attackLine: 'Dexterity vs. AC', hitLine: '1[W] + Dexterity modifier damage.', missLine: null, effectLine: null,
    specialLine: 'Before the attack, you can move up to 2 squares.', requirementLine: 'You must be wielding a crossbow, a light blade, or a sling.',
    computedAttackBonus: 8, computedDamageExpression: '1d6+4', targetDefense: 'AC',
  } as unknown as PcPowerInput, { level: 1, abilities: ROGUE_ABILITIES, weaponDieExpr: '1d6', className: 'rogue' } as never).def;
}

const sneak = () => classFeaturesFor('rogue', 1, ['Sneak Attack']).triggers ?? [];

interface Scene { setup: EncounterSetup; r: Runner }

function scene(combatants: Array<PcSetup | MonsterSetup>, options: Partial<EncounterOptions> = {}, battlefield: Battlefield = hall()): Scene {
  const setup: EncounterSetup = {
    seed: 330, battlefield, combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true, ...options },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { setup, r };
}

function replays(s: Scene): void {
  const rep = replayEvents(s.setup, s.r.log, s.r.state.rngLog);
  const commands = s.r.log.map(e => e.body).filter(e => e.type === 'CommandExecuted' || e.type === 'CommandRejected');
  assert.deepEqual(rep.rejected, commands.flatMap((e, index) => e.type === 'CommandRejected' ? [{ index, command: e.command, reasons: e.reasons }] : []));
  assert.deepEqual(rep.state, s.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

const at = (c: Combatant, x: number, y: number): Combatant => ({ ...c, pos: { ...c.pos, x, y } });
const caLabel = (events: EncounterEvent[]): string | undefined => evs(events, 'AttackResolved')[0]?.terms.find(t => t.label.startsWith('combat advantage'))?.label;
const fired = (events: EncounterEvent[], label: string): number => evs(events, 'TriggerFired').filter(t => t.label === label).length;

function bianxy(over: Partial<PcSetup> = {}): PcSetup {
  return pc('bianxy', { name: 'Bianxy', className: 'rogue', pos: { x: 8, y: 15, elev: 0 }, initiativeBonus: 30, abilities: ROGUE_ABILITIES, weapon: HAND_CROSSBOW,
    skills: { Stealth: 10 } as never, powers: [crossbowShot(), deftStrike()], triggers: sneak(), features: ['sneakAttack'], ...over });
}
function idFiend(x: number, y: number): MonsterSetup {
  return monster('fiend', { name: 'Id Fiend', size: 'large', pos: { x, y, elev: 0 }, maxHp: 300, initiativeBonus: 0, defenses: { ac: 16, fort: 15, ref: 14, will: 14 } });
}

// ── 3. Line of sight and cover around the doorway's stub of wall ──────────────────────────────────────────────

describe('#3 cover and line of sight by the corner rule (Bianxy beside the doorway, the Id Fiend to the north-west)', () => {
  const s = scene([bianxy(), idFiend(6, 8)]);
  const t = buildTerrain(s.r.state.battlefield, []);
  const b = at(s.r.at('bianxy'), 8, 14), f = s.r.at('fiend');

  it('from (8,14) no square-centre line reaches the fiend (the old reading), but a corner line does', () => {
    for (const fc of footprintCells(f.pos, 2)) assert.equal(lineClear(t, { x: 8, y: 14 }, fc, 'sight', 'bianxy'), false, `centre line to ${fc.x},${fc.y}`);
    assert.equal(combatantsSee(t, b, f), true, 'her corner at the end of the wall stub sees into the hall');
    assert.equal(combatantsSee(t, f, b), true, 'and the fiend can see that corner of her');
  });

  it('she shoots it with no cover; it has only a corner of her: she has cover from it (a user\'s reading)', () => {
    assert.equal(coverFor(t, b, f), 'none', 'her corner sees every corner of one of its squares');
    assert.notEqual(coverFor(t, f, b), 'none', 'the stub blocks at least one line from each of its corners');
  });

  it('a wall segment now blocks cover lines: in the corridor below she is out of its sight entirely', () => {
    const lower = at(s.r.at('bianxy'), 8, 15);
    assert.equal(combatantsSee(t, lower, f), false);
    assert.equal(coverFor(t, f, lower), 'blocked');
  });

  it('a corner in the MIDDLE of a wall is no peephole: a creature behind a long thin wall is not seen through it', () => {
    // Two rooms side by side, a thin wall between them along x = 6 (floor on both sides), no doorway.
    const bf: Battlefield = { width: 12, height: 10, blocked: [], difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: [],
      walls: Array.from({ length: 10 }, (_, y) => ({ a: { x: 5, y }, b: { x: 6, y } })) };
    const tt = buildTerrain(bf, []);
    const west = { ...b, pos: { x: 5, y: 4, elev: 0 } }, east = { ...f, sizeCells: 1, pos: { x: 6, y: 1, elev: 0 } };
    assert.equal(combatantsSee(tt, west, east), false, 'a line along the wall does not slide from one room into the other');
    assert.equal(coverFor(tt, west, east), 'blocked');
  });
});

describe('#3 hiding behind the stub, shooting from it, and what gives her away', () => {
  it('she moves to (8,14) and hides; the shot is legal from there, with combat advantage for being unseen, Sneak Attack rides it, and then she is revealed (replays)', () => {
    // 0.8.340 (RC p.152): the stub's cover KEEPS her hidden; to hide in the first place she needs superior cover there.
    const s = scene([bianxy(), idFiend(6, 8)], {}, { ...hall(), superiorCover: ['8,14'] });
    s.r.do({ type: 'Move', actorId: 'bianxy', path: [{ x: 8, y: 14 }], mode: 'walk' });
    s.r.d20(20);
    s.r.do({ type: 'Hide', actorId: 'bianxy' });
    assert.equal(s.r.at('bianxy').status.hidden, true);
    const shot = { type: 'Attack' as const, actorId: 'bianxy', powerId: 'crossbow-shot', targetIds: ['fiend'] };
    assert.equal(s.r.check(shot).legal, true, s.r.check(shot).reasons.join(' | '));
    s.r.d20(15);
    const events = s.r.do(shot);
    assert.equal(evs(events, 'AttackResolved')[0].ca, true);
    assert.equal(caLabel(events), 'combat advantage (you are unseen)');
    assert.equal(fired(events, 'Sneak Attack'), 1, 'hit with combat advantage and a crossbow');
    assert.deepEqual(evs(events, 'Revealed').map(e => e.reason), ['attacked'], 'Don\'t Attack: she does not remain hidden');
    replays(s);
  });

  it('stepping into the doorway in the fiend\'s plain view gives her away; staying behind the stub does not', () => {
    // 0.8.340 (RC p.152): superior cover at (8,15) to become hidden; the stub's plain cover at (8,14) keeps her so.
    const into = scene([bianxy({ pos: { x: 8, y: 14, elev: 0 } }), idFiend(7, 8)], {}, { ...hall(), superiorCover: ['8,15'] });
    into.r.do({ type: 'Move', actorId: 'bianxy', path: [{ x: 8, y: 15 }], mode: 'walk' });
    into.r.d20(20);
    into.r.do({ type: 'Hide', actorId: 'bianxy' });
    const back = into.r.do({ type: 'Move', actorId: 'bianxy', path: [{ x: 8, y: 14 }], mode: 'walk' });
    assert.equal(evs(back, 'Revealed').length, 0, 'behind the stub she keeps cover from it');
    const step = into.r.do({ type: 'Move', actorId: 'bianxy', path: [{ x: 9, y: 14 }], mode: 'walk' });
    assert.deepEqual(evs(step, 'Revealed').map(e => e.reason), ['lost cover'], 'Keep Out of Sight: in the open doorway she has no cover from it');
    replays(into);
  });
});

// ── 4. Deft Strike: the seat picks the square; sight is judged from there ─────────────────────────────────────

describe('#4 Deft Strike: "Before the attack, you can move up to 2 squares"', () => {
  function hiddenDown(fiendAt: [number, number]): Scene {
    // 0.8.340 (RC p.152): superior cover at (8,16) so she can become hidden there under a fiend's plain view.
    const s = scene([bianxy({ pos: { x: 8, y: 17, elev: 0 }, controller: 'player:u1' }), idFiend(fiendAt[0], fiendAt[1])], { autoPlayerReactions: false }, { ...hall(), superiorCover: ['8,16'] });
    s.r.do({ type: 'Move', actorId: 'bianxy', path: [{ x: 8, y: 16 }], mode: 'walk' });
    s.r.d20(20);
    s.r.do({ type: 'Hide', actorId: 'bianxy' });
    assert.equal(s.r.at('bianxy').status.hidden, true);
    return s;
  }
  const deft = { type: 'Attack' as const, actorId: 'bianxy', powerId: 'deft-strike', targetIds: ['fiend'] };

  it('a target out of sight from where she stands, but in sight from a square the move reaches, can be named (it was refused)', () => {
    const s = hiddenDown([6, 8]);
    const t = buildTerrain(s.r.state.battlefield, []);
    assert.equal(combatantsSee(t, s.r.at('bianxy'), s.r.at('fiend')), false, 'not from (8,16)');
    assert.equal(s.r.check(deft).legal, true, s.r.check(deft).reasons.join(' | '));
    assert.equal(s.r.check({ ...deft, powerId: 'crossbow-shot' }).legal, false, 'a card with no move before it still needs sight from here');
  });

  it('the seat picks (8,14): the move keeps her behind the stub, so she is still hidden — combat advantage and an offered Sneak Attack; then revealed (replays)', () => {
    const s = hiddenDown([6, 8]);
    const opened = s.r.do(deft);
    const pick = evs(opened, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'moveDestination');
    assert.ok(pick && pick.kind === 'moveDestination', 'the seat is asked where to move');
    assert.ok(pick.candidates.some(c => c.x === 8 && c.y === 14));
    s.r.d20(15);
    const moved = s.r.do({ type: 'ChooseMoveDestination', actorId: 'bianxy', decisionId: pick.id, cell: { x: 8, y: 14 } });
    assert.equal(evs(moved, 'Revealed').length, 0, 'Keep Still: two squares or fewer; Keep Out of Sight: the stub still covers her');
    const hitWin = evs(moved, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'attackHit');
    assert.ok(hitWin && hitWin.kind === 'attackHit', 'the hit window offers Sneak Attack');
    assert.equal(hitWin.declineLabel, 'Save it for a later hit');
    const took = s.r.do({ type: 'React', actorId: 'bianxy', decisionId: hitWin.id, powerId: hitWin.options[0].powerId });
    const all = [...moved, ...took];
    assert.equal(caLabel(all), 'combat advantage (you are unseen)');
    assert.equal(fired(all, 'Sneak Attack'), 1);
    assert.deepEqual(evs(all, 'Revealed').map(e => e.reason), ['attacked']);
    assert.deepEqual([s.r.at('bianxy').pos.x, s.r.at('bianxy').pos.y], [8, 14]);
    replays(s);
  });

  it('the seat picks a square still out of sight: the attack is lost, and says it was the line of sight', () => {
    const s = hiddenDown([6, 8]);
    const pick = evs(s.r.do(deft), 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'moveDestination');
    assert.ok(pick && pick.kind === 'moveDestination');
    const moved = s.r.do({ type: 'ChooseMoveDestination', actorId: 'bianxy', decisionId: pick.id, cell: { x: 8, y: 15 } });
    assert.match(evs(moved, 'AttackLost')[0]?.reason ?? '', /no line of sight to Id Fiend from where the move ended/);
    replays(s);
  });

  it('the seat picks the open doorway in the fiend\'s plain view: the move gives her away first — no combat advantage, no Sneak Attack (replays)', () => {
    const s = hiddenDown([7, 8]);
    const pick = evs(s.r.do(deft), 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'moveDestination');
    assert.ok(pick && pick.kind === 'moveDestination');
    s.r.d20(15);
    const moved = s.r.do({ type: 'ChooseMoveDestination', actorId: 'bianxy', decisionId: pick.id, cell: { x: 9, y: 14 } });
    assert.deepEqual(evs(moved, 'Revealed').map(e => e.reason), ['lost cover']);
    assert.equal(evs(moved, 'AttackResolved')[0].ca, false);
    assert.equal(evs(moved, 'DecisionOpened').filter(e => e.decision.kind === 'attackHit').length, 0, 'nothing to offer without combat advantage');
    replays(s);
  });
});

// ── 5 & 6. Charging into a flanking square past hazardous terrain ───────────────────────────────────────────

/** The charger at (4,5), the drake at (8,5) with the paladin on its far side (9,5): the flanking square is (7,5). */
function chargeScene(over: { hazard?: string[]; blocked?: string[]; difficult?: string[]; glintX?: number } = {}, options: Partial<EncounterOptions> = {}): Scene {
  const bf: Battlefield = { ...open(14, 10), hazard: over.hazard ?? [], blocked: over.blocked ?? [], difficult: over.difficult ?? [], hazardDamage: Object.fromEntries((over.hazard ?? []).map(k => [k, { amount: 5, type: 'fire' }])) };
  return scene([
    pc('glint', { pos: { x: over.glintX ?? 4, y: 5, elev: 0 }, initiativeBonus: 30, speed: 6, maxHp: 60 }),
    pc('sorin', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 20 }),
    monster('drake', { pos: { x: 8, y: 5, elev: 0 }, maxHp: 200, initiativeBonus: 0 }),
  ], options, bf);
}
const flanked = (events: EncounterEvent[]): boolean => !!evs(events, 'AttackResolved')[0]?.terms.some(t => /flanking/.test(t.label));

describe('#5 a charge into the flanking square: the seat names the square, the engine finds the route', () => {
  it('the drag drew a straight line through a hazard; a clean route to the same square exists — the charge takes it and flanks (replays)', () => {
    const s = chargeScene({ hazard: ['6,5'] });
    const cmd = { type: 'Charge' as const, actorId: 'glint', targetId: 'drake', path: [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }] };
    const leg = s.r.check(cmd);
    assert.equal(leg.legal, true, leg.reasons.join(' | '));
    assert.equal(leg.preview?.entersHazard ?? null, null, 'the route keeps out of the hazard');
    s.r.d20(15);
    const events = s.r.do(cmd);
    const charged = evs(events, 'Charged')[0];
    assert.deepEqual(charged.path.at(-1), { x: 7, y: 5 }, 'it ends in the square the seat named');
    assert.ok(!charged.path.some(p => p.x === 6 && p.y === 5), 'and never enters the hazard');
    assert.equal(flanked(events), true, 'the attack flanks with the paladin');
    assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId === 'glint').length, 0, 'no hazard damage');
    replays(s);
  });

  it('a drawn route that does not close in with every square (the ruler went round) is replaced by one that does', () => {
    const s = chargeScene();
    const drawn = [{ x: 4, y: 6 }, { x: 5, y: 6 }, { x: 6, y: 6 }, { x: 7, y: 5 }];
    const leg = s.r.check({ type: 'Charge', actorId: 'glint', targetId: 'drake', path: drawn });
    assert.equal(leg.legal, true, leg.reasons.join(' | '));
    assert.equal(leg.cost.squares, 3, 'three squares, each one closer');
  });

  it('with no route to the square at all, the charge is still refused in its own words', () => {
    const s = chargeScene({ blocked: ['6,4', '6,5', '6,6'] });
    const leg = s.r.check({ type: 'Charge', actorId: 'glint', targetId: 'drake', path: [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }] });
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' | '), /blocked/);
  });
});

describe('#6 terrain does not forbid a charge (RC p.240 names none); a hazard is entered only once the seat accepts it', () => {
  it('every route crosses the hazard: the charge asks (refused, the hazard named); accepted, it charges through, takes the hazard and swings (replays)', () => {
    const s = chargeScene({ hazard: ['6,4', '6,5', '6,6'] });
    const cmd = { type: 'Charge' as const, actorId: 'glint', targetId: 'drake', path: [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }] };
    const ask = s.r.check(cmd);
    assert.equal(ask.legal, false);
    assert.match(ask.reasons.join(' | '), /hazardous terrain/);
    assert.ok(ask.preview?.entersHazard, 'the preview names the hazardous square, so the seat can be asked');
    const accepted = { ...cmd, acceptHazard: true };
    assert.equal(s.r.check(accepted).legal, true, s.r.check(accepted).reasons.join(' | '));
    s.r.d20(15);
    const events = s.r.do(accepted);
    assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'glint'), 'the hazard bites');
    assert.equal(evs(events, 'AttackResolved').length, 1, 'and the charge still ends with its attack');
    replays(s);
  });

  it('difficult terrain costs its squares against the charge: within the speed it charges, beyond it the charge is refused', () => {
    const near = chargeScene({ difficult: ['5,5', '6,5'] });
    assert.equal(near.r.check({ type: 'Charge', actorId: 'glint', targetId: 'drake', path: [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }] }).legal, true, 'cost 5 of speed 6');
    const mire = ['4,4', '4,5', '4,6', '5,4', '5,5', '5,6', '6,4', '6,5', '6,6', '7,4', '7,5', '7,6'];
    const full = chargeScene({ difficult: mire });
    const leg = full.r.check({ type: 'Charge', actorId: 'glint', targetId: 'drake', path: [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }] });
    assert.equal(leg.legal, true, `cost 6 of speed 6: ${leg.reasons.join(' | ')}`);
    const beyond = chargeScene({ difficult: mire, glintX: 3 });
    const refused = beyond.r.check({ type: 'Charge', actorId: 'glint', targetId: 'drake', path: [{ x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }] });
    assert.equal(refused.legal, false);
    assert.match(refused.reasons.join(' | '), /a charge moves up to your speed \(6\); the path costs 8/);
  });
});

// ── 1. An attacker the target cannot see ─────────────────────────────────────────────────────────────────────

const CLOUD_TEXT = 'The burst creates a cloud of darkness that remains in place until the end of your next turn. '
  + 'The cloud blocks line of sight, squares within it are totally obscured, and creatures entirely within it are '
  + 'blinded until they exit. You are immune to these effects.';
function cloudOfDarkness(): PowerDef {
  return compilePcPower({
    id: 'cloud-of-darkness', name: 'Cloud of Darkness', usage: 'Encounter', actionType: 'Minor Action',
    attackType: 'Close', rangeLine: 'Close burst 1', keywords: [], className: 'Drow Racial', level: null,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: CLOUD_TEXT,
    triggerLine: null, specialLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility',
  } as unknown as PcPowerInput, { level: 1, abilities: ROGUE_ABILITIES } as never).def;
}
const open = (w = 14, h = 10): Battlefield => ({ width: w, height: h, blocked: [], difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: [] });

describe('#1 "creatures that can\'t be seen ... are granted CA by enemies" (PHB p.279: a defender unable to see the attacker)', () => {
  function drowScene(): Scene {
    return scene([
      pc('drow', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, weapon: HAND_CROSSBOW, powers: [cloudOfDarkness(), crossbowShot()] }),
      pc('ally', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, weapon: HAND_CROSSBOW, powers: [crossbowShot()] }),
      monster('far', { pos: { x: 9, y: 4, elev: 0 }, maxHp: 200, initiativeBonus: 0 }),
    ], {}, open());
  }

  it('the drow shoots out of her own Cloud of Darkness: the target cannot see her, so she has combat advantage (replays)', () => {
    const s = drowScene();
    s.r.do({ type: 'UsePower', actorId: 'drow', powerId: 'cloud-of-darkness' });
    s.r.d20(10);
    const events = s.r.do({ type: 'Attack', actorId: 'drow', powerId: 'crossbow-shot', targetIds: ['far'] });
    assert.equal(evs(events, 'AttackResolved')[0].ca, true);
    assert.equal(caLabel(events), 'combat advantage (the target cannot see you)');
    replays(s);
  });

  it('her ally inside the cloud is not her: blinded, its sight cut by the cloud, it has no shot to gain anything with', () => {
    const s = drowScene();
    s.r.do({ type: 'UsePower', actorId: 'drow', powerId: 'cloud-of-darkness' });
    s.r.endTurn();
    assert.equal(s.r.turn(), 'ally');
    const shot = { type: 'Attack' as const, actorId: 'ally', powerId: 'crossbow-shot', targetIds: ['far'] };
    assert.deepEqual(s.r.check(shot).reasons, ['no line of sight to far']);
    replays(s);
  });

  it('a blinded attacker gains no combat advantage from an unseeing target (RC p.217: "must be able to see a target")', () => {
    const s = scene([
      pc('blind', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, weapon: SHORT_SWORD, powers: [power({
        id: 'jab', name: 'Jab', keywords: ['weapon'], kind: 'attack', area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }] })] }),
      monster('foe', { pos: { x: 5, y: 4, elev: 0 }, maxHp: 200, initiativeBonus: 0 }),
    ], {}, { ...open(), totalConcealment: ['4,4'] });
    s.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'blind', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter' } });
    s.r.d20(10);
    const events = s.r.do({ type: 'Attack', actorId: 'blind', powerId: 'jab', targetIds: ['foe'] });
    assert.equal(evs(events, 'AttackResolved')[0].ca, false, 'the foe cannot see into the dark square, but the attacker cannot see at all');
    replays(s);
  });

  it('a creature in a totally obscured square attacking out of it has combat advantage; not against a target whose blindsight reaches it', () => {
    const dark: Battlefield = { ...open(), totalConcealment: ['4,4'] };
    const s = scene([
      pc('lurker', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, weapon: HAND_CROSSBOW, powers: [crossbowShot()] }),
      monster('plain', { pos: { x: 9, y: 4, elev: 0 }, maxHp: 200, initiativeBonus: 0 }),
      monster('bat', { pos: { x: 9, y: 6, elev: 0 }, maxHp: 200, initiativeBonus: 0, passives: { traits: ['blindsight'], senseRanges: { blindsight: 10 } } } as never),
    ], {}, dark);
    s.r.d20(10);
    const a = s.r.do({ type: 'Attack', actorId: 'lurker', powerId: 'crossbow-shot', targetIds: ['plain'] });
    assert.equal(caLabel(a), 'combat advantage (the target cannot see you)');
    s.r.do({ type: 'SpendActionPoint', actorId: 'lurker' });
    s.r.d20(10);
    const b = s.r.do({ type: 'Attack', actorId: 'lurker', powerId: 'crossbow-shot', targetIds: ['bat'] });
    assert.equal(evs(b, 'AttackResolved')[0].ca, false, 'blindsight perceives it');
    replays(s);
  });
});

// ── 2. Sneak Attack is offered, not spent on its own ───────────────────────────────────────────────────────────

function stab(): PowerDef {
  return power({
    id: 'stab', name: 'Stab', keywords: ['weapon'], kind: 'attack', area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '1d6+4', type: [] } }],
  });
}
const ONE_TWO_HIT = '1[W] damage. If you hit both targets, you can deal your Sneak Attack damage to each target instead of just one.';
function oneTwoPunch(): PowerDef {
  return compilePcPower({
    id: 'one-two-punch', name: 'One-Two Punch', usage: 'Encounter', actionType: 'Standard action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
    keywords: ['Martial', 'Rattling', 'Weapon'], className: 'Rogue', target: 'One or two creatures', attackLine: 'Dexterity vs. AC', hitLine: ONE_TWO_HIT,
    missLine: null, effectLine: null, specialLine: null, requirementLine: 'You must be wielding a light blade.',
    computedAttackBonus: 8, computedDamageExpression: '1d6', targetDefense: 'AC',
  } as unknown as PcPowerInput, { level: 1, abilities: ROGUE_ABILITIES, weaponDieExpr: '1d6', className: 'rogue' } as never).def;
}

describe('#2 Sneak Attack is offered to a seat (use it now, or hold it for a later hit)', () => {
  function rogueScene(controller: string, extra: MonsterSetup[] = []): Scene {
    const s = scene([
      pc('rogue', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, controller, className: 'rogue', weapon: SHORT_SWORD, abilities: ROGUE_ABILITIES,
        powers: [stab(), oneTwoPunch()], triggers: sneak(), features: ['sneakAttack'] }),
      monster('a', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 200, initiativeBonus: 0 }),
      ...extra,
    ], { autoPlayerReactions: false }, open());
    for (const id of ['a', ...extra.map(m => m.id)]) s.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    return s;
  }
  const hitWindow = (events: EncounterEvent[]) => evs(events, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'attackHit' && d.options.some(o => o.label === 'Sneak Attack'));

  it('held on the first hit, the turn\'s Sneak Attack is still there for the action point\'s hit (replays)', () => {
    const s = rogueScene('player:u1');
    s.r.d20(15);
    const first = s.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'stab', targetIds: ['a'] });
    const w1 = hitWindow(first);
    assert.ok(w1 && w1.kind === 'attackHit');
    assert.equal(w1.declineLabel, 'Save it for a later hit');
    assert.ok(w1.timeoutUses, 'a window left unanswered uses it');
    const held = s.r.do({ type: 'DeclineReaction', actorId: 'rogue', decisionId: w1.id });
    assert.equal(fired([...first, ...held], 'Sneak Attack'), 0);
    s.r.do({ type: 'SpendActionPoint', actorId: 'rogue' });
    s.r.d20(15);
    const second = s.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'stab', targetIds: ['a'] });
    const w2 = hitWindow(second);
    assert.ok(w2 && w2.kind === 'attackHit', 'offered again: holding it spent nothing');
    const used = s.r.do({ type: 'React', actorId: 'rogue', decisionId: w2.id, powerId: w2.options[0].powerId });
    assert.equal(fired(used, 'Sneak Attack'), 1);
    replays(s);
  });

  it('a window that lapses uses it; the brain takes it on the hit, as before (replays)', () => {
    const s = rogueScene('player:u1');
    s.r.d20(15);
    const w = hitWindow(s.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'stab', targetIds: ['a'] }));
    assert.ok(w);
    const lapsed = s.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: w.id, choice: 'default' });
    assert.equal(fired(lapsed, 'Sneak Attack'), 1);
    replays(s);
    const bot = rogueScene('brain');
    bot.r.d20(15);
    const auto = bot.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'stab', targetIds: ['a'] });
    assert.equal(hitWindow(auto), undefined);
    assert.equal(fired(auto, 'Sneak Attack'), 1);
    replays(bot);
  });

  it('One-Two Punch: both targets hit; the seat is offered it on each and takes both (replays)', () => {
    const s = rogueScene('player:u1', [monster('b', { pos: { x: 3, y: 4, elev: 0 }, maxHp: 200, initiativeBonus: 0 })]);
    s.r.d20(15, 15);
    let events = s.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'one-two-punch', targetIds: ['a', 'b'] });
    let taken = 0;
    for (let guard = 0; guard < 4; guard++) {
      const w = hitWindow(events);
      if (!w || !s.r.state.pendingDecisions.some(d => d.id === w.id)) break;
      events = s.r.do({ type: 'React', actorId: 'rogue', decisionId: w.id, powerId: w.options[0].powerId });
      taken += fired(events, 'Sneak Attack');
    }
    assert.equal(taken, 2, 'the card lifts the once-per-turn limit when both are hit');
    replays(s);
  });
});
