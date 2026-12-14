import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePowerWorkup } from '../../packages/shared/src/powerMath.ts';
import { parseItemPropertyBonuses, buildPropertyEffects } from '../../packages/shared/src/rules/itemProperties.ts';
import { readFileSync } from 'node:fs';
import type { TypedBonus } from '../../packages/shared/src/rules/types.ts';

/**
 * Bracers of Mighty Striking landed engine-side only: the delve applied the
 * +2 item bonus to melee basic attacks while the builder card still read
 * 1d6+7 where 1d6+9 is right. These cover the card half — the parse that
 * names the scope, and the workup that folds it through the same typed
 * stacking the engine uses (an item bonus does not stack with Iron Armbands').
 */

const BRACERS_TEXT =
  'When you hit with a melee basic attack, you gain a +2 item bonus to the damage roll.';
const ARMBANDS_TEXT =
  'You gain a +2 item bonus to melee damage rolls.';

const WEAPON = {
  name: 'Dagger', baseName: 'Dagger', groups: ['light blade'], isImplement: false,
  implementTypes: [], handsRequired: 'One', proficiencyBonus: 3, proficient: true,
  damageDice: '1d4', enhancement: 0, weaponCategory: 'Simple melee',
} as unknown as Parameters<typeof computePowerWorkup>[0]['weapon'];

function input(buckets: Record<string, TypedBonus[]>) {
  return {
    level: 1,
    abilityMods: { str: 5, con: 0, dex: 2, int: 0, wis: 0, cha: 0 },
    stats: new Map<string, number>(),
    statBonuses: new Map<string, TypedBonus[]>(Object.entries(buckets)),
    weapon: WEAPON,
    implement: null,
  };
}
const item = (value: number, source: string): TypedBonus =>
  ({ value, type: 'item', source, conditional: null });

const MBA = {
  name: 'Melee Basic Attack', className: null, keywords: ['weapon'],
  attackType: 'melee', usage: 'At-Will', basicAttack: 'melee' as const,
};
const CLEAVE = {
  name: 'Cleave', className: 'Fighter', keywords: ['weapon', 'martial'],
  attackType: 'melee', usage: 'At-Will',
};
const HIT_LINE = '1[W] + Strength modifier damage.';
const ATTACK_LINE = 'Strength vs. AC';

function damage(power: typeof MBA | typeof CLEAVE, buckets: Record<string, TypedBonus[]>) {
  const wu = computePowerWorkup(input(buckets) as Parameters<typeof computePowerWorkup>[0], {
    ...power, attackLine: ATTACK_LINE, hitLine: HIT_LINE,
  } as Parameters<typeof computePowerWorkup>[1]);
  return wu.damage;
}

// ── The parse ────────────────────────────────────────────────────────────────

test('the Bracers\' printed property names its scope instead of asking a human', () => {
  const [bonus, ...rest] = parseItemPropertyBonuses(BRACERS_TEXT);
  assert.equal(rest.length, 0, 'one bonus, not a bonus plus a residual chip');
  assert.equal(bonus.stat, 'damage rolls');
  assert.equal(bonus.value, 2);
  assert.equal(bonus.type, 'item', 'an item bonus, so it cannot stack with another');
  assert.equal(bonus.scope, 'melee basic', 'the attack named after the hit is what scopes the bonus');
  assert.equal(bonus.condition, null, 'no manual toggle — the scope is a condition we already know');
  assert.equal(bonus.confidence, 'high', 'safe to default on');
});

test('the ranged twin parses the same way', () => {
  const [bonus] = parseItemPropertyBonuses(
    'When you hit with a ranged basic attack, you gain a +1 item bonus to the damage roll.');
  assert.equal(bonus.scope, 'ranged basic');
  assert.equal(bonus.condition, null);
});

test('a clause that says more than the basic attack stays a manual toggle', () => {
  // Fail closed: an unread qualifier must never widen a bonus.
  const [bonus] = parseItemPropertyBonuses(
    'When you hit a bloodied enemy with a melee basic attack, you gain a +2 item bonus to the damage roll.');
  assert.notEqual(bonus.scope, 'melee basic');
  assert.ok(bonus.condition, 'the unread half keeps it on a toggle');
});

test('Iron Armbands keeps its plain melee scope', () => {
  const [bonus] = parseItemPropertyBonuses(ARMBANDS_TEXT);
  assert.equal(bonus.scope, 'melee');
  assert.equal(bonus.type, 'item');
});

// ── The card workup ──────────────────────────────────────────────────────────

test('the card folds the Bracers into a melee basic attack', () => {
  const base = damage(MBA, {});
  const withBracers = damage(MBA, { 'melee basic:damage': [item(2, 'Bracers of Mighty Striking')] });
  assert.ok(base && withBracers);
  assert.equal(base!.expression, '1d4+5');
  assert.equal(withBracers!.expression, '1d4+7', 'the delve already swung for this');
  assert.ok(withBracers!.terms.some(t => /Bracers/.test(t.label)), 'and names the item that did it');
});

test('the Bracers do not touch a power that is not a basic attack', () => {
  const cleave = damage(CLEAVE, { 'melee basic:damage': [item(2, 'Bracers of Mighty Striking')] });
  assert.equal(cleave!.expression, '1d4+5', 'Cleave is not a basic attack');
});

test('two item bonuses do not stack — the higher one applies, once', () => {
  // Bracers (+2, melee basic) and Iron Armbands (+2, all melee) both reach a
  // melee basic attack. 4e typed stacking takes one.
  const both = damage(MBA, {
    'melee basic:damage': [item(2, 'Bracers of Mighty Striking')],
    'melee:damage': [item(2, 'Iron Armbands of Power')],
  });
  assert.equal(both!.expression, '1d4+7', 'not 1d4+9');
  const itemTerms = both!.terms.filter(t => t.type === 'item');
  assert.equal(itemTerms.length, 1, 'one item row, not two');
});

test('a bigger item bonus wins over the Bracers, still once', () => {
  const both = damage(MBA, {
    'melee basic:damage': [item(2, 'Bracers of Mighty Striking')],
    'melee:damage': [item(3, 'Iron Armbands of Power (paragon)')],
  });
  assert.equal(both!.expression, '1d4+8');
  assert.equal(both!.terms.filter(t => t.type === 'item').length, 1);
});

/**
 * The whole chain, end to end. The tests above hand the workup a
 * 'melee basic:damage' bucket; this one earns that key the way the app does —
 * parse the printed property, build the stored effect, and build the bucket
 * key with builder-v3's OWN expression, lifted out of its source so a typo
 * there fails here rather than on someone's sheet.
 */
test("parse to stored effect to the store's bucket key to the card, end to end", () => {
  const [effect, ...rest] = buildPropertyEffects(BRACERS_TEXT);
  assert.equal(rest.length, 0);
  assert.equal(effect.stat, 'damage rolls');
  assert.equal(effect.scope, 'melee basic');
  assert.equal(effect.enabled, true, 'a named scope is safe to default on; a toggle nobody finds is not');

  // builder-v3.ts (~2242): the bucket key the interpreter context is given.
  const store = readFileSync(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
  const block = store.match(/const scopeTok = fx\.scope[\s\S]*?: \[`\$\{fx\.scope \?\? ''\}:\$\{target\}`\];/);
  assert.ok(block, 'builder-v3 no longer builds the bucket key where this test looks — re-point it');
  const keysFor = new Function('fx', 'target', `${block[0]}
return keys;`) as
    (fx: { scope?: string; groups?: string[] }, target: string) => string[];

  const target = effect.stat === 'attack rolls' ? 'attack' : 'damage';
  const keys = keysFor(effect, target);
  assert.deepEqual(keys, ['melee basic:damage'], 'the key powerMath.bucketApplies reads');

  // And that key, carrying the effect, reaches the melee basic attack.
  const buckets = Object.fromEntries(keys.map(k => [k, [item(effect.value, 'Bracers of Mighty Striking')]]));
  assert.equal(damage(MBA, buckets)!.expression, '1d4+7');
  assert.equal(damage(CLEAVE, buckets)!.expression, '1d4+5', 'and nowhere else');
});

test('an item bonus still stacks with a feat bonus', () => {
  const mixed = damage(MBA, {
    'melee basic:damage': [item(2, 'Bracers of Mighty Striking')],
    ':damage': [{ value: 1, type: 'feat', source: 'Weapon Focus', conditional: null }],
  });
  assert.equal(mixed!.expression, '1d4+8', 'different types stack');
});
