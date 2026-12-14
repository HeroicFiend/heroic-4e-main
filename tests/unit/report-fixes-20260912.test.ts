/**
 * The 2026-09-12 report batch (Proving Grounds Beta night), each pinned to the card text that broke it.
 *
 *  - 7iLRPy95DAofYyfgg3K2: Slash and Pummel's second swing marked its target and dealt nothing.
 *    Its secondary Hit line is "3 + Strength modifier damage." — a FLAT head, which `parseDamageLine` refused
 *    (both start-anchored reads want a die, and so does the mid-line fallback).
 *  - J87VdvLQBBQdKvg709YN: Firepulse Master "not affecting Firepulse". Three things at once:
 *    the feat's `Firepulse:damage = +1d6` textstring channel was read by nothing; Firepulse's own tier bumps
 *    ("Increase to 2d6 … at 11th level", "Increase to +4 bonus at 11th level") were read at level 1 at every
 *    level, by the sheet's quick math and the compiler alike.
 *  - 84Qdc78xWhxzCF49WJdK: powers tab +18, target card +13. The monk's ki focus never resolved
 *    as the implement — the class prints "Implement Proficiency (Ki Focuses)" and the row says "Ki Focus".
 *
 * Run: node --import tsx --test tests/unit/report-fixes-20260912.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAttackLine, parseDamageLine, scaleHitLineForLevel } from '../../packages/shared/src/powerMath.ts';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';
import type { PowerDef } from '../../packages/shared/src/combat/types.ts';

// ── Slash and Pummel: a flat damage head ─────────────────────────────────

test('parseDamageLine reads a flat head — "3 + Strength modifier damage." (Slash and Pummel, secondary)', () => {
  const d = parseDamageLine('3 + Strength modifier damage.\rLevel 21: 8 + Strength modifier damage.');
  assert.ok(d, 'the line parses');
  assert.equal(d.wCount, null);
  assert.equal(d.flatDice, null);
  assert.equal(d.flatBonus, 3);
  assert.deepEqual(d.abilityGroups, [['str']]);
});

test('parseDamageLine reads a bare typed number — "5 fire damage"', () => {
  const d = parseDamageLine('5 fire damage.');
  assert.ok(d);
  assert.equal(d.flatBonus, 5);
  assert.deepEqual(d.abilities, []);
});

test('parseDamageLine still refuses a line with no damage roll ("2 squares", "save ends")', () => {
  assert.equal(parseDamageLine('The target is pushed 2 squares and is slowed (save ends).'), null);
  assert.equal(parseDamageLine('You shift 3 squares.'), null);
});

test('Slash and Pummel compiles a secondary stage that deals 3 + Strength damage', () => {
  const out = compilePcPower({
    id: 'slash', name: 'Slash and Pummel', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard action',
    attackType: 'Melee touch', rangeLine: 'Melee touch', keywords: ['martial', 'weapon'], className: 'fighter', level: 1,
    target: 'One creature', attackLine: 'Strength vs. AC (main weapon)', hitLine: '1[W] damage. Make a secondary attack against the target.\rLevel 21: 2[W] damage.',
    missLine: null, effectLine: null, triggerLine: null, specialLine: null,
    computedAttackBonus: 9, computedDamageExpression: '1d10+4', targetDefense: 'AC', type: 'Attack',
    requirementLine: 'You must have a hand free.', sustainLine: null,
    secondaryAttackLine: 'Strength vs. Reflex (unarmed)', secondaryHitLine: '3 + Strength modifier damage.\rLevel 21: 8 + Strength modifier damage.',
  } as never, { level: 10, abilities: { str: 20, con: 14, dex: 12, int: 10, wis: 11, cha: 8 }, weaponDieExpr: '1d10', primaryAbility: 'str' } as never);
  const secondary = (out.def as PowerDef).secondary;
  assert.ok(secondary, 'a secondary stage');
  const dmg = secondary.hit.find(e => e.kind === 'damage');
  assert.ok(dmg && dmg.kind === 'damage', 'the second swing deals damage');
  assert.equal(dmg.damage.flat, 3);
  assert.equal(dmg.damage.ability, 'str');
  assert.deepEqual(out.notAutomated, []);
});

// ── Firepulse: the Attack line's own tier bump ───────────────────────────

const FIREPULSE_ATTACK = 'Strength +2 vs. Reflex, Constitution +2 vs. Reflex, or Dexterity +2 vs. Reflex\rIncrease to +4 bonus at 11th level, and to +6 at 21st level.';

test('parseAttackLine applies "Increase to +4 bonus at 11th level, and to +6 at 21st level" by level', () => {
  assert.equal(parseAttackLine(FIREPULSE_ATTACK, 1)!.inlineBonus, 2);
  assert.equal(parseAttackLine(FIREPULSE_ATTACK, 10)!.inlineBonus, 2);
  assert.equal(parseAttackLine(FIREPULSE_ATTACK, 11)!.inlineBonus, 4);
  assert.equal(parseAttackLine(FIREPULSE_ATTACK, 15)!.inlineBonus, 4);
  assert.equal(parseAttackLine(FIREPULSE_ATTACK, 21)!.inlineBonus, 6);
  assert.equal(parseAttackLine(FIREPULSE_ATTACK, 30)!.inlineBonus, 6);
});

test('parseAttackLine without a level keeps the printed bonus, and a line with no tiers is unchanged', () => {
  assert.equal(parseAttackLine(FIREPULSE_ATTACK)!.inlineBonus, 2);
  const plain = parseAttackLine('Strength + 2 vs. AC', 25)!;
  assert.equal(plain.inlineBonus, 2);
  assert.deepEqual(plain.abilities, ['str']);
});

// ── Firepulse: the Hit line's chained tiers, on both surfaces ────────────

const FIREPULSE_HIT = '1d6 + Strength, Constitution, or Dexterity modifier fire damage.\rIncrease to 2d6 + Strength, Constitution, or Dexterity modifier fire damage at 11th level, and to 3d6 + Strength, Constitution, or Dexterity modifier fier damage at 21st level.';

test('scaleHitLineForLevel swaps the leading dice for the tier reached ("Increase to 2d6 … at 11th level, and to 3d6 … at 21st level")', () => {
  assert.match(scaleHitLineForLevel(FIREPULSE_HIT, 1), /^1d6 \+ Strength/);
  assert.match(scaleHitLineForLevel(FIREPULSE_HIT, 11), /^2d6 \+ Strength/);
  assert.match(scaleHitLineForLevel(FIREPULSE_HIT, 15), /^2d6 \+ Strength/);
  assert.match(scaleHitLineForLevel(FIREPULSE_HIT, 21), /^3d6 \+ Strength/);
});

test('scaleHitLineForLevel keeps the forms it already read: "Level 21:" tiers and "Increase damage to … at 21st level"', () => {
  assert.match(scaleHitLineForLevel('1[W] + Strength modifier damage.\rLevel 21: 2[W] + Strength modifier damage.', 21), /^2\[W\] \+ Strength/);
  assert.match(scaleHitLineForLevel('1[W] + Strength modifier damage.\rLevel 21: 2[W] + Strength modifier damage.', 20), /^1\[W\] \+ Strength/);
  assert.match(scaleHitLineForLevel('1[W] + Strength modifier damage. Increase damage to 2[W] + Strength modifier damage at 21st level.', 30), /^2\[W\]/);
  // Devastating Strike: the whole chain, not only the leading term.
  assert.match(scaleHitLineForLevel('1[W] + 1d8 + Strength modifier damage.\rLevel 11: 1[W] + 2d8 + Strength modifier damage.', 11), /^1\[W\] \+ 2d8/);
});

// ── Firepulse Master: the `<power>:damage` textstring channel ────────────

test('powerDamageChannelsFrom reads "Firepulse:damage = +1d6" and leaves keyword, group and prose channels alone', async () => {
  const { powerDamageChannelsFrom } = await import('../../packages/client/src/proving/heroSetup.ts');
  const channels = powerDamageChannelsFrom([
    { id: 'ID_FMP_FEAT_923', name: 'Firepulse Master', rules: [
      { tag: 'modify', attrs: { name: 'Firepulse', type: 'Power', Field: 'Keywords', 'list-addition': 'Reliable' } },
      { tag: 'textstring', attrs: { name: 'Firepulse:damage', value: '+1d6' } },
    ] as never },
    { id: 'ID_FMP_FEAT_1', name: 'Inescapable Force', rules: [{ tag: 'textstring', attrs: { name: 'force:damage', value: '+1d10' } }] as never },
    { id: 'ID_FMP_FEAT_2', name: 'Surprising Charge', rules: [{ tag: 'textstring', attrs: { name: 'light blade group:damage', value: '+1[W]' } }] as never },
    { id: 'ID_FMP_FEAT_3', name: 'Eternal Breath', rules: [{ tag: 'textstring', attrs: { name: 'dragon breath:damage', value: 'ongoing 5 damage' } }] as never },
    { id: 'ID_FMP_FEAT_4', name: 'Protector\'s Shield', rules: [{ tag: 'textstring', attrs: { name: 'ID_FMP_POWER_5388:attack', value: '+1d8' } }] as never },
    { id: 'ID_FMP_FEAT_5', name: 'Ferocious Tiger Form', rules: [{ tag: 'textstring', attrs: { name: 'beast form:damage', value: '+2' } }] as never },
    { id: 'ID_FMP_FEAT_6', name: 'Armor of Winter', rules: [{ tag: 'textstring', attrs: { name: 'Armor of Wrath:damage', value: '+1d6' } }] as never },
  ]);
  assert.deepEqual([...channels.keys()].sort(), ['armor of wrath', 'firepulse']);
  assert.deepEqual(channels.get('firepulse'), [{ dice: '1d6', source: 'ID_FMP_FEAT_923', sourceName: 'Firepulse Master' }]);
});

test('foldPowerDamageChannel adds the die as EXTRA damage on the attack, and does nothing to a card with no attack damage', async () => {
  const { foldPowerDamageChannel } = await import('../../packages/client/src/proving/heroSetup.ts');
  const firepulse = {
    id: 'fp', name: 'Firepulse', action: 'immediateReaction', usage: { kind: 'encounter' }, keywords: ['fire', 'reliable'], kind: 'attack',
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 17, kind: 'melee' },
    hit: [{ kind: 'damage', damage: { dice: '2d6+6', type: ['fire'] } }], miss: [], effect: [],
  } as unknown as PowerDef;
  foldPowerDamageChannel(firepulse, [{ dice: '1d6', source: 'ID_FMP_FEAT_923', sourceName: 'Firepulse Master' }]);
  assert.equal(firepulse.hit.length, 2);
  const extra = firepulse.hit[1];
  assert.ok(extra.kind === 'damage');
  assert.deepEqual(extra.damage, { dice: '1d6', type: [], extra: true });

  const utility = { ...firepulse, id: 'u', attack: undefined, hit: [] } as unknown as PowerDef;
  foldPowerDamageChannel(utility, [{ dice: '1d6', source: 'x', sourceName: 'x' }]);
  assert.equal(utility.hit.length, 0);
});

// ── The ki focus is the implement ────────────────────────────────────────

test('selectHeldImplement matches "Implement Proficiency (Ki Focuses)" to a "Ki Focus" row in the implement slot', async () => {
  const { selectHeldImplement } = await import('../../packages/client/src/composables/usePowerUsage.ts');
  const build = {
    version: 3, level: 15,
    selectedEquipment: [
      { id: 'kf', name: 'Accurate Ki Focus', equippedSlot: 'implement', weaponGroup: 'Ki Focus', rawRules: [], enchantment: { name: 'Bloodthirsty Ki Focus +3', enhancement: 3, rawRules: [] } },
      { id: 'sh', name: 'Shuriken', equippedSlot: 'offHand', weaponGroup: 'Light Blade', rawRules: [], enchantment: { name: 'Thoughtstealer Weapon +3', enhancement: 3, rawRules: [] } },
    ],
  };
  const proficiencies = ['Weapon Proficiency (Shuriken)', 'Implement Proficiency (Ki Focuses)', 'Implement Proficiency (Shuriken)'];
  const held = selectHeldImplement(build, proficiencies, null);
  assert.equal(held?.name, 'Accurate Ki Focus');
});

test('selectHeldImplement singularises the other plural spellings the classes print', async () => {
  const { selectHeldImplement } = await import('../../packages/client/src/composables/usePowerUsage.ts');
  const staff = selectHeldImplement({ version: 3, level: 1, selectedEquipment: [{ id: 's', name: 'Quarterstaff', equippedSlot: 'implement', weaponGroup: 'Staff', rawRules: [] }] }, ['Implement Proficiency (Staves)'], null);
  assert.equal(staff?.name, 'Quarterstaff');
  const symbol = selectHeldImplement({ version: 3, level: 1, selectedEquipment: [{ id: 'h', name: 'Holy Symbol', equippedSlot: 'implement', magicItemType: 'Holy Symbol', rawRules: [] }] }, ['Implement Proficiency (Holy Symbols)'], null);
  assert.equal(symbol?.name, 'Holy Symbol');
  const tome = selectHeldImplement({ version: 3, level: 1, selectedEquipment: [{ id: 't', name: 'Tome', equippedSlot: 'implement', magicItemType: 'Tome', rawRules: [] }] }, ['Implement Proficiency (Tomes)'], null);
  assert.equal(tome?.name, 'Tome');
});
