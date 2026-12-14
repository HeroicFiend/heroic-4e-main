/**
 * 0.8.308 — a user's bow ranger, tracker KI4VtD68HF2HpDpJfIJP.
 *
 *   "Two-Fanged Strike … Modifier is lower than my dex so can't be right. Might be using my
 *    strength despite having a bow equipped?"  Follow-up: Twin Strike's ranged half is fine.
 *
 * Printed (PHB, Ranger Attack 1, ID_FMP_POWER_2209; "Melee or Ranged weapon"):
 *   Attack: "Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks"
 *   Hit:    "1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged) per attack.
 *            If both attacks hit, you deal extra damage equal to your Wisdom modifier."
 *
 * The two halves of a dual-delivery line are ONE expression said twice; the compiler keeps the half the
 * wielded weapon delivers (`pickDeliveryHalf`). Two things were wrong:
 *
 *   1. A DELIVERY MARK was only ever the bare word — "(melee)", "(ranged)", "(melee weapon)". The two-weapon
 *      ranger's own spelling carries a qualifier inside the same parenthesis, "(melee; main weapon and
 *      off-hand weapon)", so the attack line of Twin Strike AND Two-Fanged Strike counted as ONE mark and the
 *      picker gave up on the whole line. It now counts, on every surface (DELIVERY_MARK_SOURCE, powerMath).
 *
 *   2. The picker lived in the compiler only. The SHEET does its own attack and damage math, and its damage
 *      pre-pass matched just the "Strength (melee) or Dexterity (ranged) modifier" shape (Wolf Howl Strike) —
 *      not the far commoner "… modifier damage (melee) or … modifier damage (ranged)" that 36 compendium cards
 *      print. Those lines reached the shared damage parser whole and it stopped at the first expression, so a
 *      bow ranger's card read and rolled STRENGTH. Twin Strike escaped because its hit line carries no ability
 *      modifier at all — exactly the difference the reporter noticed between the two cards. The sheet half is
 *      pinned in tests/unit/dual-delivery-damage-20260919.test.ts; this file pins the grammar and the engine.
 *
 * Contract: ENGINE-SEMANTICS.md § "Printed alternatives" / § 0.8.308.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.308-dual-delivery.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { pickDeliveryHalf } from '../../src/powerMath.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';

/** A bow ranger: Dex is the high score, Str is not. */
const RANGER = { str: 13, con: 12, dex: 20, int: 10, wis: 16, cha: 8 };

const TWO_FANGED = {
  Attack: 'Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks',
  Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged) per attack. If both attacks hit, you deal extra damage equal to your Wisdom modifier.',
  Target: 'One creature',
  Requirement: 'You must be wielding two melee weapons or a ranged weapon.',
};

/** Careful Attack (ID_FMP_POWER_917) — the same alternation with an inline attack bonus and a scaling tail. */
const CAREFUL = {
  Attack: 'Strength + 2 vs. AC (melee) or Dexterity + 2 vs. AC (ranged).',
  Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged).Increase damage to 2[W] + Strength modifier damage (melee) or 2[W] + Dexterity modifier damage (ranged) at 21st level.',
  Target: 'One creature',
  Requirement: 'You must be wielding two melee weapons or a ranged weapon.',
};

/** The input the sheet hands the compiler. `attackType` is the half the WIELDED weapon delivers
 *  (heroSetup resolves it with `isRangedWeapon`), which is what the delve sends for a bow. */
function compile(fields: Record<string, string>, mode: 'Melee' | 'Ranged', level = 1, name = 'Two-Fanged Strike'): PowerDef {
  const input = {
    id: `pw-${name}-${mode}`, name, usage: 'Encounter', usageRaw: 'Encounter',
    actionType: 'Standard action', attackType: mode, rangeLine: 'Melee or Ranged weapon',
    keywords: ['Martial', 'Weapon'], className: 'Ranger', level: 1,
    target: fields.Target, attackLine: fields.Attack, hitLine: fields.Hit,
    missLine: null, effectLine: null, triggerLine: null, specialLine: null,
    requirementLine: fields.Requirement, sustainLine: null,
    // The sheet resolves the attack BONUS (its own math picks the half's ability too — see the unit test);
    // the compiler never invents one, so a fixture that leaves it null earns a "could not resolve" note.
    computedAttackBonus: 7, computedDamageExpression: null,
    targetDefense: null, type: 'Attack',
  } as unknown as PcPowerInput;
  return (compilePcPower(input, { level, abilities: RANGER, className: 'ranger' } as never) as { def: PowerDef }).def;
}

/** The ability the card's damage rolls off, from the compiled hit list. */
function damageAbility(def: PowerDef): string | undefined {
  const d = (def.hit ?? []).find((e: Effect) => e.kind === 'damage') as { damage?: { ability?: string } } | undefined;
  return d?.damage?.ability;
}

describe('0.8.308 — a delivery mark may carry a qualifier', () => {
  it('"(melee; main weapon and off-hand weapon)" is one mark, so the attack line resolves', () => {
    // BEFORE: the mark pattern stopped at the bare word, the line showed ONE mark, and `pickDeliveryHalf`
    // returned the whole line — both abilities, both defences, the alternation intact.
    assert.equal(
      pickDeliveryHalf(TWO_FANGED.Attack, 'ranged'),
      'Dexterity vs. AC, two attacks',
    );
    assert.equal(
      pickDeliveryHalf(TWO_FANGED.Attack, 'melee'),
      'Strength vs. AC, two attacks',
    );
  });

  it('the hit line keeps its shared tail whichever half wins', () => {
    assert.equal(
      pickDeliveryHalf(TWO_FANGED.Hit, 'ranged'),
      '1[W] + Dexterity modifier damage per attack. If both attacks hit, you deal extra damage equal to your Wisdom modifier.',
    );
    assert.equal(
      pickDeliveryHalf(TWO_FANGED.Hit, 'melee'),
      '1[W] + Strength modifier damage per attack. If both attacks hit, you deal extra damage equal to your Wisdom modifier.',
    );
  });

  it('the bare and spelled-out marks still read, and a line with no pair is untouched', () => {
    assert.equal(pickDeliveryHalf('Strength vs. AC (melee) or Dexterity vs. AC (ranged)', 'ranged'), 'Dexterity vs. AC');
    assert.equal(pickDeliveryHalf('1[W] damage (melee weapon) or 2[W] damage (ranged weapon)', 'melee'), '1[W] damage');
    // Wolf Howl Strike prints the shared defence after both halves.
    assert.equal(pickDeliveryHalf('Strength (melee) or Dexterity (ranged) vs. AC', 'ranged'), 'Dexterity vs. AC');
    // Nothing to choose between: the caller's best-of reading still applies.
    assert.equal(pickDeliveryHalf('Strength vs. AC', 'ranged'), 'Strength vs. AC');
    assert.equal(pickDeliveryHalf('1[W] damage (melee) and 1[W] damage (melee)', 'ranged'), '1[W] damage (melee) and 1[W] damage (melee)');
    assert.equal(pickDeliveryHalf(null, 'melee'), '');
  });
});

describe('0.8.308 — Two-Fanged Strike follows the weapon in hand', () => {
  it('a bow ranger damages off Dexterity, a two-blade ranger off Strength', () => {
    assert.equal(damageAbility(compile(TWO_FANGED, 'Ranged')), 'dex');
    assert.equal(damageAbility(compile(TWO_FANGED, 'Melee')), 'str');
  });

  it('the delivery decides the card\'s geometry too', () => {
    assert.equal(compile(TWO_FANGED, 'Ranged').area.kind, 'ranged');
    assert.equal(compile(TWO_FANGED, 'Melee').area.kind, 'melee');
    assert.equal(compile(TWO_FANGED, 'Ranged').attack?.kind, 'ranged');
    assert.equal(compile(TWO_FANGED, 'Melee').attack?.kind, 'melee');
  });

  it('"per attack" and "If both attacks hit" survive the pick, in both halves', () => {
    for (const mode of ['Melee', 'Ranged'] as const) {
      const def = compile(TWO_FANGED, mode);
      const both = (def.hit ?? []).find(e => e.kind === 'when') as
        { predicate?: { kind?: string; count?: string }; then?: Effect[] } | undefined;
      assert.ok(both, `${mode}: the both-hit rider is still compiled`);
      assert.equal(both!.predicate?.kind, 'attackHits');
      assert.equal(both!.predicate?.count, 'both');
      const extra = (both!.then ?? [])[0] as { kind: string; damage?: { ability?: string; extra?: boolean } };
      assert.equal(extra.kind, 'damage');
      assert.equal(extra.damage?.ability, 'wis', `${mode}: the extra damage is the ranger's Wisdom`);
      assert.equal(extra.damage?.extra, true);
      assert.deepEqual(def.notAutomated ?? [], [], `${mode}: nothing on this card is reported instead of run`);
    }
  });
});

describe('0.8.308 — the same reading for a sibling card', () => {
  it('Careful Attack damages off Dexterity with a bow, at heroic and at epic', () => {
    // Its attack line prints the inline +2 inside the chosen half, and its scaling tail repeats the whole
    // alternation — `applyLevelScaling` replaces the dual head WHOLE, so the picker still sees two marks.
    assert.equal(damageAbility(compile(CAREFUL, 'Ranged', 1, 'Careful Attack')), 'dex');
    assert.equal(damageAbility(compile(CAREFUL, 'Melee', 1, 'Careful Attack')), 'str');
    const epic = compile(CAREFUL, 'Ranged', 21, 'Careful Attack');
    assert.equal(damageAbility(epic), 'dex');
    const d = (epic.hit ?? []).find(e => e.kind === 'damage') as { damage?: { weaponDice?: number } };
    assert.equal(d.damage?.weaponDice, 2, 'the 21st-level tier is 2[W], still in the ranged half');
  });

  it('Twin Strike is unchanged — its hit line never carried a modifier', () => {
    const twin = {
      Attack: TWO_FANGED.Attack,
      Hit: '1[W] damage per attack.Increase damage to 2[W] at 21st level.',
      Target: 'One or two creatures',
      Requirement: TWO_FANGED.Requirement,
    };
    for (const mode of ['Melee', 'Ranged'] as const) {
      const def = compile(twin, mode, 1, 'Twin Strike');
      assert.equal(damageAbility(def), undefined, `${mode}: no ability rides Twin Strike's damage`);
    }
  });
});
