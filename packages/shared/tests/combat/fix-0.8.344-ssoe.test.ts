/**
 * 0.8.344 — a user's report SsOeLwRvZhOICiNhVotn (Veteran L16, app 0.8.343):
 *
 *  1. Insightful Riposte ("Trigger: You miss with an attack. Effect: You gain a +3 power bonus to the attack roll.") adds
 *     the +3 to the roll that missed, which is judged again — it was a +3 to attack rolls until the end of the turn.
 *  2. "You can make a Stealth check to become hidden" (Veiled Missile's Cunning Sneak rider and its family) is the Hide
 *     check, made by the engine — it was a note to make the check by hand.
 *  3. An invisible attacker whose target perceives it through blindsight, tremorsense or truesight gains no combat
 *     advantage (as before); the log now says which sense saw it.
 *  4. Ring of Giants ("+2 bonus to critical hit damage per enhancement bonus of the weapon you wield") adds 2 per plus to
 *     critical hits only — the builder had read it as +2 to every damage roll.
 *  5. Surprising Charge's 1[W] rides the charge attack's hit, against a target granting combat advantage, with a light
 *     blade or a spear — it landed after the charge, hit or miss. Charging Strike's "and hit it" answers a hit only.
 *  6. Flanking's combat advantage stays the flankers' melee attacks'; Distant Advantage (the feat) extends it to the
 *     owner's ranged and area attacks.
 *  7. A trigger whose rider is held back by its own condition (Cruel Cut Style's "If no other enemies are adjacent to the
 *     target") says so in the log.
 *
 * Every play test is replay-checked.
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.344-ssoe.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, dagger, evs, longbow, longsword, mba, monster, pathTo, pc, rba, runner, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { Battlefield, CombatantSetup, EncounterSetup, Effect, Modifier } from '../../src/combat/types.js';

const abilities = { str: 14, con: 12, dex: 20, int: 14, wis: 18, cha: 12 };
const blank: Omit<PcPowerInput, 'id' | 'name' | 'usage'> = {
  usageRaw: null, actionType: 'Standard Action', attackType: null, rangeLine: null, keywords: [], className: null, level: 16,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
  secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
};
const compile = (over: Partial<PcPowerInput> & { id: string; name: string; usage: PcPowerInput['usage'] }) =>
  compilePcPower({ ...blank, ...over }, { level: 16, abilities, weaponDieExpr: '1d8' });

interface Fight { r: ReturnType<typeof runner>; setup: EncounterSetup }
function fight(combatants: CombatantSetup[], battlefield: Battlefield = arena(12, 12)): Fight {
  const setup: EncounterSetup = {
    seed: 344, battlefield, combatants,
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayed(f: Fight): void {
  const rep = replayEvents(f.setup, f.r.log, f.r.state.rngLog);
  assert.deepEqual(rep.rejected, []);
  assert.deepEqual(rep.state, f.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
const notes = (events: ReturnType<Fight['r']['do']>): string[] => evs(events, 'Note').map(n => n.text);

// ── 1. Insightful Riposte ────────────────────────────────────────────────────────────────────────────────────────
const RIPOSTE = { id: 'ir', name: 'Insightful Riposte', usage: 'Encounter' as const, actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility', triggerLine: 'You miss with an attack', effectLine: 'You gain a +3 power bonus to the attack roll.' };

describe('1 — Insightful Riposte: the +3 lands on the roll that missed', () => {
  it('compiles to a bonus added to the missed roll (`addToRoll`), not a +3 until the end of the turn', () => {
    const c = compile(RIPOSTE);
    assert.equal(c.def.trigger?.when, 'missed');
    assert.equal(c.def.trigger?.then.addToRoll, 3);
    assert.deepEqual(c.def.trigger?.then.effects, []);
    assert.ok(!c.def.effect.some(e => e.kind === 'modifier'), 'no standing +3 left on the card');
    assert.deepEqual(c.notAutomated, []);
  });
  it('a different sentence on the same trigger keeps its own reading (a next-attack bonus is not the missed roll)', () => {
    const c = compile({ ...RIPOSTE, id: 'x', name: 'Not Riposte', effectLine: 'You gain a +3 power bonus to attack rolls until the end of your turn.' });
    assert.equal(c.def.trigger?.then.addToRoll, undefined);
  });

  const riposteFight = () => fight([
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [mba(8, '1d8+4', { id: 'hero-mba' }), compile(RIPOSTE).def] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
  ]);
  it('a swing that misses by 2 (15 vs AC 17) is judged again with +3 and hits; the card is spent', () => {
    const f = riposteFight();
    f.r.d20(7).die(8, 5);
    const events = f.r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved')[0].outcome, 'hit');
    assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc' && d.amount === 9));
    assert.equal(f.r.at('hero').powers.find(p => p.def.name === 'Insightful Riposte')?.expended, true);
    assert.ok(!evs(events, 'ConditionApplied').some(c => /\+3 attack/.test(c.label ?? '')), 'no +3 until the end of the turn');
    replayed(f);
  });
  it('a seat is offered it in the attack-roll window before the miss stands, and the answer turns the roll into a hit', () => {
    const def = compile(RIPOSTE).def;
    const setup: EncounterSetup = {
      seed: 344, battlefield: arena(12, 12), combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, controller: 'player:u1', powers: [mba(8, '1d8+4', { id: 'hero-mba' }), def] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      ],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
    };
    const f: Fight = { r: runner(createEncounter(structuredClone(setup))), setup };
    f.r.start();
    f.r.d20(7);
    f.r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] });
    const win = f.r.state.pendingDecisions.find(d => d.kind === 'attackRoll');
    assert.ok(win && win.kind === 'attackRoll', `an attack-roll window opens: ${f.r.state.pendingDecisions.map(d => d.kind).join(',')}`);
    const opt = win.options.find(o => o.powerId === def.id);
    assert.ok(opt, JSON.stringify(win.options));
    f.r.die(8, 5);
    f.r.do({ type: 'Interrupt', actorId: 'hero', decisionId: win.id, powerId: def.id });
    const resolved = f.r.log.filter(e => e.body.type === 'AttackResolved').pop()!.body;
    assert.equal(resolved.type === 'AttackResolved' && resolved.outcome, 'hit', '15 + 3 = 18 vs AC 17');
    assert.equal(f.r.at('hero').powers.find(p => p.def.id === def.id)?.expended, true);
    replayed(f);
  });
  it('a swing that misses by 6 (11 vs 17) is not helped by +3: the card is kept', () => {
    const f = riposteFight();
    f.r.d20(3);
    const events = f.r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved')[0].outcome, 'miss');
    assert.equal(f.r.at('hero').powers.find(p => p.def.name === 'Insightful Riposte')?.expended, false);
    replayed(f);
  });
});

// ── 2. "You can make a Stealth check to become hidden" ───────────────────────────────────────────────────────────
const HIDE: Effect = { kind: 'skillCheck', skill: 'Stealth', hide: {}, who: 'self' };
const HIDE_ANY: Effect = { kind: 'skillCheck', skill: 'Stealth', hide: { anyCover: true }, who: 'self' };
const CONCEALED_VS_TARGET: Effect = { kind: 'condition', condition: 'concealed', duration: 'eont', data: { vsWho: 'target' }, who: 'self' } as Effect;
const missile = (id: string, riders: Effect[]): PowerDef => rba(20, '1d10+3', { id, name: id, hit: [{ kind: 'damage', damage: { dice: '1d10+3', type: [] } }, ...riders] });
/** The rogue at (2,2) shoots the orc at (7,2), which sees her; the goblin at (2,9) is behind a wall (row 5). */
const WALLED = arena(12, 12, { blocked: Array.from({ length: 12 }, (_, x) => `${x},5`) } as never);
const hideFight = (powers: PowerDef[], extra: Partial<Parameters<typeof pc>[1]> = {}) => fight([
  pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, weapon: longbow, abilities, skills: { Stealth: 20 }, powers, ...extra }),
  monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80, perception: 0 }),
  monster('gob', { pos: { x: 2, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 80, perception: 0 }),
], WALLED);

describe('2 — a card\'s "Stealth check to become hidden" is the Hide check', () => {
  it('Veiled Missile with the Cunning Sneak rider on its Hit line: the check carries `hide`, and nothing is left to do by hand', () => {
    const c = compile({
      id: 'vm', name: 'Veiled Missile', usage: 'Encounter', type: 'Attack', keywords: ['Martial', 'Weapon'], attackType: 'Ranged weapon', rangeLine: 'Ranged weapon',
      target: 'One creature', attackLine: 'Dexterity vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 20, computedDamageExpression: '3d6+8',
      hitLine: '3[W] + Dexterity modifier damage. You gain concealment against the target until the end of your next turn. You can make a Stealth check to become hidden.',
    });
    const check = c.def.hit.find(e => e.kind === 'skillCheck');
    assert.ok(check && check.kind === 'skillCheck');
    assert.deepEqual(check.hide, {});
    assert.ok(!c.notAutomated.some(n => /become hidden/.test(n)), c.notAutomated.join(' | '));
  });
  it('"… if you have any cover or any concealment" (Fade from Sight) relaxes what lets the user hide', () => {
    const c = compile({ id: 'ffs', name: 'Fade from Sight', usage: 'Encounter', actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility',
      effectLine: 'You shift 1 square. You can then make a Stealth check to become hidden if you have any cover or any concealment.' });
    const check = c.def.effect.find(e => e.kind === 'skillCheck');
    assert.ok(check && check.kind === 'skillCheck');
    assert.deepEqual(check.hide, { anyCover: true });
    assert.ok(!c.notAutomated.some(n => /become hidden|cover or any concealment/.test(n)), c.notAutomated.join(' | '));
  });
  it('a check hidden "from" some enemies only (Shadow in the Flock) is not read as the Hide check', () => {
    const c = compile({ id: 'sf', name: 'Shadow in the Flock', usage: 'Encounter', actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility',
      effectLine: 'You can make a Stealth check to become hidden from enemies that are not adjacent to you.' });
    const check = c.def.effect.find(e => e.kind === 'skillCheck');
    assert.ok(!check || check.kind !== 'skillCheck' || !check.hide);
  });

  it('in play, after the hit: hidden from the goblin behind the wall, not from the orc that sees her (no superior cover or total concealment)', () => {
    const f = hideFight([missile('vm', [CONCEALED_VS_TARGET, HIDE])]);
    f.r.d20(15).die(10, 5).d20(10);
    const events = f.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'vm', targetIds: ['orc'] });
    const check = evs(events, 'SkillChecked').find(s => s.skill === 'Stealth');
    assert.ok(check, 'the Stealth check is made');
    assert.equal(check.total, 30);
    const marks = f.r.at('rogue').conditions.filter(c => c.kind === 'hidden').map(c => c.data?.vsId);
    assert.deepEqual(marks, ['gob']);
    assert.ok(notes(events).some(n => /hidden from gob — not from orc/.test(n)), notes(events).join(' | '));
    assert.ok(!evs(events, 'NotAutomated').some(n => /Stealth|hidden/.test(n.text)));
    // The card's check is not the turn's free Stealth check: the Hide command is still there after a move.
    assert.ok(!f.r.at('rogue').actions.freeUsedThisTurn.includes('hide'));
    replayed(f);
  });
  it('"if you have any cover or any concealment": the concealment against the orc lets her hide from it too', () => {
    const f = hideFight([missile('vm', [CONCEALED_VS_TARGET, HIDE_ANY])]);
    f.r.d20(15).die(10, 5).d20(10);
    f.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'vm', targetIds: ['orc'] });
    const marks = f.r.at('rogue').conditions.filter(c => c.kind === 'hidden').map(c => c.data?.vsId).sort();
    assert.deepEqual(marks, ['gob', 'orc']);
    replayed(f);
  });
  it('a hidden rogue who attacks is revealed — unless the card\'s own check hides her again', () => {
    const hidden = { conditions: [{ kind: 'hidden' as const, duration: { kind: 'permanent' as const }, data: { vsId: 'gob' } }] };
    const plain = hideFight([missile('shot', [])], hidden);
    plain.r.d20(15).die(10, 5);
    const ev1 = plain.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['orc'] });
    assert.ok(evs(ev1, 'Revealed').some(e => e.combatantId === 'rogue'));
    assert.equal(plain.r.at('rogue').conditions.some(c => c.kind === 'hidden'), false);
    replayed(plain);

    const veiled = hideFight([missile('vm', [CONCEALED_VS_TARGET, HIDE])], hidden);
    veiled.r.d20(15).die(10, 5).d20(10);
    veiled.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'vm', targetIds: ['orc'] });
    assert.deepEqual(veiled.r.at('rogue').conditions.filter(c => c.kind === 'hidden').map(c => c.data?.vsId), ['gob'], 'hidden again after the attack');
    assert.equal(veiled.r.at('rogue').status.hidden, true);
    replayed(veiled);
  });
  // The coordinator's refinement: Veiled Missile's rider is a CUNNING SNEAK rider, and the class feature (Martial Power 2,
  // ID_FMP_CLASS_FEATURE_2237; the hybrid copy 2541 prints the same) lets the rogue hide "if you have any concealment or
  // any cover, except for cover provided by intervening allies".
  const CUNNING_SNEAK = "You don't take a penalty to Stealth checks for moving more than 2 squares, and you take a –5 penalty instead of a -10 penalty to Stealth checks for running. If you end your movement at least 3 squares away from your starting position, you can make a Stealth check to become hidden if you have any concealment or any cover, except for cover provided by intervening allies.";
  it('Cunning Sneak compiles to `cunningSneak`; its end-of-move check and its movement rules stay notes', () => {
    for (const name of ['Cunning Sneak', 'Cunning Sneak (Hybrid)']) {
      const c = compileFeature({ id: 'cs', name, kind: 'classFeature', text: CUNNING_SNEAK }, { level: 16, abilities, className: 'rogue' });
      assert.deepEqual(c.features, ['cunningSneak']);
      assert.ok(c.notAutomated.some(n => /end of a move of 3 or more squares/.test(n)), c.notAutomated.join(' | '));
      assert.ok(c.notAutomated.some(n => /moving more than 2 squares/.test(n)), 'the no-penalty movement stays a note');
      assert.ok(!c.notAutomated.some(n => /trigger not understood|intervening allies$/.test(n)), c.notAutomated.join(' | '));
    }
  });
  it('with Cunning Sneak, Veiled Missile\'s own concealment lets her hide from the target too', () => {
    const f = hideFight([missile('vm', [CONCEALED_VS_TARGET, HIDE])], { features: ['cunningSneak'] });
    f.r.d20(15).die(10, 5).d20(10);
    f.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'vm', targetIds: ['orc'] });
    assert.deepEqual(f.r.at('rogue').conditions.filter(c => c.kind === 'hidden').map(c => c.data?.vsId).sort(), ['gob', 'orc']);
    replayed(f);
  });
  it('without Cunning Sneak the same card still cannot hide her from the target that sees her', () => {
    const f = hideFight([missile('vm', [CONCEALED_VS_TARGET, HIDE])]);
    f.r.d20(15).die(10, 5).d20(10);
    f.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'vm', targetIds: ['orc'] });
    assert.deepEqual(f.r.at('rogue').conditions.filter(c => c.kind === 'hidden').map(c => c.data?.vsId), ['gob']);
    replayed(f);
  });
  it('with Cunning Sneak, an ally standing between her and the orc is no cover to hide with; a cover square is', () => {
    const between = (field: Battlefield) => fight([
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, weapon: longbow, abilities, skills: { Stealth: 20 }, features: ['cunningSneak'], powers: [missile('shot', [HIDE])] }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80, perception: 0 }),
    ], field);
    const open = between(arena(12, 12));
    open.r.d20(15).die(10, 5).d20(10);
    const events = open.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['orc'] });
    assert.equal(open.r.at('rogue').conditions.some(c => c.kind === 'hidden'), false, 'the ally in the line gives her nothing to hide behind');
    assert.ok(notes(events).some(n => /cannot hide/.test(n)), notes(events).join(' | '));
    replayed(open);
    const sheltered = between(arena(12, 12, { cover: ['2,2'] } as never));
    sheltered.r.d20(15).die(10, 5).d20(10);
    sheltered.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['orc'] });
    assert.deepEqual(sheltered.r.at('rogue').conditions.filter(c => c.kind === 'hidden').map(c => c.data?.vsId), ['orc'], 'plain cover is enough with Cunning Sneak');
    replayed(sheltered);
  });
  it('the Hide command keeps its own rule for a Cunning Sneak rogue: plain cover is still refused', () => {
    const f = fight([
      pc('rogue', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(20)], abilities, skills: { Stealth: 20 }, features: ['cunningSneak'] }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ], arena(12, 12, { cover: ['2,2'] } as never));
    f.r.do({ type: 'Move', actorId: 'rogue', path: [{ x: 3, y: 2 }, { x: 2, y: 2 }] });
    assert.match(f.r.check({ type: 'Hide', actorId: 'rogue' }).reasons.join('; '), /superior cover or total concealment/);
  });
  it('the Hide command keeps its judgement (shared helper): superior cover is still needed against a watcher', () => {
    const f = fight([
      pc('rogue', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(20)], abilities, skills: { Stealth: 20 } }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ], arena(12, 12, { superiorCover: ['2,2'] } as never));
    f.r.do({ type: 'Move', actorId: 'rogue', path: [{ x: 3, y: 2 }, { x: 2, y: 2 }] });
    f.r.d20(15);
    const events = f.r.do({ type: 'Hide', actorId: 'rogue' });
    assert.equal(evs(events, 'SkillChecked')[0].purpose, 'hide');
    assert.equal(f.r.at('rogue').status.hidden, true);
    assert.ok(f.r.at('rogue').actions.freeUsedThisTurn.includes('hide'));
    replayed(f);
  });
});

// ── 3. Invisible, and seen anyway ────────────────────────────────────────────────────────────────────────────────
describe('3 — an invisible attacker: combat advantage unless a special sense perceives it, and the log says which', () => {
  const invisibleFight = (foe: Parameters<typeof monster>[1]) => fight([
    pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, weapon: longbow, abilities, powers: [rba(15, '1d10+3', { id: 'shot' })],
      conditions: [{ kind: 'invisible', duration: { kind: 'permanent' } }] }),
    monster('foe', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80, ...foe }),
  ]);
  it('a target without special senses grants combat advantage (you are unseen)', () => {
    const f = invisibleFight({});
    f.r.d20(10).die(10, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['foe'] });
    const resolved = evs(events, 'AttackResolved')[0];
    assert.equal(resolved.ca, true);
    assert.ok(resolved.terms.some(t => /you are unseen/.test(t.label)));
    assert.ok(!notes(events).some(n => /perceives/.test(n)));
    replayed(f);
  });
  it('tremorsense 5 within 4 squares: no combat advantage, and a line names the sense', () => {
    const f = invisibleFight({ passives: { traits: ['tremorsense'], senseRanges: { tremorsense: 5 } } } as never);
    f.r.d20(10).die(10, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['foe'] });
    assert.equal(evs(events, 'AttackResolved')[0].ca, false);
    assert.ok(notes(events).some(n => /rogue is invisible, but foe's tremorsense 5 perceives rogue/.test(n)), notes(events).join(' | '));
    replayed(f);
  });
  it('truesight printed without a range (the Cyclops Slaver\'s stat block) reaches any distance', () => {
    const f = invisibleFight({ passives: { traits: ['truesight'] } } as never);
    f.r.d20(10).die(10, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'shot', targetIds: ['foe'] });
    assert.equal(evs(events, 'AttackResolved')[0].ca, false);
    assert.ok(notes(events).some(n => /foe's truesight perceives rogue/.test(n)), notes(events).join(' | '));
    replayed(f);
  });
});

// ── 4. Ring of Giants ────────────────────────────────────────────────────────────────────────────────────────────
const RING = { id: 'rog', name: 'Ring of Giants (paragon tier)', fields: {
  Property: 'Gain a +2 bonus to critical hit damage per enhancement bonus of the weapon you wield.',
  Power: "Power (Daily): Free Action. Use this power when you hit with a primal attack power. In addition to the power's normal effect, you also push the target 2 squares and knock it prone.",
}, enhancement: null, level: 13, slot: 'Ring', category: 'item' };

describe('4 — Ring of Giants: +2 per plus of the wielded weapon, on critical hits only', () => {
  it('the property compiles to a critical-hit bonus per plus, automated', () => {
    const c = compileItem(RING as never, { level: 16, abilities } as never);
    assert.deepEqual(c.property?.modifiers, [{ source: 'Ring of Giants (paragon tier)', applies: 'critDamage', type: 'untyped', value: 2, predicate: { kind: 'always' }, perEnhancement: true }]);
    assert.equal(c.property?.lines[0]?.verdict, 'automated');
    assert.deepEqual(c.property?.notAutomated, []);
  });
  const ringFight = (mods: Modifier[]) => fight([
    pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, weapon: { ...longsword, enhancement: 3 }, powers: [mba(12, '1d8+4', { id: 'glint-mba' })], modifiers: mods }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ]);
  const ringMods = () => compileItem(RING as never, { level: 16, abilities } as never).property!.modifiers;
  it('a critical hit with a +3 weapon: 12 (the maximum) + 6', () => {
    const f = ringFight(ringMods());
    f.r.d20(20);
    const events = f.r.do({ type: 'Attack', actorId: 'glint', powerId: 'glint-mba', targetIds: ['orc'] });
    const bonus = evs(events, 'RollMade').find(m => m.label === 'critical hit bonus');
    assert.equal(bonus?.value, 6);
    assert.equal(evs(events, 'DamageApplied').find(d => d.targetId === 'orc')?.amount, 18);
    replayed(f);
  });
  it('an ordinary hit gets nothing from the ring', () => {
    const f = ringFight(ringMods());
    f.r.d20(12).die(8, 5);
    const events = f.r.do({ type: 'Attack', actorId: 'glint', powerId: 'glint-mba', targetIds: ['orc'] });
    assert.ok(!evs(events, 'RollMade').some(m => m.label === 'critical hit bonus'));
    assert.ok(!evs(events, 'RollMade').some(m => m.kind === 'damageBonus' && m.breakdown.some(b => /Ring of Giants/.test(b.label))));
    assert.equal(evs(events, 'DamageApplied').find(d => d.targetId === 'orc')?.amount, 9);
    replayed(f);
  });
});

// ── 5. Surprising Charge / Charging Strike ───────────────────────────────────────────────────────────────────────
const SURPRISING = 'When you make a charge attack against a target that is granting combat advantage to you, the attack deals 1[W] extra damage if you hit with a light blade or a spear.';

describe('5 — Surprising Charge rides the charge attack\'s hit; Charging Strike answers a hit only', () => {
  it('compiles to a damage modifier (1[W]) scoped by the charge, the combat advantage and the weapon — no trigger', () => {
    const c = compileFeature({ id: 'sc', name: 'Surprising Charge', kind: 'feat', text: SURPRISING }, { level: 16, abilities });
    assert.deepEqual(c.triggers, []);
    assert.equal(c.modifiers.length, 1);
    const m = c.modifiers[0];
    assert.equal(m.applies, 'damage');
    assert.equal(m.dice, '1[W]');
    assert.deepEqual(m.predicate, { kind: 'and', all: [{ kind: 'charging' }, { kind: 'target.grantsCA' }, { kind: 'weaponGroup', any: ['light blade', 'spear'] }] });
    assert.equal(c.verdict, 'automated');
  });
  it('Charging Strike: "Whenever you charge a target and hit it" answers only a charge that hit', () => {
    const c = compileFeature({ id: 'cs', name: 'Charging Strike', kind: 'classFeature', text: 'Whenever you charge a target and hit it, your attack deals 1d6 extra damage to the target and you push the target 1 square.' }, { level: 16, abilities });
    assert.equal(c.triggers[0]?.when, 'charged');
    assert.equal(c.triggers[0]?.filter?.onlyOnHit, true);
  });

  const mods = () => compileFeature({ id: 'sc', name: 'Surprising Charge', kind: 'feat', text: SURPRISING }, { level: 16, abilities }).modifiers;
  /** The rogue charges from (2,2) to (4,2); the orc stands at (5,2); `flank` puts an ally at (6,2), opposite her. */
  const chargeFight = (opts: { flank: boolean; weapon?: typeof dagger }) => fight([
    pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, weapon: opts.weapon ?? dagger, powers: [mba(10, '1d8+4', { id: 'rogue-mba', chargeable: true } as never)], modifiers: mods() }),
    ...(opts.flank ? [pc('ally', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 1 })] : []),
    monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ]);
  const charge = (f: Fight) => f.r.do({ type: 'Charge', actorId: 'rogue', targetId: 'orc', path: pathTo(cell(2, 2), cell(4, 2)) });
  it('a charge that hits a flanked orc (combat advantage) with a dagger: 1d4 more in the same hit', () => {
    const f = chargeFight({ flank: true });
    f.r.d20(10).die(8, 5).die(4, 3);
    const events = charge(f);
    assert.equal(evs(events, 'AttackResolved')[0].ca, true);
    assert.ok(evs(events, 'RollMade').some(m => m.label === 'Surprising Charge' && m.expr === '1d4'), JSON.stringify(evs(events, 'RollMade').map(m => `${m.label}:${m.expr}`)));
    const hits = evs(events, 'DamageApplied').filter(d => d.targetId === 'orc');
    assert.equal(hits.length, 1, 'one packet');
    assert.equal(hits[0].amount, 5 + 4 + 3);
    replayed(f);
  });
  it('a charge that misses deals nothing', () => {
    const f = chargeFight({ flank: true });
    f.r.d20(2);
    const events = charge(f);
    assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId === 'orc').length, 0);
    replayed(f);
  });
  it('no combat advantage, or a weapon outside the groups: no extra damage', () => {
    for (const f of [chargeFight({ flank: false }), chargeFight({ flank: true, weapon: longsword })]) {
      f.r.d20(10).die(8, 5);
      const events = charge(f);
      assert.ok(!evs(events, 'RollMade').some(m => m.label === 'Surprising Charge'));
      assert.equal(evs(events, 'DamageApplied').find(d => d.targetId === 'orc')?.amount, 9);
      replayed(f);
    }
  });
});

// ── 6. Distant Advantage ─────────────────────────────────────────────────────────────────────────────────────────
describe('6 — flanking is the flankers\' melee advantage; Distant Advantage reaches the owner\'s ranged attacks', () => {
  it('the feat compiles to `distantAdvantage`', () => {
    const c = compileFeature({ id: 'da', name: 'Distant Advantage', kind: 'feat', text: 'You gain combat advantage for ranged or area attacks against any enemy flanked by your allies.' }, { level: 16, abilities });
    assert.deepEqual(c.features, ['distantAdvantage']);
    assert.equal(c.verdict, 'automated');
  });
  const archerFight = (features: string[]) => fight([
    pc('archer', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 30, weapon: longbow, powers: [rba(10, '1d10+3', { id: 'shot' })], features }),
    pc('f1', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 2 }),
    pc('f2', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 1 }),
    monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ]);
  it('without the feat, a ranged attack on a flanked orc has no combat advantage', () => {
    const f = archerFight([]);
    f.r.d20(10).die(10, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'archer', powerId: 'shot', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved')[0].ca, false);
    replayed(f);
  });
  it('with Distant Advantage it does, and says why', () => {
    const f = archerFight(['distantAdvantage']);
    f.r.d20(10).die(10, 4);
    const events = f.r.do({ type: 'Attack', actorId: 'archer', powerId: 'shot', targetIds: ['orc'] });
    const resolved = evs(events, 'AttackResolved')[0];
    assert.equal(resolved.ca, true);
    assert.ok(resolved.terms.some(t => /Distant Advantage: orc is flanked by f1 and f2/.test(t.label)), JSON.stringify(resolved.terms));
    replayed(f);
  });
});

// ── 7. Cruel Cut Style: a held-back rider says why ───────────────────────────────────────────────────────────────
describe('7 — Cruel Cut Style on Cleave: ongoing damage only with no other enemy adjacent, and the log says when it is held back', () => {
  const triggers = compileFeature({ id: 'ccs', name: 'Cruel Cut Style', kind: 'feat', text: 'You gain a benefit with any of the following powers you possess. Cleave (fighter): If no other enemies are adjacent to the target when you hit the target with this exploit, the target takes ongoing damage equal to your Wisdom modifier (save ends).' }, { level: 16, abilities }).triggers;
  const cleaveFight = (crowded: boolean) => fight([
    pc('glint', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities, powers: [mba(12, '1d8+4', { id: 'cleave', name: 'Cleave' })], triggers }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ...(crowded ? [monster('gob', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 })] : []),
  ]);
  it('alone: the orc takes ongoing 4 (Wisdom 18)', () => {
    const f = cleaveFight(false);
    f.r.d20(12).die(8, 5);
    const events = f.r.do({ type: 'Attack', actorId: 'glint', powerId: 'cleave', targetIds: ['orc'] });
    assert.ok(evs(events, 'ConditionApplied').some(c => c.targetId === 'orc' && c.kind === 'ongoing'));
    replayed(f);
  });
  it('another enemy beside the orc: no ongoing damage, and a line says which enemy held it back', () => {
    const f = cleaveFight(true);
    f.r.d20(12).die(8, 5);
    const events = f.r.do({ type: 'Attack', actorId: 'glint', powerId: 'cleave', targetIds: ['orc'] });
    assert.ok(!evs(events, 'ConditionApplied').some(c => c.targetId === 'orc' && c.kind === 'ongoing'));
    assert.ok(notes(events).some(n => /^Cruel Cut Style: gob is adjacent to the target — no effect$/.test(n)), notes(events).join(' | '));
    replayed(f);
  });
});
