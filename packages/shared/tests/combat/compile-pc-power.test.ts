/**
 * PC power compiler — sheet power card → engine PowerDef.
 *
 * The inputs below are shaped exactly like the VTT sheet's `VttPower`
 * (usePowerUsage.ts) plus the compendium entry's range string, with the
 * `computed*` fields already resolved the way the sheet resolves them.
 * Assertions cover the whole spread the engine has to run: basic attacks,
 * riders, zones of the leader heal family, class-feature marks, immediate
 * interrupts, and the fail-loud reporting.
 *
 * Run: npx tsx --test packages/shared/tests/combat/compile-pc-power.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { companionLinesFrom, compilePcPower, keyAbilitiesOf, stageLinesFrom, substituteKeyAbilities, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, Effect, PowerDef } from '../../src/combat/types.js';

const FIGHTER = { str: 18, con: 15, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const WIZARD = { str: 10, con: 13, dex: 14, int: 20, wis: 16, cha: 11 } as Record<AbilityKey, number>;
const ROGUE = { str: 12, con: 12, dex: 20, int: 10, wis: 11, cha: 16 } as Record<AbilityKey, number>;
const CLERIC = { str: 13, con: 12, dex: 10, int: 11, wis: 18, cha: 16 } as Record<AbilityKey, number>;

/** A power card with every field defaulted to "absent". */
function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: over.name,
    usage: over.usage ?? 'at-will',
    usageRaw: over.usageRaw ?? null,
    actionType: over.actionType ?? 'Standard',
    attackType: over.attackType ?? null,
    rangeLine: over.rangeLine ?? null,
    keywords: over.keywords ?? [],
    className: over.className ?? null,
    level: over.level ?? null,
    target: over.target ?? null,
    attackLine: over.attackLine ?? null,
    hitLine: over.hitLine ?? null,
    missLine: over.missLine ?? null,
    effectLine: over.effectLine ?? null,
    triggerLine: over.triggerLine ?? null,
    specialLine: over.specialLine ?? null,
    requirementLine: over.requirementLine ?? null,
    sustainLine: over.sustainLine ?? null,
    secondaryAttackLine: over.secondaryAttackLine ?? null,
    secondaryTargetLine: over.secondaryTargetLine ?? null,
    secondaryHitLine: over.secondaryHitLine ?? null,
    secondaryMissLine: over.secondaryMissLine ?? null,
    computedAttackBonus: over.computedAttackBonus ?? null,
    computedDamageExpression: over.computedDamageExpression ?? null,
    targetDefense: over.targetDefense ?? null,
    type: over.type ?? null,
    ...(over.augmentLines ? { augmentLines: over.augmentLines } : {}),
    ...(over.weaponLine ? { weaponLine: over.weaponLine } : {}),
  };
}

/** S4: a warlock's spread, for the cards whose damage rides Charisma. */
const WARLOCK4 = { str: 10, con: 14, dex: 14, int: 13, wis: 12, cha: 20 } as Record<AbilityKey, number>;

const compile = (
  input: PcPowerInput,
  ctx: { level?: number; abilities?: Record<AbilityKey, number> } = {},
): { def: PowerDef; notAutomated: string[] } =>
  compilePcPower(input, { level: ctx.level ?? 1, abilities: ctx.abilities ?? FIGHTER });

const find = <K extends Effect['kind']>(fx: Effect[], kind: K): Extract<Effect, { kind: K }> => {
  const e = fx.find(x => x.kind === kind);
  assert.ok(e, `no ${kind} effect in ${JSON.stringify(fx)}`);
  return e as Extract<Effect, { kind: K }>;
};

// ── Basic attacks ─────────────────────────────────────────────────────────

describe('compilePcPower — basic attacks', () => {
  it('Melee Basic Attack', () => {
    const { def, notAutomated } = compile(card({
      name: 'Melee Basic Attack', attackType: 'Melee', rangeLine: 'Melee weapon',
      keywords: ['weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '1[W] + Strength modifier damage.', targetDefense: 'AC',
      computedAttackBonus: 8, computedDamageExpression: '1d8+4',
    }));
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, weapon: true });
    assert.deepEqual(def.targets, { count: 'one', filter: 'creature', text: 'One creature' });
    assert.deepEqual(def.attack, { vs: 'ac', bonus: 8, kind: 'melee', weapon: true });
    // 0.8.323: the sheet's number is kept whole; `weaponHead` says its head is the weapon's dice (brutal reaches it).
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '1d8+4', type: [], weaponHead: true } }]);
    assert.equal(def.basic, 'melee');
    assert.equal(def.chargeable, true);
    assert.deepEqual(notAutomated, []);
  });

  it('Ranged Basic Attack keeps the weapon-range placeholder', () => {
    const { def } = compile(card({
      name: 'Ranged Basic Attack', attackType: 'Ranged', rangeLine: 'Ranged weapon',
      keywords: ['weapon'], target: 'One creature', attackLine: 'Dexterity vs. AC',
      hitLine: '1[W] + Dexterity modifier damage.', targetDefense: 'AC',
      computedAttackBonus: 7, computedDamageExpression: '1d10+3',
    }));
    assert.deepEqual(def.area, { kind: 'ranged', range: 10, long: 20, weapon: true });
    assert.equal(def.basic, 'ranged');
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '1d10+3', type: [], weaponHead: true } }]);
  });

  it('Sure Strike takes the sheet\'s resolved attack bonus', () => {
    const { def, notAutomated } = compile(card({
      name: 'Sure Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      className: 'Fighter', level: 1, target: 'One creature', attackLine: 'Strength +2 vs. AC',
      hitLine: '1[W] damage.', targetDefense: 'AC', computedAttackBonus: 10, computedDamageExpression: '1d8',
    }));
    assert.equal(def.attack?.bonus, 10);
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '1d8', type: [], weaponHead: true } }]);
    assert.equal(def.className, 'fighter');
    assert.deepEqual(notAutomated, []);
  });

  // 0.8.361 (ism27V2Zkr0Xj3BbF1Yz): a tier that ADDS a target is not a new Target line.
  it('Hand of Radiance takes three targets, and a fourth from level 21', () => {
    const hand = card({
      name: 'Hand of Radiance', attackType: 'Ranged', rangeLine: 'Ranged 10', usage: 'At-Will',
      keywords: ['divine', 'implement', 'radiant'], className: 'Invoker',
      target: 'One, two, or three creatures\rLevel 21: Target an additional creature.',
      attackLine: 'Wisdom vs. Reflex', hitLine: '1d4 + Wisdom modifier radiant damage.', targetDefense: 'Reflex',
      computedAttackBonus: 8, computedDamageExpression: '1d4+4',
    });
    assert.equal(compile(hand, { level: 1 }).def.targets.count, 'three');
    assert.equal(compile(hand, { level: 20 }).def.targets.count, 'three');
    assert.equal(compile(hand, { level: 25 }).def.targets.count, 4);
  });

  it('Twin Strike targets one or two creatures', () => {
    const { def, notAutomated } = compile(card({
      name: 'Twin Strike', attackType: 'Melee', rangeLine: 'Melee or Ranged weapon',
      keywords: ['martial', 'weapon'], className: 'Ranger', target: 'One or two creatures',
      attackLine: 'Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks',
      hitLine: '1[W] damage per attack.', targetDefense: 'AC',
      computedAttackBonus: 8, computedDamageExpression: '1d8',
    }));
    assert.equal(def.targets.count, 'two');
    // "…, two attacks": both swings, one or two targets (0.8.247).
    assert.equal(def.targets.attacksPerTarget, 2);
    assert.deepEqual(notAutomated, []);
  });

  it('Two-Fanged Strike: one target, two attacks (0.8.247)', () => {
    const { def } = compile(card({
      name: 'Two-Fanged Strike', attackType: 'Ranged', rangeLine: 'Melee or Ranged weapon', usage: 'encounter',
      keywords: ['martial', 'weapon'], className: 'Ranger', target: 'One creature',
      attackLine: 'Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks',
      hitLine: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged) per attack. If both attacks hit, you deal extra damage equal to your Wisdom modifier.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d12+4',
    }));
    assert.equal(def.targets.count, 'one');
    assert.equal(def.targets.attacksPerTarget, 2);
    assert.equal(def.area.kind, 'ranged');
  });

  it('a single-attack power sets no attacks-per-target', () => {
    const { def } = compile(card({
      name: 'Sure Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      target: 'One creature', attackLine: 'Strength + 2 vs. AC', hitLine: '1[W] damage.', targetDefense: 'AC',
      computedAttackBonus: 9, computedDamageExpression: '1d8',
    }));
    assert.equal(def.targets.attacksPerTarget, undefined);
  });
});

// ── Riders ────────────────────────────────────────────────────────────────

describe('compilePcPower — hit riders', () => {
  it('Cleave splashes ONE adjacent enemy', () => {
    const { def, notAutomated } = compile(card({
      name: 'Cleave', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      className: 'Fighter', target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '1[W] + Strength modifier damage. In addition, an enemy adjacent to you takes damage equal to your Strength modifier.',
      targetDefense: 'AC', computedAttackBonus: 8, computedDamageExpression: '1d8+4',
    }));
    assert.deepEqual(def.hit[0], { kind: 'damage', damage: { dice: '1d8+4', type: [], weaponHead: true } });
    // Session E: 'oneAdjacentEnemy' replaced the fail-loud widening note.
    assert.deepEqual(def.hit[1], {
      kind: 'damage', damage: { ability: 'str', type: [], auto: true }, who: 'oneAdjacentEnemy',
    });
    assert.deepEqual(notAutomated, []);
  });

  it('Tide of Iron pushes and shifts, and reports the size clause', () => {
    const { def, notAutomated } = compile(card({
      name: 'Tide of Iron', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      className: 'Fighter', target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '1[W] + Strength modifier damage, and you push the target 1 square if it is your size, smaller, or one size larger than you. '
        + 'You can then shift 1 square into the space the target left.',
      targetDefense: 'AC', computedAttackBonus: 8, computedDamageExpression: '1d8+4',
    }));
    assert.deepEqual(find(def.hit, 'forcedMove'), { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' });
    // Session E: the shift lands in the square the target left.
    assert.deepEqual(find(def.hit, 'shift'), {
      kind: 'shift', squares: 1, destination: 'vacatedByTarget', who: 'self',
    });
    assert.ok(notAutomated.length > 0, 'the size restriction is not automatable');
  });

  it('Thunderwave pushes by the ability modifier the sheet knows', () => {
    const { def } = compile(card({
      name: 'Thunderwave', attackType: 'Close', rangeLine: 'Close blast 3',
      keywords: ['arcane', 'implement', 'thunder'], className: 'Wizard', usage: 'at-will',
      target: 'Each creature in blast', attackLine: 'Intelligence vs. Fortitude',
      hitLine: '1d6 + Intelligence modifier thunder damage, and you push the target a number of squares equal to your Wisdom modifier.',
      targetDefense: 'Fortitude', computedAttackBonus: 6, computedDamageExpression: '1d6+5',
    }), { abilities: WIZARD });
    assert.deepEqual(def.area, { kind: 'closeBlast', size: 3 });
    assert.equal(def.targets.count, 'each');
    assert.deepEqual(def.hit[0], { kind: 'damage', damage: { dice: '1d6+5', type: ['thunder'] } });
    // Wisdom 16 → +3.
    assert.deepEqual(find(def.hit, 'forcedMove'), { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' });
  });

  it('Fireball halves on a miss', () => {
    const { def } = compile(card({
      name: 'Fireball', attackType: 'Area', rangeLine: 'Area burst 3 within 20', usage: 'daily',
      keywords: ['arcane', 'fire', 'implement'], className: 'Wizard', level: 5,
      target: 'Each creature in burst', attackLine: 'Intelligence vs. Reflex',
      hitLine: '3d6 + Intelligence modifier fire damage.', missLine: 'Half damage.',
      targetDefense: 'Reflex', computedAttackBonus: 9, computedDamageExpression: '3d6+5',
    }), { abilities: WIZARD, level: 5 });
    assert.deepEqual(def.area, { kind: 'areaBurst', size: 3, within: 20 });
    assert.deepEqual(def.targets, { count: 'each', filter: 'creature', text: 'Each creature in burst' });
    assert.deepEqual(def.attack, { vs: 'ref', bonus: 9, kind: 'area', implement: true });
    assert.deepEqual(def.usage, { kind: 'daily' });
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '3d6+5', type: ['fire'], halfOnMiss: true } }]);
  });

  it('Sly Flourish prefers the sheet\'s resolved expression', () => {
    const { def, notAutomated } = compile(card({
      name: 'Sly Flourish', attackType: 'Melee', rangeLine: 'Melee or Ranged weapon',
      keywords: ['martial', 'weapon'], className: 'Rogue', target: 'One creature',
      attackLine: 'Dexterity vs. AC', hitLine: '1[W] + Dexterity modifier + Charisma modifier damage.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d4+8',
    }), { abilities: ROGUE });
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '1d4+8', type: [], weaponHead: true } }]);
    assert.deepEqual(notAutomated, []);
  });

  it('without a computed expression, the second ability modifier is folded into flat', () => {
    // Session E: DamageSpec carries ONE ability, but the extra group is the
    // same character's modifier — Charisma 16 → +3 — so it resolves to a
    // number instead of being reported as a gap.
    const { def, notAutomated } = compile(card({
      name: 'Sly Flourish', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'],
      target: 'One creature', attackLine: 'Dexterity vs. AC',
      hitLine: '1[W] + Dexterity modifier + Charisma modifier damage.',
      targetDefense: 'AC', computedAttackBonus: 9,
    }), { abilities: ROGUE });
    assert.deepEqual(def.hit[0], {
      kind: 'damage', damage: { weaponDice: 1, ability: 'dex', flat: 3, type: [] },
    });
    assert.deepEqual(notAutomated, []);
  });

  it('Deft Strike is a melee-or-ranged weapon power and compiles its pre-move', () => {
    const { def, notAutomated } = compile(card({
      name: 'Deft Strike', attackType: 'Melee', rangeLine: 'Melee or Ranged weapon',
      keywords: ['martial', 'weapon'], className: 'Rogue', target: 'One creature',
      attackLine: 'Dexterity vs. AC', hitLine: '1[W] + Dexterity modifier damage.',
      effectLine: 'You move 2 squares before the attack.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d4+5',
    }), { abilities: ROGUE });
    // 0.8.246: attackType 'Melee' (the sheet's resolved half for a melee
    // wielder) makes it a MELEE weapon power; the ranged half needs 'Ranged'.
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, weapon: true });
    // Session E: the `move` effect exists now. S5 (move.shiftBeforeAfter): the contract moved by design — a move
    // timed "before the attack" is lifted into `PowerDef.before` and the Effect list keeps nothing of it; the
    // engine moves the rogue after the action is paid and before the attack is declared.
    assert.deepEqual(def.effect, []);
    assert.deepEqual(def.before, [{ kind: 'move', squares: 2, who: 'self', timing: 'before' }]);
    assert.deepEqual(notAutomated, []);
  });
});

// ── Utilities, features, immediates ───────────────────────────────────────

describe('compilePcPower — utilities, features and immediates', () => {
  // 0.8.308: these two used to lean on a table of seven power NAMES that stamped Healing Word's dice on
  // each of them and threw their own compiled effects away. The table is gone; the card's PRINTED text is
  // the only source, so the fixture carries the compendium's own Effect and Special lines (ID_FMP_POWER_1455)
  // rather than a shortened one the table would have papered over.
  const HEALING_WORD = card({
    name: 'Healing Word', actionType: 'Minor', usage: 'encounter', usageRaw: 'Encounter (Special)',
    attackType: 'Close', rangeLine: 'Close burst 5', keywords: ['divine', 'healing'],
    className: 'Cleric', level: 1, target: 'You or one ally in burst',
    effectLine: 'The target can spend a healing surge and regain 1d6 additional hit points.Level 6: 2d6 additional hit points.Level 11: 3d6 additional hit points.Level 16: 4d6 additional hit points.Level 21: 5d6 additional hit points.Level 26: 6d6 additional hit points.',
    specialLine: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter.',
  });

  it('Healing Word is once per round, twice per encounter, with tier dice', () => {
    const { def } = compile(HEALING_WORD, { abilities: CLERIC, level: 1 });
    assert.deepEqual(def.usage, { kind: 'encounter', uses: 2 });
    assert.equal(def.oncePerRound, true);
    assert.equal(def.action, 'minor');
    assert.deepEqual(def.targets.filter, 'allyOrSelf');
    // `who: 'target'` is whoever the card was aimed at — the caster included, which its own Target line
    // admits. The table used to force `who: 'ally'` and lean on a self-targeting special case downstream.
    assert.deepEqual(def.effect, [{
      kind: 'heal', surge: true, dice: '1d6', who: 'target', allowUnconscious: true,
    }]);

    const epic = compile(HEALING_WORD, { abilities: CLERIC, level: 21 });
    assert.deepEqual(epic.def.usage, { kind: 'encounter', uses: 3 });
    assert.equal(find(epic.def.effect, 'heal').dice, '5d6');
  });

  it('its printed progression is read from the card, tier by tier', () => {
    for (const [level, dice] of [[1, '1d6'], [5, '1d6'], [6, '2d6'], [11, '3d6'], [16, '4d6'], [21, '5d6'], [26, '6d6']] as const) {
      const { def } = compile(HEALING_WORD, { abilities: CLERIC, level });
      assert.equal(find(def.effect, 'heal').dice, dice, `L${level}`);
      assert.equal(find(def.effect, 'heal').surge, true, `L${level} still spends the surge`);
    }
  });

  it('Divine Challenge marks for the encounter as a class feature', () => {
    const { def } = compile(card({
      name: 'Divine Challenge', actionType: 'Minor', usage: 'at-will', type: 'Feature',
      attackType: 'Close', rangeLine: 'Close burst 5', keywords: ['divine', 'radiant'],
      className: 'Paladin', target: 'One creature in burst',
      effectLine: 'You mark the target. The mark lasts until you use this power against another target or if you fail to engage the target.',
    }));
    assert.equal(def.action, 'minor');
    assert.equal(def.kind, 'feature');
    assert.deepEqual(def.effect[0], {
      kind: 'mark', duration: 'encounter', feature: 'divineChallenge', who: 'target',
    });
  });

  it("Hunter's Quarry designates a quarry", () => {
    const { def } = compile(card({
      name: "Hunter's Quarry", actionType: 'Minor', usage: 'at-will', type: 'Feature',
      className: 'Ranger', rangeLine: 'Ranged 5', attackType: 'Ranged',
      effectLine: 'You designate the nearest enemy you can see as your quarry.',
    }));
    assert.equal(def.action, 'minor');
    assert.deepEqual(def.effect[0], { kind: 'designate', which: 'quarry', who: 'target' });
  });

  it('Shield is an interrupt that boosts AC and Reflex', () => {
    const { def } = compile(card({
      name: 'Shield', actionType: 'Immediate Interrupt', usage: 'encounter', type: 'Utility',
      keywords: ['arcane', 'force'], className: 'Wizard', level: 2, rangeLine: 'Personal',
      triggerLine: 'You are hit by an attack.',
      effectLine: 'You gain a +4 power bonus to AC and Reflex until the end of your next turn.',
    }), { abilities: WIZARD });
    assert.equal(def.action, 'immediateInterrupt');
    assert.deepEqual(def.area, { kind: 'personal' });
    assert.equal(def.trigger?.when, 'hit');
    assert.equal(def.trigger?.who, 'enemy');
    assert.equal(def.trigger?.actionCost, 'immediateInterrupt');
    assert.deepEqual(def.effect, [{
      kind: 'defenseBonus', value: 4, which: ['ac', 'ref'], duration: 'eont', who: 'self',
    }]);
    assert.deepEqual(def.trigger?.then.effects, def.effect);
  });

  it('Magic Missile deals automatic force damage with no attack roll', () => {
    const { def, notAutomated } = compile(card({
      name: 'Magic Missile', usage: 'at-will', attackType: 'Ranged', rangeLine: 'Ranged 20',
      keywords: ['arcane', 'force', 'implement'], className: 'Wizard', target: 'One creature',
      effectLine: '2 + Intelligence modifier force damage.',
    }), { abilities: WIZARD });
    assert.equal(def.attack, undefined);
    assert.deepEqual(def.area, { kind: 'ranged', range: 20 });
    assert.deepEqual(def.effect, [{
      kind: 'damage', damage: { flat: 2, ability: 'int', type: ['force'], auto: true },
    }]);
    assert.deepEqual(notAutomated, []);
  });
});

// ── Fail-loud ─────────────────────────────────────────────────────────────

describe('compilePcPower — fails loud', () => {
  it('Second Chance compiles to a hit interrupt that rerolls the attack (S1)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Second Chance', actionType: 'Immediate Interrupt', usage: 'encounter', type: 'Utility',
      className: 'Halfling', rangeLine: 'Personal',
      triggerLine: 'An enemy hits you.',
      effectLine: 'The attacker must reroll the attack roll and use the second roll, even if it is lower.',
    }));
    assert.equal(def.trigger?.when, 'hit');
    assert.equal(def.trigger?.who, 'enemy');
    // S1: the reroll is an interrupt payload of the second stage of the roll reveal — nothing left to note.
    assert.equal(def.trigger?.interruptEffect, 'rerollAttack');
    assert.deepEqual(def.effect, [{ kind: 'rerollAttack' }]);
    assert.deepEqual(notAutomated, []);
    assert.equal(def.notAutomated, undefined);
  });

  it('an unresolvable attack bonus is reported, never invented', () => {
    const { def, notAutomated } = compile(card({
      name: 'Broken Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'],
      target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '1[W] damage.', targetDefense: 'AC',
      computedAttackBonus: null,
    }));
    assert.equal(def.attack?.bonus, 0);
    assert.match(notAutomated.join(' '), /no computed attack bonus/);
  });

  it('an unreadable trigger produces no trigger at all', () => {
    const { def, notAutomated } = compile(card({
      name: 'Odd Reflex', actionType: 'Immediate Reaction', usage: 'encounter',
      triggerLine: 'The stars align over the ziggurat.',
      effectLine: 'You shift 1 square.',
    }));
    assert.equal(def.trigger, undefined);
    assert.match(notAutomated.join(' '), /trigger not understood/);
  });

  it('an unknown usage falls back to at-will and says so', () => {
    const { def, notAutomated } = compile(card({ name: 'Mystery Power', usage: 'utility', usageRaw: null }));
    assert.deepEqual(def.usage, { kind: 'atWill' });
    assert.match(notAutomated.join(' '), /not understood/);
  });

  it('a utility card reads its real usage out of usageRaw', () => {
    const { def, notAutomated } = compile(card({
      name: 'Shield of Faith', usage: 'utility', usageRaw: 'Daily ✦ Divine, Zone', actionType: 'Standard',
      rangeLine: 'Close burst 1',
    }));
    assert.deepEqual(def.usage, { kind: 'daily' });
    assert.deepEqual(notAutomated, []);
  });
});

// ── Session E: the PC-coverage clusters, on real compendium text ──────────

const RANGER = { str: 18, con: 14, dex: 16, int: 14, wis: 14, cha: 12 } as Record<AbilityKey, number>;

describe('Session E — level scaling', () => {
  it('Cleave keeps its rider and drops the Level 21 tail (PHB1 fighter 1)', () => {
    const input = card({
      name: 'Cleave', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      className: 'Fighter', level: 1, target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      hitLine: '1[W] + Strength modifier damage, and an enemy adjacent to you other than the target '
        + 'takes damage equal to your Strength modifier.\rLevel 21: 2[W] + Strength modifier damage.',
      computedAttackBonus: 8,
    });
    const heroic = compile(input, { level: 3 });
    assert.deepEqual(heroic.def.hit[0], { kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } });
    assert.deepEqual(heroic.def.hit[1], {
      kind: 'damage', damage: { ability: 'str', type: [], auto: true }, who: 'oneAdjacentEnemy',
    });
    assert.deepEqual(heroic.notAutomated, []);

    const epic = compile(input, { level: 21 });
    assert.equal(find(epic.def.hit, 'damage').damage.weaponDice, 2);
    assert.deepEqual(epic.notAutomated, []);
  });

  it("Sure Strike's bare Level 21 tail is not a gap (PHB1 fighter 1)", () => {
    const { def, notAutomated } = compile(card({
      name: 'Sure Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      className: 'Fighter', level: 1, target: 'One creature', attackLine: 'Strength + 2 vs. AC', targetDefense: 'AC',
      hitLine: '1[W] damage.\rLevel 21: 2[W] damage.', computedAttackBonus: 10,
    }), { level: 5 });
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Thunderwave folds "Increase damage … at 21st level" (PHB1 wizard 1)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Thunderwave', attackType: 'Close', rangeLine: 'Close blast 3', className: 'Wizard', level: 1,
      keywords: ['arcane', 'implement', 'evocation', 'thunder'], target: 'Each creature in blast',
      attackLine: 'Intelligence vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 6,
      hitLine: '1d6 + Intelligence modifier thunder damage, and you push the target a number of squares '
        + 'equal to your Wisdom modifier.\rIncrease damage to 2d6 + Intelligence modifier at 21st level.',
    }), { abilities: WIZARD, level: 1 });
    assert.deepEqual(def.hit[0], { kind: 'damage', damage: { dice: '1d6', ability: 'int', type: ['thunder'] } });
    assert.deepEqual(find(def.hit, 'forcedMove'), { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' });
    assert.deepEqual(notAutomated, []);
  });
});

describe('Session E — melee/ranged brackets, riders and requirements', () => {
  it('a melee-or-ranged damage line keeps the half in play', () => {
    const { def, notAutomated } = compile(card({
      name: 'Two-Sided Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      className: 'Ranger', target: 'One creature', targetDefense: 'AC', computedAttackBonus: 8,
      attackLine: 'Strength vs. AC (melee) or Dexterity vs. AC (ranged)',
      hitLine: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged), '
        + 'and you can make a melee basic attack as a free action.',
    }), { abilities: RANGER });
    assert.deepEqual(def.hit[0], { kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } });
    assert.deepEqual(def.hit[1], { kind: 'usePower', power: '$mba' });
    assert.deepEqual(notAutomated, []);
  });

  it('Brute Strike is a Reliable daily (PHB1 fighter 1)', () => {
    const { def } = compile(card({
      name: 'Brute Strike', usage: 'daily', attackType: 'Melee', rangeLine: 'Melee weapon',
      keywords: ['martial', 'reliable', 'weapon'], className: 'Fighter', level: 1, target: 'One creature',
      attackLine: 'Strength vs. AC', hitLine: '3[W] + Strength modifier damage.', targetDefense: 'AC',
      computedAttackBonus: 8,
    }));
    assert.deepEqual(def.usage, { kind: 'daily', reliable: true });
  });

  it('a Requirement compiles to an enforced predicate (Assess and Strike)', () => {
    const { def } = compile(card({
      name: 'Assess and Strike', usage: 'encounter', attackType: 'Melee', rangeLine: 'Melee weapon',
      keywords: ['martial', 'weapon'], className: 'Ranger', level: 7, target: 'One creature',
      attackLine: 'Strength vs. Reflex', hitLine: '1[W] damage.', targetDefense: 'Reflex',
      computedAttackBonus: 9, requirementLine: 'You must be wielding two melee weapons.',
    }), { abilities: RANGER });
    assert.equal(def.requirement, 'You must be wielding two melee weapons.');
    assert.deepEqual(def.requires, { kind: 'self.wielding', what: 'offhand' });
  });

  it('an unexpressible Requirement becomes a manual toggle, never a silent pass', () => {
    const { def } = compile(card({
      name: 'Odd Power', requirementLine: 'You must have line of sight to a mirror.',
    }));
    assert.deepEqual(def.requires, { kind: 'manual', label: 'You must have line of sight to a mirror.' });
  });

  it('a conditional rider becomes a `when`', () => {
    const { def, notAutomated } = compile(card({
      name: 'Bloodied Bite', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'],
      className: 'Fighter', target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      computedAttackBonus: 8,
      hitLine: '2[W] + Strength modifier damage, and the target is dazed (save ends). '
        + 'If the target is bloodied, it is also weakened (save ends).',
    }));
    assert.deepEqual(def.hit[2], {
      kind: 'when', predicate: { kind: 'target.isBloodied' },
      then: [{ kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' }],
    });
    assert.deepEqual(notAutomated, []);
  });

  it('a fighter mark rider carries Combat Challenge', () => {
    const { def } = compile(card({
      name: 'Pinning Smash', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'],
      className: 'Fighter', target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      computedAttackBonus: 8, hitLine: '1[W] + Strength modifier damage.',
      effectLine: 'The target is marked until the end of your next turn.',
    }));
    assert.deepEqual(def.effect, [{
      kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target',
    }]);
  });
});

describe('Session E — zones, conjurations and secondary attacks', () => {
  it('a burst that creates a zone compiles to a zone Effect', () => {
    const { def, notAutomated } = compile(card({
      name: 'Cloud of Daggers', attackType: 'Close', rangeLine: 'Close burst 1', keywords: ['arcane', 'zone'],
      className: 'Wizard', effectLine: 'The burst creates a zone of difficult terrain that lasts until the end of your next turn.',
    }), { abilities: WIZARD });
    assert.deepEqual(def.effect, [{
      kind: 'zone', shape: { kind: 'closeBurst', size: 1 }, effects: { difficult: true },
      duration: 'eont', label: 'Cloud of Daggers',
    }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Icy Terrain compiles its zone and keeps the prone rider (PHB1 wizard 1)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Icy Terrain', attackType: 'Area', rangeLine: 'Area burst 1 within 10 squares',
      keywords: ['arcane', 'cold', 'evocation', 'implement', 'zone'], className: 'Wizard', level: 1,
      target: 'Each creature in burst', attackLine: 'Intelligence vs. Reflex', targetDefense: 'Reflex',
      computedAttackBonus: 6,
      hitLine: '1d6 + Intelligence modifier cold damage, and the target is knocked prone.',
      effectLine: 'The burst creates a zone that lasts until the end of your next turn or until you end it '
        + 'as a minor action. The ground of the zone is difficult terrain.',
    }), { abilities: WIZARD });
    assert.deepEqual(find(def.hit, 'knockProne'), { kind: 'knockProne', who: 'target' });
    const zone = find(def.effect, 'zone');
    assert.deepEqual(zone.shape, { kind: 'areaBurst', size: 1, within: 10 });
    assert.equal(zone.effects.difficult, true);
    assert.deepEqual(notAutomated, []);
  });

  it('a sustained conjuration compiles its clock (Flaming Sphere shape)', () => {
    const { def } = compile(card({
      name: 'Flaming Sphere', usage: 'daily', attackType: 'Ranged', rangeLine: 'Ranged 10',
      keywords: ['arcane', 'conjuration', 'fire', 'implement'], className: 'Wizard', level: 1,
      target: 'One creature adjacent to the flaming sphere', attackLine: 'Intelligence vs. Reflex',
      targetDefense: 'Reflex', computedAttackBonus: 6, hitLine: '2d6 + Intelligence modifier fire damage.',
      effectLine: 'You conjure a Medium flaming sphere in an unoccupied square within range. '
        + 'The sphere occupies its square, and it lasts until the end of your next turn.',
      sustainLine: 'Sustain Minor: The sphere persists until the end of your next turn.',
    }), { abilities: WIZARD });
    const conj = find(def.before ?? [], 'conjure');
    assert.equal(conj.label, 'Flaming Sphere');
    assert.equal(conj.duration, 'sustainMinor');
    assert.deepEqual(conj.placement, { range: 10, unoccupied: true });
    assert.equal(def.effect.some(e => e.kind === 'conjure'), false);
  });

  it('the indented Secondary fields compile to PowerDef.secondary (Driving Attack)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Driving Attack', usage: 'daily', attackType: 'Melee', rangeLine: 'Melee weapon',
      keywords: ['martial', 'weapon'], className: 'Fighter', level: 1, target: 'One creature',
      attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: '2[W] + Strength modifier damage, and you push the target 1 square. '
        + 'You then shift 1 square to a square the target vacated. Make a secondary attack against the target.',
      missLine: 'Half damage, and you push the target 1 square.',
      secondaryAttackLine: 'Strength vs. Fortitude',
      secondaryHitLine: '1[W] + Strength modifier damage, and you push the target 2 squares and knock it prone.',
    }));
    assert.ok(def.secondary, 'a secondary PowerDef was compiled');
    assert.equal(def.secondary?.attack?.vs, 'fort');
    assert.deepEqual(find(def.secondary!.hit, 'knockProne'), { kind: 'knockProne', who: 'target' });
    // The prose that announces the stage is expressed by `secondary` itself.
    assert.deepEqual(notAutomated, []);
    assert.deepEqual(find(def.hit, 'shift'), {
      kind: 'shift', squares: 1, destination: 'vacatedByTarget', who: 'self',
    });
  });

  it('without the secondary fields the prose is still reported (fail loud)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Ice Knife', usage: 'daily', attackType: 'Ranged', rangeLine: 'Ranged 20',
      keywords: ['arcane', 'cold', 'implement'], className: 'Wizard', level: 1,
      attackLine: 'Intelligence vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 6,
      hitLine: '2d8 + Intelligence modifier cold damage.', effectLine: 'Make the secondary attack.',
    }), { abilities: WIZARD });
    assert.equal(def.secondary, undefined);
    assert.equal(notAutomated.length, 1);
  });
});

// ── Rerolls are not automated: no window, a Start note ──

describe('compilePcPower — reroll triggers', () => {
  it('Elven Accuracy compiles to a free-action madeAttackRoll trigger that rerolls (S1: stage one)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Elven Accuracy', usage: 'encounter', actionType: 'Free Action', attackType: 'Personal',
      keywords: [], className: 'Elf Racial',
      triggerLine: 'You make an attack roll and dislike the result.',
      effectLine: 'Reroll the attack roll. Use the second roll, even if it\'s lower.',
    }));
    assert.equal(def.trigger?.when, 'madeAttackRoll');
    assert.equal(def.trigger?.who, 'self');
    assert.equal(def.trigger?.actionCost, 'free');
    assert.equal(def.trigger?.interruptEffect, 'rerollAttack');
    assert.deepEqual(def.trigger?.then.effects, [{ kind: 'rerollAttack' }]);
    // "Use the second roll, even if it's lower" is the rule the engine applies — nothing to note.
    assert.deepEqual(notAutomated, []);
  });

  it('a triggered power with a real effect keeps its window', () => {
    const { def } = compile(card({
      name: 'Shield', usage: 'encounter', actionType: 'Immediate Interrupt', attackType: 'Personal',
      keywords: ['arcane'], className: 'Wizard',
      triggerLine: 'You are hit by an attack.',
      effectLine: 'You gain a +4 power bonus to AC and Reflex until the end of your next turn.',
    }));
    assert.ok(def.trigger, 'Shield keeps its trigger');
  });
});

// ── "Melee or Ranged weapon" follows the wielded weapon (0.8.246) ──

describe('compilePcPower — dual-mode weapon powers', () => {
  const twin = (attackType: string) => card({
    name: 'Twin Strike', attackType, rangeLine: 'Melee or Ranged weapon',
    keywords: ['martial', 'weapon'], className: 'Ranger', target: 'One or two creatures',
    attackLine: 'Strength vs. AC', hitLine: '1[W] damage per attack.', targetDefense: 'AC',
    computedAttackBonus: 8, computedDamageExpression: '1d8',
  });
  it('a two-longsword ranger Twin Strike is a MELEE attack (no point-blank provoke, reach 1)', () => {
    const { def } = compile(twin('Melee'));
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, weapon: true });
    assert.equal(def.attack?.kind, 'melee');
  });
  it('a bow ranger Twin Strike is the RANGED half', () => {
    const { def } = compile(twin('Ranged'));
    assert.equal(def.area.kind, 'ranged');
    assert.equal(def.attack?.kind, 'ranged');
  });
  it('the raw dual label without a resolved half keeps the old die-expression guess', () => {
    // The test helper passes no weaponDieExpr, so the guess is 'ranged'
    // (the sheet always resolves the half in real play).
    const { def } = compile(twin('Melee or Ranged'));
    assert.equal(def.area.kind, 'ranged');
  });
});

// ── Invigorating keyword (Martial Power): temp hp = Con mod on a hit while trained in Endurance ──

describe('compilePcPower — Invigorating', () => {
  const surge = () => card({
    name: 'Crushing Surge', attackType: 'Melee', rangeLine: 'Melee weapon',
    keywords: ['invigorating', 'martial', 'weapon'], className: 'Fighter', target: 'One creature',
    attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', targetDefense: 'AC',
    computedAttackBonus: 8, computedDamageExpression: '1d12+4',
  });
  it('trained in Endurance: the hit grants temp hp equal to the Con modifier (0.8.248)', () => {
    const { def } = compilePcPower(surge(), { level: 1, abilities: { ...FIGHTER, con: 18 }, enduranceTrained: true });
    assert.ok(def.hit.some(e => e.kind === 'heal' && e.tempHp === 4 && e.who === 'self'), JSON.stringify(def.hit));
  });
  it('not trained: no temp hp rider', () => {
    const { def } = compilePcPower(surge(), { level: 1, abilities: { ...FIGHTER, con: 18 }, enduranceTrained: false });
    assert.ok(!def.hit.some(e => e.kind === 'heal'));
  });
});

// ── Unbalancing Parry: the slide AND the combat advantage (0.8.248) ──

describe('compilePcPower — reaction riders in one sentence', () => {
  it('Unbalancing Parry keeps its slide next to its combat advantage', () => {
    const { def } = compile(card({
      name: 'Unbalancing Parry', attackType: 'Melee', rangeLine: 'Melee 1', usage: 'encounter',
      actionType: 'Immediate Reaction', keywords: ['martial', 'weapon'], className: 'Ranger',
      triggerLine: 'An enemy misses you with a melee attack',
      effectLine: 'You slide the enemy three squares into a square adjacent to you and gain combat advantage against it until the end of your next turn.',
    }));
    assert.ok(def.trigger, 'compiles as a reaction');
    const fx = def.trigger?.then.effects ?? [];
    assert.ok(fx.some(e => e.kind === 'forcedMove' && e.move === 'slide' && e.squares === 3), JSON.stringify(fx));
    assert.ok(fx.some(e => e.kind === 'grantCA' && e.to === 'attacker'), JSON.stringify(fx));
  });
});

// ── Update 1, Phase 0 ─────────────────────────────────────────────────────

describe('compilePcPower — Phase 0: key abilities (B1)', () => {
  it('"Primary ability vs. AC" resolves to the class\'s key ability', () => {
    assert.equal(substituteKeyAbilities('Primary ability vs. AC', 'str', 'dex'), 'Strength vs. AC');
    assert.equal(substituteKeyAbilities('1[W] + secondary ability modifier damage', 'str', 'dex'), '1[W] + Dexterity modifier damage');
    assert.equal(substituteKeyAbilities('Strength vs. AC', 'str'), 'Strength vs. AC');
    assert.deepEqual(keyAbilitiesOf('Wizard'), ['int', 'wis', 'dex']);
    assert.deepEqual(keyAbilitiesOf('Hybrid Fighter'), ['str', 'con', 'dex']);
    assert.equal(keyAbilitiesOf('Dragon Touched'), null);
  });

  it('a theme card with a Primary ability line compiles its damage off the key ability', () => {
    const { def, notAutomated } = compile(card({
      name: 'Sohei Flurry', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'], className: 'Fighter',
      target: 'One creature', attackLine: 'Primary ability vs. AC', hitLine: '1[W] + primary ability modifier damage.',
      computedAttackBonus: 9, targetDefense: 'AC',
    }));
    assert.equal(def.attack?.bonus, 9);
    assert.deepEqual(def.hit[0], { kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } });
    assert.deepEqual(notAutomated, []);
  });

  it('the caller\'s key abilities win over the class table', () => {
    const { def } = compilePcPower(card({
      name: 'Odd Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'], className: 'Fighter',
      target: 'One creature', attackLine: 'Primary ability vs. AC', hitLine: '1[W] + primary ability modifier damage.',
      computedAttackBonus: 5, targetDefense: 'AC',
    }), { level: 1, abilities: FIGHTER, primaryAbility: 'dex' });
    assert.deepEqual(def.hit[0], { kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } });
  });
});

describe('compilePcPower — Phase 0: nested stages (B10) and owned prose (H14)', () => {
  it('the nested Secondary Attack fields become a chained attack with their own target line', () => {
    const { def, notAutomated } = compile(card({
      name: 'Twin Blades', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'], target: 'One creature',
      attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage. Make a secondary attack.', computedAttackBonus: 7, targetDefense: 'AC',
      secondaryAttackLine: 'Strength vs. AC', secondaryTargetLine: 'One creature other than the primary target', secondaryHitLine: '1[W] damage, and the target is slowed until the end of your next turn.',
    }));
    assert.ok(def.secondary, 'a secondary stage');
    assert.equal(def.secondary?.targets.text, 'One creature other than the primary target');
    assert.ok(def.secondary?.hit.some(e => e.kind === 'condition' && e.condition === 'slowed'));
    assert.deepEqual(notAutomated, []);
  });

  it('a tertiary stage chains behind the secondary', () => {
    const { def } = compile({
      ...card({
        name: 'Triple Strike', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'], target: 'One creature',
        attackLine: 'Strength vs. AC', hitLine: '1[W] damage.', computedAttackBonus: 7, targetDefense: 'AC',
        secondaryAttackLine: 'Strength vs. AC', secondaryHitLine: '1[W] damage.',
      }),
      tertiaryAttackLine: 'Strength vs. AC', tertiaryTargetLine: 'One creature', tertiaryHitLine: '1[W] damage.',
    });
    assert.equal(def.secondary?.secondary?.name, 'Triple Strike (tertiary)');
  });

  it("Combat Challenge's own card text is owned by the feature: no note (H14)", () => {
    const { def, notAutomated } = compile(card({
      name: 'Combat Challenge', usage: 'at-will', actionType: 'Immediate Interrupt', className: 'Fighter', rangeLine: 'Melee weapon',
      triggerLine: 'An enemy marked by you is adjacent to you and shifts or makes an attack that does not include you as a target.',
      effectLine: 'You can make a melee basic attack against that enemy. The mark lasts until the end of your next turn or until you mark another creature.',
    }));
    assert.ok(def.effect.some(e => e.kind === 'mark'));
    assert.deepEqual(notAutomated, []);
  });
});

describe('compilePcPower — Phase 0: usage and implicit triggers', () => {
  it('a Consumable usage expends the item', () => {
    const { def, notAutomated } = compile(card({ name: 'Potion of Healing', usage: 'Consumable', usageRaw: 'Consumable', actionType: 'Minor Action', rangeLine: 'Personal', effectLine: 'You regain 10 hit points.' }));
    assert.deepEqual(def.usage, { kind: 'consumable' });
    assert.deepEqual(notAutomated, []);
  });

  it('an immediate interrupt with no Trigger line infers its trigger from "Use this power when…" (A6)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Shielding Ward', actionType: 'Immediate Interrupt', usage: 'encounter', rangeLine: 'Personal',
      effectLine: 'Use this power when you are hit by an attack. You gain a +2 power bonus to AC until the end of your next turn.',
    }));
    assert.equal(def.trigger?.when, 'hit');
    assert.equal(def.trigger?.who, 'enemy');
    assert.equal(def.trigger?.actionCost, 'immediateInterrupt');
    assert.ok(!notAutomated.some(n => /trigger inferred/.test(n)), "the card's own sentence is the trigger");
  });

  it("the wizard's Staff of Defense (no Trigger line, 'after the damage total') opens its window at stage two, on the hit", () => {
    const { def, notAutomated } = compile(card({
      name: 'Staff of Defense', actionType: 'Immediate Interrupt', usage: 'encounter', keywords: ['implement'], rangeLine: 'Personal', className: 'Wizard',
      effectLine: 'you gain a bonus to defense against one attack equal to your Constitution modifier. You can declare the bonus after the Dungeon Master has already told you the damage total.',
      requirementLine: 'You must wield your staff.',
    }), { abilities: WIZARD });
    // S1: "after the Dungeon Master has already told you the damage total" names the stage —
    // the window opens on the hit, the bonus re-judges the roll, and the timing sentence is the rule itself.
    assert.equal(def.trigger?.when, 'hit');
    assert.equal(def.trigger?.who, 'enemy');
    assert.equal(def.trigger?.actionCost, 'immediateInterrupt');
    assert.deepEqual(def.trigger?.then.effects, [{ kind: 'defenseBonus', bonusType: 'untyped', value: 1, which: 'all', duration: 'thisTurn', who: 'self', oneUse:true, against:{from:'triggering'} }]);
    assert.deepEqual(notAutomated, []);
  });

  it('a standard-action utility never gets an inferred trigger', () => {
    const { def } = compile(card({ name: 'Plain Utility', actionType: 'Standard Action', rangeLine: 'Personal', effectLine: 'You gain a +2 power bonus to AC against one attack until the end of your next turn.' }));
    assert.equal(def.trigger, undefined);
  });

  it('a synthesized card carries the tag onto the PowerDef (B7)', () => {
    const { def } = compile({ ...card({ name: 'Melee Basic Attack', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['weapon'], target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', computedAttackBonus: 6, targetDefense: 'AC' }), synthesized: true });
    assert.equal(def.synthesized, true);
    assert.equal(def.basic, 'melee');
  });
});

// ── Phase 3: damage, healing and defenses (S3) ────────────────────────────
// Every card below is the compendium's printed text, verbatim. The stage-1
// grammar reads the phrases; these rows pin what the COMPILER hands the
// engine — which line the damage belongs to, and what stays a note.

describe('compilePcPower — Phase 3: damage, healing and defenses (S3)', () => {
  const PALADIN = { str: 16, con: 12, dex: 10, int: 10, wis: 12, cha: 18 } as Record<AbilityKey, number>;
  const BARBARIAN = { str: 20, con: 16, dex: 13, int: 8, wis: 11, cha: 12 } as Record<AbilityKey, number>;
  const WARLOCK = { str: 10, con: 16, dex: 13, int: 12, wis: 11, cha: 20 } as Record<AbilityKey, number>;

  it('Reaping Strike: the Miss line is half the Strength modifier (damage.halfAbility)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Reaping Strike', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'],
      target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: '1[W] + Strength modifier damage.',
      missLine: "Half Strength modifier damage. If you're wielding a two-handed weapon, you deal damage equal to your Strength modifier.",
    }));
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }]);
    // Full damage replaces half damage; exactly one branch executes.
    assert.deepEqual(def.miss, [{
      kind: 'when',
      predicate: { kind: 'self.wielding', what: 'twoHanded' },
      then: [{ kind: 'damage', damage: { ability: 'str', type: [], auto: true }, who: 'target' }],
      else: [{ kind: 'damage', damage: { ability: 'str', abilityFactor: 0.5, type: [], auto: true } }],
    }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Blinding Barrage: a Hit line whose damage is only an ability modifier still lands on the attack', () => {
    const { def, notAutomated } = compile(card({
      name: 'Blinding Barrage', usage: 'encounter', attackType: 'Close blast 3', rangeLine: 'Close blast 3',
      keywords: ['martial', 'weapon'], target: 'Each enemy you can see in the blast', attackLine: 'Dexterity vs. AC',
      targetDefense: 'AC', computedAttackBonus: 9,
      hitLine: 'Dexterity modifier damage, and the target is blinded until the end of your next turn.',
      missLine: 'Dexterity modifier damage.',
    }), { abilities: ROGUE });
    // The attack delivers it: no `auto` (that would be a second intake beside the attack's own).
    assert.deepEqual(def.hit?.[0], { kind: 'damage', damage: { ability: 'dex', type: [] } });
    assert.deepEqual(def.hit?.[1], { kind: 'condition', condition: 'blinded', duration: 'eont', who: 'target' });
    // The Miss line has no attack behind it, so its damage stays automatic.
    assert.deepEqual(def.miss, [{ kind: 'damage', damage: { ability: 'dex', type: [], auto: true } }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Servant of the Staff: "3 + your Charisma modifier necrotic damage" is the same family with a flat term', () => {
    const { def, notAutomated } = compile(card({
      name: 'Servant of the Staff 1', attackType: 'Melee 1', rangeLine: 'Melee 1', keywords: ['necrotic'],
      target: 'One creature', attackLine: 'Your level + 5 vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 10,
      hitLine: '3 + your Charisma modifier necrotic damage, and the target is slowed until the end of your next turn.',
    }), { abilities: WARLOCK });
    assert.deepEqual(def.hit?.[0], { kind: 'damage', damage: { flat: 3, ability: 'cha', type: ['necrotic'] } });
    assert.deepEqual(def.hit?.[1], { kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' });
    assert.deepEqual(notAutomated, []);
  });

  it('Ardent Strike: "Strength modifier or Charisma modifier" is ONE either-of-two term (damage.eitherAbility)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Ardent Strike', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['divine', 'weapon'],
      target: 'One creature', attackLine: 'Strength or Charisma vs. AC', targetDefense: 'AC', computedAttackBonus: 7,
      hitLine: '1[W] + Strength modifier or Charisma modifier damage, and the target is subject to your divine sanction until the end of your next turn.',
    }), { abilities: PALADIN });
    const d = (def.hit?.[0] as Extract<Effect, { kind: 'damage' }>).damage;
    // Not str + cha added together: the higher of the two, once.
    assert.deepEqual(d.abilityAny, ['str', 'cha']);
    assert.equal(d.ability, 'cha');
    assert.equal(d.flat, undefined);
    assert.equal(d.weaponDice, 1);
    assert.deepEqual(notAutomated, []);
  });

  it("Flames of the Smoking Crown: the Effect line carries the damage, either ability, typed (the plan's row)", () => {
    const { def, notAutomated } = compile(card({
      name: 'Flames of the Smoking Crown', usage: 'daily', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
      keywords: ['arcane', 'fear', 'fire', 'implement'], target: 'One creature',
      attackLine: 'Charisma or Constitution vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 9,
      hitLine: 'The target is affected by the flames of the smoking crown (save ends). Until the flames end, the target takes ongoing 5 fire damage. Also, whenever the target starts its turn you slide it a number of squares equal to your Intelligence modifier, and each enemy adjacent to the target after the slide takes ongoing 5 fire damage (save ends).',
      effectLine: '1d10 + Charisma modifier or Constitution modifier fire damage.',
    }), { abilities: WARLOCK });
    assert.deepEqual(def.effect?.[0], {
      kind: 'damage',
      damage: { dice: '1d10', ability: 'cha', abilityAny: ['cha', 'con'], type: ['fire'], auto: true },
    });
    assert.ok(notAutomated.every(n => !/modifier fire damage/.test(n)), notAutomated.join(' | '));
    // S6 (condition.custom): the named condition is a labelled effect now, and "Until the flames end" its clock.
    assert.deepEqual(def.hit[0], { kind: 'affectedBy', label: 'flames of the smoking crown', duration: 'saveEnds', who: 'target' });
    assert.ok(notAutomated.every(n => !/affected by the flames/.test(n)), notAutomated.join(' | '));
  });

  it('Infernal Wrath: the same either-of-two spelling with the subject named', () => {
    const { def, notAutomated } = compile(card({
      name: 'Infernal Wrath', usage: 'encounter', actionType: 'Free Action', attackType: 'Close burst 10',
      rangeLine: 'Close burst 10', keywords: ['fire'], target: 'The triggering enemy in burst',
      triggerLine: 'An enemy within 10 squares of you hits you',
      effectLine: 'The target takes 1d6 + Intelligence modifier or Charisma modifier fire damage.',
    }), { abilities: WARLOCK });
    const d = (def.effect?.[0] as Extract<Effect, { kind: 'damage' }>).damage;
    assert.deepEqual(d, { dice: '1d6', ability: 'int', abilityAny: ['int', 'cha'], type: ['fire'], auto: true });
    assert.deepEqual(notAutomated, []);
  });

  it("Brazen Assault: resist and combat advantage under the clock the last sentence prints (the plan's row)", () => {
    const { def, notAutomated } = compile(card({
      name: 'Brazen Assault', usage: 'daily', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: ['martial', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      computedAttackBonus: 8,
      hitLine: '3[W] + Strength modifier damage + Constitution modifier damage, and the target is pushed 2 squares.',
      effectLine: 'You gain resist 5 to all damage, but grant combat advantage to all attacks. This effect lasts until the end of the encounter, or until you end it as a free action on your turn.',
    }));
    // Coverage batch 2: ending it early is the owner's EndEffect control (S6), so the whole clock reads: the free action,
    // capped by the encounter.
    const clock = { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'free', also: 'encounter' };
    assert.deepEqual(def.effect?.[0], { kind: 'resist', value: 5, type: 'all', duration: clock, who: 'self' });
    // The drawback is the actor's, not the target's, and everyone gets it.
    assert.deepEqual(def.effect?.[1], { kind: 'grantCA', duration: clock, to: 'all', who: 'self' });
    assert.deepEqual(notAutomated, []);
  });

  it('Nimbus of Holy Shielding: the same trailing clock over a defense bonus', () => {
    const { def, notAutomated } = compile(card({
      name: 'Nimbus of Holy Shielding', usage: 'daily', attackType: 'Close burst 2', rangeLine: 'Close burst 2',
      keywords: ['divine'],
      effectLine: 'Each ally within 2 squares of you gains a +2 power bonus to all defenses. The bonus lasts until the end of the encounter.',
    }), { abilities: PALADIN });
    assert.deepEqual(def.effect, [{ kind: 'defenseBonus', value: 2, which: 'all', duration: 'encounter', who: 'eachAllyWithin2' }]);
    assert.deepEqual(notAutomated, []);
  });

  it("Blood Strike: the extra [W] is gated by \"you or the target is bloodied\" (the plan's row)", () => {
    const { def, notAutomated } = compile(card({
      name: 'Blood Strike', usage: 'encounter', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: ['primal', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      computedAttackBonus: 9,
      hitLine: '2[W] + Strength modifier damage. If you or the target is bloodied, the attack deals 1[W] extra damage.',
    }), { abilities: BARBARIAN });
    assert.deepEqual(def.hit?.[0], { kind: 'damage', damage: { weaponDice: 2, ability: 'str', type: [] } });
    const when = def.hit?.[1] as Extract<Effect, { kind: 'when' }>;
    assert.deepEqual(when.predicate, { kind: 'or', any: [{ kind: 'self.bloodied' }, { kind: 'target.isBloodied' }] });
    const extra = when.then[0] as Extract<Effect, { kind: 'damage' }>;
    assert.equal(extra.damage.extra, true);
    assert.equal(extra.damage.weaponDice, 1);
    assert.deepEqual(notAutomated, []);
  });

  it('Insightful Strike: the same gate on an ability-sized extra ("damage equal to your Wisdom modifier")', () => {
    const { def, notAutomated } = compile(card({
      name: 'Insightful Strike', usage: 'encounter', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      keywords: ['martial', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      computedAttackBonus: 8,
      hitLine: '2[W] + Strength modifier damage. If the target is bloodied, the attack deals extra damage equal to your Wisdom modifier',
    }));
    const when = def.hit?.[1] as Extract<Effect, { kind: 'when' }>;
    assert.deepEqual(when.predicate, { kind: 'target.isBloodied' });
    assert.deepEqual((when.then[0] as Extract<Effect, { kind: 'damage' }>).damage, { ability: 'wis', type: [], auto: true, extra: true });
    assert.deepEqual(notAutomated, []);
  });

  it("Dwarven Resilience: the dwarf's second wind is a minor action on the bar (the plan's row)", () => {
    const { def, notAutomated } = compile(card({
      name: 'Dwarven Resilience', usage: 'encounter', actionType: 'Minor Action', attackType: 'Personal',
      rangeLine: 'Personal', effectLine: 'You use your second wind.',
    }));
    assert.equal(def.action, 'minor');
    assert.deepEqual(def.usage, { kind: 'encounter' });
    assert.deepEqual(def.effect, [{ kind: 'secondWind', mode: 'use', who: 'self' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Spiritual Rejuvenation: the other half of the family — the use itself comes back (heal.secondWind)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Spiritual Rejuvenation', usage: 'daily', actionType: 'Minor Action', attackType: 'Personal',
      rangeLine: 'Personal', keywords: ['primal'], effectLine: 'You regain the use of your second wind.',
    }));
    assert.deepEqual(def.effect, [{ kind: 'secondWind', mode: 'regain', who: 'self' }]);
    assert.deepEqual(notAutomated, []);
  });
});

// ── S3 fix stage: the Hit line's leading damage clause ────────────────────
// The clause at the head of a Hit line is what the ATTACK delivers. When
// `parseDamageLine` reads it, it becomes the power's damage; when only the
// grammar reads it, the grammar's reading is promoted; when NEITHER reader
// expresses it, it is still not a rider, so the rest of the line compiles and
// the head goes quiet instead of being reported as an unautomated rider.

describe('S3 (fix) — the Hit line damage clause neither reader expresses', () => {
  const RANGER_BEAST = { str: 18, con: 14, dex: 16, int: 10, wis: 16, cha: 10 } as Record<AbilityKey, number>;
  const PSION = { str: 10, con: 18, dex: 12, int: 16, wis: 14, cha: 10 } as Record<AbilityKey, number>;

  it("Bloodied Frenzy: the beast's die is the attack's damage, and the rider on the line still compiles", () => {
    const { def, notAutomated } = compile(card({
      name: 'Bloodied Frenzy', usage: 'encounter', attackType: 'Melee beast 1', rangeLine: 'Melee beast 1',
      keywords: ['beast', 'martial'], target: 'One creature', attackLine: "Beast's attack bonus vs. AC",
      targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: "2[B] + beast's Strength modifier damage, and the target is immobilized (save ends).",
    }), { abilities: RANGER_BEAST });
    // `[B]` is the beast companion's die — no packet is invented, and (S7) the head is REPORTED, never quiet.
    assert.deepEqual(def.hit, [{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(notAutomated, ["the beast companion's damage (2[B] + beast's Strength modifier damage, and) — the beast's stat block is not on the sheet"]);
  });

  it("Herd the Prey: the same head with a movement rider behind it", () => {
    const { notAutomated } = compile(card({
      name: 'Herd the Prey', attackType: 'Melee beast 1', rangeLine: 'Melee beast 1', keywords: ['beast', 'martial'],
      target: 'One creature', attackLine: "Beast's attack bonus vs. AC", targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: "1[B] + beast's Strength modifier damage.",
    }), { abilities: RANGER_BEAST });
    assert.deepEqual(notAutomated, ["the beast companion's damage (1[B] + beast's Strength modifier damage.) — the beast's stat block is not on the sheet"]);
  });

  it('Crystalline Bonds (Augment 1): the augment back-reference is quiet, the damage behind it is read', () => {
    const { def, notAutomated } = compile(card({
      name: 'Crystalline Bonds (Augment 1)', usage: 'at-will', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
      keywords: ['augmentable', 'force', 'implement', 'psionic'], target: 'One creature',
      attackLine: 'Wisdom vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 12,
      hitLine: 'As unaugmented, and Wisdom modifier force damage.',
    }), { abilities: PSION, level: 17 });
    assert.deepEqual(def.hit?.[0], { kind: 'damage', damage: { ability: 'wis', type: ['force'] } });
    assert.deepEqual(notAutomated, []);
  });

  it('a head that is NOT a damage expression is still reported (the fail-loud contract holds)', () => {
    const { notAutomated } = compile(card({
      name: 'Odd Head', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['weapon'],
      target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: 'The target is affected by the crawling dark.',
    }));
    assert.equal(notAutomated.length, 1);
    assert.match(notAutomated[0], /crawling dark/);
  });
});

describe('S3 (fix) — damage.halfAbility: a second ability modifier ADDED with no dice', () => {
  const BRAWLER = { str: 18, con: 14, dex: 14, int: 10, wis: 12, cha: 10 } as Record<AbilityKey, number>;
  const PSION2 = { str: 10, con: 18, dex: 12, int: 16, wis: 16, cha: 10 } as Record<AbilityKey, number>;

  it("Pugilist's Resolve Attack: \"Strength modifier + Dexterity modifier damage\" is one term plus the number the sheet knows", () => {
    const { def, notAutomated } = compile(card({
      name: "Pugilist's Resolve Attack", actionType: 'Immediate Reaction', attackType: 'Melee weapon',
      rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'], target: 'The triggering enemy.',
      attackLine: 'Strength vs. AC (unarmed)', targetDefense: 'AC', computedAttackBonus: 8,
      triggerLine: 'An enemy adjacent to you misses you with a melee attack',
      hitLine: 'Strength modifier + Dexterity modifier damage, and you knock the target prone.',
    }), { abilities: BRAWLER });
    // Dex 14 = +2, folded to a flat term the way `parseDamageLine` folds it when dice anchor the line.
    assert.deepEqual(def.hit?.[0], { kind: 'damage', damage: { flat: 2, ability: 'str', type: [] } });
    assert.deepEqual(notAutomated, []);
  });

  it('Stone Squire: "Constitution modifier + Wisdom modifier damage" is the same rule', () => {
    const { def, notAutomated } = compile(card({
      name: 'Stone Squire', usage: 'at-will', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
      keywords: ['augmentable', 'implement', 'psionic'], target: 'One creature',
      attackLine: 'Constitution vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 10,
      hitLine: 'Constitution modifier + Wisdom modifier damage, and you knock the target prone.',
    }), { abilities: PSION2, level: 7 });
    assert.deepEqual(def.hit?.[0], { kind: 'damage', damage: { flat: 3, ability: 'con', type: [] } });
    assert.deepEqual(notAutomated, []);
  });

  it('a line LED by dice is left to `parseDamageLine` (the fold does not double-count)', () => {
    const { def } = compile(card({
      name: 'Two Modifiers With Dice', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['weapon'],
      target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: '1[W] + Strength modifier + Dexterity modifier damage.',
    }), { abilities: BRAWLER });
    const d = (def.hit?.[0] as Extract<Effect, { kind: 'damage' }>).damage;
    assert.equal(d.weaponDice, 1);
    assert.equal(d.ability, 'str');
    assert.equal(d.flat, 2);
  });
});

// ── S4 — resources, usage, pools and augments ─────────────────────────────
// The usage a card prints in its own words: the sentence that says how many
// uses it has, the keyword and the prose that refund a use, the compendium's
// "Removed", and the psionic augment tiers as alternates on the same card.

describe('S4 — resource.powerPoints: the augment tiers', () => {
  const PSION = { str: 10, con: 12, dex: 12, int: 20, wis: 14, cha: 16 } as Record<AbilityKey, number>;

  const mindThrust = (): PcPowerInput => card({
    name: 'Mind Thrust', usage: 'At-Will', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Psion',
    keywords: ['Augmentable', 'Implement', 'Psionic', 'Psychic'], target: 'One creature',
    attackLine: 'Intelligence vs. Will', targetDefense: 'Will', computedAttackBonus: 8,
    hitLine: '1d10 + Intelligence modifier psychic damage.',
    augmentLines: [
      { cost: 1, fields: { Hit: 'As above, and the target takes a penalty to Will equal to your Charisma modifier until the end of your next turn.' } },
      { cost: 2, fields: { Hit: '2d10 + Intelligence modifier psychic damage, and the target takes a penalty to all defenses equal to your Charisma modifier until the end of your next turn.' } },
    ],
  });

  it('Mind Thrust at 0, 1 and 2 points: "As above, and" is the base line PLUS what follows', () => {
    const { def, notAutomated } = compile(mindThrust(), { abilities: PSION });
    assert.deepEqual(def.usage, { kind: 'atWill', pool: 'pp' });
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '1d10', ability: 'int', type: ['psychic'] } }]);
    assert.deepEqual(def.augments?.map(a => a.cost), [1, 2]);
    // Augment 1 keeps the unaugmented damage and adds the Will penalty (Cha 16 → -3).
    assert.deepEqual(def.augments?.[0].hit, [
      { kind: 'damage', damage: { dice: '1d10', ability: 'int', type: ['psychic'] } },
      { kind: 'defenseBonus', bonusType: 'untyped', value: -3, which: ['will'], duration: 'eont', who: 'target' },
    ]);
    // Augment 2 prints its own Hit line, so the dice change too.
    assert.deepEqual(def.augments?.[1].hit, [
      { kind: 'damage', damage: { dice: '2d10', ability: 'int', type: ['psychic'] } },
      { kind: 'defenseBonus', bonusType: 'untyped', value: -3, which: 'all', duration: 'eont', who: 'target' },
    ]);
    assert.equal(def.augments?.[0].text?.hit?.startsWith('As above, and'), true);
    assert.deepEqual(notAutomated, []);
  });

  it("Dishearten's tier 2 REPLACES the Hit line; tier 1 only adds to it", () => {
    const { def, notAutomated } = compile(card({
      name: 'Dishearten', usage: 'At-Will', attackType: 'Area burst 1 within 10 squares', rangeLine: 'Area burst 1 within 10 squares',
      className: 'Psion', keywords: ['Augmentable', 'Implement', 'Psionic', 'Psychic'], target: 'Each creature in burst',
      attackLine: 'Intelligence vs. Will', targetDefense: 'Will', computedAttackBonus: 8,
      hitLine: '1d6 + Intelligence modifier psychic damage, and the target takes a -2 penalty to attack rolls until the end of your next turn.',
      augmentLines: [
        { cost: 1, fields: { Hit: 'As above, and the target cannot make opportunity attacks until the end of your next turn.' } },
        { cost: 2, fields: { Hit: '2d6 + Intelligence modifier psychic damage, and the target takes a penalty to attack rolls equal to your Charisma modifier until the end of your next turn.' } },
      ],
    }), { abilities: PSION });
    assert.deepEqual(def.augments?.[0].hit?.map(e => e.kind), ['damage', 'attackPenalty', 'condition']);
    assert.deepEqual(def.augments?.[1].hit, [
      { kind: 'damage', damage: { dice: '2d6', ability: 'int', type: ['psychic'] } },
      { kind: 'attackPenalty', value: -3, duration: 'eont', who: 'target' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  it('Force Punch: "As above, but" substitutes the effect it names and keeps the rest', () => {
    const { def, notAutomated } = compile(card({
      name: 'Force Punch', usage: 'At-Will', attackType: 'Melee 1', rangeLine: 'Melee 1', className: 'Psion',
      keywords: ['Augmentable', 'Force', 'Implement', 'Psionic'], target: 'One creature',
      attackLine: 'Intelligence vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 8,
      hitLine: '1d8 + Intelligence modifier force damage, and you push the target 1 square.',
      augmentLines: [{ cost: 1, fields: { Hit: 'As above, but you push the target a number of squares equal to your Wisdom modifier.' } }],
    }), { abilities: PSION });
    // The damage is kept; the push (Wis 14 → 2 squares) replaces the printed one.
    assert.deepEqual(def.augments?.[0].hit, [
      { kind: 'damage', damage: { dice: '1d8', ability: 'int', type: ['force'] } },
      { kind: 'forcedMove', move: 'push', squares: 2, who: 'target' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  it('an "As above, but" the grammar cannot name fails loud and keeps the base line', () => {
    const { def, notAutomated } = compile(card({
      name: 'Memory Hole', usage: 'At-Will', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Psion',
      keywords: ['Augmentable', 'Implement', 'Psionic'], target: 'One creature',
      attackLine: 'Intelligence vs. Will', targetDefense: 'Will', computedAttackBonus: 8,
      hitLine: '1d6 + Intelligence modifier psychic damage.',
      augmentLines: [{ cost: 1, fields: { Hit: 'As above, but the invisibility lasts until the end of your next turn.' } }],
    }), { abilities: PSION });
    assert.equal(def.augments?.[0].hit, undefined);
    assert.match(def.augments?.[0].notAutomated?.join(' ') ?? '', /augment 1/);
    assert.ok(notAutomated.some(n => /augment 1/.test(n)), notAutomated.join(' | '));
  });

  it('an augment field the compiler has no slot for is reported, not swallowed', () => {
    const { def } = compile(card({
      name: 'Odd Augment', usage: 'At-Will', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Psion',
      keywords: ['Augmentable', 'Implement', 'Psionic'], target: 'One creature',
      attackLine: 'Intelligence vs. Will', targetDefense: 'Will', computedAttackBonus: 8,
      hitLine: '1d6 + Intelligence modifier psychic damage.',
      augmentLines: [{ cost: 2, fields: { Sustain: 'Minor: The zone persists.' } }],
    }), { abilities: PSION });
    assert.deepEqual(def.augments?.[0].notAutomated, ['augment 2: "Sustain" not understood: Minor: The zone persists.']);
  });

  it('an Augmentable power that is not at-will keeps its own usage and still names the pool', () => {
    const { def } = compile(card({
      name: 'Aspect of Elevated Harmony', usage: 'Daily', attackType: 'Personal', rangeLine: 'Personal',
      className: 'Ardent', keywords: ['Augmentable', 'Psionic'], effectLine: 'You gain 10 temporary hit points.',
    }), { abilities: PSION });
    assert.deepEqual(def.usage, { kind: 'daily', pool: 'pp' });
  });
});

// ── S4 (3b) — the tier KEY shapes the compendium prints ───────────────────
// A tier's attack type is split across the key and the value ("Close": "burst
// 1"); a tier can print its own Special line; the back-reference is spelled
// "As unaugmented" as often as "As above"; a keyword line ADDS a keyword. Any
// other key fails loud naming itself, rather than resolving with the base.

describe('S4 (3b) — resource.powerPoints: the augment tier keys', () => {
  const PSION3 = { str: 10, con: 12, dex: 12, int: 20, wis: 16, cha: 14 } as Record<AbilityKey, number>;
  const BATTLEMIND = { str: 16, con: 20, dex: 12, int: 12, wis: 14, cha: 10 } as Record<AbilityKey, number>;

  it('Ego Crush: "Close (Augment 2)": "burst 1" is the range line "Close burst 1", and the attack goes with it', () => {
    const { def } = compile(card({
      name: 'Ego Crush', usage: 'At-Will', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Battlemind',
      keywords: ['Augmentable', 'Psionic', 'Weapon'], level: 7, target: 'One creature',
      attackLine: 'Constitution vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: '1[W] + Constitution modifier damage, and the target cannot gain combat advantage until the end of your next turn.',
      augmentLines: [{ cost: 2, fields: {
        Hit: '2[W] + Constitution modifier damage, and the target cannot gain combat advantage until the end of your next turn.',
        Close: 'burst 1', Target: 'Each enemy in burst',
      } }],
    }), { abilities: BATTLEMIND, level: 7 });
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, weapon: true });
    assert.deepEqual(def.augments?.[0].area, { kind: 'closeBurst', size: 1 });
    assert.deepEqual(def.augments?.[0].targets, { count: 'each', filter: 'enemy', text: 'Each enemy in burst' });
    // The attack's kind is read off the area, so a melee card augmented to a burst makes a CLOSE attack.
    assert.deepEqual(def.augments?.[0].attack, { vs: 'ac', bonus: 8, kind: 'close', weapon: true });
    assert.equal(def.augments?.[0].text?.range, 'Close burst 1');
  });

  it("Bull's Strength: the same split says \"blast\" as readily as \"burst\"", () => {
    const { def, notAutomated } = compile(card({
      name: "Bull's Strength", usage: 'At-Will', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
      className: 'Battlemind', keywords: ['Augmentable', 'Psionic', 'Weapon'], level: 1, target: 'One creature',
      attackLine: 'Constitution vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: '1[W] + Constitution modifier damage, and you push the target 1 square.',
      augmentLines: [{ cost: 2, fields: { Close: 'blast 3', Target: 'Each enemy you can see in blast' } }],
    }), { abilities: BATTLEMIND });
    assert.deepEqual(def.augments?.[0].area, { kind: 'closeBlast', size: 3 });
    assert.deepEqual(notAutomated, []);
  });

  it('Burning Flux: "Area (Augment 2)": "burst 1 within 10 squares" is an area burst, not a ranged attack', () => {
    const { def } = compile(card({
      name: 'Burning Flux', usage: 'At-Will', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Psion',
      keywords: ['Augmentable', 'Fire', 'Implement', 'Psionic'], level: 3, target: 'One creature',
      attackLine: 'Intelligence vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 8,
      hitLine: '1d6 + Intelligence modifier fire damage.',
      augmentLines: [{ cost: 2, fields: {
        Hit: '2d6 + Intelligence modifier fire damage.', Area: 'burst 1 within 10 squares', Target: 'Each creature in burst',
      } }],
    }), { abilities: PSION3, level: 3 });
    assert.deepEqual(def.augments?.[0].area, { kind: 'areaBurst', size: 1, within: 10 });
    assert.deepEqual(def.augments?.[0].attack, { vs: 'ref', bonus: 8, kind: 'area', implement: true });
  });

  it('Crystalline Bonds: "As unaugmented, and" is the same splice as "As above, and", and the keyword line ADDS', () => {
    const { def, notAutomated } = compile(card({
      name: 'Crystalline Bonds', usage: 'At-Will', attackType: 'Close blast 3', rangeLine: 'Close blast 3',
      className: 'Psion', keywords: ['Augmentable', 'Implement', 'Psionic'], level: 17, target: 'Each creature in blast',
      attackLine: 'Intelligence vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 8,
      hitLine: 'The target is immobilized until the end of your next turn.',
      augmentLines: [{ cost: 1, fields: {
        Hit: 'As unaugmented, and Wisdom modifier force damage.', Keyword: 'This power gains the Force keyword.',
      } }],
    }), { abilities: PSION3, level: 17 });
    assert.deepEqual(def.augments?.[0].hit, [
      { kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'target' },
      { kind: 'damage', damage: { ability: 'wis', type: ['force'], auto: true } },
    ]);
    // The tier GAINS the Force keyword; it does not trade away the implement and psionic keywords for it.
    assert.deepEqual(def.augments?.[0].keywords, ['augmentable', 'implement', 'psionic', 'force']);
    assert.deepEqual(notAutomated, []);
  });

  it('the back-reference spellings are one family: "As unaugmented, but" substitutes exactly as "As above, but" does', () => {
    const forcePunch = (head: string): PcPowerInput => card({
      name: 'Force Punch', usage: 'At-Will', attackType: 'Melee 1', rangeLine: 'Melee 1', className: 'Psion',
      keywords: ['Augmentable', 'Force', 'Implement', 'Psionic'], target: 'One creature',
      attackLine: 'Intelligence vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 8,
      hitLine: '1d8 + Intelligence modifier force damage, and you push the target 1 square.',
      augmentLines: [{ cost: 1, fields: { Hit: `${head} you push the target a number of squares equal to your Wisdom modifier.` } }],
    });
    const above = compile(forcePunch('As above, but'), { abilities: PSION3 });
    const unaug = compile(forcePunch('As unaugmented, but'), { abilities: PSION3 });
    assert.deepEqual(unaug.def.augments?.[0].hit, above.def.augments?.[0].hit);
    assert.deepEqual(unaug.def.augments?.[0].hit, [
      { kind: 'damage', damage: { dice: '1d8', ability: 'int', type: ['force'] } },
      { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' },
    ]);
  });

  it("Blade Guide: a tier's \"Special\" line gets the base card's own Special readers", () => {
    const { def, notAutomated } = compile(card({
      name: 'Blade Guide', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Close burst 10',
      rangeLine: 'Close burst 10', className: 'Eternal Blade', keywords: ['Augmentable', 'Psionic'],
      target: 'The enemy nearest to you in burst',
      effectLine: 'Until the end of the encounter, you gain a +2 bonus to opportunity attack rolls against the target.',
      augmentLines: [{ cost: 1, fields: { Special: 'If the target drops to 0 hit points during this encounter, you regain the use of this power.' } }],
    }), { abilities: PSION3, level: 21 });
    // 0.8.353 (T-ATWILL): an encounter card's pool is its use budget, so the Augmentable keyword no longer puts 'pp' there;
    // the tiers still pay from 'pp' (attack.ts poolOf's default).
    assert.deepEqual(def.usage, { kind: 'encounter' });
    assert.deepEqual(def.augments?.map(a => a.cost), [1]);
    assert.deepEqual(def.augments?.[0].notAutomated, undefined);
    assert.deepEqual(notAutomated, []);
  });

  it("Ego Crush's tier 1 Special makes the card an opportunity-attack stand-in AT that tier — the tier carries it", () => {
    const { def, notAutomated } = compile(card({
      name: 'Ego Crush', usage: 'At-Will', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Battlemind',
      keywords: ['Augmentable', 'Psionic', 'Weapon'], level: 7, target: 'One creature',
      attackLine: 'Constitution vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
      hitLine: '1[W] + Constitution modifier damage.',
      augmentLines: [{ cost: 1, fields: { Special: 'When making an opportunity attack, you can use this power in place of a melee basic attack.' } }],
    }), { abilities: BATTLEMIND, level: 7 });
    assert.equal(def.chargeable, undefined);
    // 0.8.295: the sentence is the basic-attack stand-in flag (schema 64), not a charge status. 0.8.330: the TIER
    // carries it (`PowerAugment.basicSubstitute`, offered by the OA window when the pool can pay); the card does not.
    assert.equal(def.basicSubstitute, undefined, 'the base card gains no stand-in from a tier');
    assert.deepEqual(def.augments?.[0].basicSubstitute, { kind: 'melee', when: 'opportunity' });
    assert.equal(def.augments?.[0].notAutomated, undefined);
    assert.ok(!notAutomated.some(n => /basic-attack stand-in/.test(n)), notAutomated.join(' | '));
  });

  it('Fuse Form: a tier key the compiler does not recognise fails loud naming the key', () => {
    const { def, notAutomated } = compile(card({
      name: 'Fuse Form', usage: 'At-Will', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Psion',
      keywords: ['Augmentable', 'Implement', 'Psionic'], level: 3, target: 'One creature',
      attackLine: 'Intelligence vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 8,
      hitLine: '1d8 + Intelligence modifier damage.',
      augmentLines: [{ cost: 2, fields: {
        'Primary Target': 'One creature', 'Secondary Attack': 'Intelligence vs. Reflex', 'Secondary Target': 'Each enemy in burst',
      } }],
    }), { abilities: PSION3, level: 3 });
    assert.deepEqual(def.augments?.[0].notAutomated, [
      'augment 2: "Secondary Attack" not understood: Intelligence vs. Reflex',
      'augment 2: "Secondary Target" not understood: Each enemy in burst',
    ]);
    assert.ok(notAutomated.some(n => /"Secondary Attack" not understood/.test(n)), notAutomated.join(' | '));
  });
});

describe('S4 — resource.usage: the usage a card prints in its own words', () => {
  const PALADIN4 = { str: 16, con: 12, dex: 10, int: 10, wis: 14, cha: 18 } as Record<AbilityKey, number>;

  const healingWord = (): PcPowerInput => card({
    name: 'Healing Word', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5',
    className: 'Cleric', keywords: ['Healing'], target: 'You or one ally in the burst',
    effectLine: 'The target can spend a healing surge and regain 1d6 additional hit points.',
    specialLine: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter.',
  });

  it('Healing Word: twice per encounter, only once per round — and three times once the tier is reached', () => {
    const five = compile(healingWord(), { level: 5, abilities: CLERIC });
    assert.deepEqual(five.def.usage, { kind: 'encounter', uses: 2 });
    assert.equal(five.def.oncePerRound, true);
    assert.deepEqual(five.notAutomated, []);
    const sixteen = compile(healingWord(), { level: 16, abilities: CLERIC });
    assert.deepEqual(sixteen.def.usage, { kind: 'encounter', uses: 3 });
  });

  it('Lay on Hands: "a number of times per day equal to your Wisdom modifier" beats the printed At-Will', () => {
    const { def } = compile(card({
      name: 'Lay on Hands', usage: 'At-Will', actionType: 'Minor Action', attackType: 'Melee touch', rangeLine: 'Melee touch',
      className: 'Paladin', keywords: ['Divine', 'Healing'], target: 'One creature',
      effectLine: 'You spend a healing surge but regain no hit points.',
      specialLine: 'You can use this power a number of times per day equal to your Wisdom modifier (minimum 1), but only once per round.',
    }), { abilities: PALADIN4 });
    assert.deepEqual(def.usage, { kind: 'daily', usesAbility: 'wis' });
    assert.equal(def.oncePerRound, true);
  });

  it('Brute Strike: the Reliable keyword IS the not-expended rule', () => {
    const { def } = compile(card({
      name: 'Brute Strike', usage: 'daily', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Fighter',
      keywords: ['Martial', 'Reliable', 'Weapon'], target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      computedAttackBonus: 8, hitLine: '3[W] + Strength modifier damage.',
    }));
    assert.deepEqual(def.usage, { kind: 'daily', reliable: true });
    assert.equal(def.notExpended, 'allMiss');
  });

  it('Dreadtheft: "the power is not expended" on a kill is the card\'s usage, not a rider', () => {
    const { def, notAutomated } = compile(card({
      name: 'Dreadtheft', usage: 'Encounter', attackType: 'Ranged 20', rangeLine: 'Ranged 20', className: 'Warlock',
      keywords: ['Arcane', 'Implement', 'Necrotic'], target: 'One or two creatures', attackLine: 'Charisma +2 vs. Reflex',
      targetDefense: 'Reflex', computedAttackBonus: 20,
      hitLine: '3d8 + Charisma modifier necrotic damage. If this attack drops a target to 0 hit points or fewer, the power is not expended.',
    }), { abilities: WARLOCK4 });
    assert.equal(def.notExpended, 'kill');
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '3d8', ability: 'cha', type: ['necrotic'] } }]);
    assert.deepEqual(notAutomated, []);
  });

  it('"Removed": a card the compendium retired is never treated as at-will', () => {
    const { def, notAutomated } = compile(card({ name: 'Fiery Infusion', usage: 'Removed', actionType: 'No Action' }));
    assert.deepEqual(def.usage, { kind: 'removed' });
    assert.deepEqual(notAutomated, []);
  });

  it('"Encounter (Special)" and "Daily (Special)" are the window they name', () => {
    assert.deepEqual(compile(card({ name: 'Oath of Enmity', usage: 'Encounter (Special)', attackType: 'Personal', rangeLine: 'Personal' })).def.usage, { kind: 'encounter' });
    // Rage Strike's own Special line says how many uses that window holds.
    assert.deepEqual(compile(card({ name: 'Rage Strike', usage: 'Daily (Special)', attackType: 'Personal', rangeLine: 'Personal', specialLine: 'You can use this power twice per day.' })).def.usage, { kind: 'daily', uses: 2 });
    // The compendium prints the at-will word three ways.
    for (const u of ['At-Will', 'At-will', 'At Will']) {
      assert.deepEqual(compile(card({ name: 'Some Cantrip', usage: u, attackType: 'Personal', rangeLine: 'Personal' })).def.usage, { kind: 'atWill' });
    }
  });
});

describe('S4 — skill.check and misc.rollTable inside a power', () => {
  it('Hellish Gaze: an opposed check with the branch its success takes', () => {
    const { def, notAutomated } = compile(card({
      name: 'Hellish Gaze', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
      target: 'One creature that can see you',
      effectLine: "Make a Bluff check opposed by the target's passive Insight. If the check succeeds, you can push the target 1 square, and the target cannot make opportunity attacks against you until the start of your next turn.",
    }));
    const check = def.effect[0] as Extract<Effect, { kind: 'skillCheck' }>;
    assert.equal(check.kind, 'skillCheck');
    assert.equal(check.skill, 'Bluff');
    assert.deepEqual(check.opposedBy, { skill: 'Insight', passive: true });
    assert.deepEqual(check.success, [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Cosmos Call: the d6 table becomes rows the seat resolves, each with its own effects', () => {
    const { def, notAutomated } = compile(card({
      name: 'Cosmos Call', usage: 'Daily', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Sorcerer',
      keywords: ['Arcane', 'Implement', 'Psychic'], target: 'One creature', attackLine: 'Charisma vs. Will',
      targetDefense: 'Will', computedAttackBonus: 8,
      hitLine: "2d8 + Charisma modifier psychic damage. Roll a d6 to determine the attack's additional benefit.\n1-2: The target takes ongoing 5 radiant damage (save ends), and the power gains the radiant keyword.\n3-4: The target is slowed (save ends).\n5-6: The target is dazed (save ends).",
    }), { abilities: WARLOCK4 });
    const table = def.hit[1] as Extract<Effect, { kind: 'rollTable' }>;
    assert.equal(table.kind, 'rollTable');
    assert.equal(table.die, 'd6');
    assert.deepEqual(table.rows.map(r => [r.min, r.max]), [[1, 2], [3, 4], [5, 6]]);
    assert.deepEqual(table.rows[1].effects, [{ kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(table.rows[2].effects, [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }]);
    // "the power gains the radiant keyword" is a rule no Effect says: the row keeps its text and it is reported.
    assert.deepEqual(notAutomated, ['the power gains the radiant keyword']);
  });
});

// ── S5 (Phase 5): movement and targeting — the contract rows ──────────────
// The handful that pins what the engine builds against; the volume is in the S5 rows the build lane adds.

describe('S5 — movement and targeting: the compiler contract', () => {
  it("Nimble Strike: the Special line's \"Shift 1 square before or after you attack\" stays in the Effect list with timing either", () => {
    const { def, notAutomated } = compile(card({
      name: 'Nimble Strike', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', keywords: ['martial', 'weapon'], className: 'Ranger',
      target: 'One creature', attackLine: 'Dexterity vs. AC', hitLine: '1[W] + Dexterity modifier damage.',
      specialLine: 'Shift 1 square before or after you attack.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d10+4',
    }), { abilities: ROGUE });
    assert.deepEqual(def.effect, [{ kind: 'shift', squares: 1, who: 'self', timing: 'either' }]);
    assert.equal(def.before, undefined);
    assert.deepEqual(notAutomated, []);
  });

  it("Relentless Stride: \"Before the attack, you teleport to a square adjacent to the target\" is the card's `before` list", () => {
    const { def, notAutomated } = compile(card({
      name: 'Relentless Stride', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['divine', 'teleportation', 'weapon'], className: 'Avenger',
      actionType: 'Immediate Reaction', usage: 'encounter', target: 'The triggering enemy',
      triggerLine: 'Your oath of enmity target ends its turn within 5 squares of you but is not adjacent to you',
      attackLine: 'Wisdom vs. AC', hitLine: '1[W] + Wisdom modifier damage.',
      effectLine: 'Before the attack, you teleport to a square adjacent to the target.',
      targetDefense: 'AC', computedAttackBonus: 8, computedDamageExpression: '1d8+4',
    }), { abilities: CLERIC });
    assert.deepEqual(def.before, [{ kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self', timing: 'before' }]);
    assert.deepEqual(def.effect, []);
    // S13a: the Trigger line ("Your oath of enmity target ends its turn within 5 squares of you but is not adjacent to
    // you") used to compile as a bare `endOfTurn` on the AVENGER — the wrong creature's turn, firing every round. A turn
    // boundary with a narrowing tail fails loud now, so the card's trigger is the one note this row carries.
    assert.deepEqual(notAutomated, ['trigger not understood: Your oath of enmity target ends its turn within 5 squares of you but is not adjacent to you']);
  });

  it('Rain of Blows: "Make the attack twice" is two swings, and the Weapon line adds a third under its wield and Dexterity gate', () => {
    const { def, notAutomated } = compile(card({
      name: 'Rain of Blows', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'], className: 'Fighter', usage: 'encounter',
      target: 'One creature', attackLine: 'Strength vs. AC. Make the attack twice against the target.', hitLine: '1[W] damage.',
      weaponLine: "If you're wielding a flail, a light blade, or a spear and have Dexterity 15 or higher, make the attack a third time against either the target or a different creature.",
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d8',
    }), { abilities: FIGHTER });
    assert.equal(def.targets.attacksPerTarget, 2);
    assert.deepEqual(def.targets.extraAttacks, [{ count: 1, predicate: { kind: 'and', all: [{ kind: 'weaponGroup', any: ['flail', 'light blade', 'spear'] }, { kind: 'self.ability', ability: 'dex', min: 15 }] } }]);
    assert.deepEqual(notAutomated, []);
  });

  it('All Bets Are Off: the dotted "  Secondary Attack" reads its lines off the deeper-indented Attack and Hit keys (stageLinesFrom)', () => {
    const lines = stageLinesFrom({
      'Hit': '2[W] + Strength modifier damage. Make the secondary attack against the target.',
      '     Hit': '1d6 + Strength modifier damage, and the target is dazed until the end of your next turn.',
      '     Attack': 'Strength + 2 vs. AC',
      '  Secondary Attack': '.',
    });
    assert.equal(lines.secondaryAttackLine, 'Strength + 2 vs. AC');
    assert.equal(lines.secondaryHitLine, '1d6 + Strength modifier damage, and the target is dazed until the end of your next turn.');
    const { def, notAutomated } = compile(card({
      name: 'All Bets Are Off', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'], className: 'Pit Fighter', usage: 'encounter',
      target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '2[W] + Strength modifier damage. Make the secondary attack against the target.',
      secondaryAttackLine: lines.secondaryAttackLine, secondaryHitLine: lines.secondaryHitLine,
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '2d8+4',
    }), { abilities: FIGHTER });
    assert.ok(def.secondary, 'the secondary stage compiles');
    assert.equal(def.secondary!.hit.some(e => e.kind === 'condition' && e.condition === 'dazed'), true);
    assert.deepEqual(notAutomated, []);
  });

  it('Hack and Hew: "One creature other than the primary target" is a secondary that must aim elsewhere', () => {
    const { def, notAutomated } = compile(card({
      name: 'Hack and Hew', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['invigorating', 'martial', 'weapon'], className: 'Fighter', usage: 'encounter',
      target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', effectLine: 'Make a secondary attack.',
      secondaryAttackLine: 'Strength vs. AC', secondaryTargetLine: 'One creature other than the primary target', secondaryHitLine: '1[W] + Strength modifier damage.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d8+4',
    }), { abilities: FIGHTER });
    assert.equal(def.secondary?.targets.exclude, 'primaryTarget');
    assert.equal(def.secondaryAlways, true);
    assert.deepEqual(notAutomated, []);
  });

  it('Goring Charge: "You charge and make the following attack in place of a melee basic attack" makes the use a charge', () => {
    const { def, notAutomated } = compile(card({
      name: 'Goring Charge', attackType: 'Melee 1', rangeLine: 'Melee 1', keywords: [], className: null, usage: 'encounter',
      target: 'One creature', attackLine: 'Strength +4 vs. AC', hitLine: '1d6 + Strength modifier damage, and you knock the target prone.',
      effectLine: 'You charge and make the following attack in place of a melee basic attack.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d6+4',
    }), { abilities: FIGHTER });
    assert.equal(def.charge, 'required');
    assert.equal(def.chargeable, true);
    assert.deepEqual(def.effect, []);
    assert.deepEqual(notAutomated, []);
  });

  it('Cruel Cage of Steel: "After the first attack and after the second attack, you can shift 1 square" is a between-attacks move', () => {
    const { def, notAutomated } = compile(card({
      name: 'Cruel Cage of Steel', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['martial', 'weapon'], className: 'Ranger', usage: 'daily',
      target: 'One, two, or three creatures', attackLine: 'Strength + 2 vs. AC, three attacks', hitLine: '2[W] + Strength modifier damage.',
      effectLine: 'After the first attack and after the second attack, you can shift 1 square.',
      targetDefense: 'AC', computedAttackBonus: 11, computedDamageExpression: '2d8+4',
    }), { abilities: FIGHTER });
    assert.deepEqual(def.betweenAttacks, [{ kind: 'shift', optional: true, squares: 1, who: 'self', timing: 'afterFirstAttack' }]);
    assert.deepEqual(def.effect, []);
    assert.deepEqual(notAutomated, []);
  });

  it("Retributive Weapon: \"This attack doesn't provoke opportunity attacks\" is the card's noProvoke, never an effect", () => {
    const { def, notAutomated } = compile(card({
      name: 'Retributive Weapon', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', keywords: ['martial', 'weapon'], className: 'Warlord', usage: 'encounter',
      target: 'One creature', attackLine: 'Strength vs. AC', hitLine: "1[W] + Strength modifier damage. This attack doesn't provoke opportunity attacks.",
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d8+4',
    }), { abilities: FIGHTER });
    assert.equal(def.noProvoke, true);
    assert.deepEqual(def.hit.filter(e => e.kind === 'noProvoke'), []);
    assert.deepEqual(notAutomated, []);
  });
});

// ── S5 (Phase 5): movement and targeting — the named cards ───────────────
// Every card below is the compendium's own text (scripts/qa-tmp/card.mjs), pasted whole.

describe('S5 — movement and targeting: the named cards', () => {
  const RANGER5 = { str: 18, con: 12, dex: 16, int: 10, wis: 16, cha: 8 } as Record<AbilityKey, number>;
  const AVENGER5 = { str: 13, con: 12, dex: 14, int: 11, wis: 20, cha: 10 } as Record<AbilityKey, number>;
  const SHAMAN5 = { str: 10, con: 14, dex: 12, int: 11, wis: 18, cha: 13 } as Record<AbilityKey, number>;
  const PSION5 = { str: 10, con: 13, dex: 14, int: 20, wis: 12, cha: 16 } as Record<AbilityKey, number>;
  /** Effects with the bodies of every `when` folded in, so a row can name a move without pinning its nesting. */
  const flat = (fx: Effect[]): Effect[] => fx.flatMap(e => (e.kind === 'when' ? [e, ...flat(e.then)] : [e]));

  it('Misty Step (the warlock fey pact boon): the trigger reads, and the free-action teleport is the actor\'s own', () => {
    const { def, notAutomated } = compile(card({
      name: 'Misty Step', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Free Action', usage: 'at-will',
      triggerLine: "An enemy under your Warlock's Curse is reduced to 0 hit points or fewer",
      effectLine: 'You can immediately teleport 3 squares as a free action.',
    }));
    assert.deepEqual(def.effect, [{ kind: 'teleport', squares: 3, who: 'self' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Invigorating Stride: the Wisdom-modifier shift lands with its "not adjacent to any enemy" destination, and the second wind beside it', () => {
    const { def, notAutomated } = compile(card({
      name: 'Invigorating Stride', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Move Action', usage: 'encounter',
      className: 'Ranger', keywords: ['healing', 'martial'],
      effectLine: 'You shift a number of squares equal to your Wisdom modifier and must not end the shift adjacent to any enemy. You can use your second wind.',
    }), { abilities: RANGER5 });
    // The compiler resolves "your Wisdom modifier" against the sheet (Wis 16 → +3) the way it resolves every ability count.
    assert.deepEqual(def.effect[0], { kind: 'shift', squares: 3, destination: 'notAdjacentToEnemies', who: 'self' });
    assert.equal(def.effect[1].kind, 'secondWind');
    assert.deepEqual(notAutomated, []);
  });

  it('Unbalancing Parry: the slide keeps its "into a square adjacent to you" destination and the combat advantage survives beside it', () => {
    const { def, notAutomated } = compile(card({
      name: 'Unbalancing Parry', attackType: 'Melee 1', rangeLine: 'Melee 1', actionType: 'Immediate Reaction', usage: 'encounter',
      className: 'Ranger', keywords: ['martial', 'weapon'], triggerLine: 'An enemy misses you with a melee attack',
      effectLine: 'You slide the enemy three squares into a square adjacent to you and gain combat advantage against it until the end of your next turn.',
    }), { abilities: RANGER5 });
    assert.deepEqual(find(def.effect, 'forcedMove'), { kind: 'forcedMove', move: 'slide', squares: 3, destination: 'adjacentToSelf', who: 'target' });
    assert.ok(def.effect.some(e => e.kind === 'grantCA'));
    assert.deepEqual(notAutomated, []);
  });

  it('Tide of Iron: the push and the shift into the space the target left both land on the Hit line', () => {
    const { def, notAutomated } = compile(card({
      name: 'Tide of Iron', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Fighter', keywords: ['martial', 'weapon'],
      target: 'One creature', attackLine: 'Strength vs. AC', requirementLine: 'You must be using a shield.',
      hitLine: '1[W] + Strength modifier damage, and you can push the target 1 square if it is no larger than one size category larger than you. You can shift 1 square into the space that the target left.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d8+4',
    }));
    // The size gate at the END of the clause gates the push (the trailing conditional, S5): a `when` on the
    // target's size, and the shift into the vacated square follows it. Nothing on the card stays noted.
    assert.deepEqual(def.hit.find(e => e.kind === 'when'), {
      kind: 'when', predicate: { kind: 'target.sizeRelative', is: 'atMostOneLarger' },
      then: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
    });
    assert.deepEqual(def.hit.find(e => e.kind === 'shift'), { kind: 'shift', squares: 1, destination: 'vacatedByTarget', optional: true, who: 'self' });
    assert.deepEqual(notAutomated, []);
  });

  it('Fey Step (the eladrin racial): "Teleport up to 5 squares." with no subject is the eladrin teleporting', () => {
    const { def, notAutomated } = compile(card({
      name: 'Fey Step', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Move Action', usage: 'encounter',
      keywords: ['teleportation'], effectLine: 'Teleport up to 5 squares.',
    }));
    assert.deepEqual(def.effect, [{ kind: 'teleport', squares: 5, who: 'self' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Dimension Swap: "You teleport yourself and the target, swapping positions" is one teleport swap, not two teleports', () => {
    const { def, notAutomated } = compile(card({
      name: 'Dimension Swap', attackType: 'Close burst 5', rangeLine: 'Close burst 5', actionType: 'Move Action', usage: 'encounter',
      className: 'Ardent', keywords: ['psionic', 'teleportation'], target: 'One ally in burst',
      effectLine: 'You teleport yourself and the target, swapping positions.',
    }));
    assert.deepEqual(def.effect, [{ kind: 'swapPlaces', mode: 'teleport' }]);
    assert.equal(def.targets.filter, 'ally');
    assert.deepEqual(notAutomated, []);
  });

  it('Recall Ally: the ally is teleported to a square adjacent to the CLERIC, with no printed count', () => {
    const { def, notAutomated } = compile(card({
      name: 'Recall Ally', attackType: 'Ranged 20', rangeLine: 'Ranged 20', actionType: 'Move Action', usage: 'encounter',
      className: 'Cleric', keywords: ['divine', 'teleportation'], target: 'One ally',
      effectLine: 'You teleport the target to a square adjacent to you.',
    }), { abilities: CLERIC });
    assert.deepEqual(def.effect, [{ kind: 'teleport', squares: 'any', destination: 'adjacentToSelf', who: 'target' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Psionic Ambush: the battlemind teleports beside its mark, and the combat advantage rides after', () => {
    const { def, notAutomated } = compile(card({
      name: 'Psionic Ambush', attackType: 'Ranged 10', rangeLine: 'Ranged 10', actionType: 'Move Action', usage: 'encounter',
      className: 'Battlemind', keywords: ['psionic', 'teleportation'], target: 'One creature marked by you',
      effectLine: 'You teleport to a square adjacent to the target. The target grants combat advantage to you until the end of your turn.',
    }));
    assert.deepEqual(def.effect[0], { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'self' });
    assert.deepEqual(def.effect[1], { kind: 'grantCA', duration: 'thisTurn', to: 'attacker', who: 'target' });
    assert.deepEqual(notAutomated, []);
  });

  it('Swarm Swap: the druid and the target trade squares as a shift swap', () => {
    const { def, notAutomated } = compile(card({
      name: 'Swarm Swap', attackType: 'Melee 1', rangeLine: 'Melee 1', actionType: 'Immediate Interrupt', usage: 'encounter',
      className: 'Druid', keywords: ['beast form', 'primal'], target: 'One creature',
      triggerLine: 'You are targeted by an area or a close attack', effectLine: 'You swap places with the target.',
    }));
    assert.deepEqual(def.effect, [{ kind: 'swapPlaces', mode: 'shift' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Timely Dodge: the half-speed shift compiles; the retarget sentence stays NOTED (the interrupted attack is not re-aimed)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Timely Dodge', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Immediate Interrupt', usage: 'encounter',
      triggerLine: 'An enemy targets you with an attack.',
      effectLine: 'You shift up to half your speed. The triggering enemy can choose a new target for the attack if you are now out of range.',
    }));
    assert.deepEqual(def.effect, [{ kind: 'shift', squares: 'halfSpeed', who: 'self' }]);
    assert.deepEqual(notAutomated, ['The triggering enemy can choose a new target for the attack if you are now out of range']);
  });

  // 0.8.351 (O-FLIGHT-B): the float-to-the-ground sentence is the flight's soft landing now (flightTextB1105.ts).
  it('Fly: the fly speed under its clock compiles, and the float-to-the-ground sentence is its soft landing', () => {
    const { def, notAutomated } = compile(card({
      name: 'Fly', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Standard', usage: 'daily',
      className: 'Wizard', keywords: ['arcane'], sustainLine: 'Sustain Minor: The fly speed persists until the end of your next turn.',
      effectLine: 'You gain a fly speed of 8 until the end of your next turn. When the fly speed ends, you float to the ground without taking falling damage.',
    }), { abilities: WIZARD });
    // 0.8.353 (O-GRAMMAR-D): the fly speed rides the sustain clock its Sustain line keeps (it ends at the end of the next turn
    // unsustained, as 'eont' did; a Sustain now keeps it).
    assert.deepEqual(def.effect, [{ kind: 'moveMode', mode: 'fly', value: 8, duration: { kind: 'sustained', action: 'minor' }, who: 'self', softLanding: true }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Precise Assault: "Before the attack, you move your speed" is the card\'s `before`, and the no-provoke sentence folds onto that move', () => {
    const { def, notAutomated } = compile(card({
      name: 'Precise Assault', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Ranger', keywords: ['martial', 'weapon'], usage: 'encounter',
      target: 'One creature', attackLine: 'Strength + 2 vs. AC', hitLine: '2[W] + Strength modifier damage.',
      effectLine: "Before the attack, you move your speed. You don't provoke opportunity attacks for leaving a square at the start of this movement.",
      targetDefense: 'AC', computedAttackBonus: 11, computedDamageExpression: '2d8+4',
    }), { abilities: RANGER5 });
    assert.deepEqual(def.before, [{ kind: 'move', squares: 'speed', who: 'self', timing: 'before', noProvoke: true }]);
    assert.deepEqual(def.effect, []);
    assert.deepEqual(notAutomated, []);
  });

  it('Stunning Steel: "two attacks" and the one-hit / both-hit riders on the tally of THIS use', () => {
    const { def, notAutomated } = compile(card({
      name: 'Stunning Steel', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Ranger', usage: 'daily', keywords: ['martial', 'weapon'],
      target: 'One or two creatures', attackLine: 'Strength vs. Fortitude (main weapon and off-hand weapon), two attacks',
      hitLine: '1[W] + Strength modifier damage per attack. If one attack hits, the target is immobilized (save ends). If both attacks hit, the target is stunned and immobilized (save ends both).',
      missLine: 'Half damage per attack, and the target is not stunned or immobilized.',
      requirementLine: 'You must be wielding two melee weapons.',
      targetDefense: 'Fortitude', computedAttackBonus: 9, computedDamageExpression: '1d8+4',
    }), { abilities: RANGER5, level: 15 });
    const whens = def.hit.filter(e => e.kind === 'when');
    assert.deepEqual(whens[0], {
      kind: 'when', predicate: { kind: 'attackHits', count: 'atLeastOne' },
      then: [{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' }],
    });
    assert.deepEqual(whens[1], {
      kind: 'when', predicate: { kind: 'attackHits', count: 'both' },
      then: [{kind:'saveGroup',conditions:['stunned','immobilized'],who:'target'}],
    });
    // The Miss line restates that the riders did not land — a rule the engine already keeps. S8a: the grammar reads
    // "the target is not stunned or immobilized" as the no-op it is (rewritten from a NOTED expectation by design).
    assert.deepEqual(notAutomated, []);
  });

  it("Manticore's Volley: three attacks from the Attack line, and the two-hit / three-hit extra damage", () => {
    const { def, notAutomated } = compile(card({
      name: "Manticore's Volley", attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', className: 'Ranger', usage: 'encounter', keywords: ['martial', 'weapon'],
      target: 'One creature', attackLine: 'Dexterity vs. AC, three attacks',
      hitLine: '1[W] + Dexterity modifier damage per attack. If two attacks hit, deal an extra 1[W] damage. If all three attacks hit, deal an extra 2[W] damage.',
      targetDefense: 'AC', computedAttackBonus: 20, computedDamageExpression: '1d10+3',
    }), { abilities: RANGER5, level: 23 });
    assert.equal(def.targets.attacksPerTarget, 3);
    assert.deepEqual(def.hit.filter(e => e.kind === 'when').map(e => e.predicate), [
      { kind: 'attackHits', count: 2 }, { kind: 'attackHits', count: 'all' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  it('Twin Panthers: the Effect line repeats THIS power once; the spirit-companion sentence on the Hit line stays NOTED (Phase 7)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Twin Panthers', attackType: 'Ranged 5', rangeLine: 'Ranged 5', className: 'Shaman', usage: 'encounter', keywords: ['implement', 'primal'],
      target: 'One creature', attackLine: 'Wisdom vs. Reflex',
      hitLine: '1d8 + Wisdom modifier damage. Until the end of your next turn, you and your allies have combat advantage when making melee attacks against any enemy adjacent to your spirit companion.',
      effectLine: 'Make the attack one more time against the same target or a different one.',
      targetDefense: 'Reflex', computedAttackBonus: 6, computedDamageExpression: '1d8+4',
    }), { abilities: SHAMAN5 });
    assert.deepEqual(def.effect, [{ kind: 'usePower', power: '$this', times: 1, who: 'targetOrNew' }]);
    assert.equal(notAutomated.length, 1);
    assert.match(notAutomated[0], /adjacent to your spirit companion/);
  });

  // S6: the stance sentences compile now — the entry after the last attack, and the AC/Reflex bonus riding the
  // stance clock; the granted attack power ("you can use the Darting Grace Attack power") stays noted.
  it('Darting Grace Strike: "You shift 3 squares after each attack" is `betweenAttacks`; the stance is entered after the last attack (S6)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Darting Grace Strike', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Battlemind', usage: 'daily', keywords: ['psionic', 'stance', 'weapon'],
      target: 'One, two, or three creatures', attackLine: 'Constitution vs. Reflex',
      hitLine: '3[W] + Constitution modifier damage, and the target is dazed (save ends). If the target is already dazed, the attack deals 5 extra damage.',
      missLine: 'Half damage.',
      effectLine: 'You shift 3 squares after each attack. After making the last attack, you assume the stance of darting grace. Until the stance ends, you gain a +2 power bonus to AC and Reflex, and you can use the Darting Grace Attack power.',
      targetDefense: 'Reflex', computedAttackBonus: 25, computedDamageExpression: '3d8+5',
    }), { level: 29 });
    assert.deepEqual(def.betweenAttacks, [{ kind: 'shift', squares: 3, who: 'self', timing: 'afterEachAttack' }]);
    assert.deepEqual(def.effect, [
      { kind: 'stance', label: 'darting grace', modifiers: [], form: 'stance', sourcePower: 'Darting Grace Strike' },
      { kind: 'defenseBonus', value: 2, which: ['ac', 'ref'], duration: 'stance', who: 'self' },
    ]);
    assert.deepEqual(notAutomated, ['you can use the Darting Grace Attack power']);
  });

  it('Savage Advance: the slide is timed before the attack, and the shift lands in the square the target vacated', () => {
    const { def, notAutomated } = compile(card({
      name: 'Savage Advance', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Fighter', usage: 'daily', keywords: ['martial', 'weapon'],
      target: 'One creature', attackLine: 'Strength -2 vs. AC', hitLine: '3[W] + Strength + Constitution modifier damage.', missLine: 'Half damage.',
      requirementLine: 'You must be wielding a two-handed weapon.',
      effectLine: 'Before the attack, you slide the target 1 square, and you shift into the square the target vacated.',
      targetDefense: 'AC', computedAttackBonus: 7, computedDamageExpression: '3d8+6',
    }));
    // "Before the attack, …" opens the sentence: BOTH halves are before the attack (the sentence's timing carries
    // to its clauses), so the slide and the shift into the vacated square are the card's `before` list, in order.
    assert.deepEqual(def.before, [
      { kind: 'forcedMove', move: 'slide', squares: 1, who: 'target', timing: 'before' },
      { kind: 'shift', squares: 'any', destination: 'vacatedByTarget', who: 'self', timing: 'before' },
    ]);
    assert.deepEqual(def.effect, []);
    assert.deepEqual(notAutomated, []);
  });

  it('Stroke of Doom: the Hit pulls to adjacent, the Miss shifts to adjacent, and the Effect line makes the melee secondary', () => {
    const { def, notAutomated } = compile(card({
      name: 'Stroke of Doom', attackType: 'Ranged 5', rangeLine: 'Ranged 5', className: 'Avenger', usage: 'daily', keywords: ['divine', 'weapon'],
      target: 'One creature', attackLine: 'Wisdom vs. Fortitude',
      hitLine: 'You pull the target to a square adjacent to you.', missLine: 'You shift 5 squares to a square adjacent to the target.',
      effectLine: 'Make a melee secondary attack against the target if it is adjacent to you.',
      secondaryAttackLine: 'Wisdom vs. AC', secondaryHitLine: '5[W] + Wisdom modifier damage.', secondaryMissLine: 'Half damage.',
      targetDefense: 'Fortitude', computedAttackBonus: 20, computedDamageExpression: '5d8+5',
    }), { abilities: AVENGER5, level: 19 });
    assert.deepEqual(find(def.hit, 'forcedMove'), { kind: 'forcedMove', move: 'pull', squares: 'any', destination: 'adjacentToSelf', who: 'target' });
    assert.deepEqual(find(def.miss, 'shift'), { kind: 'shift', squares: 5, destination: 'adjacentToTarget', who: 'self' });
    assert.ok(def.secondary, 'the secondary stage compiles off the deeper-indented keys');
    assert.equal(def.secondary!.attack?.vs, 'ac');
    assert.deepEqual(notAutomated, []);
  });

  it('Ruinous Assault: the off-hand secondary must aim at "One creature other than the primary target"', () => {
    const { def } = compile(card({
      name: 'Ruinous Assault', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Fighter', usage: 'daily', keywords: ['martial', 'weapon'],
      target: 'One creature', attackLine: 'Strength vs. AC (main weapon)',
      hitLine: '1[W] + Strength modifier, and ongoing 5 damage (save ends).', missLine: 'Half damage.',
      effectLine: 'You make a secondary attack.',
      secondaryAttackLine: 'Strength vs. AC (off-hand weapon)', secondaryTargetLine: 'One creature other than the primary target',
      secondaryHitLine: '1[W] + Strength modifier, and ongoing 5 damage (save ends).', secondaryMissLine: 'Half damage.',
      requirementLine: 'You must be wielding two melee weapons.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '1d8+4',
    }));
    assert.equal(def.secondary?.targets.exclude, 'primaryTarget');
    assert.equal(def.secondaryAlways, true);
  });

  it('Spirit Steed: the fly lands beside the triggering enemy and the movement provokes nothing', () => {
    const { def, notAutomated } = compile(card({
      name: 'Spirit Steed', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Immediate Reaction', usage: 'at-will',
      triggerLine: 'The enemy designated by your Worthy Foe feature ends its movement within 6 squares of you',
      effectLine: "You fly and land in a space adjacent to the triggering enemy. This movement doesn't provoke opportunity attacks.",
    }), { level: 26 });
    assert.deepEqual(def.effect, [{ kind: 'move', squares: 'any', mode: 'fly', destination: 'adjacentToTriggering', who: 'self', noProvoke: true }]);
    // The trigger names a paragon feature's designated enemy; the trigger vocabulary has no word for it yet.
    assert.deepEqual(notAutomated, ['trigger not understood: The enemy designated by your Worthy Foe feature ends its movement within 6 squares of you']);
  });

  it('Divine Bodyguard: "Choose an ally within 5 squares of you" is the pick; the damage-sharing sentences stay NOTED', () => {
    const { def, notAutomated } = compile(card({
      name: 'Divine Bodyguard', attackType: 'Ranged 5', rangeLine: 'Ranged 5', actionType: 'Minor Action', usage: 'daily', className: 'Paladin', keywords: ['divine'],
      effectLine: "Choose an ally within 5 squares of you. You take half that ally's damage until the end of the encounter or until you end the effect as a free action. No power or effect can reduce the damage you take from this power.",
    }), { level: 6 });
    assert.deepEqual(def.effect, [{ kind: 'choose', who: 'oneAllyWithin5', then: [] }]);
    assert.deepEqual(notAutomated, [
      "You take half that ally's damage until the end of the encounter or until you end the effect as a free action",
      'No power or effect can reduce the damage you take from this power',
    ]);
  });

  it('Forced Opportunity: the Hit line hands the swing to an ally as an opportunity attack', () => {
    const { def } = compile(card({
      name: 'Forced Opportunity', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Psion', usage: 'at-will', keywords: ['augmentable', 'implement', 'psionic'],
      target: 'One creature', attackLine: 'Intelligence vs. Will',
      hitLine: 'One ally adjacent to the target can make an opportunity attack against it as a free action, with a bonus to the attack roll and the damage roll equal to your Charisma modifier.',
      targetDefense: 'Will', computedAttackBonus: 17, computedDamageExpression: '0',
    }), { abilities: PSION5, level: 17 });
    const swing = find(def.hit, 'usePower') as Extract<typeof def.hit[number], { kind: 'usePower' }>;
    const { carries, ...rest } = swing;
    assert.deepEqual(rest, { kind: 'usePower', power: '$mba', who: 'target', by: 'ally', opportunity: true });
    // The Charisma tail is read as a one-use attack and damage bonus for the swing — 0.8.358: part of the swing itself
    // (`carries`), laid on whoever makes it.
    assert.deepEqual((carries ?? []).map(e => e.kind === 'modifier' ? [e.modifier.applies, e.modifier.value, e.oneUse, e.swingBonus] : null), [
      ['attack', 3, true, true], ['damage', 3, true, true],
    ]);
    assert.equal(def.hit.filter(e => e.kind === 'modifier').length, 0);
  });

  it('Charge of the Conqueror: "You charge the triggering enemy and make the following attack in place of a melee basic attack" makes the use a charge', () => {
    const { def, notAutomated } = compile(card({
      name: 'Charge of the Conqueror', attackType: 'Melee weapon', rangeLine: 'Melee weapon', actionType: 'Immediate Interrupt', usage: 'encounter', keywords: ['divine', 'radiant', 'weapon'],
      triggerLine: 'An enemy makes an attack roll against your ally within 5 squares of you',
      target: 'The triggering enemy', attackLine: 'Strength vs. AC', hitLine: '2[W] + Strength modifier damage.',
      effectLine: 'You charge the triggering enemy and make the following attack in place of a melee basic attack.',
      targetDefense: 'AC', computedAttackBonus: 16, computedDamageExpression: '2d8+4',
    }), { level: 11 });
    assert.equal(def.charge, 'required');
    assert.equal(def.chargeable, true);
    assert.deepEqual(def.effect, []);
    assert.deepEqual(notAutomated, []);
  });

  it('Wrathful Charge: the phasing lands before the charge, and the charge is still required', () => {
    const { def } = compile(card({
      name: 'Wrathful Charge', attackType: 'Melee 1', rangeLine: 'Melee 1', className: 'Avenger', usage: 'encounter', keywords: ['divine', 'weapon'],
      target: 'One creature', attackLine: 'Wisdom vs. AC',
      hitLine: '2[W] + Wisdom modifier damage. The attack deals 2 extra damage for each opportunity attack made against you during the charge movement.',
      effectLine: 'You gain phasing and a +4 bonus to AC against opportunity attacks until the end of your turn. You then charge and make the following attack in place of a melee basic attack.',
      targetDefense: 'AC', computedAttackBonus: 18, computedDamageExpression: '2d8+5',
    }), { abilities: AVENGER5, level: 17 });
    assert.equal(def.charge, 'required');
    // GRIND w10 RAISED (not weakened): "You gain phasing AND A +4 BONUS TO AC against opportunity attacks" — the
    // defence half is a second conjunct with no verb of its own, and was dropped into the residue until this wave
    // let a joiner stand in for the verb. The shape is the one the verbed spelling has made since S3.
    assert.deepEqual(def.effect, [
      { kind: 'defenseBonus', bonusType: 'untyped', value: 4, which: ['ac'], duration: 'thisTurn', who: 'self', against: { opportunity: true } },
      { kind: 'moveMode', mode: 'phasing', duration: 'thisTurn', who: 'self' },
    ]);
  });
});

// ── S6 (Phase 6): stances, auras, zones, conditions and durations — the named cards ──
// Every card below is the compendium's own text (scripts/qa-tmp/card.mjs), pasted whole.

describe('S6 — stances, auras, zones, conditions and durations: the named cards', () => {
  const stance = (fx: Effect[]): Extract<Effect, { kind: 'stance' }> => find(fx, 'stance');

  it('Defensive Stance: the entry is synthesized from the card, and the slow, the AC bonus and the granted reaction all ride the stance clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Defensive Stance', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      className: 'Fighter', level: 2, keywords: ['martial', 'stance'],
      effectLine: 'Until the stance ends, you are slowed and gain a +2 power bonus to AC. Whenever an enemy misses you with a melee attack, you can shift 1 square as an immediate reaction. You can end this stance as a free action.',
    }));
    assert.deepEqual(def.effect[0], { kind: 'stance', label: 'defensive stance', modifiers: [], form: 'stance', sourcePower: 'Defensive Stance' });
    // pass69 finding 4 (order corrected, not behavior): "you are SLOWED and gain a +2 power bonus to AC" is now
    // split at the bare "and", so the two riders land in the printed order — the slow first. Both still ride the
    // stance clock, which is what this test is about.
    assert.deepEqual(def.effect[1], { kind: 'condition', condition: 'slowed', duration: 'stance', who: 'self' });
    assert.deepEqual(def.effect[2], { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'stance', who: 'self' });
    const t = find(def.effect, 'grantTrigger');
    assert.equal(t.duration, 'stance');
    assert.equal(t.trigger.when, 'enemyMissesMe');
    assert.equal(t.trigger.actionCost, 'immediateReaction');
    // "You can end this stance as a free action" is the stance's own rule — a no-op, not a note.
    assert.deepEqual(notAutomated, []);
  });

  it('Boundless Endurance: regeneration 2 + Constitution while bloodied, on the stance clock, with the amount printed a sentence later', () => {
    const { def, notAutomated } = compile(card({
      name: 'Boundless Endurance', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      className: 'Fighter', level: 2, keywords: ['healing', 'martial', 'stance'],
      effectLine: 'You assume the boundless endurance stance.  Until the stance ends, you have regeneration while you are bloodied.  The regeneration equals 2 + your Constitution modifier.',
    }));
    assert.deepEqual(def.effect, [
      { kind: 'stance', label: 'boundless endurance', modifiers: [], form: 'stance', sourcePower: 'Boundless Endurance' },
      { kind: 'regeneration', amount: 2, whileBloodied: true, duration: 'stance', who: 'self', ability: 'con' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  it("Macetail's Rage: a rage, and the temp-hp rider is a trigger on `hit` granted for the rage's clock", () => {
    const { def, notAutomated } = compile(card({
      name: "Macetail's Rage", attackType: 'Close burst 1', rangeLine: 'Close burst 1', actionType: 'Standard action', usage: 'daily',
      className: 'Barbarian', level: 1, keywords: ['primal', 'rage', 'weapon'], target: 'Each enemy in burst you can see',
      attackLine: 'Strength vs. Reflex', hitLine: '1[W] + Strength modifier damage, and you knock the target prone.', missLine: 'Half damage.',
      effectLine: 'You enter the rage of the macetail behemoth. Until the rage ends, whenever you hit, you gain temporary hit points equal to your Strength modifier.',
      targetDefense: 'Reflex', computedAttackBonus: 6, computedDamageExpression: '1d8+4',
    }));
    assert.deepEqual(def.effect[0], { kind: 'stance', label: 'macetail behemoth', modifiers: [], form: 'rage', sourcePower: "Macetail's Rage" });
    const t = find(def.effect, 'grantTrigger');
    assert.equal(t.duration, 'stance');
    assert.equal(t.trigger.when, 'hit');
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'heal', tempHp: 4, who: 'self' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Rain of Steel: the start-of-turn tick is a trigger on the stance clock (the compiler reads it through the grammar, not the override table)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Rain of Steel', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      className: 'Fighter', level: 5, keywords: ['martial', 'stance', 'weapon'],
      effectLine: "You assume the rain of steel stance.  Until the stance ends, any enemy that starts its turn adjacent to you takes 1[W] damage, but only if you're able to make opportunity attacks.",
    }), { level: 5 });
    assert.deepEqual(def.effect[0], { kind: 'stance', label: 'rain of steel', modifiers: [], form: 'stance', sourcePower: 'Rain of Steel' });
    const t = find(def.effect, 'grantTrigger');
    assert.equal(t.duration, 'stance');
    assert.equal(t.trigger.when, 'startOfTurn');
    assert.equal(t.trigger.who, 'enemy');
    assert.deepEqual(t.trigger.filter, { adjacent: true });
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'damage', damage: { weaponDice: 1, type: [], auto: true }, who: 'target' }]);
    // `AuraDef.activeWhile` has no "could take an opportunity action" state (featureOverrides.ts says so).
    assert.deepEqual(notAutomated, ["only if you're able to make opportunity attacks"]);
  });

  it('Goading Maneuver: "one or two enemies adjacent to you" is a mark with `max: 2` on the crowd', () => {
    const { def, notAutomated } = compile(card({
      name: 'Goading Maneuver', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'encounter',
      className: 'Fighter', level: 1, keywords: ['martial', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '2[W] + Strength modifier damage, and you shift 2 squares. In addition, you mark one or two enemies adjacent to you until the end of your next turn.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '2d8+4',
    }));
    assert.deepEqual(find(def.hit, 'mark'), { kind: 'mark', duration: 'eont', feature: 'combatChallenge', max: 2, who: 'eachAdjacentEnemy' });
    assert.deepEqual(find(def.hit, 'shift'), { kind: 'shift', squares: 2, who: 'self' });
    assert.deepEqual(notAutomated, []);
  });

  it('Numinous Shield: the zone carries the +2 AC as `whileInside`, filtered to the caster and allies', () => {
    const { def, notAutomated } = compile(card({
      name: 'Numinous Shield', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'encounter',
      className: 'Cleric', level: 1, keywords: ['divine', 'radiant', 'weapon', 'zone'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '1[W] + Strength modifier radiant damage. The attack creates a zone of shielding light in a close burst 2. The zone lasts until the end of your next turn. You and your allies gain a +2 power bonus to AC while within the zone.',
      targetDefense: 'AC', computedAttackBonus: 6, computedDamageExpression: '1d8+3',
    }));
    const z = find(def.hit, 'zone');
    assert.equal(z.duration, 'eont');
    assert.deepEqual(z.effects.whileInside, [{ kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'encounter' }]);
    assert.equal(z.effects.filters?.whileInside, 'allyOrSelf');
    assert.deepEqual(notAutomated, []);
  });

  it('Light (the wizard cantrip): a no-play-effect card — nothing compiles and all three sentences are REPORTED, none silent', () => {
    const { def, notAutomated } = compile(card({
      name: 'Light', attackType: 'Ranged 5', rangeLine: 'Ranged 5', actionType: 'Minor Action', usage: 'at-will',
      className: 'Wizard', keywords: ['arcane'], target: 'One object or unoccupied square',
      effectLine: "The target sheds bright light until the end of the encounter or until you use this power again. The light fills the target's space and all squares within 4 squares of it. Putting out the light is a free action.",
    }), { abilities: WIZARD });
    assert.deepEqual(def.effect, []);
    assert.deepEqual(def.hit, []);
    assert.deepEqual(notAutomated, [
      'The target sheds bright light until the end of the encounter or until you use this power again',
      "The light fills the target's space and all squares within 4 squares of it",
      'Putting out the light is a free action',
    ]);
  });

  it('Steel Unity Strike: the stance is entered by name; the power it grants for the stance stays NOTED', () => {
    const { def, notAutomated } = compile(card({
      name: 'Steel Unity Strike', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'daily',
      className: 'Battlemind', level: 1, keywords: ['psionic', 'stance', 'weapon'], target: 'One creature', attackLine: 'Constitution vs. AC',
      hitLine: '3[W] + Constitution modifier damage.', missLine: 'Half damage.',
      effectLine: 'You assume the steel unity stance. Until the stance ends, you can use the Steel Unity Attack power.',
      targetDefense: 'AC', computedAttackBonus: 6, computedDamageExpression: '3d8+3',
    }));
    assert.deepEqual(def.effect, [{ kind: 'stance', label: 'steel unity', modifiers: [], form: 'stance', sourcePower: 'Steel Unity Strike' }]);
    assert.deepEqual(notAutomated, ['Until the stance ends, you can use the Steel Unity Attack power']);
  });

  it('Swift Panther Rage: the rage, its speed bonus and the shift it grants', () => {
    const { def, notAutomated } = compile(card({
      name: 'Swift Panther Rage', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'daily',
      className: 'Barbarian', level: 1, keywords: ['primal', 'rage', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '3[W] + Strength modifier damage.', missLine: 'Half damage.',
      effectLine: 'You enter the rage of the swift panther. Until the rage ends, you gain a +2 bonus to speed and can shift 2 squares as a move action.',
      targetDefense: 'AC', computedAttackBonus: 9, computedDamageExpression: '3d10+4',
    }));
    assert.deepEqual(def.effect, [
      { kind: 'stance', label: 'swift panther', modifiers: [], form: 'rage', sourcePower: 'Swift Panther Rage' },
      { kind: 'modifier', modifier: { source: 'Swift Panther Rage', applies: 'speed', type: 'untyped', value: 2 }, duration: 'stance', who: 'self' },
      // The shift is a permission paid for with a move action while the rage lasts (S6 orchestrator's rewrite).
      { kind: 'grantedAction', action: 'move', effects: [{ kind: 'shift', squares: 2, who: 'self' }], duration: 'stance', who: 'self' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  it('Tempting Target: two combat-advantage grants with two different subjects, both on the stance clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Tempting Target', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      className: 'Warlord', level: 6, keywords: ['healing', 'martial', 'stance'],
      effectLine: 'Until the stance ends, you grant combat advantage to all enemies, but any enemies adjacent to you grant combat advantage to your allies.',
    }));
    assert.deepEqual(def.effect[1], { kind: 'grantCA', duration: 'stance', to: 'all', who: 'self' });
    assert.deepEqual(def.effect[2], { kind: 'grantCA', duration: 'stance', to: 'ownerSide', who: 'eachAdjacentEnemy' });
    assert.deepEqual(notAutomated, []);
  });

  it('Wild Shape: the toggle form carries its optional shift on exit', () => {
    const { def, notAutomated } = compile(card({
      name: 'Wild Shape', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'at-will',
      className: 'Druid', keywords: ['polymorph', 'primal'], specialLine: 'You can use this power once per round.',
      effectLine: 'You change from your humanoid form to beast form or vice versa. When you change from beast form back to your humanoid form, you can shift 1 square.',
    }));
    assert.deepEqual(def.effect[0], {
      kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true, sourcePower: 'Wild Shape',
      onToggleExit: [{ kind: 'shift', squares: 1, who: 'self', optional: true, alwaysAsk: true }],
    });
    assert.deepEqual(notAutomated, []);
  });

  it('Briar Thicket: the aura grants combat advantage and stops enemies shifting while inside', () => {
    const { def, notAutomated } = compile(card({
      name: 'Briar Thicket', attackType: 'Close burst 1', rangeLine: 'Close burst 1', usage: 'daily',
      className: 'Druid', level: 15, keywords: ['aura', 'primal', 'weapon'], target: 'Each enemy in the burst', attackLine: 'Wisdom vs. AC',
      hitLine: '3[W] + Wisdom modifier damage.', missLine: 'Half damage.',
      effectLine: 'You activate an aura 1 that lasts until the end of the encounter. Enemies grant combat advantage and cannot shift while in the aura.',
      targetDefense: 'AC', computedAttackBonus: 20, computedDamageExpression: '3d8+5',
    }), { level: 15 });
    assert.deepEqual(def.effect, [{
      kind: 'aura', radius: 1, duration: 'encounter', label: 'Briar Thicket', who: 'self',
      effects: { grantCA: true, whileInside: [{ kind: 'condition', condition: 'cannotShift', duration: 'encounter' }], filters: { whileInside: 'enemy' }, filter: 'enemy' },
    }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Loyal Stand: the aura\'s +2 AC reaches the owner and the allies; the forced-move reduction stays PARTLY noted', () => {
    const { def, notAutomated } = compile(card({
      name: 'Loyal Stand', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor action', usage: 'encounter',
      level: 10, keywords: ['aura', 'martial'],
      effectLine: 'You activate an aura 1 that lasts until the end of your next turn. You and your allies gain a +2 power bonus to AC while in the aura, and you can reduce the distance of push, pull, or slide effects against you or your allies in the aura by 1 square.',
    }), { level: 10 });
    const a = find(def.effect, 'aura');
    assert.equal(a.duration, 'eont');
    assert.deepEqual(a.effects.whileInside?.[0], { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'encounter' });
    // Both halves of the forced-move reduction are reported (S6 orchestrator: the "while inside" reader no longer
    // takes a clause it cannot turn into something a creature has; the second half used to vanish silently).
    assert.deepEqual(notAutomated, ['you can reduce the distance of push, pull', 'slide effects against you or your allies in the aura by 1 square']);
  });

  it('Granite Shield: "You gain an aura 2 …" is the same grant, and the resist is what a creature has while inside', () => {
    const { def, notAutomated } = compile(card({
      name: 'Granite Shield', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'encounter',
      className: 'Cleric', level: 3, keywords: ['divine', 'weapon'], target: 'One creature', attackLine: 'Wisdom vs. Fortitude',
      hitLine: '1[W] + Wisdom modifier damage and push the target 3 squares.',
      effectLine: 'You gain an aura 2 that lasts until the end of your next turn. You and your allies gain resist 5 to all damage while in the aura.',
      targetDefense: 'Fortitude', computedAttackBonus: 6, computedDamageExpression: '1d8+4',
    }), { abilities: CLERIC, level: 3 });
    const a = find(def.effect, 'aura');
    assert.equal(a.radius, 2);
    assert.deepEqual(a.effects.whileInside, [{ kind: 'resist', value: 5, type: 'all', duration: 'encounter' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Fairy Dance: the aura\'s two start-of-turn clauses (an ally shifts, an enemy is slowed) become its start-of-turn body', () => {
    const { def, notAutomated } = compile(card({
      name: 'Fairy Dance', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      level: 16, keywords: ['aura', 'charm'], sustainLine: 'Sustain Minor: The aura persists until the end of your next turn.',
      effectLine: 'You activate an aura 2 that lasts until the end of your next turn. Any ally who starts his or her turn in the aura can shift 1 square during that turn as a free action. Any enemy that starts its turn in the aura is slowed until the start of its next turn.',
    }), { level: 16 });
    const a = find(def.effect, 'aura');
    assert.equal(a.radius, 2);
    assert.deepEqual(a.effects.onStartTurn, [{ kind: 'shift', optional: true, squares: 1 }, { kind: 'condition', condition: 'slowed', duration: 'sont' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Invincible Rampage: the regeneration rider on the HIT line keeps the bloodied gate under the encounter clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Invincible Rampage', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'daily',
      className: 'Swordmage', level: 25, keywords: ['arcane', 'healing', 'weapon'], target: 'One creature', attackLine: 'Intelligence vs. AC',
      hitLine: '3[W] + Intelligence modifier damage. Until the end of the encounter, you gain regeneration 10 while you are bloodied.',
      missLine: 'Half damage.', effectLine: 'You can spend a healing surge.',
      targetDefense: 'AC', computedAttackBonus: 25, computedDamageExpression: '3d8+5',
    }), { level: 25 });
    assert.deepEqual(find(def.hit, 'regeneration'), { kind: 'regeneration', amount: 10, whileBloodied: true, duration: 'encounter', who: 'self' });
    assert.deepEqual(notAutomated, []);
  });

  it('River of Life and Melora\'s Tide: the plain encounter regeneration, and the one that also ends when the target stops being bloodied', () => {
    const river = compile(card({
      name: 'River of Life', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      className: 'Avenger', level: 10, keywords: ['divine', 'healing'], effectLine: 'You gain regeneration 5 until the end of the encounter.',
    }), { level: 10 });
    assert.deepEqual(river.def.effect, [{ kind: 'regeneration', amount: 5, duration: 'encounter', who: 'self' }]);
    assert.deepEqual(river.notAutomated, []);
    const tide = compile(card({
      name: "Melora's Tide", attackType: 'Ranged 5', rangeLine: 'Ranged 5', actionType: 'Minor Action', usage: 'encounter',
      keywords: ['divine', 'channel divinity', 'healing'], target: 'You or one ally (the target must be bloodied)',
      effectLine: 'The target gains regeneration 2 until the end of the encounter or until he or she is no longer bloodied.',
    }));
    assert.deepEqual(tide.def.effect, [{ kind: 'regeneration', amount: 2, duration: { kind: 'while', state: 'bloodied', who: 'subject', also: 'encounter' }, who: 'target' }]);
    assert.equal(tide.def.targets.filter, 'allyOrSelf');
    assert.deepEqual(tide.notAutomated, []);
  });

  it('Shade Venom: the labelled effect on the Effect line, with the poison damage on the Hit line beside it', () => {
    const { def, notAutomated } = compile(card({
      name: 'Shade Venom', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'daily',
      className: 'Assassin', level: 15, keywords: ['poison', 'shadow', 'weapon'], target: 'One creature', attackLine: 'Dexterity vs. AC',
      hitLine: '2[W] + Dexterity modifier poison damage.', missLine: 'Half damage.',
      effectLine: 'The target is affected by your shade venom (save ends).',
      targetDefense: 'AC', computedAttackBonus: 20, computedDamageExpression: '2d4+5',
    }), { abilities: ROGUE, level: 15 });
    assert.deepEqual(def.effect, [{ kind: 'affectedBy', label: 'shade venom', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Hobble: "The target can\'t stand up (save ends)." is an enforced restriction on the save clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Hobble', attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon', usage: 'daily',
      className: 'Rogue', level: 5, keywords: ['martial', 'weapon'], target: 'One creature', attackLine: 'Dexterity vs. AC',
      hitLine: '2[W] + Dexterity modifier damage.', effectLine: "You knock the target prone. The target can't stand up (save ends).",
      requirementLine: 'You must be wielding a crossbow, a light blade, or a sling.',
      targetDefense: 'AC', computedAttackBonus: 10, computedDamageExpression: '2d4+5',
    }), { abilities: ROGUE, level: 5 });
    assert.deepEqual(find(def.effect, 'restrict'), { kind: 'restrict', forbids: ['standUp'], text: "can't stand up", duration: 'saveEnds', who: 'target' });
    assert.deepEqual(notAutomated, []);
  });

  it('Compulsion: "Until it saves, the target cannot take move actions on its turn." is the save clock spelled as a prefix; the slide, whose timing is the target\'s choice of boundary, stays NOTED whole', () => {
    const { def, notAutomated } = compile(card({
      name: 'Compulsion', attackType: 'Ranged 10', rangeLine: 'Ranged 10', usage: 'daily',
      className: 'Bard', level: 5, keywords: ['arcane', 'charm', 'implement', 'psychic'], target: 'One creature', attackLine: 'Charisma vs. Will',
      hitLine: '2d8 + Charisma modifier psychic damage, and you slide the target 5 squares either at the start of its turn or at the end of its turn (save ends). Until it saves, the target cannot take move actions on its turn.',
      missLine: 'Half damage.', targetDefense: 'Will', computedAttackBonus: 9, computedDamageExpression: '2d8+4',
    }), { level: 5 });
    assert.deepEqual(find(def.hit, 'restrict'), { kind: 'restrict', forbids: ['moveActions'], text: 'cannot take move actions', duration: 'saveEnds', who: 'target' });
    // Coverage batch 1: the repeating boundary reader reports the sentence whole (the slide is no longer applied on the hit).
    assert.deepEqual(notAutomated, ['you slide the target 5 squares either at the start of its turn or at the end of its turn (save ends)']);
    assert.ok(!def.hit.some(e => e.kind === 'forcedMove'), 'no slide on the hit');
  });

  it('Ego Crush: "the target cannot gain combat advantage" is a restriction on the turn clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Ego Crush', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'at-will',
      className: 'Battlemind', level: 7, keywords: ['augmentable', 'psionic', 'weapon'], target: 'One creature', attackLine: 'Constitution vs. AC',
      hitLine: '1[W] + Constitution modifier damage, and the target cannot gain combat advantage until the end of your next turn.',
      targetDefense: 'AC', computedAttackBonus: 10, computedDamageExpression: '1d8+3',
    }), { level: 7 });
    assert.deepEqual(find(def.hit, 'restrict'), { kind: 'restrict', forbids: ['gainCA'], text: 'cannot gain combat advantage', duration: 'eont', who: 'target' });
    assert.deepEqual(notAutomated, []);
  });

  it('Renewed Focus: the mark is dropped and "cannot be marked or slowed" is a restriction with an immunity; "or slowed" on the FIRST clause stays NOTED', () => {
    const { def, notAutomated } = compile(card({
      name: 'Renewed Focus', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'at-will',
      className: 'Battlemind', level: 1, keywords: ['augmentable', 'psionic', 'weapon'], target: 'One creature', attackLine: 'Constitution vs. AC',
      hitLine: '1[W] + Constitution modifier damage. You are no longer marked or slowed, and you cannot be marked or slowed until the end of your next turn.',
      targetDefense: 'AC', computedAttackBonus: 6, computedDamageExpression: '1d8+3',
    }));
    assert.deepEqual(find(def.hit, 'endEffects'), { kind: 'endEffects', which: ['marked'], who: 'self' });
    assert.deepEqual(find(def.hit, 'restrict'), { kind: 'restrict', forbids: ['beMarked'], immuneTo: ['slowed'], text: 'cannot be marked or slowed', duration: 'eont', who: 'self' });
    assert.deepEqual(notAutomated, ['or slowed']);
  });

  it('Whirling Threat: the Hit line\'s mark, and the stance\'s own once-a-turn mark on one adjacent enemy ("once during each of your turns" stays NOTED)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Whirling Threat', attackType: 'Close burst 1', rangeLine: 'Close burst 1', usage: 'daily',
      className: 'Swordmage', level: 19, keywords: ['arcane', 'stance', 'teleportation', 'weapon'], target: 'Each enemy in burst', attackLine: 'Intelligence vs. AC',
      hitLine: '3[W] + Intelligence modifier damage, and the target is marked until the end of your next turn.', missLine: 'Half damage.',
      effectLine: 'Until the stance ends, once during each of your turns as a free action, you can mark one enemy that is adjacent to you. The mark lasts until the end of your next turn.',
      targetDefense: 'AC', computedAttackBonus: 22, computedDamageExpression: '3d8+5',
    }), { level: 19 });
    assert.deepEqual(find(def.hit, 'mark'), { kind: 'mark', duration: 'eont', feature: 'aegis', who: 'target' });
    // "The mark lasts until the end of your next turn." retimes the mark printed before it (one enemy, `max: 1`).
    // 0.8.325: "ONE enemy that is adjacent to you" is the one-creature pick (the seat names it), not every neighbour.
    assert.deepEqual(def.effect, [{ kind: 'mark', duration: 'eont', feature: 'aegis', max: 1, who: 'oneEnemyWithin1' }]);
    assert.deepEqual(notAutomated, ['once during each of your turns']);
  });

  it('False Bravado: "You are no longer marked." drops the mark and nothing else', () => {
    const { def, notAutomated } = compile(card({
      name: 'False Bravado', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'at-will',
      level: 2, requirementLine: 'You must be marked.', effectLine: 'You are no longer marked.',
    }));
    assert.deepEqual(def.effect, [{ kind: 'endEffects', which: ['marked'], who: 'self' }]);
    assert.deepEqual(notAutomated, []);
  });

  it("Fox's Gambit: \"cannot mark any targets\" is a restriction; \"you negate any marks the target has applied\" stays NOTED", () => {
    const { def, notAutomated } = compile(card({
      name: "Fox's Gambit", attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'encounter',
      className: 'Rogue', level: 1, keywords: ['martial', 'weapon'], target: 'One creature', attackLine: 'Dexterity vs. Reflex',
      hitLine: '1[W] + Dexterity modifier damage, and you negate any marks the target has applied. The target cannot mark any targets until the end of your next turn.',
      effectLine: 'You can shift 1 square.', requirementLine: 'You must be wielding a light blade.',
      targetDefense: 'Reflex', computedAttackBonus: 8, computedDamageExpression: '1d4+5',
    }), { abilities: ROGUE });
    assert.deepEqual(find(def.hit, 'restrict'), { kind: 'restrict', forbids: ['mark'], text: 'cannot mark any targets', duration: 'eont', who: 'target' });
    assert.deepEqual(notAutomated, ['you negate any marks the target has applied']);
  });

  // Phase 3 marks pass (PLAYABLE-NOTES-PLAN, phase3-marks.test.ts): this row used to pin the card read from its Effect
  // line — a mark with the class's generic 'aegis' feature on the grammar's "until you use this power again" clock. That
  // expectation WAS the defect: the swordmage's reaction filters 'aegisEnsnarement' and never fired, the printed
  // reaction's "In addition, the target grants combat advantage …" landed on the marking use, and the unnamed clock ended
  // on ANY power. The printed card marks one target at a time exactly as Aegis of Assault and Shielding do, so it is a
  // FEATURE_EFFECTS entry like them (the one-target rule is ONE_TARGET_MARK_FEATURES; the reaction is the override's).
  // The Effect line below is the mirror row's (2787e485), verbatim.
  it('Aegis of Ensnarement: marks like its siblings — the one mark, carrying "aegisEnsnarement" (the reaction\'s filter); nothing of the reaction lands on the use', () => {
    const { def, notAutomated } = compile(card({
      name: 'Aegis of Ensnarement', attackType: 'Close burst 2', rangeLine: 'Close burst 2', actionType: 'Minor Action', usage: 'at-will',
      className: 'Swordmage', keywords: ['arcane', 'teleportation'], target: 'One creature in burst',
      effectLine: "You mark the target. The target remains marked until you use this power against another target. If you mark another creature using other powers, the target is still marked.\rUntil the mark ends, if the target makes any attack that does not include you as a target, it takes a -2 penalty to the attack roll.\rIf a target marked by this power is within 10 squares of you when it hits with an attack that does not include you as a target, you can use an immediate reaction after the target's entire attack is resolved to teleport the target to any space adjacent to you. In addition, the target grants combat advantage to all creatures until the end of your next turn. If no unoccupied space exists adjacent to you, you can't use this immediate reaction, and the target doesn't grant combat advantage as a result of this effect.",
    }));
    assert.deepEqual(def.effect, [{ kind: 'mark', duration: 'encounter', feature: 'aegisEnsnarement', who: 'target' }]);
    // The table owns the Effect line (H14): its prose is not noted, as for the other mark features.
    assert.deepEqual(notAutomated, []);
  });

  it("Oni's Gift: invisible until the turn ends OR until the swordmage attacks", () => {
    const { def, notAutomated } = compile(card({
      name: "Oni's Gift", attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      className: 'Swordmage', level: 22, keywords: ['arcane', 'illusion'],
      effectLine: 'You are invisible until the end of your next turn or until you attack.',
    }), { level: 22 });
    assert.deepEqual(def.effect, [{ kind: 'condition', condition: 'invisible', duration: { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'eont' }, who: 'self' }]);
    assert.deepEqual(notAutomated, []);
  });

  it("Hero's Defiance and Warlord's Doom: ending one save-ends effect, and failing the next save against one", () => {
    const defiance = compile(card({
      name: "Hero's Defiance", attackType: 'Ranged 10', rangeLine: 'Ranged 10', actionType: 'Standard Action', usage: 'daily',
      className: 'Warlord', level: 16, keywords: ['martial'], target: 'You or one ally',
      effectLine: 'The target can end one effect on it that a save can end.',
    }), { level: 16 });
    assert.deepEqual(defiance.def.effect, [{ kind: 'endEffects', which: 'oneSaveEnds', who: 'target' }]);
    assert.deepEqual(defiance.notAutomated, []);
    const doom = compile(card({
      name: "Warlord's Doom", attackType: 'Melee weapon', rangeLine: 'Melee weapon', actionType: 'Standard Action', usage: 'encounter',
      className: 'Warlord', level: 27, keywords: ['martial', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '4[W] + Strength modifier damage, and you can choose an effect on the target that a save can end. The target fails its next saving throw against that effect.',
      targetDefense: 'AC', computedAttackBonus: 28, computedDamageExpression: '4d8+5',
    }), { level: 27 });
    assert.deepEqual(find(doom.def.hit, 'saveModifier'), { kind: 'saveModifier', failNext: true, who: 'target' });
    // Which effect the warlord chooses is the player's call — the engine has no picker for it yet.
    assert.deepEqual(doom.notAutomated, ['you can choose an effect on the target that a save can end']);
  });

  it('Rapid Recovery: the zone follows the ardent and heals an ally who starts a turn inside', () => {
    const { def, notAutomated } = compile(card({
      name: 'Rapid Recovery', attackType: 'Close burst 1', rangeLine: 'Close burst 1', actionType: 'Minor Action', usage: 'daily',
      className: 'Ardent', level: 22, keywords: ['healing', 'psionic', 'zone'], sustainLine: 'Sustain Minor: The zone persists.',
      effectLine: 'The burst creates a zone that lasts until the end of your next turn. When you move, the zone moves with you, remaining centered on you. Any ally who starts his or her turn within the zone regains 10 hit points.',
    }), { level: 22 });
    const z = find(def.effect, 'zone');
    assert.equal(z.follows, 'self');
    assert.equal(z.duration, 'sustainMinor');
    assert.deepEqual(z.effects.onStartTurn, [{ kind: 'heal', amount: 10 }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Winter Storm: difficult terrain, the enemy\'s vulnerability while inside, and the zone the druid can end as a minor action', () => {
    const { def, notAutomated } = compile(card({
      name: 'Winter Storm', attackType: 'Area burst 2 within 10 squares', rangeLine: 'Area burst 2 within 10 squares', usage: 'daily',
      className: 'Druid', level: 10, keywords: ['primal', 'zone'], sustainLine: 'Sustain Minor: The zone persists, and you can increase its size by 1 to a maximum of burst 5.',
      effectLine: 'The burst creates a zone of difficult terrain that lasts until the end of your next turn. While within the zone, any enemy gains vulnerable 5 cold. You can end the zone as a minor action.',
    }), { level: 10 });
    const z = find(def.effect, 'zone');
    assert.equal(z.endAs, 'minor');
    assert.equal(z.effects.difficult, true);
    assert.deepEqual(z.effects.whileInside, [{ kind: 'vulnerable', value: 5, type: 'cold', duration: 'encounter' }]);
    assert.equal(z.effects.filters?.whileInside, 'enemy');
    assert.deepEqual(notAutomated, []);
  });

  it("Nature's Abundance and Furnace of Sand: cover for the warden's side inside the zone; blindness for every creature inside the wizard's", () => {
    const abundance = compile(card({
      name: "Nature's Abundance", attackType: 'Close burst 3', rangeLine: 'Close burst 3', usage: 'daily',
      className: 'Warden', level: 2, keywords: ['primal', 'zone'],
      effectLine: 'The burst creates a zone of plants that lasts until the end of the encounter. You and your allies have cover while within the zone.',
    }), { level: 2 });
    const az = find(abundance.def.effect, 'zone');
    assert.deepEqual(az.effects.whileInside, [{ kind: 'condition', condition: 'cover', duration: 'encounter' }]);
    assert.equal(az.effects.filters?.whileInside, 'allyOrSelf');
    assert.deepEqual(abundance.notAutomated, []);
    const furnace = compile(card({
      name: 'Furnace of Sand', attackType: 'Area burst 2 within 20 squares', rangeLine: 'Area burst 2 within 20 squares', usage: 'encounter',
      className: 'Wizard', level: 17, keywords: ['arcane', 'fire', 'implement', 'zone'], target: 'Each creature in burst', attackLine: 'Intelligence vs. Reflex',
      hitLine: '2d6 + Intelligence modifier fire damage.',
      effectLine: 'The burst creates a zone of red-hot swirling sand that lasts until the end of your next turn. All creatures are blinded while they are within the zone, and the area is lightly obscured. Each creature that enters the zone takes 1d10 + your Intelligence modifier fire damage.',
      targetDefense: 'Reflex', computedAttackBonus: 20, computedDamageExpression: '2d6+5',
    }), { abilities: WIZARD, level: 17 });
    const fz = find(furnace.def.effect, 'zone');
    assert.deepEqual(fz.effects.whileInside, [{ kind: 'condition', condition: 'blinded', duration: 'encounter' }]);
    assert.equal(fz.effects.concealment, true);
    assert.deepEqual(fz.effects.onEnter, [{ kind: 'damage', damage: { dice: '1d10', ability: 'int', type: ['fire'], auto: true } }]);
    assert.deepEqual(furnace.notAutomated, []);
  });

  it('Spirit Swarm: "cannot regain hit points" is what an enemy has while inside; "or gain temporary hit points" stays NOTED', () => {
    const { def, notAutomated } = compile(card({
      name: 'Spirit Swarm', attackType: 'Close burst 2', rangeLine: 'Close burst 2', actionType: 'Minor Action', usage: 'daily',
      level: 10, keywords: ['primal', 'zone'],
      effectLine: 'The burst creates a zone that lasts until the end of the encounter. Enemies in the zone cannot regain hit points or gain temporary hit points. Whenever you or an ally ends his or her turn in the zone, that character gains 5 temporary hit points.',
    }), { level: 10 });
    const z = find(def.effect, 'zone');
    assert.deepEqual(z.effects.whileInside, [{ kind: 'condition', condition: 'noHealing', duration: 'encounter' }]);
    assert.deepEqual(z.effects.onEndTurn, [{ kind: 'heal', tempHp: 5 }]);
    assert.deepEqual(notAutomated, ['or gain temporary hit points']);
  });

  it('Mark of Talons and Indomitable Battle Strike: the two crowds a mark can land on', () => {
    const talons = compile(card({
      name: 'Mark of Talons', attackType: 'Melee weapon', rangeLine: 'Melee weapon', usage: 'encounter',
      className: 'Warden', level: 13, keywords: ['primal', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '2[W] + Strength modifier damage. You shift 2 squares and then mark each enemy adjacent to you until the end of your next turn.',
      targetDefense: 'AC', computedAttackBonus: 18, computedDamageExpression: '2d8+5',
    }), { level: 13 });
    assert.deepEqual(find(talons.def.hit, 'mark'), { kind: 'mark', duration: 'eont', feature: 'wardensFury', who: 'eachAdjacentEnemy' });
    assert.deepEqual(talons.notAutomated, []);
    const indom = compile(card({
      name: 'Indomitable Battle Strike', attackType: 'Melee weapon', rangeLine: 'Melee weapon', actionType: 'Standard Action', usage: 'encounter',
      className: 'Fighter', level: 27, keywords: ['martial', 'weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: '4[W] + Strength modifier damage.', effectLine: 'You mark each enemy within 10 squares of you until the end of your next turn.',
      targetDefense: 'AC', computedAttackBonus: 28, computedDamageExpression: '4d8+5',
    }), { level: 27 });
    assert.deepEqual(indom.def.effect, [{ kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'eachEnemyWithin10' }]);
    assert.deepEqual(indom.notAutomated, []);
  });

  it('Aspect of Bitter Ice (Augment 0, the effect line as printed): the aspect with its printed cap, and the resist on the aspect\'s clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Aspect of Bitter Ice', attackType: 'Close burst 1', rangeLine: 'Close burst 1', usage: 'daily',
      className: 'Battlemind', level: 1, keywords: ['augmentable', 'cold', 'polymorph', 'psionic', 'weapon'],
      target: 'Each enemy you can see in burst', attackLine: 'Constitution vs. Fortitude',
      hitLine: '1[W] + Constitution modifier cold damage, you push the target 1 square, and the target is immobilized (save ends).',
      missLine: 'Half damage, and the target is slowed (save ends).',
      effectLine: 'You assume the aspect of bitter ice until the end of the encounter. While in this aspect, you gain resist 5 cold.',
      targetDefense: 'Fortitude', computedAttackBonus: 6, computedDamageExpression: '1d8+3',
    }));
    assert.deepEqual(def.effect, [
      { kind: 'stance', label: 'bitter ice', modifiers: [], form: 'aspect', duration: 'encounter', sourcePower: 'Aspect of Bitter Ice' },
      { kind: 'resist', value: 5, type: 'cold', duration: 'stance', who: 'self' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  // 0.8.353 (O-GRAMMAR-E item 2) — moved by design: "and TO saving throws" is the list's second object (a +2 save bonus on the
  // stance clock), read like "and saving throws".
  it("Silver Flame's Embrace: the all-defences bonus, the +2 to saving throws and the blinding reaction on the stance clock", () => {
    const { def, notAutomated } = compile(card({
      name: "Silver Flame's Embrace", attackType: 'Personal', rangeLine: 'Personal', actionType: 'Immediate Reaction', usage: 'daily',
      level: 26, keywords: ['divine', 'stance'], triggerLine: 'An enemy bloodies you',
      effectLine: 'Until the stance ends, you gain a +2 bonus to all defenses and to saving throws. In addition, until the stance ends, whenever an enemy hits you with a melee attack, it must succeed on a saving throw or become blinded until the start of its next turn.',
    }), { level: 26 });
    assert.deepEqual(def.effect[1], { kind: 'defenseBonus', bonusType: 'untyped', value: 2, which: 'all', duration: 'stance', who: 'self' });
    const t = find(def.effect, 'grantTrigger');
    assert.equal(t.duration, 'stance');
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'condition', condition: 'blinded', duration: 'sont', who: 'target' }]);
    assert.ok(def.effect.some(e => e.kind === 'modifier' && e.modifier.applies === 'save' && e.modifier.value === 2 && e.duration === 'stance'), JSON.stringify(def.effect));
    assert.deepEqual(notAutomated, []);
  });

  it('Defend the Line: the on-hit slow is a trigger granted for the stance', () => {
    const { def, notAutomated } = compile(card({
      name: 'Defend the Line', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'at-will',
      className: 'Fighter', keywords: ['martial', 'stance'],
      effectLine: 'You assume the defend the line stance. Until the stance ends, whenever you hit an enemy with a melee basic attack using a weapon, that enemy is slowed until the end of your next turn.',
    }));
    const t = find(def.effect, 'grantTrigger');
    assert.equal(t.duration, 'stance');
    assert.equal(t.trigger.when, 'hit');
    assert.equal(t.trigger.who, 'self');
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Flames of the Smoking Crown: the labelled effect on the Hit line, and "Until the flames end" read as its clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Flames of the Smoking Crown', attackType: 'Melee touch or Ranged 5', rangeLine: 'Melee touch or Ranged 5', usage: 'daily',
      className: 'Warlock', level: 5, keywords: ['arcane', 'fear', 'fire', 'implement'], target: 'One creature',
      attackLine: 'Charisma or Constitution vs. Reflex',
      hitLine: 'The target is affected by the flames of the smoking crown (save ends). Until the flames end, the target takes ongoing 5 fire damage.',
      effectLine: '1d10 + Charisma modifier or Constitution modifier fire damage.',
      targetDefense: 'Reflex', computedAttackBonus: 9, computedDamageExpression: '1d10+5',
    }), { abilities: WARLOCK4, level: 5 });
    assert.deepEqual(find(def.hit, 'affectedBy'), { kind: 'affectedBy', label: 'flames of the smoking crown', duration: 'saveEnds', who: 'target' });
    assert.deepEqual(find(def.hit, 'ongoing'), { kind: 'ongoing', amount: 5, type: 'fire', who: 'target' });
    assert.deepEqual(notAutomated, []);
  });

  // GRIND w12 RAISED this row, with the reason: the guarantee it was written for — nothing silent — still holds, but
  // "NOT AUTOMATED end to end" no longer does. "In this form, …" is now the form's own clock (move.speedAndModes),
  // `fly 6 (hover, maximum altitude 2)` is a mode and a second mode, and `insubstantial` is a head the conjunct
  // condition reader takes after `gain`. With the benefits read, "You can end the effect as a minor action" has
  // something to retime, so S6 folds it in and the seat may drop the form for a minor action exactly as the card
  // says. Three of the four old notes became effects. What stays REPORTED is the form entry (`stance.entry`), the
  // altitude the flat map does not model (`none.unmodeled`), and the COST — "can't take standard actions" is an
  // action restriction the engine has no state for, so the seat still gets these benefits without paying it. That
  // gap is loud, which is the whole point of the row.
  it('Shed Body: the "being of thought" benefits read under the form\'s clock; the form entry, the altitude and the standard-action COST are all REPORTED, none silent', () => {
    const { def, notAutomated } = compile(card({
      name: 'Shed Body', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', usage: 'daily',
      level: 12, keywords: ['psionic'],
      effectLine: "You become a being of thought until the end of the encounter. In this form, you are insubstantial, gain fly 6 (hover, maximum altitude 2) and a +2 power bonus to AC and Reflex, and can't take standard actions. You can end the effect as a minor action.",
    }), { level: 12 });
    const formClock = { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'stance' };
    assert.deepEqual(def.effect, [
      { kind: 'defenseBonus', value: 2, which: ['ac', 'ref'], duration: formClock, who: 'self' },
      { kind: 'moveMode', mode: 'fly', value: 6, duration: formClock, who: 'self' },
      { kind: 'moveMode', mode: 'hover', duration: formClock, who: 'self' },
      { kind: 'condition', condition: 'insubstantial', duration: formClock, who: 'self' },
    ]);
    assert.deepEqual(notAutomated, [
      'You become a being of thought until the end of the encounter',
      'maximum altitude 2',
      "can't take standard actions",
    ]);
  });

  it('Vengeful Storm Rage: the rage is entered and the lightning tick is a repeat at the start of each of the barbarian\'s turns, on the rage\'s clock (coverage batch 1)', () => {
    const { def, notAutomated } = compile(card({
      name: 'Vengeful Storm Rage', attackType: 'Close burst 1', rangeLine: 'Close burst 1', usage: 'daily',
      className: 'Barbarian', level: 5, keywords: ['lightning', 'primal', 'rage', 'weapon'], target: 'Each enemy in burst', attackLine: 'Strength vs. AC',
      hitLine: '2[W] + Strength modifier lightning damage.', missLine: 'Half damage.',
      effectLine: 'You enter the rage of the vengeful storm. Until the rage ends, at the start of each of your turns, each enemy adjacent to you takes 3 lightning damage.',
      targetDefense: 'AC', computedAttackBonus: 12, computedDamageExpression: '2d10+4',
    }), { level: 5 });
    assert.deepEqual(def.effect[0], { kind: 'stance', label: 'vengeful storm', modifiers: [], form: 'rage', sourcePower: 'Vengeful Storm Rage' });
    assert.deepEqual(notAutomated, []);
    assert.deepEqual(def.effect[1], { kind: 'grantTrigger', who: 'self', duration: 'stance', trigger: {
      when: 'startOfTurn', who: 'self', then: { effects: [{ kind: 'damage', damage: { dice: '3', type: ['lightning'], auto: true }, who: 'eachAdjacentEnemy' }] },
      actionCost: 'none', auto: true, label: 'Vengeful Storm Rage', feature: 'vengefulStormRage',
    } });
    assert.equal(def.effect.length, 2, 'no lightning packet when the rage begins');
  });
});

// ── S7 (Phase 7): companions, summons and conjurations on a real card ─────
//
// Every card below is the compendium's, printed with `node scripts/qa-tmp/card.mjs "<name>"`; the summon and
// conjuration cards get their special commands, Intrinsic Nature and Symbiosis through `companionLinesFrom`,
// exactly the way the audit and the delve's Start read them. A row asserts what the compiler ACTUALLY returns,
// notes included; a reading that comes back silently wrong is recorded as a commented-out row, never pinned.

const SHAMAN = { str: 10, con: 14, dex: 12, int: 16, wis: 18, cha: 10 } as Record<AbilityKey, number>;

/** The S7 compile: the same helper as `compile`, plus the implement enhancement a summon's commands ride. */
const compileS7 = (
  input: PcPowerInput,
  ctx: { level?: number; abilities?: Record<AbilityKey, number>; implementEnhancement?: number } = {},
): { def: PowerDef; notAutomated: string[] } =>
  compilePcPower(input, {
    level: ctx.level ?? 5,
    abilities: ctx.abilities ?? SHAMAN,
    ...(ctx.implementEnhancement != null ? { implementEnhancement: ctx.implementEnhancement } : {}),
  });

describe('S7 — summon.spiritCompanion: the shaman cards that route through the spirit', () => {
  it("Spirit's Shield: \"Melee spirit 1\" makes the attack from the spirit, the trigger is filtered to the spirit's neighbours, and the heal is measured to the spirit", () => {
    const { def, notAutomated } = compileS7(card({
      name: "Spirit's Shield", usage: 'At-Will', actionType: 'Opportunity Action', attackType: 'Melee spirit 1', rangeLine: 'Melee spirit 1',
      className: 'Shaman', keywords: ['Healing', 'Implement', 'Primal', 'Spirit'], target: 'The triggering enemy',
      attackLine: 'Wisdom vs. Reflex', hitLine: 'Wisdom modifier damage.',
      effectLine: 'One ally within 5 squares of your spirit companion regains hit points equal to your Wisdom modifier.',
      triggerLine: 'An enemy leaves a square adjacent to your spirit companion without shifting',
      targetDefense: 'Reflex', computedAttackBonus: 7, type: 'Feature',
    }));
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, origin: 'spirit' });
    assert.equal(def.trigger?.when, 'enemyLeavesAdjacent');
    // 0.8.353 (O-MOVE-HEADS): "without shifting" — a shift (a move, RC p.314) never answers it.
    assert.deepEqual(def.trigger?.filter, { adjacentToCompanion: true, notShift: true });
    // 0.8.308: a HEALING-keyword card's heal carries `allowUnconscious` (RC p.87).
    assert.deepEqual(def.effect, [{ kind: 'heal', amount: 4, who: 'oneAllyWithin5OfCompanion', allowUnconscious: true }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Wrath of Winter: the Hit line teleports the SPIRIT beside the target, after the cold damage', () => {
    const { def, notAutomated } = compileS7(card({
      name: 'Wrath of Winter', usage: 'At-Will', actionType: 'Standard action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
      className: 'Shaman', level: 1, keywords: ['Cold', 'Implement', 'Primal', 'Teleportation'], target: 'One creature',
      attackLine: 'Wisdom vs. Fortitude',
      hitLine: '1d10 + Wisdom modifier cold damage. You can teleport your spirit companion to a space adjacent to the target.\rLevel 21: 2d10 + Wisdom modifier cold damage.',
      targetDefense: 'Fortitude', computedAttackBonus: 6, type: 'Attack',
    }), { level: 1 });
    assert.deepEqual(def.hit, [
      { kind: 'damage', damage: { dice: '1d10', ability: 'wis', type: ['cold'] } },
      { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'companion' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  // Coverage batch 3 (step 0): the three riders "landed" as extra damage on the power's target the moment the power was
  // used (6d6 on a Hit it had not earned) — a body whose head no reader takes is not applied now; the heads stay reported.
  it('Spirit Cascade: each counting head ("The first/second/third time any ally hits…") is REPORTED — the engine has no counter for it — and its extra damage is not dealt at once', () => {
    const { def, notAutomated } = compileS7(card({
      name: 'Spirit Cascade', usage: 'Daily', actionType: 'Standard action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
      className: 'Shaman', level: 1, keywords: ['Implement', 'Primal'], target: 'One creature', attackLine: 'Wisdom vs. Reflex',
      hitLine: '2d10 + Wisdom modifier damage.',
      effectLine: 'The first time any ally hits an enemy adjacent to your spirit companion, the attack deals 1d6 extra damage to that enemy. The second time any ally hits an enemy adjacent to your spirit companion, the attack deals 2d6 extra damage to that enemy. The third time any ally hits an enemy adjacent to your spirit companion, the attack deals 3d6 extra damage to that enemy. This effect ends after the third attack hits or at the end of the encounter.',
      targetDefense: 'Reflex', computedAttackBonus: 6, type: 'Attack',
    }), { level: 1 });
    assert.deepEqual(def.effect.filter(e => e.kind === 'damage'), []);
    assert.deepEqual(notAutomated, [
      'The first time any ally hits an enemy adjacent to your spirit companion to that enemy',
      'The second time any ally hits an enemy adjacent to your spirit companion to that enemy',
      'The third time any ally hits an enemy adjacent to your spirit companion to that enemy',
      'This effect ends after the third attack hits or at the end of the encounter',
    ]);
  });

  it("Stalker's Strike: the spirit-origin attack compiles; the flanking grant the engine has no slot for is REPORTED, not dropped", () => {
    const { def, notAutomated } = compileS7(card({
      name: "Stalker's Strike", usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee spirit 1', rangeLine: 'Melee spirit 1',
      className: 'Shaman', level: 1, keywords: ['Implement', 'Primal', 'Spirit'], target: 'One creature',
      attackLine: 'Wisdom vs. Fortitude. If the target is bloodied, you gain a bonus to the attack roll equal to one-half your Intelligence modifier.',
      hitLine: '1d10 + Wisdom modifier damage. Until the end of your next turn, your spirit companion can flank with you and your allies.\rLevel 21: 2d10 + Wisdom modifier damage.',
      targetDefense: 'Fortitude', computedAttackBonus: 6, type: 'Attack',
    }), { level: 1 });
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, origin: 'spirit' });
    assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '1d10', ability: 'wis', type: [] } }]);
    assert.deepEqual(notAutomated, ['Until the end of your next turn, your spirit companion can flank with you and your allies']);
  });

  it('Protecting Strike: "each ally adjacent to your spirit companion gains temporary hit points equal to your Constitution modifier" is a temp-hp grant measured to the spirit', () => {
    const { def, notAutomated } = compileS7(card({
      name: 'Protecting Strike', usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee spirit 1', rangeLine: 'Melee spirit 1',
      className: 'Shaman', level: 1, keywords: ['Implement', 'Primal', 'Spirit'], target: 'One creature', attackLine: 'Wisdom vs. Will',
      hitLine: '1d8 + Wisdom modifier damage, and each ally adjacent to your spirit companion gains temporary hit points equal to your Constitution modifier.\rLevel 21: 2d8 + Wisdom modifier damage.',
      targetDefense: 'Will', computedAttackBonus: 6, type: 'Attack',
    }), { level: 1 });
    assert.deepEqual(def.hit[1], { kind: 'heal', tempHp: 2, who: 'eachAllyAdjacentToCompanion' });
    assert.deepEqual(notAutomated, []);
  });

  it('Flashing Spirit: "Close burst spirit 1" bursts from the SPIRIT, not from the shaman', () => {
    const { def } = compileS7(card({
      name: 'Flashing Spirit', usage: 'Encounter', actionType: 'Standard action', attackType: 'Close burst spirit 1', rangeLine: 'Close burst spirit 1',
      className: 'Shaman', level: 7, keywords: ['Implement', 'Primal', 'Spirit'], target: 'Each enemy in burst', attackLine: 'Wisdom vs. Reflex',
      hitLine: '1d10 + Wisdom modifier damage.',
      effectLine: 'While any ally is adjacent to your spirit companion, he or she gains a +2 bonus to damage rolls for each enemy you hit with this attack. This effect lasts until the end of your next turn.',
      targetDefense: 'Reflex', computedAttackBonus: 10, type: 'Attack',
    }), { level: 7 });
    assert.deepEqual(def.area, { kind: 'closeBurst', size: 1, origin: 'spirit' });
  });

  it('Predator Strike: "Melee beast 1" (24 ranger cards) makes the attack from the BEAST\'s square', () => {
    const { def } = compileS7(card({
      name: 'Predator Strike', usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee beast 1', rangeLine: 'Melee beast 1',
      className: 'Ranger', level: 1, keywords: ['Beast', 'Martial'], target: 'One creature adjacent to you',
      attackLine: "Beast's attack bonus vs. AC",
      hitLine: "1[B] + beast's Strength modifier + your Wisdom modifier damage.\rIncrease damage to 2[B] + beast's Strength modifier + your Wisdom modifier at 21st level.",
      targetDefense: 'AC', computedAttackBonus: 6, type: 'Attack',
    }), { level: 1 });
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, origin: 'beast' });
    // ── silently wrong: recorded, NOT pinned ──────────────────────────────
    // The beast's damage die "1[B]" has no reader: `def.hit` comes back EMPTY with `notAutomated` EMPTY, so the whole
    // Hit line of every "Melee beast 1" card vanishes without a note. The row this stage would have written:
    // assert.deepEqual(def.hit, [{ kind: 'damage', damage: { dice: '1d8', ability: 'str', type: [] } }]);
  });
});

describe('S7 — summon.summon: the summon compiled from its own card', () => {
  it('Summon Fire Warrior: the stat line, the two special commands as cards paid from the summoner\'s budget, and the defence bonuses as the summon\'s modifiers', () => {
    const fields = {
      ' Standard action': 'Melee 1; targets one creature; Intelligence vs. Reflex; 1d8 + Intelligence modifier fire damage.',
      ' Opportunity Attack': 'Melee 1; targets one creature; Intelligence vs. Reflex; 1d8 + Intelligence modifier fire damage.',
    };
    const { def, notAutomated } = compileS7({
      ...card({
        name: 'Summon Fire Warrior', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
        className: 'Wizard', level: 1, keywords: ['Arcane', 'Fire', 'Implement', 'Summoning'], type: 'Attack',
        effectLine: 'You summon a Medium fire warrior in an unoccupied square within range. The fire warrior has a speed of fly 6 (hover). It has a +2 bonus to AC and a +2 bonus to Fortitude. You can give the fire warrior the following special commands.',
      }),
      ...companionLinesFrom(fields),
    }, { level: 1, implementEnhancement: 2 });
    const s = def.effect[0] as Extract<Effect, { kind: 'summon' }>;
    assert.equal(s.label, 'fire warrior');
    assert.deepEqual(s.monster.speeds, { fly: 6, hover: true });
    assert.deepEqual(s.monster.powers.map(pw => pw.action), ['standard', 'opportunity']);
    // The summoner's half level (0 at L1), Intelligence modifier (+3) and implement enhancement (+2).
    assert.deepEqual(s.monster.powers[1].attack, { vs: 'ref', bonus: 5, kind: 'melee', implement: true });
    assert.deepEqual(s.monster.modifiers?.map(m => m.defenses?.[0]), ['ac', 'fort']);
    assert.deepEqual(notAutomated, []);
  });

  it('Summon Shadow Serpent: a summon with NO stat line and NO commands — the summoning rules fill the blanks, the surge is paid, and the summoning-rules sentences are structure', () => {
    const { def, notAutomated } = compileS7(card({
      name: 'Summon Shadow Serpent', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
      className: 'Wizard', level: 2, keywords: ['Arcane', 'Shadow', 'Summoning'], type: 'Utility',
      effectLine: "You summon a shadow serpent in an unoccupied square within range. The creature is an ally to you and your allies.\r\tThe serpent lacks actions of its own. Instead, you spend actions to command it mentally, choosing from the actions in its description. You don't need line of effect to the serpent to command it. When you command the serpent, the two of you share knowledge but not senses.\r\tWhen the serpent makes a check, you make the roll using your game statistics, not including temporary bonuses or penalties.\r\tThe serpent lasts until it drops to 0 hit points, at which point you lose a healing surge (or hit points equal to your healing surge value if you have no surges left). Otherwise, it lasts until you dismiss it as a minor action or until the end of the encounter.",
    }), { level: 2 });
    const s = def.effect[0] as Extract<Effect, { kind: 'summon' }>;
    assert.equal(s.label, 'shadow serpent');
    assert.deepEqual(s.monster.powers, []);
    assert.deepEqual(s.shared, { hp: 'bloodied', defenses: 'owner', loseSurgeOnDrop: true });
    // S7 fix stage: the two summoning-rules sentences ("lasts until it drops to 0 hit points… you lose a healing
    // surge", "Otherwise, it lasts until you dismiss it as a minor action") are the engine's own rules — structure.
    assert.deepEqual(notAutomated, []);
  });

  it('Summon Mind Weirds: three weirds with phasing and the surge held to the last of them; the prey rules and the corpus\'s "all summoned weirds can take that action" is commandAll', () => {
    const { def, notAutomated } = compileS7(card({
      name: 'Summon Mind Weirds', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
      className: 'Psion', level: 19, keywords: ['Augmentable', 'Implement', 'Psionic', 'Psychic', 'Summoning'], type: 'Attack',
      effectLine: "You summon three Medium mind weirds in unoccupied squares within range. Choose one enemy adjacent to each weird to become the weird's prey until the end of the encounter. Each weird must have a different creature as its prey. A weird has speed 8 and phasing, and is insubstantial to creatures other than its prey. Until all the weirds summoned by this power are reduced to 0 hit points, you do not lose the healing surge lost when a creature you summon drops to 0 hit points. When a weird's prey drops to 0 hit points, the weird disappears. When you use a standard action or a minor action to issue a command to a weird, all summoned weirds can take that action. You can give a weird the following special commands.",
    }), { level: 19 });
    const s = def.effect[0] as Extract<Effect, { kind: 'summon' }>;
    assert.equal(s.count, 3);
    assert.equal(s.monster.speed, 8);
    assert.deepEqual(s.monster.passives?.traits, ['phasing']);
    assert.equal(s.shared?.loseSurgeOnLast, true);
    // S7 fix stage: the corpus's "all summoned weirds can take that action" is the commandAll spelling too.
    assert.equal(s.commandAll, true);
    assert.ok(!notAutomated.some(n => /can take that action/.test(n)), notAutomated.join(' | '));
    assert.equal(notAutomated.length, 4);
  });

  it('Summon Guard Drake: "On the turn you summon the drake, you give the first command as part of using this power" is the free first command; the Instinctive Effect becomes the Intrinsic Nature', () => {
    const fields = {
      '  Standard action': 'Melee 1; targets one creature; Wisdom vs. Reflex; 1d8 + Wisdom modifier damage, and the target is marked by the drake until the end of your next turn.',
      ' Instinctive Effect': "If you haven't given the drake any commands by the end of your turn, it moves its speed to a square adjacent to the character it guards. If it ends adjacent to any enemies, those enemies are marked by the drake until the end of your next turn.",
    };
    const { def, notAutomated } = compileS7({
      ...card({
        name: 'Summon Guard Drake', usage: 'Daily', actionType: 'Standard action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
        className: 'Druid', level: 5, keywords: ['Implement', 'Primal', 'Summoning'], type: 'Attack',
        effectLine: 'You summon a Small guard drake in an unoccupied square within range. Choose yourself or an ally as the character the drake guards. The drake has speed 6. You can give the drake the following special commands. On the turn you summon the drake, you give the first command as part of using this power.',
      }),
      ...companionLinesFrom(fields),
    }, { level: 5, implementEnhancement: 2 });
    const s = def.effect[0] as Extract<Effect, { kind: 'summon' }>;
    assert.equal(s.firstCommandFree, true);
    assert.equal(s.monster.size, 'small');
    assert.deepEqual(s.monster.powers.map(pw => pw.action), ['standard']);
    assert.deepEqual(s.intrinsic, [{ kind: 'move', squares: 'speed', who: 'target' }]); // Unknown enemy-selection condition must not mark an arbitrary target.
    assert.ok(notAutomated.includes('Choose yourself or an ally as the character the drake guards'), notAutomated.join(' | '));
    assert.ok(notAutomated.some(n => n.startsWith('Intrinsic Nature: ')), notAutomated.join(' | '));
  });

  it("Summon Warlock's Ally: the pact creature is summoned with the rules' blanks; the stat block lives on the class feature, so the POWER card compiles clean", () => {
    const { def, notAutomated } = compileS7(card({
      name: "Summon Warlock's Ally", usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
      className: 'Warlock', keywords: ['Arcane', 'Summoning'], type: 'Attack',
      effectLine: "You summon a creature associated with your pact in an unoccupied space within range. The creature is an ally to you and your allies.\r   The creature lacks actions of its own. Instead, you spend actions to command it mentally, choosing from the actions in the creature's description. You must have line of effect to the creature to command it. When you command the creature, you and the creature share knowledge but not senses.\r   When the creature makes a check, you make the roll using your game statistics, not including any temporary bonuses or penalties.\r   The creature lasts until it drops to 0 hit points, at which point you lose a healing surge (or hit points equal to your surge value if you have no surges left). Otherwise, it lasts until you dismiss it as a minor action or until the end of the encounter.",
    }));
    const s = def.effect[0] as Extract<Effect, { kind: 'summon' }>;
    assert.equal(s.label, 'creature associated with your pact');
    assert.deepEqual(s.monster.powers, []);
    // S7 fix stage: the summoning-rules sentences are structure; the pact note lives on the class feature.
    assert.deepEqual(notAutomated, []);
  });
});

describe('S7 — summon.conjuration: the conjuration compiled from its own card', () => {
  it('Mage Hand: the " Move Action" command line becomes the conjuration\'s move (5 squares for a move action); the other two command lines and the object prose are REPORTED', () => {
    const fields = {
      ' Free Action': 'The hand drops the object it is holding.',
      ' Move Action': 'The hand moves up to 5 squares in any direction, carrying the object it holds.',
      ' Minor Action': 'The hand picks up or manipulates an object weighing 20 pounds or less. It can hold only one object at a time.',
    };
    const { def, notAutomated } = compileS7({
      ...card({
        name: 'Mage Hand', usage: 'At-Will', actionType: 'Minor Action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
        className: 'Wizard', keywords: ['Arcane', 'Conjuration'], type: 'Feature',
        sustainLine: 'Sustain Minor: The hand persists until the end of your next turn.',
        effectLine: 'You conjure a spectral, floating hand in an unoccupied square within range. The hand lasts until the end of your next turn or until you use this power again. If you are holding an object when you use this power, the hand can move the object into a pack, a pouch, a sheath, or a similar container and simultaneously move any one object carried or worn anywhere on your body into your hand. While the hand persists, you can take the following actions.',
      }),
      ...companionLinesFrom(fields),
    }, { level: 1 });
    const cj = def.effect[0] as Extract<Effect, { kind: 'conjure' }>;
    assert.equal(cj.kind, 'conjure');
    assert.equal(cj.duration, 'sustainMinor');
    assert.deepEqual(cj.move, { squares: 5, cost: 'move' });
    assert.deepEqual(notAutomated, [
      'Mage Hand: Free Action: The hand drops the object it is holding.',
      'Mage Hand: Minor Action: The hand picks up or manipulates an object weighing 20 pounds or less. It can hold only one object at a time.',
      'If you are holding an object when you use this power, the hand can move the object into a pack, a pouch, a sheath',
      'a similar container and simultaneously move any one object carried or worn anywhere on your body into your hand',
      'While the hand persists, you can take the following actions',
    ]);
  });

  it('Shadow Ally: the illusory duplicate lasts the encounter, moves 5 as part of a move action and is destroyed by any damage using the owner\'s defenses; the defence bonus it grants is REPORTED', () => {
    const { def, notAutomated } = compileS7(card({
      name: 'Shadow Ally', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
      className: 'Battlemind', level: 10, keywords: ['Conjuration', 'Illusion', 'Psionic'], type: 'Utility',
      effectLine: 'You conjure an illusory duplicate of yourself in an unoccupied square within range. The duplicate lasts until the end of the encounter. You gain a +4 power bonus to all defenses against any attack that doesn\'t include both you and the duplicate. As part of a move action, you can move the duplicate 5 squares.\rThe duplicate can be targeted by melee attacks and ranged attacks, although it lacks hit points. The duplicate disappears if a melee or a ranged attack deals any damage to it.',
    }), { level: 10 });
    const cj = def.effect[0] as Extract<Effect, { kind: 'conjure' }>;
    assert.equal(cj.duration, 'encounter');
    assert.deepEqual(cj.move, { squares: 5, cost: 'move' });
    assert.deepEqual(cj.attackable, { defenses: 'owner', threshold: 1 });
    assert.deepEqual(notAutomated, ["You gain a +4 power bonus to all defenses against any attack that doesn't include both you and the duplicate"]);
  });

  it('Wall of Fire: an "Area wall 8 within 10 squares" conjuration keeps the wall as its SHAPE, sustains on a minor, and burns whoever starts a turn beside it', () => {
    const { def, notAutomated } = compileS7(card({
      name: 'Wall of Fire', usage: 'Daily', actionType: 'Standard action', attackType: 'Area wall 8 within 10 squares', rangeLine: 'Area wall 8 within 10 squares',
      className: 'Wizard', level: 9, keywords: ['Arcane', 'Conjuration', 'Fire', 'Implement'], type: 'Attack',
      sustainLine: 'Sustain Minor: The wall persists until the end of your next turn.',
      effectLine: 'You conjure a wall of fire that lasts until the end of your next turn. The wall can be up to 4 squares high. Any creature that starts its turn adjacent to the wall takes 1d6 + Intelligence modifier fire damage. Any creature that enters the wall or starts its turn there takes 3d6 + Intelligence modifier fire damage (a creature can take this damage only once per turn). The wall blocks line of sight. Each square of movement that includes one or more squares of the wall costs 3 extra squares of movement.',
    }), { level: 9 });
    const cj = def.effect[0] as Extract<Effect, { kind: 'conjure' }>;
    assert.deepEqual(cj.shape, { kind: 'wall', length: 8, within: 10 });
    assert.equal(cj.duration, 'sustainMinor');
    assert.deepEqual(cj.aura, { radius: 1, effects: { onStartTurn: [{ kind: 'damage', damage: { dice: '1d6', ability: 'int', type: ['fire'], auto: true } }], filter: 'creature' } });
    assert.deepEqual(notAutomated, [
      'The wall can be up to 4 squares high',
      'The wall blocks line of sight',
      'Each square of movement that includes one or more squares of the wall costs 3 extra squares of movement',
    ]);
    // ── silently wrong: recorded, NOT pinned ──────────────────────────────
    // "Any creature that enters the wall or starts its turn there takes 3d6 + Intelligence modifier fire damage (a
    // creature can take this damage only once per turn)." is consumed WHOLE by the usage folder, which reads the
    // parenthetical as the card's own once-per-turn limit (`def.oncePerTurn === true`). The 3d6 tick — the wall's
    // real damage — leaves neither an effect nor a note. Parsed on its own the same sentence yields
    //   [{ kind: 'damage', damage: { dice: '3d6', ability: 'int', type: ['fire'], auto: true }, who: 'target' }]
    //   + notAutomated ['a creature can take this damage only once per turn'].
  });
});

// ── S8a (Phase 8): the long tail — the named cards ────────────────────────
// Every card below is the compendium's own text (`node scripts/qa-tmp/card.mjs "<name>"`), pasted whole; the
// abilities are a plausible build for the class, chosen so the numbers the grammar reads out of the sheet differ
// from one another (a push of "Intelligence modifier or Wisdom modifier" proves nothing when the two are equal).

describe('S8a — the long tail: the named cards', () => {
  const WARLORD8 = { str: 20, con: 12, dex: 13, int: 16, wis: 12, cha: 14 } as Record<AbilityKey, number>;
  const AVENGER8 = { str: 13, con: 12, dex: 14, int: 11, wis: 18, cha: 10 } as Record<AbilityKey, number>;
  const DRUID8 = { str: 16, con: 14, dex: 12, int: 10, wis: 20, cha: 13 } as Record<AbilityKey, number>;
  const BARD8 = { str: 12, con: 14, dex: 16, int: 13, wis: 11, cha: 22 } as Record<AbilityKey, number>;
  const DOOMSAYER8 = { str: 10, con: 16, dex: 13, int: 14, wis: 12, cha: 22 } as Record<AbilityKey, number>;
  const PSION8 = { str: 10, con: 14, dex: 15, int: 24, wis: 12, cha: 18 } as Record<AbilityKey, number>;
  const BATTLEMIND8 = { str: 16, con: 20, dex: 13, int: 11, wis: 12, cha: 14 } as Record<AbilityKey, number>;
  const PALADIN8 = { str: 16, con: 13, dex: 10, int: 11, wis: 12, cha: 20 } as Record<AbilityKey, number>;
  const KEEPER8 = { str: 16, con: 14, dex: 12, int: 16, wis: 14, cha: 18 } as Record<AbilityKey, number>;
  const MARSHAL8 = { str: 20, con: 14, dex: 12, int: 11, wis: 14, cha: 10 } as Record<AbilityKey, number>;

  it('Driving Volley: "equal to your Intelligence modifier or Wisdom modifier" is the HIGHER of the two, and the ally beside the pushed target swings', () => {
    const { def, notAutomated } = compile(card({
      name: 'Driving Volley', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', className: 'Warlord', usage: 'Daily', level: 15,
      keywords: ['Martial', 'Weapon'], target: 'One, two, or three creatures', attackLine: 'Strength vs. AC',
      hitLine: '2[W] + Strength modifier damage, and you push the target a number of squares equal to your Intelligence modifier or Wisdom modifier. If the target ends the push adjacent to one of your allies, that ally can make a melee basic attack against the target as an opportunity action.',
      targetDefense: 'AC', computedAttackBonus: 20, computedDamageExpression: '2d8+5',
    }), { abilities: WARLORD8, level: 15 });
    // Int 16 → +3 beats Wis 12 → +1, so the push is 3 squares — the choice is the character's, and the sheet
    // already knows which way it goes.
    assert.deepEqual(find(def.hit, 'forcedMove'), { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' });
    const gate = find(def.hit, 'when');
    assert.deepEqual(gate.predicate, { kind: 'ally.adjacentTo', who: 'target' });
    assert.deepEqual(gate.then.map(e => e.kind), ['usePower']);
    assert.deepEqual(notAutomated, []);
  });

  it('Thunder and Echo: the [W] head and the "plus 1d10 thunder damage" packet are two packets on one swing, and the close-burst secondary still compiles', () => {
    const { def, notAutomated } = compile(card({
      name: 'Thunder and Echo', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Avenger', usage: 'Daily', level: 1,
      keywords: ['Divine', 'Thunder', 'Weapon'], target: 'One creature', attackLine: 'Wisdom vs. AC',
      hitLine: '1[W] + Wisdom modifier damage plus 1d10 thunder damage.', missLine: 'Half damage.',
      effectLine: 'Make a secondary attack that is a close burst 2.',
      secondaryAttackLine: 'Wisdom vs. Fortitude', secondaryTargetLine: 'Each enemy in burst other than the primary target',
      secondaryHitLine: '1d6 + Wisdom modifier thunder damage, and you push the secondary target 2 squares.',
      targetDefense: 'AC', computedAttackBonus: 6,
    }), { abilities: AVENGER8, level: 1 });
    // The head is the weapon packet (the Thunder keyword types it); the "plus" packet is typed extra damage on the
    // same swing, so it is `extra: true` and never a second attack.
    assert.deepEqual(def.hit, [
      // 0.8.330 (lane pn-wrong-auto-3): the head is UNTYPED — the Thunder keyword is the 1d10 thunder's (PHB p.55: the
      // keyword follows the damage); the keyword fallback had typed the weapon damage too.
      { kind: 'damage', damage: { weaponDice: 1, ability: 'wis', type: [], halfOnMiss: true } },
      { kind: 'damage', damage: { dice: '1d10', type: ['thunder'], auto: true, extra: true }, who: 'target' },
    ]);
    assert.ok(def.secondary, 'the secondary stage compiles off the deeper-indented keys');
    assert.equal(def.secondary!.attack?.vs, 'fort');
    assert.deepEqual(find(def.secondary!.hit, 'forcedMove'), { kind: 'forcedMove', move: 'push', squares: 2, who: 'target' });
    assert.deepEqual(notAutomated, []);
  });

  it('Tag Quarry: a Hit head that forgot the word "damage" is ONE packet plus the designate, and the thrown-weapon requirement stays manual', () => {
    const { def, notAutomated } = compile(card({
      name: 'Tag Quarry', attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon', className: 'Borderlands Marshal',
      usage: 'Encounter', level: 11, keywords: ['Martial', 'Weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: "2[W] + Strength modifier, and you can designate the target as your quarry as if you had used the Hunter's Quarry class feature.",
      requirementLine: 'You must be wielding a heavy thrown weapon to use this power at range.',
      targetDefense: 'AC', computedAttackBonus: 16,
    }), { abilities: MARSHAL8, level: 11 });
    // The word is restored once, before the head is read: one packet, never a second one built out of the tail.
    assert.deepEqual(def.hit, [
      { kind: 'damage', damage: { weaponDice: 2, ability: 'str', type: [] } },
      { kind: 'designate', which: 'quarry', who: 'target' },
    ]);
    assert.deepEqual(def.requires, { kind: 'manual', label: 'You must be wielding a heavy thrown weapon to use this power at range.' });
    assert.deepEqual(notAutomated, []);
  });

  it('Retributive Strike: the three-ability Hit head is ONE packet and reports nothing — the sheet already chose the ability', () => {
    const { def, notAutomated } = compile(card({
      name: 'Retributive Strike', attackType: 'Melee weapon', rangeLine: 'Melee weapon', actionType: 'Immediate Reaction',
      className: 'Keeper of the Past', usage: 'Encounter', level: 11, keywords: ['Primal', 'Weapon'],
      target: 'The triggering enemy', attackLine: 'Charisma modifier, Strength modifier, or Wisdom modifier vs. Will',
      triggerLine: 'An enemy within your reach hits you or an ally adjacent to you',
      hitLine: '1[W] + Charisma modifier, Strength modifier, or Wisdom modifier damage, and you and your allies gain a power bonus to melee damage rolls against the target equal to your Intelligence modifier until the end of your next turn.',
      targetDefense: 'Will', computedAttackBonus: 14, computedDamageExpression: '1d8+4',
    }), { abilities: KEEPER8, level: 11 });
    // The ability list's comma is NOT the "and the …" boundary: `restoreDamageWord` leaves it alone, so the head
    // stays one packet and no fragment ("Strength modifier", "or Wisdom modifier") is left over.
    assert.deepEqual(def.hit.filter(e => e.kind === 'damage'), [{ kind: 'damage', damage: { dice: '1d8+4', type: [], weaponHead: true } }]);
    assert.equal(find(def.hit, 'modifier').modifier.applies, 'damage');
    assert.deepEqual(notAutomated, []);
    // ── silently wrong: recorded, NOT pinned ──────────────────────────────
    // Without a sheet `computedDamageExpression` the same head compiles to
    //   { weaponDice: 1, ability: 'cha', flat: <Str mod + Wis mod>, type: [] }
    // — the choice list is folded the way "A + B" is (Session E), so the two abilities NOT chosen are added in.
    // The damage rider is also narrower than the print: "you and your allies … to melee damage rolls against the
    // target" compiles as one `modifier` on `who: 'self'`, neither aimed at the target nor melee-only.
  });

  it('Primal Roar: "knocked prone and deafened until the end of your next turn" is the fall AND the condition, and the clock belongs to the deafness', () => {
    const { def, notAutomated } = compile(card({
      name: 'Primal Roar', attackType: 'Close blast 5', rangeLine: 'Close blast 5', className: 'Druid', usage: 'Encounter', level: 23,
      keywords: ['Beast Form', 'Implement', 'Primal', 'Psychic'], target: 'Each enemy in blast', attackLine: 'Wisdom vs. Will',
      hitLine: '2d8 + Wisdom modifier psychic damage, and the target is knocked prone and deafened until the end of your next turn.',
      targetDefense: 'Will', computedAttackBonus: 26,
    }), { abilities: DRUID8, level: 23 });
    assert.deepEqual(def.hit, [
      { kind: 'damage', damage: { dice: '2d8', ability: 'wis', type: ['psychic'] } },
      { kind: 'knockProne', who: 'target' },
      { kind: 'condition', condition: 'deafened', duration: 'eont', who: 'target' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  it('Long Fall into Darkness: the stun keeps its own next-turn clock and the fall after it is not swallowed; the Miss dazes', () => {
    const { def, notAutomated } = compile(card({
      name: 'Long Fall into Darkness', attackType: 'Ranged 20', rangeLine: 'Ranged 20', className: 'Doomsayer', usage: 'Daily', level: 20,
      keywords: ['Arcane', 'Fear', 'Illusion', 'Implement', 'Psychic'], target: 'One creature', attackLine: 'Charisma or Constitution vs. Will',
      hitLine: '4d8 + Charisma or Constitution modifier psychic damage, and the target is stunned until the end of its next turn and knocked prone.',
      missLine: 'Half damage, and the target is dazed until the end of its next turn.',
      targetDefense: 'Will', computedAttackBonus: 24,
    }), { abilities: DOOMSAYER8, level: 20 });
    assert.deepEqual(def.hit.slice(1), [
      { kind: 'knockProne', who: 'target' },
      { kind: 'condition', condition: 'stunned', duration: 'eotnt', who: 'target' },
    ]);
    assert.deepEqual(def.miss, [{ kind: 'condition', condition: 'dazed', duration: 'eotnt', who: 'target' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Fraught with Failure: "immobilized (save ends) and weakened (save ends)" is one list under one clock; the Miss puts both on the turn clock', () => {
    const { def, notAutomated } = compile(card({
      name: 'Fraught with Failure', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Bard', usage: 'Daily', level: 25,
      keywords: ['Arcane', 'Charm', 'Psychic', 'Weapon'], target: 'One creature', attackLine: 'Charisma vs. AC',
      hitLine: '2[W] + Charisma modifier psychic damage, and the target is immobilized (save ends) and weakened (save ends).',
      missLine: 'Half damage, and the target is immobilized and weakened until the end of your next turn.',
      targetDefense: 'AC', computedAttackBonus: 30,
    }), { abilities: BARD8, level: 25 });
    assert.deepEqual(def.hit.slice(1), [
      { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' },
    ]);
    assert.deepEqual(def.miss, [
      { kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'target' },
      { kind: 'condition', condition: 'weakened', duration: 'eont', who: 'target' },
    ]);
    assert.deepEqual(notAutomated, []);
  });

  it('Microcosm: three (save ends) conditions off one Hit line, and the Effect line reports the clock it cannot keep', () => {
    const { def, notAutomated } = compile(card({
      name: 'Microcosm', attackType: 'Ranged 20', rangeLine: 'Ranged 20', className: 'Psion', usage: 'Daily', level: 29,
      keywords: ['Implement', 'Psionic', 'Psychic'], target: 'One creature', attackLine: 'Intelligence vs. Will',
      hitLine: '5d8 + Intelligence modifier psychic damage, and the target is deafened (save ends), blinded (save ends), and slowed (save ends).',
      missLine: 'Half damage, and the target is blinded (save ends).',
      effectLine: "Until the power's effects end on the target, you can slide it a number of squares equal to your Charisma modifier as a minor action once per round.",
      targetDefense: 'Will', computedAttackBonus: 32,
    }), { abilities: PSION8, level: 29 });
    assert.deepEqual(def.hit.slice(1), [
      { kind: 'condition', condition: 'deafened', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'blinded', duration: 'saveEnds', who: 'target' },
      { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' },
    ]);
    assert.deepEqual(def.miss, [{ kind: 'condition', condition: 'blinded', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(notAutomated, ["Until the power's effects end on the target once per round"]);
    // ── silently wrong: recorded, NOT pinned ──────────────────────────────
    // The Effect line's slide compiles as an IMMEDIATE slide of Cha-modifier squares
    //   def.effect === [{ kind: 'forcedMove', move: 'slide', squares: 4, who: 'target' }]
    // — the card grants a repeatable minor action instead ("as a minor action once per round", for as long as the
    // power's effects last). The clock and the once-per-round limit are the note above; the action cost is lost.
  });

  it('Mind Blade: "The target falls unconscious (save ends)." is the condition rule reading a verb, and the Miss dazes', () => {
    const { def, notAutomated } = compile(card({
      name: 'Mind Blade', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Battlemind', usage: 'Daily', level: 15,
      keywords: ['Psionic', 'Psychic', 'Weapon'], target: 'One creature', attackLine: 'Constitution vs. Will',
      hitLine: 'The target falls unconscious (save ends).', missLine: 'The target is dazed (save ends).',
      targetDefense: 'Will', computedAttackBonus: 18,
    }), { abilities: BATTLEMIND8, level: 15 });
    assert.deepEqual(def.hit, [{ kind: 'condition', condition: 'unconscious', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(def.miss, [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Subtle Cut: "Before and after the attack, you can shift 1 square." is TWO shifts — one in `before`, one timed after', () => {
    const { def } = compile(card({
      name: 'Subtle Cut', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Fighter', usage: 'Daily', level: 5,
      keywords: ['Martial', 'Weapon'], target: 'One creature', attackLine: 'Strength vs. AC',
      hitLine: 'The target is slowed and takes ongoing damage equal to 10 + your Dexterity modifier (save ends both).',
      missLine: 'The target takes ongoing damage equal to your Dexterity modifier (save ends).',
      effectLine: 'Before and after the attack, you can shift 1 square.',
      requirementLine: 'You must be wielding a light blade.',
      targetDefense: 'AC', computedAttackBonus: 10,
    }), { level: 5 });
    // The same sentence is BOTH shifts: `stampMoves` lifts the `timing: 'before'` one into `def.before` (S5's
    // Savage Advance / Precise Assault contract) and leaves the second in the effect list, stamped after.
    assert.deepEqual(def.before, [{ kind: 'shift', optional: true, squares: 1, who: 'self', timing: 'before' }]);
    assert.deepEqual(def.effect, [{ kind: 'shift', optional: true, squares: 1, who: 'self', timing: 'after' }]);
    assert.deepEqual(def.requires, { kind: 'self.wielding', what: 'lightBlade' });
    // The Hit line's "The target is slowed AND takes ongoing damage …" is both riders: the rows stage found the slow
    // silently lost (the ongoing rule covered the whole subject); the fix stage keeps a conjoined subject's condition
    // for the condition rule, and the review asked for the shape to be pinned (the order between the two rules is
    // not the contract).
    assert.equal(def.hit.length,1);
    // pass69 finding 4 (order corrected, not behavior): the conjoined pair is split at the bare "and" before
    // either matcher runs, so the slow lands in the printed order ("The target is SLOWED and takes ongoing…").
    // This test's own comment already says the order between the two rules is not the contract.
    assert.deepEqual(def.hit[0],{kind:'saveGroup',conditions:[],who:'target',effects:[
      {kind:'condition',condition:'slowed',duration:'saveEnds',who:'target'},
      {kind:'ongoing',amount:10,type:'untyped',ability:'dex',who:'target'},
    ]});
    assert.deepEqual(def.miss, [{ kind: 'ongoing', amount: 0, type: 'untyped', ability: 'dex', who: 'target' }]);
  });

  it("Armor of Blades: the Effect line's lost standard action is the restriction on the owner's next turn; the retarget sentence and the augment tails report", () => {
    const { def, notAutomated } = compile(card({
      name: 'Armor of Blades', attackType: 'Melee 1', rangeLine: 'Melee 1', actionType: 'Immediate Interrupt', className: 'Battlemind',
      usage: 'At-Will', level: 23, keywords: ['Augmentable', 'Psionic', 'Weapon'], target: 'The triggering enemy', attackLine: 'Constitution vs. AC',
      triggerLine: 'An enemy adjacent to you targets one of your allies with a melee attack',
      hitLine: '1[W] + Constitution modifier damage, and the target attacks you instead of the ally.',
      effectLine: "You don't get your normal standard action on your next turn.",
      augmentLines: [
        { cost: 2, fields: { Hit: '2[W] + Constitution modifier damage, and the target takes a penalty to its attack roll equal to your Charisma modifier.' } },
        { cost: 6, fields: { Hit: '3[W] + Constitution modifier damage, and you slide the target 3 squares and shift 3 squares to a square adjacent to it. The target then attacks you instead of the ally.', Effect: 'You get your normal standard action on your next turn.' } },
      ],
      targetDefense: 'AC', computedAttackBonus: 26,
    }), { abilities: BATTLEMIND8, level: 23 });
    assert.deepEqual(def.effect, [
      { kind: 'restrict', forbids: ['standardActions'], text: "don't get your normal standard action", duration: 'eont', who: 'self' },
    ]);
    assert.deepEqual(def.augments?.map(a => a.cost), [2, 6]);
    // Redirecting an enemy's declared attack is not in the engine's vocabulary, and the augment 6 tier both
    // restates it and hands the standard action back — all three report, per tier, as printed.
    assert.deepEqual(notAutomated, [
      'the target attacks you instead of the ally',
      'augment 6: The target then attacks you instead of the ally',
      'augment 6: You get your normal standard action on your next turn',
    ]);
    // ── silently wrong: recorded, NOT pinned ──────────────────────────────
    // In the augment 6 tier "and shift 3 squares to a square adjacent to it" compiles with `who: 'target'`; the
    // shift is the battlemind's own. Not pinned here.
  });

  it('Checking Jab: the slow and the combat advantage that rides it compile, and the Miss line\'s "the target is not slowed" leaves nothing behind', () => {
    const { def, notAutomated } = compile(card({
      name: 'Checking Jab', attackType: 'Melee weapon', rangeLine: 'Melee weapon', className: 'Rogue', usage: 'Daily', level: 1,
      keywords: ['Martial', 'Rattling', 'Weapon'], target: 'One creature', attackLine: 'Dexterity vs. AC',
      hitLine: '1[W] + Dexterity modifier damage, and the target is slowed (save ends). You have combat advantage against the target while it is slowed by this attack.',
      missLine: 'Half damage, and the target is not slowed.',
      requirementLine: 'You must be wielding a light blade.',
      targetDefense: 'AC', computedAttackBonus: 7,
    }), { abilities: ROGUE, level: 1 });
    // 0.8.359: the card is RATTLING — the keyword's rule rides the damage (keywordRules.ts), on the hit and on the
    // half-damage miss; it lands only for a sheet trained in Intimidate.
    const rattling = { kind: 'attackPenalty', value: -2, duration: 'eont', who: 'target', ifTrained: 'intimidate', unlessImmune: 'fear', label: 'Rattling' };
    assert.deepEqual(def.hit.slice(1), [
      { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' },
      { kind: 'grantCA', duration: 'encounter', who: 'target', to: 'attacker', while: 'slowed' },
      rattling,
    ]);
    // A Miss line restating that the rider did NOT land applies nothing and reports nothing (S8a's no-op rule).
    assert.deepEqual(def.miss, [rattling]);
    assert.deepEqual(notAutomated, []);
  });

  it('Here Waits Thy Doom: "(minimum 1)" is a floor on the Wisdom-modifier pull — 1 square at Wis 10, 4 at Wis 18', () => {
    const hereWaits = (): PcPowerInput => card({
      name: 'Here Waits Thy Doom', attackType: 'Ranged 5', rangeLine: 'Ranged 5', className: 'Paladin', usage: 'Encounter', level: 23,
      keywords: ['Divine', 'Implement', 'Radiant'], target: 'One creature', attackLine: 'Charisma vs. Will',
      hitLine: '4d10 + Charisma modifier radiant damage, and you pull the target a number of squares equal to your Wisdom modifier (minimum 1).',
      targetDefense: 'Will', computedAttackBonus: 28,
    });
    const dull = compile(hereWaits(), { abilities: { ...PALADIN8, wis: 10 }, level: 23 });
    assert.deepEqual(find(dull.def.hit, 'forcedMove'), { kind: 'forcedMove', move: 'pull', squares: 1, who: 'target' });
    assert.deepEqual(dull.notAutomated, []);
    const wise = compile(hereWaits(), { abilities: { ...PALADIN8, wis: 18 }, level: 23 });
    assert.deepEqual(find(wise.def.hit, 'forcedMove'), { kind: 'forcedMove', move: 'pull', squares: 4, who: 'target' });
    assert.deepEqual(wise.notAutomated, []);
  });

  it('Essence of Death: the trigger power hurts its own user and adds the target\'s extra necrotic damage "from the attack"', () => {
    const { def, notAutomated } = compile(card({
      name: 'Essence of Death', attackType: 'Melee 1', rangeLine: 'Melee 1', actionType: 'No Action', className: 'Student of Evard',
      usage: 'Encounter', level: 1, keywords: ['Arcane', 'Necrotic', 'Shadow'], target: 'The triggering creature',
      triggerLine: 'You hit a creature adjacent to you with an attack.',
      effectLine: 'You take 1d6 necrotic damage, and the target takes 1d12 extra necrotic damage from the attack.\rLevel 11: You take 2d6 necrotic damage, and the target takes 2d12.\rLevel 21: You take 3d6 necrotic damage, and the target takes 3d12.',
    }), { abilities: WIZARD, level: 1 });
    // "from the attack" names the swing the extra damage rides; it is a qualifier, not an unread clause.
    assert.deepEqual(def.effect, [
      { kind: 'damage', damage: { dice: '1d6', type: ['necrotic'], auto: true }, who: 'self' },
      { kind: 'damage', damage: { dice: '1d12', type: ['necrotic'], auto: true, extra: true }, who: 'target' },
    ]);
    assert.equal(def.trigger?.when, 'hit');
    assert.deepEqual(notAutomated, []);
  });

  it('Words of Friendship: "the next Diplomacy check you make" is the one-use skill bonus — "you make" is a qualifier, not a gap', () => {
    const { def, notAutomated } = compile(card({
      name: 'Words of Friendship', attackType: 'Personal', rangeLine: 'Personal', actionType: 'Minor Action', className: 'Bard',
      usage: 'Encounter', keywords: ['Arcane', 'Charm'], type: 'Feature',
      effectLine: 'You gain a +5 power bonus to the next Diplomacy check you make before the end of your next turn.',
    }), { abilities: BARD8, level: 1 });
    assert.deepEqual(def.effect, [{
      kind: 'modifier', modifier: { source: 'Words of Friendship', applies: 'skill', type: 'power', value: 5, skill: 'Diplomacy' },
      duration: 'eont', who: 'self', oneUse: true,
    }]);
    assert.deepEqual(notAutomated, []);
  });

  it('Death Ward: the surge spent for nothing and the target\'s two-surge heal both compile; the Charisma tail on the hit points is REPORTED, not silent', () => {
    const { def, notAutomated } = compile(card({
      name: 'Death Ward', attackType: 'Melee touch', rangeLine: 'Melee touch', className: 'Paladin', usage: 'Daily', level: 16,
      keywords: ['Divine', 'Healing'], type: 'Utility', target: 'One dying creature',
      effectLine: 'You spend a healing surge but regain no hit points from it. Instead, the target regains hit points as if it had spent two healing surges. Add your Charisma modifier to the hit points regained.',
    }), { abilities: PALADIN8, level: 16 });
    assert.deepEqual(def.effect, [
      // 0.8.308: the HEALING keyword carries `allowUnconscious` now (RC p.87), not a table of power names.
      { kind: 'heal', surge: true, noHitPoints: true, who: 'self', allowUnconscious: true },
      { kind: 'heal', surge: true, noSurgeSpent: true, surgeCount: 2, who: 'target', allowUnconscious: true },
    ]);
    // A gap S8a leaves open: the heal has no word for "add an ability modifier to what a DIFFERENT heal restored".
    // The row pins that it is reported — a wrong number would be worse than a note the sheet's owner can read.
    assert.deepEqual(notAutomated, ['Add your Charisma modifier to the hit points regained']);
  });
});
