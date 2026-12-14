/**
 * 0.8.353 — lane T-WARLORD-C (the T-WARLORD-A / T-WARLORD-B owed list; a user's RiQCbVmK Opening Shove, MAkn8kda
 * Battlefront Shift, qRiU1Oyo Fearless Rescue, and the Opening Shove / Wolf Pack Tactics moments of run 7hxB02ZH).
 *
 * PRINTED TEXT (prod compendium, https://heroic4e.com/api/entries/<id>, read 2026-11-06)
 *   Opening Shove (ce3de80f-…), Hit: "You push the target 1 square. Then choose one ally you can see. That ally either shifts a
 *     number of squares equal to your Intelligence modifier or makes a melee basic attack against the target."
 *   Leader's Instincts (99dcb028-…), Hit: "2[W] + Strength modifier damage. As a free action, one ally you can see can make a
 *     basic attack against the target with a +2 power bonus to the attack roll."
 *   Battlefront Shift (dd750e33-…), Close burst 3, Target "You or one ally in burst", Trigger "You roll initiative", Effect "The
 *     target shifts half his or her speed."
 *   Healing Bond (5c495acf-…), Ranged 5, Target "One ally other than the triggering ally", Trigger "An ally within 5 squares of
 *     you spends a healing surge", Effect "The target regains hit points as if he or she had spent a healing surge."
 *   Imperiled Leader (c0346156-…), Close burst 5, Target "One ally in the burst who can see you".
 *   Fearless Rescue (99d8b888-…), Melee weapon, Immediate Reaction, Trigger "An enemy within 5 squares of you reduces an ally to
 *     0 hit points or fewer", Effect "Before the attack, you can move to the nearest square from which you can attack the
 *     target.", second Effect "The ally can spend a healing surge and regains an additional 1d6 hit points for every
 *     opportunity attack you provoke while moving to the target."
 *   Springback Shot (b6dfa82e-…), second Effect "The target is immobilized (save ends)."; Profit from Weakness (e935c203-…),
 *     second Effect "You knock the target prone."; Hurling Charge (cc1f6104-…), second Effect "You charge the target.";
 *     Shepherding Slice (04ec74f2-…), Tactical Strike (a2103759-…), Iron Dragon Charge (fd324fe6-…) — second Effects kept by hand.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-warlord-c-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { triggerTargetRules, allySightOf } from '../../src/combat/readers/warlordC-1106.js';
import type { AbilityKey, Battlefield, Decision, Effect, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, key, mba, monster, monsterAttack, pc, power, rba, longbow, runner, type Runner } from './harness.js';

const WARLORD: Record<AbilityKey, number> = { str: 16, con: 12, dex: 10, int: 16, wis: 10, cha: 12 };
const ctx = { level: 1, abilities: WARLORD, weaponDieExpr: '1d10' };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: over.usage ?? 'At-Will', usageRaw: null, actionType: over.actionType ?? 'Standard Action',
    attackType: over.attackType ?? null, rangeLine: over.rangeLine ?? null, keywords: over.keywords ?? ['Martial', 'Weapon'], className: over.className ?? 'Warlord', level: 1,
    target: over.target ?? null, attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null, effectLine: over.effectLine ?? null,
    triggerLine: over.triggerLine ?? null, specialLine: null, requirementLine: null, sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: over.computedAttackBonus ?? null, computedDamageExpression: over.computedDamageExpression ?? null, targetDefense: over.targetDefense ?? null, type: over.type ?? null,
    ...over,
  } as PcPowerInput;
}

const OPENING_SHOVE = (): PowerDef => compilePcPower(card({
  id: 'os', name: 'Opening Shove', attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. Reflex', computedAttackBonus: 20,
  hitLine: 'You push the target 1 square. Then choose one ally you can see. That ally either shifts a number of squares equal to your Intelligence modifier or makes a melee basic attack against the target.',
}), ctx).def;
const LEADERS_INSTINCTS = (): PowerDef => compilePcPower(card({
  id: 'li', name: "Leader's Instincts", usage: 'Daily', attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC', computedAttackBonus: 20,
  hitLine: '2[W] + Strength modifier damage. As a free action, one ally you can see can make a basic attack against the target with a +2 power bonus to the attack roll.', computedDamageExpression: '2d10+3',
}), ctx).def;
const BATTLEFRONT_SHIFT = (): PowerDef => compilePcPower(card({
  id: 'bfs', name: 'Battlefront Shift', usage: 'Encounter', actionType: 'No Action', attackType: 'Close', rangeLine: 'Close burst 3', keywords: ['Martial'],
  target: 'You or one ally in burst', triggerLine: 'You roll initiative', effectLine: 'The target shifts half his or her speed.', type: 'Feature',
}), ctx).def;
const HEALING_BOND = (): PowerDef => compilePcPower(card({
  id: 'hb', name: 'Healing Bond', usage: 'Daily', actionType: 'Immediate Reaction', attackType: 'Ranged', rangeLine: 'Ranged 5', keywords: ['Healing', 'Psionic'], className: 'Ardent',
  target: 'One ally other than the triggering ally', triggerLine: 'An ally within 5 squares of you spends a healing surge',
  effectLine: 'The target regains hit points as if he or she had spent a healing surge.', type: 'Utility',
}), ctx).def;
const fearlessFields = { ' Effect': 'The ally can spend a healing surge and regains an additional 1d6 hit points for every opportunity attack you provoke while moving to the target.' };
const FEARLESS = (reach = 1): PowerDef => {
  const def = compilePcPower(card({
    id: 'fearless-rescue', name: 'Fearless Rescue', usage: 'Daily', actionType: 'Immediate Reaction', keywords: ['Healing', 'Martial', 'Weapon'],
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', triggerLine: 'An enemy within 5 squares of you reduces an ally to 0 hit points or fewer',
    target: 'The triggering enemy', attackLine: 'Strength + 1 vs. AC', hitLine: '2[W] + Strength modifier damage.', targetDefense: 'AC', computedAttackBonus: 20, computedDamageExpression: '2d10+3',
    effectLine: 'Before the attack, you can move to the nearest square from which you can attack the target.', ...stageLinesFrom(fearlessFields),
  }), ctx).def;
  if (reach === 1) return def;
  // A reach weapon in hand (heroSetup puts the weapon's reach on the power's area).
  const area = { kind: 'melee' as const, reach, weapon: true };
  return { ...def, area, ...(def.trigger?.then.power ? { trigger: { ...def.trigger, then: { ...def.trigger.then, power: { ...def.trigger.then.power, area } } } } : {}) };
};

const FOE = { initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } };
const windowsFor = (r: Runner, id: string) => r.state.pendingDecisions.filter(d => d.forId === id);
const at = (r: Runner, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });
const notes = (r: Runner): string[] => evs(r.log, 'Note').map(n => n.text);
const setupOf = (combatants: Array<PcSetup | MonsterSetup>, auto: boolean, battlefield: Battlefield = arena(16, 12)): EncounterSetup => ({
  seed: 42, battlefield, combatants, objects: [],
  options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
});
function board(combatants: Array<PcSetup | MonsterSetup>, auto: boolean, battlefield?: Battlefield): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(combatants, auto, battlefield);
  const r = runner(createEncounter(structuredClone(setup)));
  return { r, setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  const commands = b.r.log.map(e => e.body).filter(e => e.type === 'CommandExecuted' || e.type === 'CommandRejected');
  assert.deepEqual(rep.rejected, commands.flatMap((e, index) => e.type === 'CommandRejected' ? [{ index, command: e.command, reasons: e.reasons }] : []));
  assert.deepEqual(rep.state, b.r.state);
}
/** A wall of solid squares down column `x` (rows 1..h-2). */
const column = (x: number, h = 12): string[] => Array.from({ length: h - 2 }, (_, i) => key(x, i + 1));

// ── 1. "One ally you can see" ───────────────────────────────────────────────────────────────────────────────────────────

describe('T-WARLORD-C 1 — "one ally you can see" is judged from the user\'s squares (Opening Shove, RiQCbVmK)', () => {
  it('compiles the sight limit onto the pick (and onto every ally subject a "you can see" clause names)', () => {
    const os = OPENING_SHOVE();
    const pick = os.hit[1] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(pick.kind, 'choose');
    assert.equal(pick.who, 'oneAllyWithin99');
    assert.deepEqual(pick.pickRules, { sight: 'userSees' });
    const li = LEADERS_INSTINCTS();
    const swing = li.hit.find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }>;
    assert.equal(swing.by, 'ally');
    assert.deepEqual(swing.pickRules, { sight: 'userSees' });
    assert.equal(allySightOf('Each ally that can see and hear you within 5 squares of you can shift his or her speed'), 'seesUser');
    assert.equal(allySightOf('One ally within 5 squares of you can shift 1 square'), null);
  });

  // Warlord (5,5) with the orc beside him (6,5); the fighter (5,7) in view; the wizard (2,5) behind a wall of solid squares
  // (column 3) — out of the warlord's sight.
  const party = (opts: { wall?: boolean; fighterAt?: { x: number; y: number } } = {}) => board([
    pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [OPENING_SHOVE(), mba(5)] }),
    pc('fighter', { pos: { ...(opts.fighterAt ?? { x: 5, y: 7 }), elev: 0 }, initiativeBonus: 20, powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
    pc('wizo', { className: 'wizard', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10 }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, ...FOE }),
  ], false, arena(16, 12, opts.wall ? { blocked: column(3) } : {}));
  const shove = (r: Runner): Decision[] => {
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bledo', powerId: 'os', targetIds: ['orc'] });
    const push = windowsFor(r, 'bledo').find(d => d.kind === 'forcedMoveDestination')!;
    r.do({ type: 'ChooseForcedMoveDestination', actorId: 'bledo', decisionId: push.id, cell: { x: 7, y: 6 } });
    return r.state.pendingDecisions;
  };

  it('both allies in view: the warlord is offered both', () => {
    const b = party();
    shove(b.r);
    const pick = windowsFor(b.r, 'bledo').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.ok(pick, JSON.stringify(b.r.state.pendingDecisions));
    assert.deepEqual([...pick.candidates].sort(), ['fighter', 'wizo']);
    replayOk(b);
  });

  it('the wizard behind the wall is not offered: the one ally in view is the pick, and it takes its branch', () => {
    const b = party({ wall: true });
    shove(b.r);
    assert.ok(!windowsFor(b.r, 'bledo').some(d => d.kind === 'chooseTarget'), 'one ally in view — no pick to make');
    const branch = windowsFor(b.r, 'fighter').find(d => d.kind === 'chooseEffect');
    assert.ok(branch, 'the fighter (the only ally the warlord can see) takes the branch');
    assert.ok(!windowsFor(b.r, 'wizo').length, 'the wizard is never asked');
    replayOk(b);
  });

  it('no ally in view: nobody shifts or swings, and the log says why', () => {
    const b = party({ wall: true, fighterAt: { x: 1, y: 7 } });
    shove(b.r);
    assert.equal(b.r.state.pendingDecisions.length, 0, JSON.stringify(b.r.state.pendingDecisions));
    assert.ok(notes(b.r).some(n => /Opening Shove: no ally you can see \(Bledo cannot see (Fighter|Wizo)/i.test(n) && /not made/.test(n)), JSON.stringify(notes(b.r)));
    assert.equal(evs(b.r.log, 'Shifted').length, 0);
    replayOk(b);
  });

  it('Leader\'s Instincts on autopilot: the engine\'s ally is one the warlord can see (the invisible one the engine would have taken is not)', () => {
    const b = board([
      pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [LEADERS_INSTINCTS(), mba(5)] }),
      // Ana stands where the engine's pick looks first (beside the orc and the warlord; her id sorts first) — but invisible.
      pc('ana', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(20, '1d4', { id: 'r-mba' })] }),
      pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 10, powers: [mba(20, '1d8', { id: 'f-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, ...FOE }),
    ], true);
    b.r.start();
    b.r.state.combatants.ana.conditions.push({ id: 'inv-1', kind: 'invisible', duration: 'permanent', sourceId: 'ana', appliedRound: 0 } as never);
    b.r.d20(15, 15);
    b.r.do({ type: 'Attack', actorId: 'bledo', powerId: 'li', targetIds: ['orc'] });
    const swingers = evs(b.r.log, 'AttackDeclared').map(a => a.attackerId);
    assert.ok(swingers.includes('fighter'), JSON.stringify({ swingers, notes: notes(b.r) }));
    assert.ok(!swingers.includes('ana'), 'invisible Ana is not "an ally you can see"');
  });
});

// ── 2. Battlefront Shift: "in burst" and the trigger-target qualifiers ───────────────────────────────────────────────────

describe('T-WARLORD-C 2 — the trigger-target pick reads its Target line (Battlefront Shift MAkn8kda, Healing Bond, Imperiled Leader)', () => {
  it('one reader for the qualifiers', () => {
    assert.deepEqual(triggerTargetRules('You or one ally in burst', 'closeBurst'), { loe: true });
    assert.deepEqual(triggerTargetRules('One ally other than the triggering ally', 'ranged'), { loe: true, notTriggering: true });
    assert.deepEqual(triggerTargetRules('One ally in the burst who can see you', 'closeBurst'), { loe: true, sight: 'seesUser' });
    assert.deepEqual(triggerTargetRules('One ally you can see in burst', 'closeBurst'), { loe: true, sight: 'userSees' });
    assert.deepEqual(triggerTargetRules('One ally adjacent to triggering enemy', 'closeBurst'), { loe: true, adjacentToTriggering: true });
    assert.equal(triggerTargetRules('One ally adjacent to you', 'personal'), null);
  });

  // Warlord (5,5); the fighter (7,5) in the open; the wizard (5,7) 2 squares away but behind a solid square (5,6) and its
  // neighbours — within the burst's 3 squares, out of its line of effect.
  const party = () => board([
    pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, speed: 6, powers: [BATTLEFRONT_SHIFT(), mba(5)] }),
    pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, speed: 5 }),
    pc('wizo', { className: 'wizard', pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 10, speed: 6 }),
    monster('orc', { pos: { x: 12, y: 5, elev: 0 }, ...FOE }),
  ], false, arena(16, 12, { blocked: [key(4, 6), key(5, 6), key(6, 6)] }));

  it('"in burst" is line of effect, not only distance: the wizard behind the wall is not offered', () => {
    const b = party();
    b.r.start();
    const offer = windowsFor(b.r, 'bledo').find(d => d.kind === 'reaction')!;
    b.r.do({ type: 'Interrupt', actorId: 'bledo', decisionId: offer.id, powerId: 'bfs' });
    const pick = windowsFor(b.r, 'bledo').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.ok(pick, JSON.stringify(b.r.state.pendingDecisions));
    assert.deepEqual([...pick.candidates].sort(), ['bledo', 'fighter']);
    replayOk(b);
  });

  it('Healing Bond: "one ally other than the triggering ally" — the ally that spent the surge is not the target; another ally is', () => {
    const b = board([
      pc('ardent', { className: 'ardent', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [HEALING_BOND(), mba(5)] }),
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 30 }),
      pc('wizo', { className: 'wizard', pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 10, maxHp: 24 }),
      monster('orc', { pos: { x: 12, y: 5, elev: 0 }, ...FOE }),
    ], true);
    b.r.start();
    b.r.state.combatants.fighter.hp = 10;
    b.r.state.combatants.wizo.hp = 4;
    b.r.untilTurn('fighter');
    b.r.do({ type: 'SecondWind', actorId: 'fighter' });
    const healed = evs(b.r.log, 'Healed').map(h => h.targetId);
    assert.ok(healed.includes('wizo'), JSON.stringify({ healed, notes: notes(b.r) }));
    assert.equal(healed.filter(id => id === 'fighter').length, 1, 'the fighter is healed by its own second wind only');
  });
});

// ── 3. A granted ranged swing provokes ──────────────────────────────────────────────────────────────────────────────────

describe('T-WARLORD-C 3 — a granted RANGED basic attack provokes from adjacent enemies (RC p.246); a granted melee one does not', () => {
  const vengeanceIsMine = (): PowerDef => compilePcPower(card({
    id: 'vim', name: 'Vengeance is Mine', usage: 'Encounter', actionType: 'Immediate Reaction', keywords: ['Martial'],
    attackType: 'Personal', rangeLine: 'Personal', triggerLine: 'An enemy hits you',
    effectLine: 'You make a basic attack against the triggering enemy, and one ally within 5 squares of you can move his or her speed and make a melee basic attack against the triggering enemy as a free action.',
  }), ctx).def;
  // The warlord with a longbow (2,5); a sniper 7 squares away (9,5); a goblin with a club beside the warlord (2,6).
  const field = () => board([
    pc('ledo', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, className: 'warlord', abilities: WARLORD, weapon: longbow,
      powers: [vengeanceIsMine(), mba(3, '1d4'), rba(20, '1d10+2')] }),
    pc('fighter', { pos: { x: 14, y: 10, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, powers: [mba(6, '1d8+4')] }),
    monster('sniper', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 40, powers: [monsterAttack('Shortbow', 20, 'ac', '4', { area: { kind: 'ranged', range: 15, long: 30 } })] }),
    monster('goblin', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 40, powers: [monsterAttack('Club', 20, 'ac', '3', { basic: 'melee' })] }),
  ], false);

  it('Vengeance is Mine with a bow, a goblin beside the warlord: the shot provokes the goblin\'s opportunity attack first', () => {
    const b = field();
    b.r.start();
    assert.equal(b.r.turn(), 'sniper');
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'sniper', powerId: b.r.at('sniper').powers[0].def.id, targetIds: ['ledo'] });
    const w = b.r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'ledo')!;
    assert.ok(w);
    b.r.d20(15, 16);
    b.r.do({ type: 'React', actorId: 'ledo', decisionId: w.id, powerId: 'vim' });
    const provoked = evs(b.r.log, 'OAProvoked').filter(e => e.moverId === 'ledo');
    assert.deepEqual(provoked.map(e => [e.byId, e.why]), [['goblin', 'rangedAdjacent']], JSON.stringify(notes(b.r)));
    const attacks = evs(b.r.log, 'AttackDeclared').map(a => `${a.attackerId}:${a.powerName}`);
    const oa = attacks.indexOf('goblin:Club');
    const shot = attacks.indexOf('ledo:Ranged Basic Attack');
    assert.ok(oa >= 0 && shot > oa, `the opportunity attack comes before the shot: ${JSON.stringify(attacks)}`);
    replayOk(b);
  });

  it('Leader\'s Instincts: a granted MELEE swing beside another enemy provokes nothing; the archer ally\'s granted shot does', () => {
    const run = (ally: 'fighter' | 'archer') => {
      const b = board([
        pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [LEADERS_INSTINCTS(), mba(5)] }),
        ally === 'fighter'
          ? pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 10, powers: [mba(20, '1d8', { id: 'f-mba' })] })
          : pc('archer', { pos: { x: 9, y: 7, elev: 0 }, initiativeBonus: 10, weapon: longbow, powers: [mba(2, '1d4', { id: 'a-mba' }), rba(20, '1d10', { id: 'a-rba' })] }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, ...FOE }),
        monster('goblin', { pos: ally === 'fighter' ? { x: 7, y: 7, elev: 0 } : { x: 10, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 40, powers: [monsterAttack('Club', 20, 'ac', '3', { basic: 'melee' })] }),
      ], true);
      b.r.start();
      b.r.d20(15, 15, 15, 15);
      b.r.do({ type: 'Attack', actorId: 'bledo', powerId: 'li', targetIds: ['orc'] });
      return b;
    };
    const melee = run('fighter');
    assert.ok(evs(melee.r.log, 'AttackDeclared').some(a => a.attackerId === 'fighter'), JSON.stringify(notes(melee.r)));
    assert.equal(evs(melee.r.log, 'OAProvoked').length, 0, 'a melee swing provokes nothing');
    replayOk(melee);
    const ranged = run('archer');
    assert.ok(evs(ranged.r.log, 'AttackDeclared').some(a => a.attackerId === 'archer' && a.powerName === 'Ranged Basic Attack'), JSON.stringify(notes(ranged.r)));
    assert.deepEqual(evs(ranged.r.log, 'OAProvoked').map(e => [e.moverId, e.byId, e.why]), [['archer', 'goblin', 'rangedAdjacent']]);
    replayOk(ranged);
  });
});

// ── 4. Fearless Rescue ──────────────────────────────────────────────────────────────────────────────────────────────────

describe('T-WARLORD-C 4 — Fearless Rescue: the ally\'s surge at its seat, +1d6 per opportunity attack provoked, reach squares (qRiU1Oyo)', () => {
  it('compiles the second Effect line: the fallen ally\'s surge choice, its dice per provocation — no by-hand note', () => {
    const c = compilePcPower(card({
      id: 'fearless-rescue', name: 'Fearless Rescue', usage: 'Daily', actionType: 'Immediate Reaction', keywords: ['Healing', 'Martial', 'Weapon'],
      attackType: 'Melee weapon', rangeLine: 'Melee weapon', triggerLine: 'An enemy within 5 squares of you reduces an ally to 0 hit points or fewer',
      target: 'The triggering enemy', attackLine: 'Strength + 1 vs. AC', hitLine: '2[W] + Strength modifier damage.', targetDefense: 'AC', computedAttackBonus: 7,
      effectLine: 'Before the attack, you can move to the nearest square from which you can attack the target.', ...stageLinesFrom(fearlessFields),
    }), ctx);
    assert.ok(!c.notAutomated.some(n => /second Effect line/.test(n)), JSON.stringify(c.notAutomated));
    const ch = c.def.effect.find(e => e.kind === 'choose') as Extract<Effect, { kind: 'choose' }>;
    assert.ok(ch, JSON.stringify(c.def.effect));
    assert.equal(ch.who, 'triggeringAlly');
    assert.equal(ch.decider, 'subject');
    assert.deepEqual(ch.options![0].then, [
      { kind: 'heal', surge: true, who: 'triggeringAlly', allowUnconscious: true },
      { kind: 'heal', dice: '1d6', dicePerOaProvoked: true, who: 'triggeringAlly', allowUnconscious: true },
    ]);
    assert.deepEqual(ch.options![1].then, []);
  });

  // Warlord (2,5); a goblin beside him (2,4) — walking off provokes it; the fighter (6,5) with 12 hit points; the orc (7,5),
  // 5 squares from the warlord, drops the fighter.
  const field = (auto: boolean, reach = 1, goblin = true) => board([
    pc('bledo', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, className: 'warlord', abilities: WARLORD, speed: 6, maxHp: 60,
      powers: [FEARLESS(reach), mba(5, '1d8+3')] }),
    pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, maxHp: 12, powers: [mba(6, '1d8+4')] }),
    monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [monsterAttack('Club', 20, 'ac', '14', { basic: 'melee' })] }),
    ...(goblin ? [monster('goblin', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 40, powers: [monsterAttack('Dagger', 20, 'ac', '2', { basic: 'melee' })] })] : []),
  ], auto);
  const dropFighter = (r: Runner): void => {
    r.start();
    assert.equal(r.turn(), 'orc');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['fighter'] });
    assert.ok(evs(r.log, 'DamageApplied').some(d => d.targetId === 'fighter' && d.hpAfter <= 0), 'the fighter drops');
  };

  it('one seat runs the party: the warlord walks (provoking the goblin once), swings, and the FIGHTER\'s window offers the surge (+1d6)', () => {
    const b = field(false);
    dropFighter(b.r);
    const w = b.r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'bledo')!;
    assert.ok(w, JSON.stringify(b.r.state.pendingDecisions));
    b.r.do({ type: 'React', actorId: 'bledo', decisionId: w.id, powerId: 'fearless-rescue' });
    const mv = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination' && d.forId === 'bledo')!;
    assert.ok(mv, JSON.stringify(b.r.state.pendingDecisions));
    b.r.d20(15, 15);
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'bledo', decisionId: mv.id, cell: { x: 6, y: 4 } });
    assert.deepEqual(evs(b.r.log, 'OAProvoked').filter(e => e.moverId === 'bledo').map(e => e.byId), ['goblin']);
    assert.ok(evs(b.r.log, 'AttackDeclared').some(a => a.attackerId === 'bledo' && a.powerName === 'Fearless Rescue'), JSON.stringify(notes(b.r)));
    const surge = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect')!;
    assert.ok(surge, JSON.stringify(b.r.state.pendingDecisions));
    assert.equal(surge.forId, 'fighter', 'the fallen ally\'s seat is asked (the one seat runs both)');
    assert.deepEqual(surge.options.map(o => o.label), ['Spend a healing surge (+1d6 per opportunity attack provoked on the way)', 'Keep the healing surge']);
    const surgesBefore = b.r.at('fighter').surges;
    b.r.die(6, 4);
    b.r.do({ type: 'ChooseEffect', actorId: 'fighter', decisionId: surge.id, option: '0' });
    assert.equal(b.r.at('fighter').surges, surgesBefore - 1);
    assert.ok(notes(b.r).some(n => /Fearless Rescue: bledo provoked 1 opportunity attack moving to the target — \+1d6/.test(n)), JSON.stringify(notes(b.r)));
    const heals = evs(b.r.log, 'Healed').filter(h => h.targetId === 'fighter');
    assert.equal(heals.length, 2, 'the surge, then the extra die');
    assert.equal(heals[1].amount, 4, 'the extra 1d6, rolled once for the one opportunity attack');
    replayOk(b);
  });

  it('the fighter\'s seat keeps its surge: nothing is healed', () => {
    const b = field(false);
    dropFighter(b.r);
    const w = b.r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'bledo')!;
    b.r.do({ type: 'React', actorId: 'bledo', decisionId: w.id, powerId: 'fearless-rescue' });
    const mv = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    b.r.d20(15, 15);
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'bledo', decisionId: mv.id, cell: { x: 6, y: 4 } });
    const surge = b.r.state.pendingDecisions.find(d => d.kind === 'chooseEffect')!;
    assert.ok(surge, JSON.stringify(b.r.state.pendingDecisions));
    b.r.do({ type: 'ChooseEffect', actorId: 'fighter', decisionId: surge.id, option: '1' });
    assert.equal(evs(b.r.log, 'Healed').filter(h => h.targetId === 'fighter').length, 0);
    replayOk(b);
  });

  it('automatic reactions: the engine walks, swings and spends the surge; no goblin, no provocation → no extra dice', () => {
    const b = field(true, 1, false);
    b.r.d20(15, 15);
    dropFighter(b.r);
    assert.ok(evs(b.r.log, 'AttackDeclared').some(a => a.attackerId === 'bledo' && a.powerName === 'Fearless Rescue'), JSON.stringify(notes(b.r)));
    const heals = evs(b.r.log, 'Healed').filter(h => h.targetId === 'fighter');
    assert.equal(heals.length, 1, JSON.stringify(notes(b.r)));
    assert.equal(heals[0].surgeSpent, true);
    assert.ok(notes(b.r).some(n => /provoked 0 opportunity attacks moving to the target — no extra dice/.test(n)), JSON.stringify(notes(b.r)));
    replayOk(b);
  });

  it('a reach weapon: the nearest squares from which the warlord can attack are 2 from the orc, not beside it', () => {
    const b = field(false, 2, false);
    dropFighter(b.r);
    const w = b.r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'bledo')!;
    b.r.do({ type: 'React', actorId: 'bledo', decisionId: w.id, powerId: 'fearless-rescue' });
    const mv = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(mv, JSON.stringify(b.r.state.pendingDecisions));
    const cells = mv.candidates.map(c => `${c.x},${c.y}`).sort();
    assert.ok(cells.length > 0 && cells.every(k => k.startsWith('5,')), `three squares away, two from the orc: ${JSON.stringify(cells)}`);
    b.r.d20(15);
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'bledo', decisionId: mv.id, cell: { x: 5, y: 4 } });
    assert.ok(evs(b.r.log, 'AttackDeclared').some(a => a.attackerId === 'bledo' && a.powerName === 'Fearless Rescue'), JSON.stringify(notes(b.r)));
    replayOk(b);
  });
});

// ── 5. The second (indented) Effect line ──────────────────────────────────────────────────────────────────────────────

describe('T-WARLORD-C 5 — the 7 cards with a second Effect line and no secondary attack', () => {
  const compile = (over: Partial<PcPowerInput> & { name: string }, second: string) => compilePcPower(card({ ...over, ...stageLinesFrom({ ' Effect': second }) }), ctx);
  it('read whole, the line joins the Effect line: Springback Shot, Profit from Weakness, Hurling Charge', () => {
    const springback = compile({ name: 'Springback Shot', usage: 'Daily', actionType: 'Immediate Interrupt', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', target: 'The triggering enemy',
      triggerLine: 'An enemy moves during its turn to a square adjacent to you', attackLine: 'Dexterity vs. AC', hitLine: '2[W] + Dexterity modifier damage.', computedAttackBonus: 5,
      effectLine: 'Before the attack, you shift 2 squares and must not end the shift adjacent to the triggering enemy.' }, 'The target is immobilized (save ends).');
    const springFx = [...springback.def.effect, ...(springback.def.trigger?.then.power?.effect ?? [])];
    assert.ok(springFx.some(e => e.kind === 'condition' && e.condition === 'immobilized' && e.duration === 'saveEnds'), JSON.stringify(springback.def.effect));
    assert.ok(!springback.notAutomated.some(n => /second Effect line/.test(n)));
    const profit = compile({ name: 'Profit from Weakness', usage: 'Daily', actionType: 'Immediate Interrupt', attackType: 'Melee 1', rangeLine: 'Melee 1', target: 'The triggering enemy',
      triggerLine: 'An enemy adjacent to you hits you with a melee attack', attackLine: 'Dexterity vs. Reflex', hitLine: '2[W] + Dexterity modifier damage.', missLine: 'Half damage.', computedAttackBonus: 5,
      effectLine: 'You gain a +4 bonus to all defenses against the attack. The triggering enemy grants combat advantage to you until the end of your next turn.' }, 'You knock the target prone.');
    const profitFx = [...profit.def.effect, ...(profit.def.trigger?.then.power?.effect ?? [])];
    assert.ok(profitFx.some(e => e.kind === 'knockProne'), JSON.stringify(profit.def.effect));
    assert.ok(!profit.notAutomated.some(n => /second Effect line/.test(n)));
    const hurling = compile({ name: 'Hurling Charge', usage: 'Encounter', attackType: 'Ranged', rangeLine: 'Ranged', target: 'One creature', attackLine: 'Strength vs. AC (thrown weapon)',
      hitLine: '1[W] + Strength modifier damage.', computedAttackBonus: 5, effectLine: 'Using your Hunter\'s Quarry, you designate the target as your quarry.' }, 'You charge the target.');
    assert.ok(hurling.def.effect.some(e => e.kind === 'charge'), JSON.stringify(hurling.def.effect));
    assert.ok(!hurling.notAutomated.some(n => /second Effect line/.test(n)));
  });
  it('a line the grammar would half-read stays one by-hand note: Shepherding Slice, Tactical Strike, Iron Dragon Charge', () => {
    const shep = compile({ name: 'Shepherding Slice', usage: 'Daily', attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '1[W] + Strength modifier damage.', computedAttackBonus: 5, effectLine: 'You shift 4 squares.' },
      'Until the end of the encounter, you can command your beast companion to make an opportunity attack as an opportunity action instead of an immediate interrupt. In addition, you can command your beast companion to use the Shepherding Slice Attack power once per turn until the end of the encounter.');
    assert.ok(shep.notAutomated.some(n => /beast companion to make an opportunity attack .* \(a second Effect line — made by hand\)$/.test(n)), JSON.stringify(shep.notAutomated));
    assert.ok(!shep.def.effect.some(e => e.kind === 'usePower' && e.opportunity), 'the user\'s own opportunity attack is not made');
    const tac = compile({ name: 'Tactical Strike', usage: 'Encounter', attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Wisdom vs. AC',
      hitLine: '2[W] + Wisdom modifier damage.', computedAttackBonus: 5, effectLine: 'You can shift 1 square before the attack.' },
      'One ally flanking the target with you can spend a healing surge. Until the end of your next turn, you and that ally gain a +2 power bonus to attack rolls against enemies that you both flank.');
    assert.ok(tac.notAutomated.some(n => /One ally flanking the target .* \(a second Effect line — made by hand\)$/.test(n)), JSON.stringify(tac.notAutomated));
    assert.ok(!tac.def.effect.some(e => e.kind === 'heal' && e.who === 'target'), 'the target is not healed');
    const iron = compile({ name: 'Iron Dragon Charge', usage: 'Daily', attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '3[W] + Strength modifier damage.', computedAttackBonus: 5, effectLine: 'You charge and make the following attack in place of a basic melee attack.' },
      'Until the end of the encounter, when you charge a creature, choose an ally within 5 squares of where you start the charge.  That ally can charge the same creature as an immediate reaction.');
    assert.ok(iron.notAutomated.some(n => /\(a second Effect line — made by hand\)$/.test(n)), JSON.stringify(iron.notAutomated));
  });
});

// ── 6. A user's run 7hxB02ZH: the Opening Shove and Wolf Pack Tactics moments, on a board of the same shape ─────────────

describe('T-WARLORD-C 6 — the reporter\'s moments on a board of the same shape (run 7hxB02ZH, room 3: a corridor four squares deep)', () => {
  const WOLF_PACK = (): PowerDef => compilePcPower(card({
    id: 'wpt', name: 'Wolf Pack Tactics', attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC',
    hitLine: '1[W] + Strength modifier damage.', computedAttackBonus: 20, computedDamageExpression: '1d10+3',
    specialLine: 'Before the attack, an ally adjacent to you or to the target can shift 1 square as a free action.',
  }), ctx).def;
  // A corridor x 37–45, y 27–30, its lower-left corner solid (as the room's was); everything else solid.
  const corridor = (): Battlefield => {
    const open = new Set<string>();
    for (let x = 37; x <= 45; x++) for (let y = 27; y <= 30; y++) if (!((x <= 38 && y === 30) || (x === 37 && y === 29))) open.add(key(x, y));
    const blocked: string[] = [];
    for (let x = 0; x < 48; x++) for (let y = 0; y < 34; y++) if (!open.has(key(x, y))) blocked.push(key(x, y));
    return { ...arena(48, 34), blocked };
  };
  const party = (fighter: { x: number; y: number }, wizo: { x: number; y: number }, enforcer: { x: number; y: number }) => board([
    pc('bledo', { className: 'warlord', pos: { x: 41, y: 28, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [OPENING_SHOVE(), WOLF_PACK(), mba(5)] }),
    pc('fighter', { pos: { ...fighter, elev: 0 }, initiativeBonus: 20, powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
    pc('wizo', { className: 'wizard', pos: { ...wizo, elev: 0 }, initiativeBonus: 10 }),
    monster('enforcer', { pos: { ...enforcer, elev: 0 }, ...FOE }),
  ], false, corridor());
  const shoveToBranch = (b: { r: Runner }): void => {
    b.r.start();
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'bledo', powerId: 'os', targetIds: ['enforcer'] });
    const push = windowsFor(b.r, 'bledo').find(d => d.kind === 'forcedMoveDestination')!;
    b.r.do({ type: 'ChooseForcedMoveDestination', actorId: 'bledo', decisionId: push.id, cell: { x: 42, y: 30 } });
    const pick = windowsFor(b.r, 'bledo').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.deepEqual([...pick.candidates].sort(), ['fighter', 'wizo'], 'both allies are in the warlord\'s view down the corridor');
    b.r.do({ type: 'ChooseTarget', actorId: 'bledo', decisionId: pick.id, targetId: 'fighter' });
  };

  it('Opening Shove (round 5): the enforcer pushed to (42,30); the fighter takes ONE branch — the shift, to the square its seat picks', () => {
    const b = party({ x: 42, y: 28 }, { x: 39, y: 28 }, { x: 41, y: 29 });
    shoveToBranch(b);
    const branch = windowsFor(b.r, 'fighter').find((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect')!;
    assert.ok(branch, JSON.stringify(b.r.state.pendingDecisions));
    b.r.do({ type: 'ChooseEffect', actorId: 'fighter', decisionId: branch.id, option: '0' });
    const move = windowsFor(b.r, 'fighter').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move.candidates.some(c => c.x === 42 && c.y === 28), 'staying put is offered');
    assert.ok(move.candidates.some(c => c.x === 43 && c.y === 29), 'a square beside the pushed enforcer');
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'fighter', decisionId: move.id, cell: { x: 43, y: 29 } });
    assert.deepEqual(at(b.r, 'fighter'), { x: 43, y: 29 });
    assert.equal(evs(b.r.log, 'AttackDeclared').filter(a => a.attackerId === 'fighter').length, 0, 'no swing as well');
    replayOk(b);
  });

  it('Opening Shove: the swing branch from (42,28) cannot reach (42,30) — refused with the reason, and the fighter does not shift', () => {
    const b = party({ x: 42, y: 28 }, { x: 39, y: 28 }, { x: 41, y: 29 });
    shoveToBranch(b);
    const branch = windowsFor(b.r, 'fighter').find(d => d.kind === 'chooseEffect')!;
    b.r.do({ type: 'ChooseEffect', actorId: 'fighter', decisionId: branch.id, option: '1' });
    assert.ok(notes(b.r).some(n => /Fighter cannot make its Melee Basic Attack here against Enforcer/i.test(n)), JSON.stringify(notes(b.r)));
    assert.equal(evs(b.r.log, 'Shifted').filter(s => s.combatantId === 'fighter').length, 0);
    replayOk(b);
  });

  it('Wolf Pack Tactics (round 2): only the fighter is beside the warlord or the enforcer — no pick to make; its seat picks its square (staying put = none)', () => {
    const b = party({ x: 40, y: 28 }, { x: 38, y: 28 }, { x: 41, y: 29 });
    b.r.start();
    b.r.do({ type: 'Attack', actorId: 'bledo', powerId: 'wpt', targetIds: ['enforcer'] });
    assert.ok(!windowsFor(b.r, 'bledo').some(d => d.kind === 'chooseTarget'), 'one ally qualifies (the wizard 3 squares off does not)');
    assert.ok(!windowsFor(b.r, 'wizo').length);
    const move = windowsFor(b.r, 'fighter').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move, JSON.stringify(b.r.state.pendingDecisions));
    assert.ok(move.candidates.some(c => c.x === 40 && c.y === 28), 'staying put is offered');
    assert.ok(move.candidates.some(c => c.x === 40 && c.y === 29), 'the square beside the enforcer');
    b.r.d20(15);
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'fighter', decisionId: move.id, cell: { x: 40, y: 29 } });
    assert.deepEqual(at(b.r, 'fighter'), { x: 40, y: 29 });
    assert.ok(evs(b.r.log, 'AttackDeclared').some(a => a.attackerId === 'bledo' && a.powerName === 'Wolf Pack Tactics'));
    replayOk(b);
  });
});
