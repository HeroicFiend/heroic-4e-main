/**
 * 0.8.330 — delve card reports (lane tk-delve-cards):
 *
 *  H. (tracker qLdaWFwqnQqech2BW79c): "It does not appear that the Hypnotism power ever
 *     allows the caster to cause an enemy to attack one of its allies." Traced in the run: every hit made the ogre swing
 *     at the party's Shield Sister AND slid it — the Hit line's "Choose one of the following effects" menu compiled to
 *     both bullets as siblings, and "against a creature of your choice" was the engine's pick for the swinger (its own
 *     enemies). Printed (Hypnotism, Wizard Attack 1): "Hit: Choose one of the following effects: • The target uses a free
 *     action to make a melee basic attack against a creature of your choice, with a +4 power bonus to the attack roll.
 *     • You slide the target up to 3 squares."
 *  D. A user (tracker WsWmnyiuDTrt46rdx9X6) #2 "direct the strike should let me choose the
 *     enemy target after choosing the ally target" and #7 "i directed a beast form vultryx to strike with merry sara but no
 *     attack took place" (record: "Merry Sara 1 uses Direct the Strike on Vultryx 1." and nothing after it). Printed
 *     (Direct the Strike, Warlord Attack 1): "Target: One ally. Effect: The target makes a basic attack as a free action
 *     against an enemy of your choice that you can see and is within 10 squares of you." PHB2 p.83: in beast form a druid
 *     cannot use weapon powers that lack the beast form keyword — the weapon melee basic attack is out, Grasping Claws
 *     ("can be used as a melee basic attack") is the druid's basic attack there (0.8.305's charge rule).
 *  P. (GgBlDr76eyOysT8CuW8B) — Paint the Bulls-Eye's "your allies" is every ally.
 *  V. (rVbW4vGDYo5ojsYDCW32) — Mark of the Vigilante enters its stance, offers the mark, guards against OAs.
 *  S. (WsWmnyiuDTrt46rdx9X6 #4) — Sudden Bite changes into beast form and bites; a beast-form druid threatens.
 *  L. (WsWmnyiuDTrt46rdx9X6 #6) — Swarming Locusts' zone, its combat advantage and its clock (engine side).
 *  A. (GgBlDr76eyOysT8CuW8B) — Acid Surge goes through enemies and attacks each creature entered.
 * (Each block below quotes its record and the printed card.)
 *
 * Every scenario is replay-checked (`replayEvents(setup, log, rngLog)`).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-delve-cards.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Decision, EncounterSetup, PcSetup, MonsterSetup, PowerDef, Effect } from '../../src/combat/types.js';
import { arena, evs, mba, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 12, int: 18, wis: 16, cha: 12 };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'At-Will', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 1, ...over,
  };
}

/** Hypnotism as the compendium prints it (the line breaks are the export's). */
const hypnotism = (): PowerDef => compilePcPower(card({
  name: 'Hypnotism', className: 'Wizard', keywords: ['Arcane', 'Charm', 'Enchantment', 'Implement'], attackType: 'Ranged 10', rangeLine: 'Ranged 10',
  target: 'One enemy', attackLine: 'Intelligence vs. Will', targetDefense: 'Will', computedAttackBonus: 8,
  hitLine: 'Choose one of the following effects:\r• The target uses a free action to make a melee basic attack against a creature of your choice, with a +4 power bonus to the attack roll.\r• You slide the target up to 3 squares.',
}), { level: 1, abilities: AB }).def;

/** Direct the Strike as printed. */
const directTheStrike = (): PowerDef => compilePcPower(card({
  name: 'Direct the Strike', className: 'Warlord', keywords: ['Martial'], attackType: 'Ranged 5', rangeLine: 'Ranged 5', type: 'Attack',
  target: 'One ally', effectLine: 'The target makes a basic attack as a free action against an enemy of your choice that you can see and is within 10 squares of you.',
}), { level: 1, abilities: AB }).def;

const setupOf = (r: Runner, combatants: Array<PcSetup | MonsterSetup>, auto: boolean): EncounterSetup => ({
  seed: 42, battlefield: arena(14, 14), combatants, objects: [],
  options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
});

function board(combatants: Array<PcSetup | MonsterSetup>, auto: boolean): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(null as never, combatants, auto);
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

const opened = (r: Runner): Decision[] => r.state.pendingDecisions;
const lastOpen = (r: Runner, kind: Decision['kind']): Decision => {
  const d = [...r.state.pendingDecisions].reverse().find(x => x.kind === kind);
  assert.ok(d, `a ${kind} window is open: ${JSON.stringify(r.state.pendingDecisions.map(x => x.kind))}`);
  return d!;
};

// ── H. Hypnotism ────────────────────────────────────────────────────────────

describe('0.8.330 H — Hypnotism: one printed effect, and the charmed enemy swings at a creature of the caster\'s choice', () => {
  it('the Hit line compiles to ONE choice between the two bullets, the swing carrying the user\'s pick', () => {
    const def = hypnotism();
    assert.equal(def.hit.length, 1, JSON.stringify(def.hit));
    const menu = def.hit[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(menu.kind, 'choose');
    assert.equal(menu.options?.length, 2);
    const swing = menu.options![0].then.find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }>;
    assert.deepEqual({ who: swing.who, by: swing.by, pick: swing.pick }, { who: 'newTarget', by: 'target', pick: { side: 'creature' } });
    assert.equal(menu.options![1].then[0].kind, 'forcedMove');
  });

  // The wizard 5 squares from the ogre; a goblin (the ogre's ally) beside the ogre; the shield sister beside it too.
  const cast = (auto: boolean) => board([
    pc('wiz', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, level: 1, abilities: AB, className: 'wizard', powers: [hypnotism(), mba(3, '1d4')] }),
    pc('sister', { pos: { x: 7, y: 4, elev: 0 }, controller: 'host', initiativeBonus: 1, maxHp: 60 }),
    monster('ogre', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [monsterAttack('Greataxe', 8, 'ac', '2d6+5', { basic: 'melee' })] }),
    monster('goblin', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
  ], auto);

  it('a seat is asked which effect, then which creature — and the ogre swings its basic attack at its own ally', () => {
    const b = cast(false);
    b.r.d20(18); // the wizard hits
    b.r.do({ type: 'Attack', actorId: 'wiz', powerId: 'hypnotism', targetIds: ['ogre'] });
    const menu = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.equal(menu.forId, 'wiz');
    assert.equal(menu.options.length, 2, 'the two printed effects');
    b.r.do({ type: 'ChooseEffect', actorId: 'wiz', decisionId: menu.id, option: '0' });
    const who = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.notEqual(who.id, menu.id);
    assert.match(who.reason, /which creature does ogre attack/);
    // The goblin (the wizard's enemy) leads; the shield sister — on the wizard's own side — is a legal pick, labelled.
    assert.deepEqual(who.options.map(o => o.label), ['goblin', 'sister (your side)']);
    b.r.d20(15); // the ogre's swing
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'wiz', decisionId: who.id, option: '0' });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'ogre');
    assert.ok(swing, 'the ogre attacks');
    assert.deepEqual(swing!.targetIds, ['goblin']);
    assert.equal(b.r.at('ogre').pos.x, 7, 'the slide was the other branch, not taken');
    assert.equal(opened(b.r).length, 0);
    replayOk(b);
  });

  it('the slide branch slides and no swing is made', () => {
    const b = cast(false);
    b.r.d20(18);
    b.r.do({ type: 'Attack', actorId: 'wiz', powerId: 'hypnotism', targetIds: ['ogre'] });
    const menu = lastOpen(b.r, 'chooseEffect');
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'wiz', decisionId: menu.id, option: '1' });
    assert.equal(evs(ev, 'AttackDeclared').filter(a => a.attackerId === 'ogre').length, 0, 'no swing on the slide branch');
    replayOk(b);
  });

  it('with automatic reactions the engine takes the first effect and aims the ogre at its own ally, never the party', () => {
    const b = cast(true);
    b.r.d20(18, 15);
    const ev = b.r.do({ type: 'Attack', actorId: 'wiz', powerId: 'hypnotism', targetIds: ['ogre'] });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'ogre');
    assert.ok(swing, 'the ogre attacks');
    assert.deepEqual(swing!.targetIds, ['goblin'], 'the swing goes to the goblin, not the shield sister');
    assert.equal(b.r.at('ogre').pos.x, 7, 'and the ogre is not slid as well');
    replayOk(b);
  });
});

// ── D. Direct the Strike ────────────────────────────────────────────────────

/** Wild Shape (PHB2): enters the "beast" form. */
const wildShape = (): PowerDef => power({
  id: 'pw-wild-shape', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form' }],
});
/** Grasping Claws (PHB2): beast form, implement, "can be used as a melee basic attack". */
const graspingClaws = (): PowerDef => power({
  id: 'pw-grasping-claws', name: 'Grasping Claws', action: 'standard', usage: { kind: 'atWill' },
  keywords: ['beast form', 'implement', 'primal'], area: { kind: 'melee', reach: 1 },
  targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ref', bonus: 9, kind: 'melee', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d8+5', type: [] } }],
  basicSubstitute: { kind: 'melee', when: 'any' },
});

describe('0.8.330 D — Direct the Strike: the warlord picks the enemy; a druid in beast form swings Grasping Claws', () => {
  it('compiles to the ally\'s basic attack (melee or ranged) against an enemy the user picks within 10 squares it can see', () => {
    const use = directTheStrike().effect.find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }>;
    assert.deepEqual({ who: use.who, by: use.by, pick: use.pick }, { who: 'newTarget', by: 'target', pick: { side: 'enemy', within: 10, seen: true, anyBasic: true } });
  });

  // Warlord at (2,5); fighter at (6,5) with an orc at (7,5) and a kobold at (6,6) beside it; a far bandit at (12,12).
  const field = (druid = false, auto = false) => board([
    pc('lord', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [directTheStrike(), mba(3, '1d8')] }),
    druid
      ? pc('druid', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 15, className: 'druid', powers: [mba(3, '1d8'), wildShape(), graspingClaws()] })
      : pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 15, powers: [mba(6, '1d8+4')] }),
    monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    monster('kobold', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 20 }),
    monster('bandit', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0, maxHp: 20 }),
  ], auto);

  it('the warlord\'s seat picks which enemy the fighter swings at, among the ones its basic attack reaches', () => {
    const b = field();
    assert.equal(b.r.turn(), 'lord');
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['fighter'] });
    const who = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.equal(who.forId, 'lord', 'the user of the power picks');
    // The kobold (fewer hit points) leads, the orc follows; the bandit is out of the fighter's reach.
    assert.deepEqual(who.options.map(o => o.label), ['kobold', 'orc']);
    b.r.d20(17);
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: who.id, option: '1' });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'fighter');
    assert.ok(swing, 'the fighter swings');
    assert.deepEqual(swing!.targetIds, ['orc']);
    replayOk(b);
  });

  it('a druid in beast form swings Grasping Claws at the enemy picked — it used to make no attack at all', () => {
    const b = field(true);
    // The druid wild-shapes on its own turn first.
    b.r.endTurn();
    assert.equal(b.r.turn(), 'druid');
    b.r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    b.r.untilTurn('lord');
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['druid'] });
    const who = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.deepEqual(who.options.map(o => o.label), ['kobold — with Grasping Claws', 'orc — with Grasping Claws']);
    b.r.d20(17);
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: who.id, option: '1' });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'druid');
    assert.ok(swing, 'the druid swings');
    assert.equal(swing!.powerName, 'Grasping Claws');
    assert.deepEqual(swing!.targetIds, ['orc']);
    replayOk(b);
  });

  it('with automatic reactions the engine aims at the enemy with the fewest hit points', () => {
    const b = field(false, true);
    b.r.d20(17);
    const ev = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['fighter'] });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'fighter');
    assert.deepEqual(swing?.targetIds, ['kobold']);
    replayOk(b);
  });

  it('a granted basic attack with no pick (the card names the target) is swung with Grasping Claws in beast form', () => {
    // "One ally adjacent to the target makes a melee basic attack against it as a free action" — the by-ally shape.
    const lure = compilePcPower(card({
      name: 'Probe Opening', className: 'Warlord', keywords: ['Martial', 'Weapon'], attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: '1[W] + Strength modifier damage, and one ally adjacent to the target can make a melee basic attack against it as a free action.',
    }), { level: 1, abilities: AB, weaponDieExpr: '1d8' } as never).def;
    const use = lure.hit.find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }> | undefined;
    assert.ok(use && !use.pick, JSON.stringify(lure.hit));
    const b = board([
      pc('lord', { pos: { x: 6, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [lure, mba(3, '1d8')] }),
      pc('druid', { pos: { x: 6, y: 6, elev: 0 }, controller: 'player:u1', initiativeBonus: 15, className: 'druid', powers: [mba(3, '1d8'), wildShape(), graspingClaws()] }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ], true);
    b.r.endTurn();
    b.r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    b.r.untilTurn('lord');
    b.r.d20(18, 16);
    const ev = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'probe-opening', targetIds: ['orc'] });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'druid');
    assert.ok(swing, `the druid swings: ${JSON.stringify(evs(ev, 'Note').map(n => n.text))}`);
    assert.equal(swing!.powerName, 'Grasping Claws');
    replayOk(b);
  });
});

// ── P. Paint the Bulls-Eye ──────────────────────────────────────────────────

/**
 * (tracker GgBlDr76eyOysT8CuW8B): "paint the bull's-eye should apply a damage bonus to
 * all allies against the target. instead it's asking me to choose a single ally for the bonus." Record: "Merry Sara 1
 * chooses a target (Paint the Bulls-Eye: choose the ally)", then the bonus on Glint 1 alone. Printed (Warlord Attack 1):
 * "Hit: 1[W] damage. Until the start of your next turn, your allies gain a power bonus to damage rolls against the target
 * equal to your Intelligence modifier or Wisdom modifier."
 */
const paintTheBullsEye = (): PowerDef => compilePcPower(card({
  name: 'Paint the Bulls-Eye', className: 'Warlord', keywords: ['Martial', 'Weapon'], attackType: 'Ranged weapon', rangeLine: 'Ranged weapon',
  target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
  hitLine: '1[W] damage. Until the start of your next turn, your allies gain a power bonus to damage rolls against the target equal to your Intelligence modifier or Wisdom modifier.\rLevel 21: 2[W] damage.',
}), { level: 1, abilities: AB, weaponDieExpr: '1d8' } as never).def;

describe('0.8.330 P — Paint the Bulls-Eye: every ally gains the bonus against the target, nobody is asked to pick one', () => {
  it('"your allies" compiles to every ally (`eachAlly`), the bonus scoped to the target', () => {
    const mod = paintTheBullsEye().hit.find(e => e.kind === 'modifier') as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(mod.who, 'eachAlly');
    assert.deepEqual(mod.modifier.against, { from: 'target' });
    assert.equal(mod.modifier.value, 4, 'the higher of Intelligence (+4) and Wisdom (+3)');
  });

  const field = () => board([
    pc('lord', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [paintTheBullsEye(), mba(3, '1d8')] }),
    pc('glint', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 15, powers: [mba(20, '1d8', { id: 'mba' })] }),
    pc('sorin', { pos: { x: 6, y: 7, elev: 0 }, controller: 'player:u1', initiativeBonus: 14, powers: [mba(20, '1d8', { id: 'mba' })] }),
    monster('archer', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    monster('dog', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ], false);

  it('a hit opens no ally window; both allies deal +4 to the target, and nothing extra to another enemy', () => {
    const b = field();
    b.r.d20(18);
    const ev = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'paint-the-bulls-eye', targetIds: ['archer'] });
    assert.equal(evs(ev, 'DecisionOpened').length, 0, 'no "choose the ally" window');
    const marked = evs(ev, 'ConditionApplied').filter(c => c.kind === 'modifier').map(c => c.targetId).sort();
    assert.deepEqual(marked, ['glint', 'sorin']);
    b.r.endTurn();
    assert.equal(b.r.turn(), 'glint');
    b.r.d20(15).die(8, 3);
    const g = b.r.do({ type: 'Attack', actorId: 'glint', powerId: 'mba', targetIds: ['archer'] });
    assert.equal(evs(g, 'DamageApplied').find(d => d.targetId === 'archer')?.amount, 3 + 4, 'Glint: 1d8 (3) + 4 against the target');
    b.r.endTurn();
    assert.equal(b.r.turn(), 'sorin');
    b.r.d20(15).die(8, 5);
    const s = b.r.do({ type: 'Attack', actorId: 'sorin', powerId: 'mba', targetIds: ['dog'] });
    assert.equal(evs(s, 'DamageApplied').find(d => d.targetId === 'dog')?.amount, 5, 'Sorin against another enemy: no bonus');
    replayOk(b);
  });
});

// ── V. Mark of the Vigilante ────────────────────────────────────────────────

/**
 * (tracker rVbW4vGDYo5ojsYDCW32): "a bit confused by the interface regarding mark of the
 * vigilante". Record: the card applied nothing (four "Not automated" lines, the first "You assume a stance, the mark of the
 * vigilante"), then "By hand — Mark of the Vigilante: Merry Sara 1 → Merry Sara 1" and "Merry Sara 1 is marked by Merry
 * Sara 1", twice — the playable-notes floor offered the card's "mark" line, aimed at its only target (the hero herself).
 * Printed (Vigilante Utility, Dragon 426): "Effect: You assume a stance, the mark of the vigilante. Until the stance ends,
 * you gain the following benefits. * Whenever you hit an enemy with a melee or ranged attack, you can mark the enemy until
 * the end of your next turn. * You gain a +2 power bonus to all defenses against opportunity attacks that you provoke by
 * moving."
 */
const markOfTheVigilante = (): PowerDef => compilePcPower(card({
  name: 'Mark of the Vigilante', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility',
  className: 'Vigilante', keywords: ['Fear', 'Stance'],
  effectLine: 'You assume a stance, the mark of the vigilante. Until the stance ends, you gain the following benefits.\r* Whenever you hit an enemy with a melee or ranged attack, you can mark the enemy until the end of your next turn.\r* You gain a +2 power bonus to all defenses against opportunity attacks that you provoke by moving.',
}), { level: 1, abilities: AB }).def;

describe('0.8.330 V — Mark of the Vigilante enters its stance, offers the mark on a hit, and guards against OAs from moving', () => {
  it('compiles whole: the stance, an offered mark on a melee or ranged hit, and the defense against movement OAs', () => {
    const c = compilePcPower(card({
      name: 'Mark of the Vigilante', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility',
      className: 'Vigilante', keywords: ['Fear', 'Stance'],
      effectLine: 'You assume a stance, the mark of the vigilante. Until the stance ends, you gain the following benefits.\r* Whenever you hit an enemy with a melee or ranged attack, you can mark the enemy until the end of your next turn.\r* You gain a +2 power bonus to all defenses against opportunity attacks that you provoke by moving.',
    }), { level: 1, abilities: AB });
    assert.deepEqual(c.notAutomated, []);
    const [stance, grant, guard] = c.def.effect as [Extract<Effect, { kind: 'stance' }>, Extract<Effect, { kind: 'grantTrigger' }>, Extract<Effect, { kind: 'defenseBonus' }>];
    assert.equal(stance.kind, 'stance');
    assert.equal(stance.label, 'mark of the vigilante');
    assert.equal(grant.kind, 'grantTrigger');
    assert.equal(grant.duration, 'stance');
    assert.deepEqual({ when: grant.trigger.when, kinds: grant.trigger.filter?.attackKind, offer: grant.trigger.offer, auto: grant.trigger.auto, body: grant.trigger.then.effects },
      { when: 'hit', kinds: ['melee', 'ranged'], offer: true, auto: false, body: [{ kind: 'mark', duration: 'eont', who: 'target' }] });
    assert.deepEqual({ kind: guard.kind, value: guard.value, which: guard.which, duration: guard.duration, against: guard.against },
      { kind: 'defenseBonus', value: 2, which: 'all', duration: 'stance', against: { provokedBy: 'move', opportunity: true } });
  });

  const field = (auto = false) => board([
    pc('sara', { pos: { x: 4, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [markOfTheVigilante(), mba(20, '1d8', { id: 'mba' })] }),
    pc('glint', { pos: { x: 6, y: 6, elev: 0 }, controller: 'player:u1', initiativeBonus: 1 }),
    monster('ruffian', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ], auto);

  it('in the stance a hit offers the mark; taking it marks the enemy (never the hero), declining leaves it unmarked', () => {
    for (const take of [true, false]) {
      const b = field();
      b.r.do({ type: 'UsePower', actorId: 'sara', powerId: 'mark-of-the-vigilante' });
      assert.equal(b.r.at('sara').marks.markedBy ?? null, null, 'entering the stance marks nobody');
      b.r.d20(15);
      const hit = b.r.do({ type: 'Attack', actorId: 'sara', powerId: 'mba', targetIds: ['ruffian'] });
      const win = evs(hit, 'DecisionOpened').map(e => e.decision).find(d => d.forId === 'sara' && d.kind === 'reaction') as Extract<Decision, { kind: 'reaction' }> | undefined;
      assert.ok(win, `the mark is offered: ${JSON.stringify(b.r.state.pendingDecisions.map(d => d.kind))}`);
      assert.equal(win!.declineLabel, 'Do not mark');
      if (take) b.r.do({ type: 'React', actorId: 'sara', decisionId: win!.id, powerId: win!.options[0].powerId });
      else b.r.do({ type: 'DeclineReaction', actorId: 'sara', decisionId: win!.id });
      assert.equal(b.r.at('ruffian').marks.markedBy ?? null, take ? 'sara' : null);
      assert.equal(b.r.at('sara').marks.markedBy ?? null, null, 'the hero is never marked by her own card');
      replayOk(b);
    }
  });

  it('the +2 to all defenses counts against an opportunity attack her move provokes', () => {
    const b = field(true);
    b.r.do({ type: 'UsePower', actorId: 'sara', powerId: 'mark-of-the-vigilante' });
    const cond = b.r.at('sara').conditions.find(c => c.kind === 'defenseBonus');
    assert.ok(cond, 'the defense bonus rides the stance');
    // She walks away from the ruffian: its opportunity attack is made against her AC + 2.
    b.r.d20(10);
    const ev = b.r.do({ type: 'Move', actorId: 'sara', path: [{ x: 3, y: 5 }, { x: 2, y: 5 }], mode: 'walk' });
    const oa = evs(ev, 'AttackResolved').find(a => a.attackerId === 'ruffian');
    assert.ok(oa, `the ruffian takes its opportunity attack: ${JSON.stringify(ev.map(e => e.body.type))}`);
    assert.equal(oa!.defenseValue, 18 + 2, 'AC 18 + 2 against an OA provoked by moving');
    replayOk(b);
  });
});

describe('0.8.330 V — a mark applied by hand never lands on the creature marking (the record\'s "Merry Sara 1 is marked by Merry Sara 1")', () => {
  it('ApplyEffect of a mark from a hero onto herself is refused with a reason; onto the enemy it lands', () => {
    const b = board([
      pc('sara', { pos: { x: 4, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20 }),
      monster('ruffian', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ], false);
    const self = b.r.tryDo({ type: 'ApplyEffect', actorId: 'sara', sourceId: 'sara', targetId: 'sara', label: 'by hand: Mark of the Vigilante', effect: { kind: 'mark', duration: 'eont', who: 'target' } });
    assert.equal(self.legality.legal, false);
    assert.match(self.legality.reasons.join(' '), /cannot mark itself/);
    assert.equal(b.r.at('sara').marks.markedBy ?? null, null);
    b.r.do({ type: 'ApplyEffect', actorId: 'sara', sourceId: 'sara', targetId: 'ruffian', label: 'by hand: Mark of the Vigilante', effect: { kind: 'mark', duration: 'eont', who: 'target' } });
    assert.equal(b.r.at('ruffian').marks.markedBy, 'sara');
    replayOk(b);
  });
});

// ── S. Sudden Bite ──────────────────────────────────────────────────────────

/**
 * (tracker WsWmnyiuDTrt46rdx9X6 #4): "sudden bite appears to have triggered for vultryx
 * but not actually left her in beast form". Record: "Common Bandit provokes an opportunity attack from Vultryx 1" → "Vultryx
 * 1 uses Sudden Bite." → "Not automated for Vultryx 1: You use wild shape to change into beast form" — and no attack.
 * Printed (Druid Utility 2): "Opportunity Action. Trigger: An enemy provokes an opportunity attack from you. Effect: You use
 * wild shape to change into beast form. You then make the opportunity attack."
 */
const suddenBite = (): PowerDef => compilePcPower(card({
  name: 'Sudden Bite', usage: 'Encounter', actionType: 'Opportunity Action', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility',
  className: 'Druid', keywords: ['Primal'], level: 2,
  triggerLine: 'An enemy provokes an opportunity attack from you',
  effectLine: 'You use wild shape to change into beast form. You then make the opportunity attack.',
}), { level: 2, abilities: AB }).def;

describe('0.8.330 S — Sudden Bite changes the druid into beast form and makes the opportunity attack', () => {
  it('compiles to Wild Shape\'s beast form (entered, not toggled) and the opportunity attack against the provoker', () => {
    const c = compilePcPower(card({
      name: 'Sudden Bite', usage: 'Encounter', actionType: 'Opportunity Action', attackType: 'Personal', rangeLine: 'Personal', type: 'Utility',
      className: 'Druid', keywords: ['Primal'], level: 2, triggerLine: 'An enemy provokes an opportunity attack from you',
      effectLine: 'You use wild shape to change into beast form. You then make the opportunity attack.',
    }), { level: 2, abilities: AB });
    assert.deepEqual(c.notAutomated, []);
    assert.deepEqual(c.def.effect, [
      { kind: 'stance', label: 'beast', modifiers: [], form: 'form', sourcePower: 'Wild Shape' },
      { kind: 'usePower', power: '$mba', who: 'triggering', opportunity: true },
    ]);
    assert.equal(c.def.trigger?.when, 'enemyProvokes');
  });

  const field = () => board([
    pc('druid', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 1, className: 'druid', powers: [mba(3, '1d8', { id: 'mba' }), wildShape(), graspingClaws(), suddenBite()] }),
    monster('bandit', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
  ], false);

  it('taken from the opportunity-attack window: the druid is in beast form and Grasping Claws bites the bandit', () => {
    const b = field();
    assert.equal(b.r.turn(), 'bandit');
    const ev = b.r.do({ type: 'Move', actorId: 'bandit', path: [{ x: 6, y: 4 }], mode: 'walk' });
    const win = evs(ev, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'opportunityAttack') as Extract<Decision, { kind: 'opportunityAttack' }> | undefined;
    assert.ok(win, 'the window opens');
    assert.ok(JSON.stringify(win).includes('Sudden Bite'), `Sudden Bite is offered: ${JSON.stringify(win)}`);
    b.r.d20(16);
    const bite = b.r.do({ type: 'TakeOA', actorId: 'druid', decisionId: win!.id, powerId: 'sudden-bite' });
    const stance = b.r.at('druid').conditions.find(c => c.kind === 'stance');
    assert.equal(stance?.sourceLabel, 'beast', 'the druid is in beast form');
    const swing = evs(bite, 'AttackDeclared').find(a => a.attackerId === 'druid');
    assert.ok(swing, `the opportunity attack is made: ${JSON.stringify(evs(bite, 'Note').map(n => n.text))}`);
    assert.equal(swing!.powerName, 'Grasping Claws', 'in beast form the bite is Grasping Claws, not the weapon basic attack');
    assert.deepEqual(swing!.targetIds, ['bandit']);
    assert.equal(b.r.at('druid').powers.find(p => p.def.id === 'sudden-bite')?.expended, true);
    replayOk(b);
  });

  it('a druid already in beast form stays in it (Sudden Bite never toggles her out)', () => {
    const b = field();
    b.r.endTurn();
    assert.equal(b.r.turn(), 'druid');
    b.r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    b.r.untilTurn('bandit');
    const ev = b.r.do({ type: 'Move', actorId: 'bandit', path: [{ x: 6, y: 4 }], mode: 'walk' });
    const win = evs(ev, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'opportunityAttack')!;
    b.r.d20(16);
    b.r.do({ type: 'TakeOA', actorId: 'druid', decisionId: win.id, powerId: 'sudden-bite' });
    assert.equal(b.r.at('druid').conditions.filter(c => c.kind === 'stance').length, 1);
    assert.equal(b.r.at('druid').conditions.find(c => c.kind === 'stance')?.sourceLabel, 'beast');
    replayOk(b);
  });
});

describe('0.8.330 S — a druid in beast form threatens: her opportunity attack is Grasping Claws (it was none at all)', () => {
  const beastField = (auto: boolean) => {
    const b = board([
      pc('druid', { pos: { x: 4, y: 4, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'druid', powers: [mba(3, '1d8', { id: 'mba' }), wildShape(), graspingClaws()] }),
      monster('bandit', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
    ], auto);
    b.r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    b.r.untilTurn('bandit');
    return b;
  };

  it('automatic reactions: walking away from her draws a Grasping Claws opportunity attack', () => {
    const b = beastField(true);
    b.r.d20(16);
    const ev = b.r.do({ type: 'Move', actorId: 'bandit', path: [{ x: 6, y: 4 }], mode: 'walk' });
    const swing = evs(ev, 'AttackDeclared').find(a => a.attackerId === 'druid');
    assert.ok(swing, `an opportunity attack is made: ${JSON.stringify(ev.map(e => e.body.type))}`);
    assert.equal(swing!.powerName, 'Grasping Claws');
    replayOk(b);
  });

  it('a seat\'s window offers Grasping Claws; its default (take, nothing named) swings it too', () => {
    const b = beastField(false);
    const ev = b.r.do({ type: 'Move', actorId: 'bandit', path: [{ x: 6, y: 4 }], mode: 'walk' });
    const win = evs(ev, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'opportunityAttack') as Extract<Decision, { kind: 'opportunityAttack' }>;
    assert.deepEqual(win.options?.map(o => o.label), ['Grasping Claws']);
    b.r.d20(16);
    const taken = b.r.do({ type: 'TakeOA', actorId: 'druid', decisionId: win.id });
    assert.equal(evs(taken, 'AttackDeclared').find(a => a.attackerId === 'druid')?.powerName, 'Grasping Claws');
    replayOk(b);
  });
});

// ── L. Swarming Locusts ─────────────────────────────────────────────────────

/**
 * (tracker WsWmnyiuDTrt46rdx9X6 #6): "swarming locusts should create a CA-granting zone as an effect til end of
 * Vultryx's next turn. no zone is created". The record says otherwise for the ENGINE ("Vultryx 1 creates Swarming Locusts
 * (9 squares)", "Giant Rat 2 enters Swarming Locusts"); this pins what it does with it. Printed (Druid Attack 1): "Close
 * blast 3 … Effect: The blast creates a zone of swarming locusts that lasts until the end of your next turn. While within
 * the zone, enemies grant combat advantage."
 */
describe('0.8.330 L — Swarming Locusts: the zone is made, enemies inside grant combat advantage, and it lasts through the druid\'s next turn', () => {
  const locusts = (): PowerDef => compilePcPower(card({
    name: 'Swarming Locusts', className: 'Druid', keywords: ['Beast Form', 'Implement', 'Primal', 'Zone'], attackType: 'Close blast 3', rangeLine: 'Close blast 3',
    target: 'Each creature in blast', attackLine: 'Wisdom vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 8,
    hitLine: '1d8 + Wisdom modifier damage.\rLevel 21: 2d8 + Wisdom modifier damage.',
    effectLine: 'The blast creates a zone of swarming locusts that lasts until the end of your next turn. While within the zone, enemies grant combat advantage.',
  }), { level: 1, abilities: AB }).def;

  it('the ally swinging at a rat inside the zone has combat advantage; the zone ends after the druid\'s next turn', () => {
    const b = board([
      pc('druid', { pos: { x: 3, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, className: 'druid', powers: [mba(3, '1d8', { id: 'mba' }), wildShape(), locusts()] }),
      pc('glint', { pos: { x: 5, y: 7, elev: 0 }, controller: 'player:u1', initiativeBonus: 15, powers: [mba(6, '1d8', { id: 'mba' })] }),
      monster('rat', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ], true);
    b.r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
    b.r.d20(5);
    const cast = b.r.do({ type: 'Attack', actorId: 'druid', powerId: 'swarming-locusts', origin: { x: 4, y: 6 }, targetIds: ['rat'] });
    const zone = evs(cast, 'ZoneCreated')[0];
    assert.ok(zone, `the zone is created: ${JSON.stringify(cast.map(e => e.body.type))}`);
    assert.ok(zone.cells.includes('5,6'), 'the rat stands in it');
    b.r.endTurn();
    assert.equal(b.r.turn(), 'glint');
    b.r.d20(10);
    const swing = evs(b.r.do({ type: 'Attack', actorId: 'glint', powerId: 'mba', targetIds: ['rat'] }), 'AttackResolved')[0];
    assert.equal(swing.ca, true, 'the rat grants combat advantage inside the locusts');
    b.r.untilTurn('druid');
    assert.equal(b.r.state.zones.length, 1, 'still up through the druid\'s next turn');
    const ended = b.r.endTurn();
    assert.ok(evs(ended, 'ZoneEnded').length === 1, 'and gone at its end');
    replayOk(b);
  });
});

// ── A. Acid Surge ───────────────────────────────────────────────────────────

/**
 * (tracker GgBlDr76eyOysT8CuW8B): "acid surge damaged me, asked me for my destination
 * square but not the full path, which is necessary to indicate which enemies get attacked, and it didn't let me attack the
 * enemy i wanted to move through." Record: "Merry Sara 1 hits Merry Sara 1 for 9 acid (19 vs Reflex 14)", then "chooses
 * where to shift (Acid Surge, 3 squares)", "shifts 2 squares", and the three sentences below reported.
 * Printed (Genasi racial, Move Action, Personal): "Attack: Strength +3 vs. Reflex, Constitution +3 vs. Reflex, or Dexterity
 * + 3 vs. Reflex. Hit: 1d8 + Strength, Constitution, or Dexterity modifier acid damage. Effect: You shift half your speed
 * over ground or liquid terrain and through squares occupied by enemies. You must end your movement in an unoccupied
 * square. You make the attack against each creature whose space you enter."
 */
const acidSurgeCard = (): PcPowerInput => card({
  name: 'Acid Surge', usage: 'Encounter', actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal', className: 'Genasi', keywords: ['Acid'],
  attackLine: 'Strength +3 vs. Reflex, Constitution +3 vs. Reflex, or Dexterity + 3 vs. Reflex\rLevel 11: The bonus on the attack increases to +6\rLevel 21: The bonus on the attack increases to +9',
  targetDefense: 'Reflex', computedAttackBonus: 8,
  hitLine: '1d8 + Strength, Constitution, or Dexterity modifier acid damage.\rLevel 11: 2d8+ Strength, Constitution, or Dexterity modifier acid damage.\rLevel 21: 3d8+ Strength, Constitution, or Dexterity modifier acid damage.',
  effectLine: 'You shift half your speed over ground or liquid terrain and through squares occupied by enemies. You must end your movement in an unoccupied square. You make the attack against each creature whose space you enter.',
});
const acidSurge = (): PowerDef => compilePcPower(acidSurgeCard(), { level: 1, abilities: AB }).def;

describe('0.8.330 A — Acid Surge: the shift goes through enemies, the seat picks the way, each creature entered is attacked — never the user', () => {
  it('compiles to a shift through enemies whose route is the seat\'s to pick, then the attack against each creature entered', () => {
    const c = compilePcPower(acidSurgeCard(), { level: 1, abilities: AB });
    assert.equal(c.def.attack, undefined, 'the card no longer attacks its own target (its user)');
    assert.deepEqual(c.def.effect.map(e => e.kind), ['passThroughEnemies', 'shift', 'usePower', 'endEffects']);
    assert.equal((c.def.effect[1] as Extract<Effect, { kind: 'shift' }>).pathChoice, 'entered');
    assert.deepEqual(c.def.effect[2], { kind: 'usePower', power: 'acid-surge-entered', who: 'enteredDuringMove' });
    assert.equal(c.def.secondary?.attack?.vs, 'ref');
    assert.deepEqual(c.def.secondary?.targets, { count: 'each', filter: 'creature', text: 'each creature whose space you enter' });
    assert.deepEqual(c.notAutomated, ['over ground or liquid terrain'], 'only the liquid terrain stays a note');
  });

  // Merry Sara (speed 6: shifts 3) at (2,5); a goblin at (3,5) and a bandit at (4,6) in the way; open ground beyond.
  const field = (auto: boolean) => board([
    pc('sara', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, speed: 6, abilities: AB, powers: [acidSurge(), mba(3, '1d8', { id: 'mba' })] }),
    monster('goblin', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    monster('bandit', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
  ], auto);

  it('a seat picks the square, then the way (through both enemies), and each of them is attacked; she is not', () => {
    const b = field(false);
    b.r.do({ type: 'UsePower', actorId: 'sara', powerId: 'acid-surge' });
    const where = lastOpen(b.r, 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.equal(where.squares, 3);
    assert.ok(where.candidates.some(c => c.x === 5 && c.y === 6), 'a square past both enemies is offered');
    assert.ok(!where.candidates.some(c => (c.x === 3 && c.y === 5) || (c.x === 4 && c.y === 6)), 'never an enemy\'s own square');
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'sara', decisionId: where.id, cell: { x: 5, y: 6 } });
    const way = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.match(way.reason, /each creature whose space you enter/);
    assert.equal(way.options[0].label, 'Through bandit, goblin', 'the way through both leads');
    b.r.d20(15, 15);
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'sara', decisionId: way.id, option: '0' });
    const swings = evs(ev, 'AttackResolved').filter(a => a.attackerId === 'sara');
    assert.deepEqual(swings.map(s => s.targetId).sort(), ['bandit', 'goblin'], 'one attack against each creature entered');
    assert.equal(evs(ev, 'AttackResolved').some(a => a.targetId === 'sara'), false, 'never against herself');
    assert.deepEqual({ x: b.r.at('sara').pos.x, y: b.r.at('sara').pos.y }, { x: 5, y: 6 });
    assert.equal(b.r.at('sara').conditions.some(c => c.kind === 'passThroughEnemies'), false, 'the leave to pass through ends with the shift');
    assert.equal(b.r.state.pendingDecisions.length, 0);
    replayOk(b);
  });

  it('the seat can go around instead: nobody is entered and no attack is made', () => {
    const b = field(false);
    b.r.do({ type: 'UsePower', actorId: 'sara', powerId: 'acid-surge' });
    const where = lastOpen(b.r, 'moveDestination');
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'sara', decisionId: where.id, cell: { x: 5, y: 6 } });
    const way = lastOpen(b.r, 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    const around = way.options.findIndex(o => o.label === 'Around everyone (no attack)');
    assert.ok(around >= 0, JSON.stringify(way.options));
    const ev = b.r.do({ type: 'ChooseEffect', actorId: 'sara', decisionId: way.id, option: String(around) });
    assert.equal(evs(ev, 'AttackResolved').length, 0);
    replayOk(b);
  });

  it('with nobody to ask the engine shifts where it enters the most enemies, and attacks them', () => {
    const b = field(true);
    b.r.d20(15, 15);
    // As the delve's button sends a self card (powerUseIntent): UsePower naming the hero.
    const ev = b.r.do({ type: 'UsePower', actorId: 'sara', powerId: 'acid-surge', targetIds: ['sara'] });
    const swings = evs(ev, 'AttackResolved').filter(a => a.attackerId === 'sara');
    assert.deepEqual(swings.map(s => s.targetId).sort(), ['bandit', 'goblin']);
    assert.equal(swings.some(s => s.targetId === 'sara'), false);
    replayOk(b);
  });
});
