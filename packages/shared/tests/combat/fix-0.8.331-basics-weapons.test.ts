/**
 * 0.8.331 — lane basics-weapons (a user's tickets tkcI0L0puFQabJEx7g7t #3/#4/#6 and 5q7iSrscb83CUyYVhOXR #1/#6/#7/#15,
 * plus the owed Fey Strike Weapon and Weapon of Defense):
 *   V. A vampire's basic attack is Vampire Slam ("You can use this power as a melee basic attack"); Taste of Life prints
 *      no such line and is never offered for a granted basic attack (Direct the Strike) or a charge.
 *   F. Feral Assault's "You can lose a healing surge when you use this power to either target a second creature or deal
 *      2d8 extra damage with the attack" — each option a card of the same power that loses the surge.
 *   H. The hand a basic attack is made with: the Off-Hand weapon property (PHB p.217), Two-Fisted Shooter's "treat the hand
 *      crossbow as an off-hand weapon", the seat's pick of the hand, the card naming its weapon.
 *   T. Two-Fisted Shooter's free ranged basic attack on a critical hit: offered only with the hand crossbow in the off hand,
 *      made with it, at a creature its user picks.
 *   B. Boltshard Crossbow: one ranged basic attack against EACH creature in the close blast.
 *   S. Fey Strike Weapon: a melee basic attack as a ranged 20 attack; the daily teleports the creature hit.
 *   D. Weapon of Defense: resist N to all damage while held; the interrupt halves a melee hit's damage.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.331-basics-weapons.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, compileSurgeVariants, surgeUseVariants, surgeUseNote, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature, offHandWeaponFlag } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { basicAttackHands, bindRangedBasic, createEncounter, offHandAttackRefusal, rangedBasicHand } from '../../src/combat/setup.js';
import { resolveUsePower } from '../../src/combat/engine/triggers.js';
import { view as viewFor } from '../../src/combat/view.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Decision, Effect, EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, mba, monster, monsterAttack, pc, power, rba, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 18, int: 10, wis: 14, cha: 16 };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'At-Will', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 1, ...over,
  };
}

function board(combatants: Array<PcSetup | MonsterSetup>, auto = false): { r: Runner; setup: EncounterSetup } {
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(16, 16), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  const commands = b.r.log.map(e => e.body).filter(e => e.type === 'CommandExecuted' || e.type === 'CommandRejected');
  assert.deepEqual(rep.rejected, commands.flatMap((e, index) => e.type === 'CommandRejected' ? [{ index, command: e.command, reasons: e.reasons }] : []));
  assert.deepEqual(rep.state, b.r.state);
}

const lastOpen = (r: Runner, kind: Decision['kind']): Decision => {
  const d = [...r.state.pendingDecisions].reverse().find(x => x.kind === kind);
  assert.ok(d, `a ${kind} window is open: ${JSON.stringify(r.state.pendingDecisions.map(x => x.kind))}`);
  return d!;
};

const KI_FOCUS: WeaponInfo = { name: 'Ki Focus', dieExpr: '', groups: ['ki focus'], properties: [], enhancement: 1 };

// ── V. Vampire basics ────────────────────────────────────────────────────────

/** Taste of Life and Vampire Slam as Heroes of Shadow prints them (prod entries 563672f8…, a6a855db…). */
const tasteOfLife = (): PowerDef => compilePcPower(card({
  name: 'Taste of Life', className: 'Vampire', keywords: ['Implement', 'Necrotic', 'Shadow'], attackType: 'Melee 1', rangeLine: 'Melee 1',
  target: 'One creature', attackLine: 'Dexterity vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 6,
  hitLine: '1d8 + Dexterity modifier necrotic damage, and you gain temporary hit points equal to 2 + your Charisma modifier.\r\tLevel 21: 2d8 + Dexterity modifier necrotic damage.',
}), { level: 3, abilities: AB }).def;
const vampireSlam = (): PowerDef => compilePcPower(card({
  name: 'Vampire Slam', className: 'Vampire', keywords: ['Implement', 'Shadow'], attackType: 'Melee 1', rangeLine: 'Melee 1',
  target: 'One creature', attackLine: 'Dexterity vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 6,
  hitLine: '1d10 + Dexterity modifier damage, and you can push the target 1 square.\r\tLevel 21: 2d10 + Dexterity modifier damage.',
  specialLine: 'You can use this power as a melee basic attack.',
}), { level: 3, abilities: AB }).def;
const directTheStrike = (): PowerDef => compilePcPower(card({
  name: 'Direct the Strike', className: 'Warlord', keywords: ['Martial'], attackType: 'Ranged 5', rangeLine: 'Ranged 5', target: 'One ally',
  effectLine: 'The target makes a basic attack as a free action against an enemy of your choice that you can see and is within 10 squares of you.',
}), { level: 1, abilities: AB }).def;

describe('0.8.331 V — a vampire\'s basic attack is Vampire Slam, never Taste of Life (tkcI0L0puFQabJEx7g7t #3/#4)', () => {
  it('the cards: Vampire Slam stands in for the melee basic attack on any occasion; Taste of Life does not', () => {
    assert.deepEqual(vampireSlam().basicSubstitute, { kind: 'melee', when: 'any' });
    assert.equal(tasteOfLife().basicSubstitute, undefined);
    assert.equal(tasteOfLife().basic, undefined);
  });

  // A vampire seat whose sheet put no Melee Basic Attack card on the bar (the shape the delve showed).
  const field = (withMba: boolean) => board([
    pc('lord', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [directTheStrike(), mba(3, '1d8')] }),
    pc('vamp', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 15, className: 'vampire', abilities: AB, weapon: null, implement: KI_FOCUS,
      powers: [...(withMba ? [mba(3, '1d8')] : []), tasteOfLife(), vampireSlam()] }),
    monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    monster('kobold', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 20 }),
    monster('bandit', { pos: { x: 12, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 20 }),
  ]);

  it('a hero\'s "$mba" is its basic card or a card that prints the stand-in — not its first melee at-will', () => {
    const b = field(false);
    assert.equal(resolveUsePower(b.r.at('vamp'), '$mba')?.name, 'Vampire Slam');
    // A monster still reads its stat block's first melee at-will as its basic attack.
    const orc = b.r.at('orc');
    assert.ok(resolveUsePower(orc, '$mba'), 'the monster keeps its at-will fallback');
  });

  it('Direct the Strike offers the creatures with Vampire Slam; Taste of Life is not among the cards', () => {
    const b = field(false);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['vamp'] });
    const who = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.deepEqual(who.options.map(o => o.label), ['kobold — with Vampire Slam', 'orc — with Vampire Slam']);
    b.r.d20(17);
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: who.id, option: '1' });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'vamp');
    assert.equal(swing?.powerName, 'Vampire Slam');
    assert.deepEqual(swing?.targetIds, ['orc']);
    replayOk(b);
  });

  it('with a Melee Basic Attack card on the bar, Direct the Strike swings it (the stand-in is the vampire\'s other choice)', () => {
    const b = field(true);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['vamp'] });
    const who = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.ok(who.options.every(o => !/Taste of Life/.test(o.label)), JSON.stringify(who.options));
  });

  it('a charge offers Vampire Slam and never Taste of Life', () => {
    const b = field(false);
    b.r.untilTurn('vamp');
    const leg = b.r.check({ type: 'Charge', actorId: 'vamp', targetId: 'bandit', path: [{ x: 7, y: 6 }, { x: 8, y: 7 }, { x: 9, y: 8 }, { x: 10, y: 8 }, { x: 11, y: 8 }] });
    const labels = (leg.preview?.chargeOptions ?? []).map(o => o.label);
    assert.ok(labels.includes('Vampire Slam'), `${labels.join(', ')} / ${leg.reasons.join('; ')}`);
    assert.equal(labels.includes('Taste of Life'), false);
  });
});

// ── F. Feral Assault ─────────────────────────────────────────────────────────

const feralInput = (): PcPowerInput => card({
  name: 'Feral Assault', usage: 'Encounter', className: 'Vampire', keywords: ['Implement', 'Shadow'], attackType: 'Melee 1', rangeLine: 'Melee 1',
  target: 'One creature', attackLine: 'Dexterity vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 7, computedDamageExpression: '2d12+4',
  hitLine: '2d12 + Dexterity modifier damage.',
  specialLine: 'You can lose a healing surge when you use this power to either target a second creature or deal 2d8 extra damage with the attack.',
});

describe('0.8.331 F — Feral Assault: lose a healing surge for a second target or 2d8 extra damage (5q7iSrscb83CUyYVhOXR #7)', () => {
  it('the sentence seats two more cards of the same power, each naming what the surge buys', () => {
    const vs = compileSurgeVariants(feralInput(), { level: 3, abilities: AB });
    assert.deepEqual(vs.map(v => v.def.name), ['Feral Assault (lose a healing surge: a second target)', 'Feral Assault (lose a healing surge: +2d8 damage)']);
    assert.equal(vs[0].def.targets.count, 'two');
    const dmg = vs[1].def.hit.find(e => e.kind === 'damage') as Extract<Effect, { kind: 'damage' }>;
    assert.equal(dmg.damage.dice, '2d12+4+2d8', 'the 2d8 joins the sheet\'s own roll');
    for (const v of vs) {
      assert.equal(v.def.surgeCost, 1);
      assert.deepEqual(v.def.before?.[0], { kind: 'loseSurge', who: 'self' });
    }
    assert.equal(surgeUseNote(feralInput()), null);
  });

  it('the siblings: Unleashed Fury\'s adjacent creatures (a close burst 1) or 3d10; Strength of Blood\'s +10', () => {
    const fury = surgeUseVariants(card({ name: 'Unleashed Fury', usage: 'Encounter', attackType: 'Melee 1', rangeLine: 'Melee 1', target: 'One creature', hitLine: '3d12 + Dexterity modifier damage.',
      specialLine: 'You can lose a healing surge when you use this power to either target each creature adjacent to you with the attack or deal 3d10 extra damage to a single target.' }));
    assert.deepEqual(fury.map(v => [v.input.rangeLine, v.input.target, v.extraDice ?? null]), [['Close burst 1', 'Each creature in the burst', null], ['Melee 1', 'One creature', '3d10']]);
    const blood = surgeUseVariants(card({ name: 'Strength of Blood', usage: 'Encounter', type: 'Utility', actionType: 'Minor Action', attackType: 'Personal',
      effectLine: 'You gain a +5 power bonus to the next Athletics, Endurance, or Strength check you make before the end of your turn.',
      specialLine: 'You can lose a healing surge when you use this power to increase the bonus to +10.' }));
    assert.equal(blood[0].input.effectLine, 'You gain a +10 power bonus to the next Athletics, Endurance, or Strength check you make before the end of your turn.');
  });

  const field = (surges = 3) => {
    const base = compilePcPower(feralInput(), { level: 3, abilities: AB }).def;
    const vs = compileSurgeVariants(feralInput(), { level: 3, abilities: AB }).map(v => v.def);
    base.variantGroup = 'variant:feral';
    for (const v of vs) v.variantGroup = 'variant:feral';
    return board([
      pc('vamp', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'vampire', abilities: AB, weapon: null, implement: KI_FOCUS,
        surges, maxHp: 40, powers: [mba(3, '1d8'), base, ...vs] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      monster('kobold', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ]);
  };

  it('the +2d8 card loses a surge (lost, not spent: no hit points), rolls the extra dice, and spends the one use', () => {
    const b = field();
    const hpBefore = b.r.at('vamp').hp;
    b.r.d20(18);
    const ev = b.r.do({ type: 'Attack', actorId: 'vamp', powerId: 'feral-assault:surge:2', targetIds: ['orc'] });
    assert.equal(evs(ev, 'SurgeLost').length, 1);
    assert.equal(b.r.at('vamp').surges, 2);
    assert.equal(b.r.at('vamp').hp, hpBefore, 'a lost surge restores nothing');
    const roll = evs(ev, 'RollMade').find(e => e.kind === 'damage');
    assert.match(roll?.expr ?? '', /2d12\+4\+2d8|2d12\+2d8\+4/);
    // One power: the printed card is spent with it.
    assert.equal(b.r.check({ type: 'Attack', actorId: 'vamp', powerId: 'feral-assault', targetIds: ['orc'] }).legal, false);
    replayOk(b);
  });

  it('the second-target card takes two creatures; the printed card takes one and costs nothing', () => {
    const b = field();
    assert.equal(b.r.check({ type: 'Attack', actorId: 'vamp', powerId: 'feral-assault:surge:1', targetIds: ['orc', 'kobold'] }).legal, true);
    assert.equal(b.r.check({ type: 'Attack', actorId: 'vamp', powerId: 'feral-assault', targetIds: ['orc', 'kobold'] }).legal, false);
    b.r.d20(18);
    const ev = b.r.do({ type: 'Attack', actorId: 'vamp', powerId: 'feral-assault', targetIds: ['orc'] });
    assert.equal(evs(ev, 'SurgeLost').length, 0);
    assert.equal(b.r.at('vamp').surges, 3);
  });

  it('with no healing surge left the surge cards are refused, saying why', () => {
    const b = field(0);
    const leg = b.r.check({ type: 'Attack', actorId: 'vamp', powerId: 'feral-assault:surge:2', targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /loses a healing surge, and vamp has none left/.test(x)), leg.reasons.join('; '));
  });
});

// ── H. The hand a basic attack is made with ──────────────────────────────────

const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], enhancement: 0, proficiency: 3, reach: 1, ranged: { normal: 5, long: 10 }, lightThrown: true, offHand: true };
const HAND_XBOW: WeaponInfo = { name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], properties: ['load free'], enhancement: 0, proficiency: 2, reach: 1, ranged: { normal: 10, long: 20 }, load: 'free' };
const SHORT_SWORD: WeaponInfo = { name: 'Short Sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 0, proficiency: 3, reach: 1, ranged: null, offHand: true };
const TFS_TEXT = 'You can treat the hand crossbow as an off-hand weapon, and you can reload it one-handed as a free action. When you score a critical hit and have a loaded hand crossbow in your off hand, you can make a ranged basic attack with that weapon as a free action.';
const twoFistedShooter = () => compileFeature({ id: 'ID_FMP_FEAT_TFS', name: 'Two-Fisted Shooter', kind: 'feat', text: TFS_TEXT }, { level: 3, abilities: AB, className: 'rogue' });

/** The seat's ranged basic attack: 1[W] + Dexterity, bound to the hands (half level 1 at 3rd). */
const seatRba = (): PowerDef => rba(0, '1d6', { id: 'synth-rba', weaponBound: { base: 1 }, hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }] });

function rogue(feat: boolean, offHand: WeaponInfo = HAND_XBOW, auto = false) {
  const tfs = twoFistedShooter();
  const b = board([
    pc('rogue', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 3, className: 'rogue', abilities: AB, weapon: DAGGER, offHand,
      powers: [mba(8, '1d4+4', { id: 'synth-mba' }), seatRba()], ...(feat ? { features: tfs.features, triggers: tfs.triggers } : {}) }),
    monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    monster('goblin', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
    monster('kobold', { pos: { x: 4, y: 11, elev: 0 }, initiativeBonus: 0, maxHp: 150 }),
  ], auto);
  const c = b.r.state.combatants.rogue;
  if (!feat) bindRangedBasic(c.powers.find(p => p.def.id === 'synth-rba')!.def, c.weapon, c.offHand, c.abilities);
  return b;
}

const rogueView = (b: { r: Runner }, id: string) => viewFor(b.r.state, 'party').combatants.find(c => c.id === 'rogue')!.powers!.find(p => p.id === id)!;

describe('0.8.331 H — which weapon a basic attack uses, and the Off-Hand property (5q7iSrscb83CUyYVhOXR #6/#15)', () => {
  it('the feat compiles: the hand crossbow is an off-hand weapon (a feature flag), and the sentence is automated', () => {
    const tfs = twoFistedShooter();
    assert.deepEqual(tfs.features, ['offHandWeapon:hand crossbow']);
    assert.equal(tfs.lines.filter(l => l.verdict === 'noted').length, 0, JSON.stringify(tfs.lines));
    assert.equal(offHandWeaponFlag('Because of your focus on two-weapon melee attacks, you can wield a one-handed weapon in your off hand as if it were an off-hand weapon.'), 'offHandWeapon:one-handed');
    assert.equal(offHandWeaponFlag('Treat a hand crossbow as an off-hand weapon.'), 'offHandWeapon:hand crossbow');
    assert.equal(offHandWeaponFlag('You gain the whirling lunge power, and you can wield a one-handed weapon in your off hand and treat it as an off-hand weapon.'), null, 'a sentence with another rule joined to it is not this one');
  });

  it('PHB p.217: a hand crossbow in the off hand beside a main-hand dagger cannot be attacked with, and the refusal says why', () => {
    const why = offHandAttackRefusal(DAGGER, HAND_XBOW, []);
    assert.match(why ?? '', /Hand Crossbow is in your off hand without the Off-Hand property/);
    assert.match(why ?? '', /Two-Fisted Shooter/);
    assert.equal(offHandAttackRefusal(DAGGER, HAND_XBOW, ['offHandWeapon:hand crossbow']), null);
    assert.equal(offHandAttackRefusal(null, HAND_XBOW, []), null, 'with the main hand empty it can');
    assert.equal(offHandAttackRefusal(DAGGER, SHORT_SWORD, []), null, 'a weapon with the property can');
  });

  it('without the feat the ranged basic attack throws the dagger, and naming the crossbow is refused with that reason', () => {
    const b = rogue(false);
    const def = b.r.at('rogue').powers.find(p => p.def.id === 'synth-rba')!.def;
    assert.equal(def.attack!.hand, undefined, 'bound to the main hand');
    assert.deepEqual(def.area, { kind: 'ranged', range: 5, long: 10, weapon: true }, 'the dagger\'s throw');
    const leg = b.r.check({ type: 'Attack', actorId: 'rogue', powerId: 'synth-rba', targetIds: ['goblin'], options: { weapon: 'offHand' } });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /without the Off-Hand property/.test(x)), leg.reasons.join('; '));
    const view = rogueView(b, 'synth-rba');
    assert.equal(view.weapon, 'Dagger', 'the card names the weapon it uses');
    assert.equal(view.weaponChoices, undefined, 'only one hand can make it');
  });

  it('with Two-Fisted Shooter both hands can: the card lists them, and the seat\'s pick shoots the crossbow at its own range and die', () => {
    const b = rogue(true);
    assert.deepEqual(basicAttackHands(b.r.at('rogue'), 'ranged').map(h => h.weapon.name), ['Dagger', 'Hand Crossbow']);
    const view = rogueView(b, 'synth-rba');
    assert.equal(view.weapon, 'Dagger');
    assert.deepEqual(view.weaponChoices, [{ hand: 'main', name: 'Dagger' }, { hand: 'offHand', name: 'Hand Crossbow' }]);
    // The kobold stands 7 squares off: beyond the dagger's 5, within the crossbow's 10.
    assert.equal(b.r.check({ type: 'Attack', actorId: 'rogue', powerId: 'synth-rba', targetIds: ['kobold'] }).legal, true, 'the dagger reaches it at long range');
    const leg = b.r.check({ type: 'Attack', actorId: 'rogue', powerId: 'synth-rba', targetIds: ['kobold'], options: { weapon: 'offHand' } });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    b.r.d20(1, 15); // the orc's opportunity attack misses, the shot hits
    const ev = b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'synth-rba', targetIds: ['kobold'], options: { weapon: 'offHand' } });
    // The orc adjacent takes its opportunity attack first (a ranged attack provokes): the rogue's roll is the last one.
    const dmg = evs(ev, 'RollMade').filter(e => e.kind === 'damage').pop();
    assert.equal(dmg?.expr, '1d6+4', 'the hand crossbow\'s d6 + Dex 4');
    replayOk(b);
  });

  it('the melee basic attack lists both hands when each holds an off-hand-capable weapon', () => {
    const b = rogue(false, SHORT_SWORD);
    assert.deepEqual(rogueView(b, 'synth-mba').weaponChoices, [{ hand: 'main', name: 'Dagger' }, { hand: 'offHand', name: 'Short Sword' }]);
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'synth-mba', targetIds: ['orc'], options: { weapon: 'offHand' } });
    assert.equal(evs(ev, 'AttackResolved').length, 1);
  });

  it('two daggers: both hands are listed by the same name, and the view says which hand the card is bound to', () => {
    const b = rogue(false, DAGGER);
    const mba = rogueView(b, 'synth-mba');
    assert.deepEqual(mba.weaponChoices, [{ hand: 'main', name: 'Dagger' }, { hand: 'offHand', name: 'Dagger' }]);
    assert.equal(mba.weapon, 'Dagger');
    assert.equal(mba.weaponHand, 'main', 'the name cannot tell the two apart; the hand can');
  });

  it('rangedBasicHand with nothing named: the main hand first, then an off-hand weapon the off hand can attack with', () => {
    assert.equal(rangedBasicHand(SHORT_SWORD, DAGGER)?.hand, 'offHand');
    assert.equal(rangedBasicHand(DAGGER, HAND_XBOW)?.hand, 'main');
    assert.equal(rangedBasicHand(SHORT_SWORD, HAND_XBOW), null, 'a hand crossbow beside a sword, no feat: no ranged basic attack');
    assert.equal(rangedBasicHand(SHORT_SWORD, HAND_XBOW, { features: ['offHandWeapon:hand crossbow'] })?.hand, 'offHand');
  });
});

// ── T. Two-Fisted Shooter's free attack on a critical hit ────────────────────

describe('0.8.331 T — Two-Fisted Shooter: the crit\'s free ranged basic attack, with the off-hand crossbow, at a creature you pick (tkcI0L0puFQabJEx7g7t #6)', () => {
  it('the trigger keeps its condition (a hand crossbow in the off hand) and its pick, with no note left', () => {
    const t = twoFistedShooter().triggers[0];
    assert.equal(t.when, 'crit');
    assert.deepEqual(t.filter?.ownerIs, { kind: 'weaponName', any: ['hand crossbow'], hand: 'offHand' });
    const use = t.then.effects![0] as Extract<Effect, { kind: 'usePower' }>;
    assert.deepEqual({ power: use.power, who: use.who, pick: use.pick }, { power: '$rba', who: 'newTarget', pick: { side: 'creature', hand: 'offHand' } });
  });

  it('a crit with the dagger offers it; taken, the seat picks any creature the crossbow reaches, not only the one crit', () => {
    const b = rogue(true);
    b.r.d20(20);
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'synth-mba', targetIds: ['orc'] });
    const offer = [...b.r.state.pendingDecisions].reverse().find(d => d.forId === 'rogue' && d.kind !== 'chooseEffect');
    assert.ok(offer, `offered: ${JSON.stringify(b.r.state.pendingDecisions.map(d => d.kind))}`);
    const opt = (offer as unknown as { options: Array<{ powerId: string }> }).options[0];
    b.r.do({ type: 'React', actorId: 'rogue', decisionId: offer!.id, powerId: opt.powerId });
    const who = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    const labels = who.options.map(o => o.label);
    assert.ok(labels.includes('goblin') && labels.includes('orc') && labels.includes('kobold'), labels.join(', '));
    // 0.8.353 (T-WARLORD-C): the orc's opportunity attack (provoked by the shot) rolls first — it misses (1), the shot hits (15).
    b.r.d20(1, 15);
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'rogue', decisionId: who.id, option: String(labels.indexOf('goblin')) });
    const shot = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'rogue');
    assert.deepEqual(shot?.targetIds, ['goblin']);
    // 0.8.353 (T-WARLORD-C): the granted ranged shot beside the orc provokes its opportunity attack first (RC p.246) — the
    // rogue's own damage roll is the shot's.
    assert.ok(evs(ev, 'OAProvoked').some(e => e.moverId === 'rogue' && e.byId === 'orc'));
    assert.equal(evs(ev, 'RollMade').find(e => e.kind === 'damage' && e.combatantId === 'rogue')?.expr, '1d6+4', 'shot with the hand crossbow');
    replayOk(b);
  });

  it('with a short sword in the off hand the critical hit offers nothing', () => {
    const b = rogue(true, SHORT_SWORD);
    b.r.d20(20);
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'synth-mba', targetIds: ['orc'] });
    assert.equal(b.r.state.pendingDecisions.filter(d => d.forId === 'rogue').length, 0);
  });
});

// ── B. Boltshard Crossbow ────────────────────────────────────────────────────

const item = (name: string, fields: Record<string, string>) => compileItem({ id: name, name, fields, level: 7, category: 'item' }, { level: 7, abilities: AB });
const CROSSBOW = (ench: string): WeaponInfo => ({ name: 'Crossbow', dieExpr: '1d8', groups: ['crossbow'], properties: ['load minor'], enhancement: 2, proficiency: 2, reach: 1, ranged: { normal: 15, long: 30 }, twoHanded: true, enchantmentName: ench });

describe('0.8.331 B — Boltshard Crossbow: a ranged basic attack against EACH creature in the close blast (5q7iSrscb83CUyYVhOXR #1)', () => {
  const bolt = (plus: number, tail = '') => item(`Boltshard Crossbow +${plus}`, {
    Power: `Power (Daily): Standard. Make a ranged basic attack using this crossbow against each creature in a close blast ${plus >= 4 ? 5 : 3}${tail}.`,
    Weapon: 'Crossbow', Enhancement: `+${plus} attack rolls and damage rolls`, 'Magic Item Type': 'Weapon',
  });

  it('the card IS the close blast, and its use is the ranged basic attack against each creature in it, with this crossbow', () => {
    const c = bolt(2);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.notAutomated));
    const def = c.powers[0].def;
    assert.deepEqual(def.area, { kind: 'closeBlast', size: 3 });
    assert.equal(def.targets.count, 'each');
    assert.deepEqual(def.effect, [{ kind: 'usePower', power: '$rba', who: 'target', withItem: 'Boltshard Crossbow +2' }]);
    assert.equal(def.usage.kind, 'itemDaily');
  });

  it('the +4…+6 rider: "a creature hit is also pushed 2 squares" rides each attack\'s hit', () => {
    const def = bolt(4, '; a creature hit is also pushed 2 squares').powers[0].def;
    assert.deepEqual(def.area, { kind: 'closeBlast', size: 5 });
    assert.deepEqual((def.effect[0] as Extract<Effect, { kind: 'usePower' }>).onHit, [{ kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }]);
  });

  it('three creatures in the blast: three attack rolls, each a ranged basic attack with the crossbow; a hit pushes', () => {
    const def = bolt(4, '; a creature hit is also pushed 2 squares').powers[0].def;
    const b = board([
      pc('hero', { pos: { x: 2, y: 6, elev: 0 }, controller: 'player:u1', initiativeBonus: 30, level: 7, abilities: AB, weapon: CROSSBOW('Boltshard Crossbow +4'), offHand: null,
        powers: [mba(6, '1d4'), rba(9, '1d8+6'), def] }),
      monster('a', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      monster('b', { pos: { x: 4, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      monster('c', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ], true);
    b.r.d20(18, 18, 2);
    const ev = b.r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, origin: { x: 3, y: 4 }, cells: [{ x: 3, y: 4 }] });
    const swings = evs(ev, 'AttackDeclared').filter(a => a.attackerId === 'hero');
    assert.equal(swings.length, 3, JSON.stringify(ev.map(e => e.body.type)));
    assert.deepEqual(swings.map(s => s.targetIds[0]).sort(), ['a', 'b', 'c']);
    assert.ok(swings.every(s => s.powerName === 'Ranged Basic Attack'));
    assert.equal(evs(ev, 'ForcedMoved').length, 2, 'the two creatures hit are pushed; the one missed is not');
  });
});

// ── S. Fey Strike Weapon ─────────────────────────────────────────────────────

describe('0.8.331 S — Fey Strike Weapon: the melee basic attack as a ranged 20 attack; the daily teleports the creature hit (owed)', () => {
  const fey = () => item('Fey Strike Weapon +1', {
    Power: 'Power (Encounter): Standard Action. Effect: The weapon discharges a shimmering mirror of itself that flies toward your enemy. You make a melee basic attack as a ranged 20 attack with this weapon. \rPower (Daily • Teleportation): Free Action. Trigger: You hit an enemy with an attack using this weapon. Effect: Teleport the target 10 squares to a space adjacent to you.',
    Weapon: 'Any melee', Enhancement: '+1 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
  });
  const SWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 1, proficiency: 3, reach: 1, ranged: null, enchantmentName: 'Fey Strike Weapon +1' };

  it('both powers compile whole: a ranged 20 card swinging the melee basic attack, and a hit trigger bound to this weapon', () => {
    const c = fey();
    assert.equal(c.verdict, 'automated', JSON.stringify(c.notAutomated));
    const [enc, daily] = c.powers.map(p => p.def);
    assert.deepEqual(enc.area, { kind: 'ranged', range: 20, long: 20 });
    assert.deepEqual(enc.effect, [{ kind: 'usePower', power: '$mba', who: 'target', asRanged: 20, withItem: 'Fey Strike Weapon +1' }]);
    assert.equal(daily.trigger?.when, 'hit');
    assert.deepEqual(daily.trigger?.filter?.weaponName, ['Fey Strike Weapon']);
  });

  it('the encounter power hits a goblin 9 squares off with the melee basic attack; the daily is offered and brings it adjacent', () => {
    const [enc, daily] = fey().powers.map(p => p.def);
    daily.id = 'fey-strike-daily'; // the seat gives each item power its own id (heroSetup's `-item-N-` prefix)
    const b = board([
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, controller: 'player:u1', initiativeBonus: 30, level: 7, abilities: AB, weapon: SWORD, offHand: null,
        powers: [mba(9, '1d8+5'), enc, daily] }),
      monster('goblin', { pos: { x: 11, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ]);
    assert.equal(b.r.check({ type: 'Attack', actorId: 'hero', powerId: 'mba', targetIds: ['goblin'] } as never).legal, false, 'out of melee reach');
    b.r.d20(18);
    const ev = b.r.do({ type: 'UsePower', actorId: 'hero', powerId: enc.id, targetIds: ['goblin'] });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'hero');
    assert.equal(swing?.powerName, 'Melee Basic Attack');
    assert.deepEqual(swing?.targetIds, ['goblin']);
    assert.ok(evs(ev, 'DamageApplied').some(d => d.targetId === 'goblin'), 'the hit lands');
    const offer = b.r.state.pendingDecisions.find(d => d.forId === 'hero');
    assert.ok(offer, `the daily is offered: ${JSON.stringify(ev.map(e => e.body.type))}`);
    const opt = (offer as unknown as { options: Array<{ powerId: string }> }).options.find(o => o.powerId === daily.id)!;
    b.r.do({ type: 'React', actorId: 'hero', decisionId: offer!.id, powerId: opt.powerId });
    // The seat picks the square adjacent to it (the engine's pick is the window's default).
    const dest = lastOpen(b.r, 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.equal(dest.moverId, 'goblin');
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: dest.id, cell: { x: 3, y: 2 } });
    const g = b.r.at('goblin').pos;
    assert.ok(Math.max(Math.abs(g.x - 2), Math.abs(g.y - 2)) === 1, `teleported adjacent: ${JSON.stringify(g)}`);
    replayOk(b);
  });
});

// ── D. Weapon of Defense ─────────────────────────────────────────────────────

describe('0.8.331 D — Weapon of Defense: resist 2 to all damage while held; the interrupt halves a melee hit (owed)', () => {
  const wod = () => compileItem({ id: 'wod', name: 'Weapon of Defense +2', level: 9, category: 'item', hasBuilderRules: true, fields: {
    Power: 'Utility Power (Daily): Immediate Interrupt. Trigger: You take damage from a melee attack that hits you. Effect: You take only half of the damage.',
    Property: 'You gain resist 2 to all damage while you are holding the weapon.', Weapon: 'Any melee', Enhancement: '+2 attack rolls and damage rolls', 'Magic Item Type': 'Weapon',
  } }, { level: 9, abilities: AB });
  const MACE: WeaponInfo = { name: 'Mace', dieExpr: '1d8', groups: ['mace'], properties: ['versatile'], enhancement: 2, proficiency: 2, reach: 1, ranged: null, enchantmentName: 'Weapon of Defense +2' };
  const CLUB: WeaponInfo = { name: 'Club', dieExpr: '1d6', groups: ['mace'], properties: [], enhancement: 0, proficiency: 2, reach: 1, ranged: null };

  it('the Property compiles to resist 2 all, held only while the weapon is', () => {
    const c = wod();
    assert.equal(c.property?.verdict, 'automated', JSON.stringify(c.property?.lines));
    assert.deepEqual(c.property?.resist, [{ type: 'all', value: 2, whileHolding: 'Weapon of Defense +2' }]);
  });

  const field = () => {
    const c = wod();
    return board([
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 0, level: 9, abilities: AB, weapon: MACE, offHand: null, maxHp: 80,
        resist: c.property!.resist, powers: [mba(9, '1d8+5'), ...c.powers.map(p => p.def)] }),
      pc('ally', { pos: { x: 6, y: 4, elev: 0 }, controller: 'player:u2', initiativeBonus: 0, maxHp: 80 }),
      monster('ogre', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 200, powers: [monsterAttack('Club', 12, 'ac', '20', { basic: 'melee' })] }),
    ]);
  };

  it('held: a 20-damage hit is offered the interrupt; taken, the damage is resisted, then halved (RC p.224: 20 → 18 → 9)', () => {
    const b = field();
    assert.equal(b.r.turn(), 'ogre');
    const before = b.r.at('hero').hp;
    b.r.d20(18);
    b.r.do({ type: 'Attack', actorId: 'ogre', powerId: b.r.at('ogre').powers[0].def.id, targetIds: ['hero'] });
    const win = b.r.state.pendingDecisions.find(d => d.forId === 'hero');
    assert.ok(win, 'the interrupt is offered at the hit');
    const opt = (win as unknown as { options: Array<{ powerId: string; label?: string }> }).options[0];
    b.r.do({ type: 'React', actorId: 'hero', decisionId: win!.id, powerId: opt.powerId });
    assert.equal(before - b.r.at('hero').hp, 9);
    replayOk(b);
  });

  it('declined, the resistance alone takes 2 (20 → 18); an ally hit is not offered the hero\'s interrupt', () => {
    const b = field();
    const before = b.r.at('hero').hp;
    b.r.d20(18);
    b.r.do({ type: 'Attack', actorId: 'ogre', powerId: b.r.at('ogre').powers[0].def.id, targetIds: ['hero'] });
    const win = b.r.state.pendingDecisions.find(d => d.forId === 'hero')!;
    b.r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: win.id });
    assert.equal(before - b.r.at('hero').hp, 18);
    const b2 = field();
    b2.r.d20(18);
    b2.r.do({ type: 'Attack', actorId: 'ogre', powerId: b2.r.at('ogre').powers[0].def.id, targetIds: ['ally'] });
    assert.equal(b2.r.state.pendingDecisions.filter(d => d.forId === 'hero').length, 0);
  });

  it('put away (a club in hand), the weapon\'s resistance goes with it', () => {
    const b = field();
    b.r.untilTurn('hero');
    b.r.do({ type: 'SwapWeapon', actorId: 'hero', weapon: CLUB, offHand: null });
    b.r.untilTurn('ogre');
    const before = b.r.at('hero').hp;
    b.r.d20(18);
    b.r.do({ type: 'Attack', actorId: 'ogre', powerId: b.r.at('ogre').powers[0].def.id, targetIds: ['hero'] });
    for (const d of b.r.state.pendingDecisions.filter(x => x.forId === 'hero')) b.r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    assert.equal(before - b.r.at('hero').hp, 20);
  });
});
