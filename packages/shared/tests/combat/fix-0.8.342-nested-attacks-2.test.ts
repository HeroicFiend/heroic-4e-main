/**
 * 0.8.342 round 2 — the nested attacks round 1 left inline now wait for a seat's window too (lane attack-flow-1016).
 *
 *   (a) several swingers at once — "each ally adjacent to you makes a melee basic attack": each swing parks for ITS
 *       swinger's window in turn, the power going on after the last answer;
 *   (b) a charge an effect makes (Spirit of the Ram's shape) — its "if the charge attack hits" riders and the end of the
 *       charge wait for the charge attack;
 *   (c) the `secondaryAttack` and `rechargeOther` effects;
 *   (d) an attack a seat ANSWERED a window with (Disruptive Strike), and a readied attack a seat's Move sets off.
 * The inline cases that remain are explicit and tested here: a response whose answer depends on its own hit (Savage
 * Parry's half damage), and every path with automatic player reactions.
 *
 * PRINTED TEXT
 *   Sneak Attack (PHB Rogue): "Once per turn, when you have combat advantage against an enemy and hit that enemy with an
 *     attack using a crossbow, a light blade, or a sling, that attack deals extra damage."
 *   Disruptive Strike (Rogue/Ranger, Immediate Interrupt, Melee weapon): "Trigger: You or an ally is attacked by a
 *     creature. Target: The attacking creature. Attack: Strength vs. AC. Hit: 1[W] + Strength modifier damage."
 *   Savage Parry (Fighter Attack 7, Immediate Interrupt): "Trigger: An enemy hits an ally with a melee attack. … Hit:
 *     Strength modifier damage, and the ally takes only half damage from the triggering attack."
 *   RC p.196 (Ready an Action): the readied action is taken when its trigger occurs, as an immediate action.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.342-nested-attacks-2.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Command, Decision, EncounterSetup, MonsterSetup, PcSetup, PowerDef, SuspendedCommand } from '../../src/combat/types.js';
import { arena, dagger, evs, mba, monster, pc, power, runner, type EncounterEvent, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 18, int: 18, wis: 16, cha: 14 };

function card(fields: Record<string, string>, id: string, name: string, level = 1, className = 'rogue'): PowerDef {
  return compilePcPower({
    id, name, usage: fields['Power Usage'], usageRaw: fields['Power Usage'], actionType: fields['Action Type'], attackType: fields['Attack Type'],
    rangeLine: fields['Attack Type'], keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean), className, level,
    target: fields.Target ?? null, attackLine: fields.Attack ?? null, hitLine: fields.Hit ?? null, missLine: null, effectLine: fields.Effect ?? null,
    triggerLine: fields.Trigger ?? null, specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: fields.Attack ? 9 : null, computedDamageExpression: null, targetDefense: fields.Attack ? 'AC' : null, type: fields['Power Type'],
  } as unknown as PcPowerInput, { level, abilities: AB, weaponDieExpr: '1d4', className } as never).def;
}

const DISRUPTIVE_STRIKE = { Hit: '1[W] + Strength modifier damage.', Attack: 'Strength vs. AC', Target: 'The attacking creature',
  Trigger: 'You or an ally is attacked by a creature', Keywords: 'Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt',
  'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter' };
const SAVAGE_PARRY = { Hit: 'Strength modifier damage, and the ally takes only half damage from the triggering attack.', Attack: 'Strength vs. AC',
  Target: 'The triggering enemy', Trigger: 'An enemy hits an ally with a melee attack', Keywords: 'Invigorating, Martial, Weapon',
  'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter' };
const ELVEN_ACCURACY = { Effect: 'Reroll the attack roll. Use the second roll, even if it is lower.', Trigger: 'You make an attack roll and dislike the result.',
  'Power Type': 'Utility', 'Action Type': 'Free Action', 'Attack Type': 'Personal', 'Power Usage': 'Encounter' };

const rogueFeatures = () => classFeaturesFor('rogue', 1, ['Sneak Attack', 'First Strike']);

function setupOf(combatants: Array<PcSetup | MonsterSetup>, auto: boolean): EncounterSetup {
  return {
    seed: 3422, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  } as EncounterSetup;
}
function board(combatants: Array<PcSetup | MonsterSetup>, auto = false): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(combatants, auto);
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
const fired = (events: EncounterEvent[], label: string, ownerId?: string): number =>
  evs(events, 'TriggerFired').filter(t => t.label === label && (!ownerId || t.ownerId === ownerId)).length;
const sneakFor = (r: Runner, id: string): Extract<Decision, { kind: 'attackHit' }> | undefined =>
  r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'attackHit' }> => d.kind === 'attackHit' && d.forId === id && d.options.some(o => o.label === 'Sneak Attack'));
const chain = (s: SuspendedCommand | null | undefined): string[] => {
  const out: string[] = [];
  for (let x = s ?? null, g = 0; x && g < 10; g++) {
    if (x.kind !== 'attack') { out.push(x.kind); break; }
    const f = x.data?.frame as { actorId: string; power: PowerDef; parent?: SuspendedCommand | null };
    out.push(`${f.actorId}:${f.power.name}`);
    x = f.parent ?? x.parent ?? null;
  }
  return out;
};
const rogue = (id: string, pos: { x: number; y: number }, seat: string, powers: PowerDef[] = [mba(9, '1d4+4', { id: `${id}-mba` })], extra: Partial<PcSetup> = {}) =>
  pc(id, { pos: { ...pos, elev: 0 }, controller: seat as PcSetup['controller'], initiativeBonus: 5, className: 'rogue', weapon: dagger, abilities: AB, powers,
    triggers: rogueFeatures().triggers, features: rogueFeatures().features, ...extra });
const orc = (pos = { x: 7, y: 5 }, extra: Partial<MonsterSetup> = {}) =>
  monster('orc', { pos: { ...pos, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 12, fort: 12, ref: 12, will: 12 }, ...extra });

// ── (a) several swingers ─────────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.342 r2 (a) "each ally adjacent to you makes a melee basic attack" — each swing waits for its own rogue\'s answer', () => {
  const rally = (): PowerDef => power({
    id: 'rally', name: 'Rallying Strike', kind: 'utility', action: 'standard', usage: { kind: 'atWill' }, keywords: ['martial'],
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    effect: [{ kind: 'usePower', power: '$mba', by: 'eachAdjacentAlly', who: 'target' }],
  });
  // The warlord at (6,4); rogue A at (6,5) and rogue B at (7,4), both beside the warlord and the orc at (7,5).
  const field = (auto = false) => board([
    pc('lord', { pos: { x: 6, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [rally(), mba(3, '1d8')] }),
    rogue('ra', { x: 6, y: 5 }, 'player:u2'), rogue('rb', { x: 7, y: 4 }, 'player:u3'), orc(),
  ], auto);

  it('rogue A\'s swing parks on A\'s window; answering it makes rogue B\'s swing, parked on B\'s window; the warlord\'s power finishes last', () => {
    const b = field();
    b.r.d20(15, 15);
    const first = b.r.do({ type: 'UsePower', actorId: 'lord', powerId: 'rally', targetIds: ['orc'] });
    assert.equal(evs(first, 'AttackDeclared').length, 1, 'one swing so far');
    const wa = sneakFor(b.r, 'ra') ?? sneakFor(b.r, 'rb');
    assert.ok(wa, `the first swinger is asked: ${JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`))}`);
    const firstId = wa!.forId, secondId = firstId === 'ra' ? 'rb' : 'ra';
    assert.deepEqual(chain(b.r.state.suspended), [`${firstId}:Melee Basic Attack`, 'lord:Rallying Strike']);
    const second = b.r.do({ type: 'DeclineReaction', actorId: firstId, decisionId: wa!.id });
    assert.equal(evs(second, 'AttackDeclared').length, 1, 'the next swinger swings once the first window is answered');
    const wb = sneakFor(b.r, secondId);
    assert.ok(wb, 'the second swinger is asked on its own hit');
    assert.deepEqual(chain(b.r.state.suspended), [`${secondId}:Melee Basic Attack`, 'lord:Rallying Strike']);
    const last = b.r.do({ type: 'React', actorId: secondId, decisionId: wb!.id, powerId: wb!.options[0].powerId });
    assert.equal(fired(last, 'Sneak Attack', secondId), 1);
    assert.equal(b.r.state.suspended, null, 'the power finished after the last answer');
    assert.equal(b.r.state.pendingDecisions.length, 0);
    replayOk(b);
  });

  it('with automatic reactions both swing inline and both take Sneak Attack, as before', () => {
    const b = field(true);
    b.r.d20(15, 15);
    const ev = b.r.do({ type: 'UsePower', actorId: 'lord', powerId: 'rally', targetIds: ['orc'] });
    assert.equal(evs(ev, 'AttackDeclared').length, 2);
    assert.equal(fired(ev, 'Sneak Attack'), 2);
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });
});

// ── (b) a charge an effect makes ─────────────────────────────────────────────────────────────────────────────────────
describe('0.8.342 r2 (b) a charge an effect makes: its attack waits; the "if it hits" rider and the end of the charge wait for it', () => {
  const ram = (): PowerDef => power({
    id: 'ram', name: 'Ramming Dash', kind: 'utility', action: 'standard', usage: { kind: 'atWill' }, keywords: ['martial'],
    area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
    effect: [{ kind: 'charge', who: 'target', onHit: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }] }],
  });
  const field = () => board([
    rogue('ra', { x: 3, y: 5 }, 'player:u2', [mba(9, '1d4+4', { id: 'ra-mba' }), ram(), card(ELVEN_ACCURACY, 'ea', 'Elven Accuracy')], { initiativeBonus: 20 }),
    orc(),
  ]);
  const dazed = (r: Runner) => r.at('orc').conditions.some(c => c.kind === 'dazed');
  const charging = (r: Runner) => r.at('ra').conditions.some(c => c.kind === 'charging');

  it('a hit: the charge attack parks on the Sneak Attack window; answered, the target is dazed and the charge ends', () => {
    const b = field();
    b.r.d20(15);
    const first = b.r.do({ type: 'UsePower', actorId: 'ra', powerId: 'ram', targetIds: ['orc'] });
    assert.ok(evs(first, 'Charged').length === 1, 'the charge is made');
    const w = sneakFor(b.r, 'ra');
    assert.ok(w, `Sneak Attack offered on the charge attack: ${JSON.stringify(b.r.state.pendingDecisions.map(d => d.kind))}`);
    assert.equal(dazed(b.r), false, 'the hit rider waits for the attack');
    assert.equal(charging(b.r), true, 'still charging while the attack waits');
    b.r.do({ type: 'React', actorId: 'ra', decisionId: w!.id, powerId: w!.options[0].powerId });
    assert.equal(dazed(b.r), true, 'the charge attack hit: dazed');
    assert.equal(charging(b.r), false, 'the charge is over');
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });

  it('a miss held on the reroll window: no daze, and the charge still ends', () => {
    const b = field();
    b.r.d20(1);
    b.r.do({ type: 'UsePower', actorId: 'ra', powerId: 'ram', targetIds: ['orc'] });
    const roll = b.r.state.pendingDecisions.find(d => d.kind === 'attackRoll' && d.forId === 'ra');
    assert.ok(roll, 'the reroll is offered on the charge attack');
    b.r.do({ type: 'DeclineReaction', actorId: 'ra', decisionId: roll!.id });
    assert.equal(dazed(b.r), false);
    assert.equal(charging(b.r), false);
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });
});

// ── (c) secondaryAttack / rechargeOther ──────────────────────────────────────────────────────────────────────────────
describe('0.8.342 r2 (c) a secondary attack an effect makes, and a recharged card used at once, wait for the window', () => {
  const stab = (): PowerDef => power({
    id: 'follow-stab', name: 'Follow-up Stab', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 9, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d4+4', type: [] } }],
  });
  const feint = (): PowerDef => power({
    id: 'feint', name: 'Feint and Stab', kind: 'utility', action: 'standard', usage: { kind: 'atWill' }, keywords: ['martial'],
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    effect: [{ kind: 'secondaryAttack', power: stab(), who: 'target' }],
  });
  const lunge = (): PowerDef => power({
    id: 'lunge', name: 'Lunge', usage: { kind: 'encounter' }, keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 9, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d4+4', type: [] } }],
  });
  const renew = (): PowerDef => power({
    id: 'renew', name: 'Second Wind of Steel', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['martial'],
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    effect: [{ kind: 'rechargeOther', powerName: 'Lunge', use: true }],
  });
  const field = () => board([rogue('ra', { x: 6, y: 5 }, 'player:u2', [mba(9, '1d4+4', { id: 'ra-mba' }), feint(), lunge(), renew()], { initiativeBonus: 20 }), orc()]);

  it('secondaryAttack: the stab parks on the Sneak Attack window', () => {
    const b = field();
    b.r.d20(15);
    b.r.do({ type: 'UsePower', actorId: 'ra', powerId: 'feint', targetIds: ['orc'] });
    const w = sneakFor(b.r, 'ra');
    assert.ok(w, JSON.stringify(b.r.state.pendingDecisions.map(d => d.kind)));
    assert.deepEqual(chain(b.r.state.suspended), ['ra:Follow-up Stab', 'ra:Feint and Stab']);
    b.r.do({ type: 'DeclineReaction', actorId: 'ra', decisionId: w!.id });
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });

  it('rechargeOther with use: the recharged Lunge parks on the Sneak Attack window', () => {
    const b = field();
    b.r.at('ra').powers.find(p => p.def.id === 'lunge')!.expended = true;
    b.r.d20(15);
    b.r.do({ type: 'UsePower', actorId: 'ra', powerId: 'renew', targetIds: ['orc'] });
    const w = sneakFor(b.r, 'ra');
    assert.ok(w, JSON.stringify(b.r.state.pendingDecisions.map(d => d.kind)));
    assert.deepEqual(chain(b.r.state.suspended), ['ra:Lunge', 'ra:Second Wind of Steel']);
    b.r.do({ type: 'React', actorId: 'ra', decisionId: w!.id, powerId: w!.options[0].powerId });
    assert.equal(b.r.state.suspended, null);
  });
});

// ── (d) a response attack a seat answered with ───────────────────────────────────────────────────────────────────────
describe('0.8.342 r2 (d) the attack a seat answers a window with waits for its own windows; the attack it answered waits behind it', () => {
  // The rogue (seat) beside her friend; the orc, prone (combat advantage for melee), attacks the friend.
  const field = (powers: PowerDef[], auto = false) => board([
    rogue('ra', { x: 6, y: 4 }, 'player:u2', [mba(9, '1d4+4', { id: 'ra-mba' }), ...powers], { initiativeBonus: 1 }),
    pc('friend', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u3', initiativeBonus: 0, maxHp: 80 }),
    orc({ x: 7, y: 5 }, { initiativeBonus: 20, powers: [power({ id: 'club', name: 'Club', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 30, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }] })] }),
  ], auto);
  const prone = (r: Runner) => r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'prone', duration: 'encounter' } });
  const club: Command = { type: 'Attack', actorId: 'orc', powerId: 'club', targetIds: ['friend'] };

  it('Disruptive Strike answered: the riposte parks on the rogue\'s Sneak Attack window, the orc\'s attack parked behind it', () => {
    const b = field([card(DISRUPTIVE_STRIKE, 'ds', 'Disruptive Strike', 3)]);
    assert.equal(b.r.turn(), 'orc');
    prone(b.r);
    b.r.do(club);
    const win = b.r.state.pendingDecisions.find(d => d.forId === 'ra' && 'options' in d && d.options.some(o => o.label === 'Disruptive Strike')) as Extract<Decision, { kind: 'reaction' }> | undefined;
    assert.ok(win, `the rogue may interrupt: ${JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`))}`);
    b.r.d20(15);
    const answered = b.r.do({ type: 'Interrupt', actorId: 'ra', decisionId: win!.id, powerId: win!.options.find(o => o.label === 'Disruptive Strike')!.powerId });
    assert.equal(fired(answered, 'Sneak Attack'), 0, 'not taken on its own');
    assert.ok(!evs(answered, 'Note').some(n => /inside another action/.test(n.text)));
    const w = sneakFor(b.r, 'ra');
    assert.ok(w, `Sneak Attack offered on the riposte: ${JSON.stringify(b.r.state.pendingDecisions.map(d => d.kind))}`);
    assert.deepEqual(chain(b.r.state.suspended), ['ra:Disruptive Strike', 'orc:Club']);
    const done = b.r.do({ type: 'React', actorId: 'ra', decisionId: w!.id, powerId: w!.options[0].powerId });
    assert.equal(fired(done, 'Sneak Attack', 'ra'), 1);
    assert.ok(evs(done, 'AttackResolved').some(a => a.attackerId === 'orc'), 'the orc\'s attack goes on after the riposte');
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });

  it('a response whose answer depends on its own hit (Savage Parry\'s half damage) still resolves in one breath — Sneak Attack taken, with the note', () => {
    const b = field([card(SAVAGE_PARRY, 'sp', 'Savage Parry', 7, 'fighter')]);
    prone(b.r);
    b.r.d20(15).die(8, 6);
    b.r.do(club);
    const win = b.r.state.pendingDecisions.find(d => d.forId === 'ra' && 'options' in d && d.options.some(o => o.label === 'Savage Parry')) as Extract<Decision, { kind: 'attackHit' | 'reaction' }> | undefined;
    assert.ok(win, `the rogue may parry: ${JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`))}`);
    b.r.d20(15);
    const answered = b.r.do({ type: 'Interrupt', actorId: 'ra', decisionId: win!.id, powerId: win!.options.find(o => o.label === 'Savage Parry')!.powerId });
    assert.equal(fired(answered, 'Sneak Attack', 'ra'), 1, 'taken inline');
    assert.ok(evs(answered, 'Note').some(n => /Sneak Attack: taken — this hit came inside another action/.test(n.text)));
    assert.equal(sneakFor(b.r, 'ra'), undefined);
    replayOk(b);
  });

  it('with automatic reactions the riposte is made inline and Sneak Attack is taken, as before', () => {
    const b = field([card(DISRUPTIVE_STRIKE, 'ds', 'Disruptive Strike', 3)], true);
    prone(b.r);
    b.r.d20(15, 15);
    const ev = b.r.do(club);
    assert.ok(evs(ev, 'AttackResolved').some(a => a.attackerId === 'ra'), 'the riposte is made');
    assert.equal(b.r.state.suspended, null);
  });
});

// ── (d) a readied attack a seat's Move sets off ──────────────────────────────────────────────────────────────────────
describe('0.8.342 r2 (d) a readied attack set off by a Move waits for its windows; the move waits behind it', () => {
  // The rogue (seat) at (5,5) readies her basic attack for an enemy coming into her reach; the orc is dazed (combat advantage).
  const field = (auto = false) => {
    const b = board([rogue('ra', { x: 5, y: 5 }, 'player:u2', undefined, { initiativeBonus: 20 }), orc({ x: 9, y: 4 })], auto);
    b.r.do({ type: 'Ready', actorId: 'ra', trigger: 'enemyEntersReach', powerId: 'ra-mba' });
    b.r.endTurn();
    assert.equal(b.r.turn(), 'orc');
    b.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    return b;
  };

  it('mid-walk: the move stops on the square that set it off, the readied swing parks; answered, the move goes on (and her own OA is still asked)', () => {
    const b = field();
    b.r.d20(15);
    b.r.do({ type: 'Move', actorId: 'orc', mode: 'walk', path: [{ x: 8, y: 4 }, { x: 7, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 3 }, { x: 6, y: 2 }] });
    const w = sneakFor(b.r, 'ra');
    assert.ok(w, `Sneak Attack offered on the readied swing: ${JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`))}`);
    assert.deepEqual({ x: b.r.at('orc').pos.x, y: b.r.at('orc').pos.y }, { x: 6, y: 4 }, 'the move waits on the square it set the readied action off from');
    assert.deepEqual(chain(b.r.state.suspended), ['ra:Melee Basic Attack', 'move']);
    const after = b.r.do({ type: 'React', actorId: 'ra', decisionId: w!.id, powerId: w!.options[0].powerId });
    assert.equal(fired(after, 'Sneak Attack', 'ra'), 1);
    // Leaving her reach provokes — the readied action was her immediate action, not her opportunity attack.
    const oa = b.r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack' && d.forId === 'ra');
    assert.ok(oa, `the move goes on and the rogue may take her opportunity attack: ${JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`))}`);
    b.r.do({ type: 'DeclineOA', actorId: 'ra', decisionId: oa!.id });
    assert.deepEqual({ x: b.r.at('orc').pos.x, y: b.r.at('orc').pos.y }, { x: 6, y: 2 }, 'the move finished');
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });

  it('the last step: the move finishes and the readied swing waits on its own window', () => {
    const b = field();
    b.r.d20(15);
    const moved = b.r.do({ type: 'Move', actorId: 'orc', mode: 'walk', path: [{ x: 8, y: 4 }, { x: 7, y: 4 }, { x: 6, y: 4 }] });
    assert.equal(evs(moved, 'Moved').length, 1, 'the move finished');
    const w = sneakFor(b.r, 'ra');
    assert.ok(w);
    assert.deepEqual(chain(b.r.state.suspended), ['ra:Melee Basic Attack']);
    b.r.do({ type: 'DeclineReaction', actorId: 'ra', decisionId: w!.id });
    assert.equal(b.r.state.suspended, null);
    assert.equal(b.r.turn(), 'orc');
    replayOk(b);
  });

  it('with automatic reactions the readied swing is made inline, as before', () => {
    const b = field(true);
    b.r.d20(15);
    const ev = b.r.do({ type: 'Move', actorId: 'orc', mode: 'walk', path: [{ x: 8, y: 4 }, { x: 7, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 3 }, { x: 6, y: 2 }] });
    assert.ok(evs(ev, 'AttackResolved').some(a => a.attackerId === 'ra'));
    assert.equal(b.r.state.suspended, null);
  });
});

describe('0.8.342 r2 (d) a readied attack set off by anything but a Move still resolves in one breath (explicit)', () => {
  // A readied action set off at the start of a creature's turn (or by a door opening, or by a power's use outside an
  // attack) is taken in the middle of that event's own processing — the turn start goes on in the same breath, and there
  // is no flow to park the attack in front of. It is made inline, as before; an offered rider on it is taken, with the
  // note saying why it was not asked.
  it('readied for "when the orc acts": made as the orc\'s turn starts, Sneak Attack taken with the note', () => {
    const b = board([rogue('ra', { x: 6, y: 5 }, 'player:u2', undefined, { initiativeBonus: 20 }), orc()]);
    b.r.do({ type: 'Ready', actorId: 'ra', trigger: 'creatureActs', creatureId: 'orc', powerId: 'ra-mba' } as Command);
    b.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    b.r.d20(15);
    const ev = b.r.endTurn();
    assert.ok(evs(ev, 'ReadiedTriggered').length === 1, 'the readied action fires');
    assert.equal(fired(ev, 'Sneak Attack', 'ra'), 1, 'taken inline');
    assert.ok(evs(ev, 'Note').some(n => /Sneak Attack: taken — this hit came inside another action/.test(n.text)));
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });
});
