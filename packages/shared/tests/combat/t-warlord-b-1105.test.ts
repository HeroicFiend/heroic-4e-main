/**
 * 0.8.351 — T-WARLORD-B: a user's three warlord tickets (Nov 4, veteran L1 delves, a party of three run from one seat).
 *
 *  1. 79Oue9lWs5vDCkIkk91v — "'Direct the Strike' says it has range of 10 in the description, but game is only allowing a
 *     range of 5." Printed (prod bfaf4024…, Warlord Attack 1): "Attack Type: Ranged 5. Target: One ally. Effect: The target
 *     makes a basic attack as a free action against an enemy of your choice that you can see and is within 10 squares of
 *     you." The 5 is the ALLY's range, the 10 the ENEMY's. The record: the warlord stood 6 squares from the nearest ally,
 *     moved, and the power then worked. The engine matches the card — pinned here, nothing changed.
 *  2. HZheSSKEqbAGSrVNIHjb — "Ledo's 'vengeance is mine' didn't allow him to attack because he wasn't close enough for a
 *     melee attack. He was using a bow." Printed (prod 5ba15090…, Warlord Attack 1, Personal, Trigger: An enemy hits you):
 *     "Effect: You make A BASIC ATTACK against the triggering enemy, and one ally within 5 squares of you can move his or
 *     her speed and make a MELEE basic attack against the triggering enemy as a free action." "A basic attack" is melee or
 *     ranged (PHB p.287); the record's note was "cannot make its Melee Basic Attack here … and has no card to swing".
 *  3. qRiU1Oyou7dGatDjqRQl — "Fearless Rescue didn't trigger on Boring Fighter falling to zero hp." Printed (prod 99d8b888…,
 *     Warlord Attack 1, Daily, Immediate Reaction, Melee weapon): "Trigger: An enemy within 5 squares of you reduces an ally
 *     to 0 hit points or fewer. Target: The triggering enemy. Effect: Before the attack, you can move to the nearest square
 *     from which you can attack the target. Attack: Strength + 1 vs. AC. Hit: 2[W] + Strength modifier damage. Effect: The
 *     ally can spend a healing surge and regains an additional 1d6 hit points for every opportunity attack you provoke while
 *     moving to the target." The trigger head was "not understood" (the record's compiled card), so it was never offered.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-warlord-b-1105.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Decision, EncounterSetup, PcSetup, MonsterSetup, PowerDef, Effect } from '../../src/combat/types.js';
import { arena, evs, mba, rba, monster, monsterAttack, pc, longbow, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 14, int: 14, wis: 10, cha: 12 };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'At-Will', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 1, ...over,
  };
}

/** The three cards as prod prints them (fields of bfaf4024…, 5ba15090…, 99d8b888…). */
const directTheStrike = (): PowerDef => compilePcPower(card({
  name: 'Direct the Strike', className: 'Warlord', keywords: ['Martial'], attackType: 'Ranged 5', rangeLine: 'Ranged 5',
  target: 'One ally', effectLine: 'The target makes a basic attack as a free action against an enemy of your choice that you can see and is within 10 squares of you.',
}), { level: 1, abilities: AB }).def;
const vengeanceIsMine = (): PowerDef => compilePcPower(card({
  name: 'Vengeance is Mine', usage: 'Encounter', actionType: 'Immediate Reaction', className: 'Warlord', keywords: ['Martial'],
  attackType: 'Personal', rangeLine: 'Personal', triggerLine: 'An enemy hits you',
  effectLine: 'You make a basic attack against the triggering enemy, and one ally within 5 squares of you can move his or her speed and make a melee basic attack against the triggering enemy as a free action.',
}), { level: 1, abilities: AB }).def;
const fearlessFields = { ' Effect': 'The ally can spend a healing surge and regains an additional 1d6 hit points for every opportunity attack you provoke while moving to the target.' };
const fearlessCard = (): PcPowerInput => card({
  name: 'Fearless Rescue', usage: 'Daily', actionType: 'Immediate Reaction', className: 'Warlord', keywords: ['Healing', 'Martial', 'Weapon'],
  attackType: 'Melee weapon', rangeLine: 'Melee weapon', triggerLine: 'An enemy within 5 squares of you reduces an ally to 0 hit points or fewer',
  target: 'The triggering enemy', attackLine: 'Strength + 1 vs. AC', hitLine: '2[W] + Strength modifier damage.', targetDefense: 'AC', computedAttackBonus: 7,
  effectLine: 'Before the attack, you can move to the nearest square from which you can attack the target.', ...stageLinesFrom(fearlessFields),
});
const fearlessRescue = (): PowerDef => compilePcPower(fearlessCard(), { level: 1, abilities: AB }).def;

const setupOf = (combatants: Array<PcSetup | MonsterSetup>, auto: boolean, w = 16, h = 12): EncounterSetup => ({
  seed: 42, battlefield: arena(w, h), combatants, objects: [],
  options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
});
function board(combatants: Array<PcSetup | MonsterSetup>, auto: boolean): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(combatants, auto);
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  const commands = b.r.log.map(e => e.body).filter(e => e.type === 'CommandExecuted' || e.type === 'CommandRejected');
  assert.deepEqual(rep.rejected, commands.flatMap((e, index) => e.type === 'CommandRejected' ? [{ index, command: e.command, reasons: e.reasons }] : []));
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
const lastOpen = (r: Runner, kind: Decision['kind']): Decision => {
  const d = [...r.state.pendingDecisions].reverse().find(x => x.kind === kind);
  assert.ok(d, `a ${kind} window is open: ${JSON.stringify(r.state.pendingDecisions.map(x => x.kind))}`);
  return d!;
};
const notes = (r: Runner): string[] => evs(r.log, 'Note').map(n => n.text);

// ── 1. Direct the Strike ────────────────────────────────────────────────────

describe('0.8.351 T-WARLORD-B #1 — Direct the Strike: Ranged 5 is the ally, "within 10 squares" is the enemy (79Oue9lW)', () => {
  it('compiles the ally at range 5 and the enemy pick within 10 of the warlord', () => {
    const d = directTheStrike();
    assert.deepEqual(d.area, { kind: 'ranged', range: 5 });
    assert.equal(d.targets.filter, 'ally');
    const use = d.effect.find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }>;
    assert.deepEqual(use.pick, { side: 'enemy', within: 10, seen: true, anyBasic: true });
  });

  // Warlord (2,5). An archer ally 5 squares away at (7,5) (or 6 at (8,5)); an orc 8 squares from the warlord at (10,5);
  // a far goblin 11 squares from the warlord at (13,5) — within the archer's bow, outside the card's 10.
  const field = (allyAt: number) => board([
    pc('lord', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [directTheStrike(), mba(3, '1d8')] }),
    pc('archer', { pos: { x: allyAt, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 15, className: 'ranger', weapon: longbow, powers: [mba(3, '1d4'), rba(6, '1d10+2')] }),
    monster('orc', { pos: { x: 10, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
    monster('goblin', { pos: { x: 13, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 30 }),
  ], false);

  it('an ally 6 squares away is out of the power\'s range (the record: the warlord had to move first)', () => {
    const b = field(8);
    const res = b.r.tryDo({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['archer'] });
    assert.equal(res.legality.legal, false);
  });

  it('an ally 5 squares away shoots an enemy 8 squares from the warlord; the goblin 11 squares away is not offered', () => {
    const b = field(7);
    b.r.d20(18);
    const ev = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['archer'] });
    const open = b.r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    // Only the orc qualifies, so no window is needed: the swing goes straight at it.
    assert.equal(open, undefined, 'one creature qualifies — no pick to make');
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'archer');
    assert.ok(swing, 'the archer shoots');
    assert.equal(swing!.powerName, 'Ranged Basic Attack');
    assert.deepEqual(swing!.targetIds, ['orc']);
    replayOk(b);
  });
});

// ── 2. Vengeance is Mine ────────────────────────────────────────────────────

describe('0.8.351 T-WARLORD-B #2 — Vengeance is Mine: "a basic attack" is melee or ranged (HZheSSKE)', () => {
  it('compiles the warlord\'s swing as either basic attack and the ally\'s as melee', () => {
    const v = vengeanceIsMine();
    const own = v.effect[0] as Extract<Effect, { kind: 'usePower' }>;
    assert.equal(own.kind, 'usePower');
    assert.deepEqual({ power: own.power, who: own.who, anyBasic: own.anyBasic }, { power: '$mba', who: 'triggering', anyBasic: true });
    const granted = v.effect[1] as Extract<Effect, { kind: 'grantedAction' }>;
    const allySwing = granted.effects.find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }>;
    assert.equal(allySwing.power, '$mba');
    assert.equal(allySwing.anyBasic, undefined, '"make a MELEE basic attack" stays melee');
    assert.deepEqual(v.trigger && { when: v.trigger.when, who: v.trigger.who }, { when: 'hit', who: 'enemy' });
  });

  it('the generic shapes: "makes a basic attack" is either, "a melee/ranged basic attack" is that one', () => {
    const read = (t: string) => parseEffectText(t, { who: 'power', keywords: [] }).effects.find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }>;
    assert.equal(read('One ally within 10 squares of you can make a basic attack against the target as a free action.').anyBasic, true);
    assert.equal(read('One ally can make a melee basic attack against the target as a free action.').anyBasic, undefined);
    const r = read('One ally can make a ranged basic attack against the target as a free action.');
    assert.deepEqual({ power: r.power, anyBasic: r.anyBasic }, { power: '$rba', anyBasic: undefined });
  });

  // The warlord with a longbow at (2,5); a goblin sniper (shortbow, ranged 15) 7 squares away at (9,5), or one with a club
  // adjacent at (3,5).
  const field = (enemyAt: number, auto: boolean) => board([
    pc('ledo', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, className: 'warlord', abilities: AB, weapon: longbow,
      powers: [vengeanceIsMine(), mba(3, '1d4'), rba(5, '1d10+2')] }),
    pc('fighter', { pos: { x: 14, y: 10, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, powers: [mba(6, '1d8+4')] }),
    // Beside the warlord it clubs him (a ranged attack there would provoke first); from afar it shoots.
    monster('sniper', { pos: { x: enemyAt, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 40,
      powers: [enemyAt === 3 ? monsterAttack('Club', 20, 'ac', '4', { basic: 'melee' }) : monsterAttack('Shortbow', 20, 'ac', '4', { area: { kind: 'ranged', range: 15, long: 30 } })] }),
  ], auto);

  const hitLedo = (b: { r: Runner }): Decision => {
    assert.equal(b.r.turn(), 'sniper');
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'sniper', powerId: b.r.at('sniper').powers[0].def.id, targetIds: ['ledo'] });
    const w = lastOpen(b.r, 'reaction');
    assert.equal(w.forId, 'ledo');
    return w;
  };

  it('seven squares from the enemy, the warlord shoots it with his Ranged Basic Attack (it used to be "cannot make its Melee Basic Attack here")', () => {
    const b = field(9, false);
    const w = hitLedo(b);
    b.r.d20(16);
    const ev = b.r.do({ type: 'React', actorId: 'ledo', decisionId: w.id, powerId: 'vengeance-is-mine' });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'ledo');
    assert.ok(swing, `the warlord attacks — notes: ${JSON.stringify(notes(b.r))}`);
    assert.equal(swing!.powerName, 'Ranged Basic Attack');
    assert.deepEqual(swing!.targetIds, ['sniper']);
    assert.ok(!notes(b.r).some(t => /has no card to swing/.test(t)));
    replayOk(b);
  });

  it('beside the enemy the seat is offered both basic attacks — melee first — and the bow can be picked', () => {
    const b = field(3, false);
    const w = hitLedo(b);
    b.r.do({ type: 'React', actorId: 'ledo', decisionId: w.id, powerId: 'vengeance-is-mine' });
    const pick = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.equal(pick.forId, 'ledo');
    assert.deepEqual(pick.options.map(o => o.label), ['Melee Basic Attack', 'Ranged Basic Attack']);
    b.r.d20(16);
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'ledo', decisionId: pick.id, option: '1' });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'ledo');
    assert.equal(swing?.powerName, 'Ranged Basic Attack');
    replayOk(b);
  });

  it('with automatic reactions, beside the enemy, the melee basic attack is made as before', () => {
    const b = field(3, true);
    b.r.d20(15, 16);
    const ev = b.r.do({ type: 'Attack', actorId: 'sniper', powerId: b.r.at('sniper').powers[0].def.id, targetIds: ['ledo'] });
    const swing = evs([...ev, ...b.r.log], 'AttackDeclared').find(a => a.attackerId === 'ledo');
    assert.equal(swing?.powerName, 'Melee Basic Attack');
    replayOk(b);
  });
});

// ── 3. Fearless Rescue ──────────────────────────────────────────────────────

describe('0.8.351 T-WARLORD-B #3 — Fearless Rescue: "an enemy within 5 squares of you reduces an ally to 0 hit points" (qRiU1Oyo)', () => {
  it('compiles the trigger (the ally\'s drop, its cause an enemy within 5 squares of the warlord) and the move to the nearest attack square', () => {
    const c = compilePcPower(fearlessCard(), { level: 1, abilities: AB });
    const f = c.def;
    assert.deepEqual(f.trigger && { when: f.trigger.when, filter: f.trigger.filter }, { when: 'allyDrops', filter: { range: 5, rangeTo: 'cause', causeIsEnemy: true } });
    assert.deepEqual(f.before, [{ kind: 'move', squares: 'any', destination: 'adjacentToTarget', nearest: true, optional: true, who: 'self', timing: 'before' }]);
    assert.ok(!c.notAutomated.some(n => /trigger not understood|nearest square/.test(n)), JSON.stringify(c.notAutomated));
    // The ally's surge line (a second, indented Effect): reported here in 0.8.351; 0.8.353 (T-WARLORD-C) compiles it — the
    // fallen ally's seat is offered the surge (t-warlord-c-1106.test.ts #4).
    assert.ok(!c.notAutomated.some(n => /a second Effect line/.test(n)), JSON.stringify(c.notAutomated));
    assert.ok(f.effect.some(e => e.kind === 'choose' && e.who === 'triggeringAlly'), JSON.stringify(f.effect));
  });

  it('the generic heads: the cause\'s range, the ally\'s range, adjacency, "a creature", and the refusals', () => {
    const t = (s: string) => parseTriggerText(s);
    assert.deepEqual(t('An enemy within 5 squares of you reduces an ally to 0 hit points or fewer'), { when: 'allyDrops', who: 'self', filter: { range: 5, rangeTo: 'cause', causeIsEnemy: true } });
    assert.deepEqual(t('An enemy adjacent to you reduces an ally to 0 hit points'), { when: 'allyDrops', who: 'self', filter: { adjacent: true, rangeTo: 'cause', causeIsEnemy: true } });
    assert.deepEqual(t('An enemy reduces an ally within 10 squares of you to 0 hit points or fewer'), { when: 'allyDrops', who: 'self', filter: { range: 10, causeIsEnemy: true } });
    assert.deepEqual(t('An enemy reduces an ally you can see to 0 hit points'), { when: 'allyDrops', who: 'self', filter: { causeIsEnemy: true, seesSubject: true } });
    assert.deepEqual(t('A creature reduces an ally to 0 hit points'), { when: 'allyDrops', who: 'self' });
    // Positions on both nouns cannot share one filter.
    assert.equal(t('An enemy within 5 squares of you reduces an ally adjacent to you to 0 hit points'), null);
    // The passive spellings keep their old reading (the range is the ally's).
    assert.deepEqual(t('An ally within 5 squares of you drops to 0 hit points or fewer'), { when: 'allyDrops', who: 'self', filter: { range: 5 } });
  });

  // Warlord (2,5). Fighter (6,5) with 8 hit points (the orc's club deals 8); an orc beside it at (7,5): 5 squares from the warlord (or 6 at (8,5),
  // the fighter then at (7,5)). The warlord must close in to attack: the nearest squares beside the orc are offered.
  const field = (orcX: number, auto: boolean) => board([
    pc('bledo', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, className: 'warlord', abilities: AB, speed: 6,
      powers: [fearlessRescue(), mba(5, '1d8+3')] }),
    pc('fighter', { pos: { x: orcX - 1, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, maxHp: 8, powers: [mba(6, '1d8+4')] }),
    monster('orc', { pos: { x: orcX, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 40, powers: [monsterAttack('Club', 20, 'ac', '8', { basic: 'melee' })] }),
  ], auto);
  const dropFighter = (b: { r: Runner }): void => {
    assert.equal(b.r.turn(), 'orc');
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'orc', powerId: b.r.at('orc').powers[0].def.id, targetIds: ['fighter'] });
    // 0.8.353 (T-WARLORD-C): on autopilot Fearless Rescue spends the fallen fighter's surge in the same breath — the drop is read off its event.
    assert.ok(evs(b.r.log, 'DamageApplied').some(d => d.targetId === 'fighter' && d.hpAfter <= 0), 'the fighter drops');
  };

  it('the orc 5 squares away drops the fighter: Fearless Rescue is offered, the warlord moves beside the orc and swings', () => {
    const b = field(7, false);
    dropFighter(b);
    const w = lastOpen(b.r, 'reaction');
    assert.equal(w.forId, 'bledo');
    assert.ok((w as Extract<Decision, { kind: 'reaction' }>).options.some(o => o.powerId === 'fearless-rescue'), JSON.stringify(w));
    b.r.do({ type: 'React', actorId: 'bledo', decisionId: w.id, powerId: 'fearless-rescue' });
    const mv = lastOpen(b.r, 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.equal(mv.forId, 'bledo');
    // The nearest squares beside the orc (7,5), from (2,5): the three on column 6 are 4 squares away; the fighter holds (6,5).
    const cells = mv.candidates.map(c => `${c.x},${c.y}`).sort();
    assert.ok(cells.length >= 1 && cells.every(k => k.startsWith('6,')), JSON.stringify(cells));
    assert.ok(!cells.includes('2,5'), 'standing still is not a square from which the warlord can attack');
    b.r.d20(17);
    const ev = b.r.do({ type: 'ChooseMoveDestination', actorId: 'bledo', decisionId: mv.id, cell: mv.candidates[0] });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'bledo');
    assert.ok(swing, 'the warlord attacks the triggering enemy');
    assert.deepEqual(swing!.targetIds, ['orc']);
    assert.equal(swing!.powerName, 'Fearless Rescue');
    replayOk(b);
  });

  it('an orc 6 squares from the warlord drops the fighter: no window (the trigger\'s 5 squares are to the enemy)', () => {
    const b = field(8, false);
    dropFighter(b);
    assert.ok(!b.r.state.pendingDecisions.some(d => d.kind === 'reaction' && d.forId === 'bledo'), JSON.stringify(b.r.state.pendingDecisions));
    replayOk(b);
  });

  it('with automatic reactions the engine takes it: the warlord walks to the orc and attacks', () => {
    const b = field(7, true);
    b.r.d20(15, 17);
    dropFighter(b);
    const swing = evs(b.r.log, 'AttackDeclared').find(a => a.attackerId === 'bledo');
    assert.ok(swing, JSON.stringify(notes(b.r)));
    assert.deepEqual(swing!.targetIds, ['orc']);
    assert.ok(Math.max(Math.abs(b.r.at('bledo').pos.x - 7), Math.abs(b.r.at('bledo').pos.y - 5)) <= 1, 'beside the orc');
    replayOk(b);
  });
});
