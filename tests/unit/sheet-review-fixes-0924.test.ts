/**
 * 0.8.318 review round — the sheet-math findings and the older bugs found beside them.
 *
 * - Item AC statadds count only as plain numbers: an expression the sheet cannot settle ("+Shield Bonus", a set
 *   count, Agile Armor's Dex modifier with a printed max) stays out, so no "+0 AC against opportunity attacks".
 * - The Hyrsam Fiddle's two halves count together: its Reflex twin is a bare "Reflex" (a CB alias) and its gate
 *   names the fiddlestick, an enchantment the held weapon wears ("Hyrsam Fiddlestick Dagger +1").
 * - A Defensive weapon counts once: the Level 1 scaffolding's DEFENSIVE: rule and applyEquipmentBonuses both
 *   applied it (a main-hand parrying dagger gave +2; a lone one +1 with nothing in the other hand).
 * - Two rows of the same base item are two items: a plain short sword in the main hand hid the Rhythm Blade short
 *   sword in the off hand.
 * - The delve offers no manual switch for a defense bonus the item's own rules already stamp.
 * - planTrainings pins a recorded skill only where its slot's category allows it and no other slot loses its skill.
 *
 * Run: node --import tsx --test tests/unit/sheet-review-fixes-0924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, getStackedStat, applyEquipmentBonuses } from '../../packages/shared/src/interpreter/context.ts';
import { evaluateAllEquippedItems, itemRuleStampedDefense } from '../../packages/shared/src/interpreter/equipment-rules.ts';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import { checkWearing } from '../../packages/shared/src/interpreter/requires-checker.ts';
import type { EquippedItem, RuleNode } from '../../packages/shared/src/interpreter/types.ts';
import { compileItem } from '../../packages/shared/src/combat/compileItemPower.ts';
import { withoutStampedDefenses } from '../../packages/client/src/proving/stampedItemDefenses.ts';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { planTrainings } from '../../packages/client/src/export/dnd4eLayout.ts';

const stat = (name: string, value: string, extra: Record<string, string> = {}): RuleNode =>
  ({ tag: 'statadd', attrs: { name, value, ...extra } } as RuleNode);
const pool = (ctx: ReturnType<typeof createContext>, s: string) =>
  (ctx.statBonuses.get(s) ?? []).map(b => `${b.value} ${b.type} ${b.source}${b.conditional ? ` {${b.conditional}}` : ''}`);
const withEquipment = (eq: Record<string, EquippedItem>) => {
  const ctx = createContext(10);
  ctx.equipment = eq as typeof ctx.equipment;
  return ctx;
};
const LEATHER: EquippedItem = { internalId: 'ID_FMP_ARMOR_2', name: 'Leather Armor', itemSlot: 'armor', armorType: 'leather', armorBonus: 2 };

// ── item AC statadds: plain numbers only ───────────────────────────────────

test('an item AC statadd counts only as a plain number — no "+0 AC against opportunity attacks"', () => {
  const eyes: EquippedItem = { internalId: 'ID_FMP_MAGIC_ITEM_3269', name: 'Heavy Shield of Eyes', itemSlot: 'shield', shieldBonus: 2,
    rawRules: [stat('AC', '+Shield Bonus', { type: 'item', condition: 'against opportunity attacks' })] };
  const boots: EquippedItem = { internalId: 'ID_FMP_MAGIC_ITEM_7289', name: 'Resplendent Boots', itemSlot: 'feet',
    rawRules: [stat('AC', 'ID_FMP_ITEM_SET_9 Set Count', { type: 'item', condition: 'against opportunity attacks' })] };
  const agile: EquippedItem = { ...LEATHER, name: 'Agile Leather Armor +3', enhancementBonus: 3,
    rawRules: [stat('AC', '+ABILITYMOD(dex)', { type: 'item', condition: 'while you are not bloodied (max +2)' })] };
  const magius: EquippedItem = { internalId: 'ID_TIV_MAGIC_ITEM_DRAGONMAGAZINE421-5', name: 'Staff of Magius', itemSlot: 'implement',
    rawRules: [stat('AC', '+2', { type: 'item' })] };
  const ctx = withEquipment({ armor: agile, shield: eyes, feet: boots, implement: magius });
  evaluateAllEquippedItems(ctx);
  assert.deepEqual(pool(ctx, 'AC'), ['2 item Staff of Magius (item)'], 'only the plain +2 enters AC');
  // The same filter decides what the delve treats as stamped.
  assert.equal(itemRuleStampedDefense(eyes.rawRules![0]), null);
  assert.deepEqual(itemRuleStampedDefense(magius.rawRules![0]), { defense: 'ac', value: 2 });
  assert.equal(itemRuleStampedDefense(stat('Armor Class', '+2', { type: 'Enhancement' })), null, 'a field number is no Property bonus');
});

test('the sheet prints no +0 defense reminder', () => {
  const src = readFileSync('packages/client/src/composables/useSheetData.ts', 'utf8');
  const notes = src.slice(src.indexOf('const conditionalDefenseNotes'), src.indexOf('const conditionalSkillNotes'));
  assert.match(notes, /if \(b\.value === 0\) continue;/);
});

// ── the Hyrsam Fiddle: both halves or neither ──────────────────────────────

const FIDDLE: EquippedItem = {
  internalId: 'ID_TIV_MAGIC_ITEM_DRAGONMAGAZINE422-1', name: 'Hyrsam Fiddle +1', itemSlot: 'Off-hand', isOffHand: true,
  rawRules: [1, 2].flatMap(n => [
    stat('AC', '+1', { type: 'Shield', wearing: `weapon:HYRSAM FIDDLESTICK +${n}` }),
    stat('Reflex', '+1', { type: 'Shield', wearing: `weapon:HYRSAM FIDDLESTICK +${n}` }),
  ]),
};

test('with the fiddlestick in the other hand the fiddle gives +1 shield to AC AND Reflex', () => {
  const stick: EquippedItem = { internalId: 'ID_FMP_WEAPON_1', name: 'Hyrsam Fiddlestick Dagger +1', itemSlot: 'mainHand',
    weaponGroups: ['light blade'], enchantmentInternalId: 'ID_TIV_MAGIC_ITEM_DRAGONMAGAZINE422-7', enchantmentName: 'Hyrsam Fiddlestick +1' };
  const ctx = withEquipment({ mainHand: stick, offHand: FIDDLE });
  assert.equal(checkWearing('weapon:HYRSAM FIDDLESTICK +1', ctx), true, 'the enchantment\'s own name is read');
  assert.equal(checkWearing('weapon:HYRSAM FIDDLESTICK +2', ctx), false);
  evaluateAllEquippedItems(ctx);
  assert.equal(getStackedStat(ctx, 'AC'), 1, 'the AC half joins the total, not just the pool');
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 1, 'and so does the Reflex half');
});

test('without the fiddlestick neither half counts', () => {
  const sword: EquippedItem = { internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', itemSlot: 'mainHand', weaponGroups: ['heavy blade'] };
  const ctx = withEquipment({ mainHand: sword, offHand: FIDDLE });
  evaluateAllEquippedItems(ctx);
  assert.equal(getStackedStat(ctx, 'AC'), 0);
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 0);
});

test('equipment-rules says what it does now (no fiddlestick bare-name claim, no dead colon test)', () => {
  const src = readFileSync('packages/shared/src/interpreter/equipment-rules.ts', 'utf8');
  assert.doesNotMatch(src, /wearing="Hyrsam Fiddle \+1"/);
  assert.doesNotMatch(src, /if \(wearing && !wearing\.includes\(':'\)\) return false;/);
});

// ── the Defensive property counts once ─────────────────────────────────────

const PARRYING: EquippedItem = { internalId: 'ID_FMP_WEAPON_57', name: 'Parrying dagger', itemSlot: 'mainHand',
  weaponGroups: ['light blade'], weaponProperties: ['off-hand', 'defensive'] };
const SHORT_SWORD: EquippedItem = { internalId: 'ID_FMP_WEAPON_20', name: 'Short sword', itemSlot: 'offHand', isOffHand: true,
  weaponGroups: ['light blade'], weaponProperties: ['off-hand'] };
/** The Level 1 scaffolding's own rule, evaluated with the equipment in place. */
const LEVEL1_DEFENSIVE = { internalId: 'ID_INTERNAL_LEVEL_1', name: '1', elementType: 'Level', rules: [stat('AC', '+1', { type: 'Defensive', wearing: 'DEFENSIVE:' })] };

test('a defensive weapon in the MAIN hand with another in the off hand is +1 AC, not +2', () => {
  const ctx = withEquipment({ mainHand: PARRYING, offHand: SHORT_SWORD });
  evaluateEntry(LEVEL1_DEFENSIVE as never, ctx);
  applyEquipmentBonuses(ctx);
  assert.equal(getStackedStat(ctx, 'AC'), 1);
  assert.deepEqual(pool(ctx, 'AC'), ['1 untyped Parrying dagger (defensive)']);
});

test('a lone defensive weapon gives nothing; in the OFF hand it still gives +1 (Fighter_Assassin_21)', () => {
  const lone = withEquipment({ mainHand: PARRYING });
  evaluateEntry(LEVEL1_DEFENSIVE as never, lone);
  applyEquipmentBonuses(lone);
  assert.equal(getStackedStat(lone, 'AC'), 0, 'the property needs a weapon in the other hand');
  const off = withEquipment({ mainHand: { ...SHORT_SWORD, itemSlot: 'mainHand', isOffHand: false }, offHand: { ...PARRYING, itemSlot: 'offHand', isOffHand: true } });
  evaluateEntry(LEVEL1_DEFENSIVE as never, off);
  applyEquipmentBonuses(off);
  assert.equal(getStackedStat(off, 'AC'), 1);
});

// ── two rows of one base item are two items ────────────────────────────────

test('a plain short sword in the main hand no longer hides the Rhythm Blade short sword in the off hand', () => {
  const RHYTHM = 'ID_FMP_MAGIC_ITEM_6988';
  const blade: EquippedItem = { ...SHORT_SWORD, name: 'Rhythm Blade Short sword +4', enchantmentInternalId: RHYTHM,
    rawRules: [stat('AC', '+1', { wearing: `offhand-magic item:${RHYTHM}` }), stat('Reflex Defense', '+1', { wearing: `offhand-magic item:${RHYTHM}` })] };
  const ctx = withEquipment({ mainHand: { ...SHORT_SWORD, itemSlot: 'mainHand', isOffHand: false }, offHand: blade });
  evaluateAllEquippedItems(ctx);
  assert.equal(getStackedStat(ctx, 'AC'), 1, 'CB: +1 AC');
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 1, 'CB: +1 Reflex');
  // A Rhythm Blade in EACH hand: the off-hand gate is each blade's own, so only the off-hand one gives its +1.
  const twin = withEquipment({ mainHand: { ...blade, itemSlot: 'mainHand', isOffHand: false }, offHand: { ...blade } });
  evaluateAllEquippedItems(twin);
  assert.equal(getStackedStat(twin, 'AC'), 1, 'the main-hand blade is not in the off hand');
  assert.equal(getStackedStat(twin, 'Reflex Defense'), 1);
  // One item in two slots still runs once.
  const staffCtx = withEquipment({});
  const staff: EquippedItem = { internalId: 'ID_X_STAFF', name: 'Staff of Magius', itemSlot: 'mainHand', rawRules: [stat('AC', '+2', { type: 'item' })] };
  staffCtx.equipment = { mainHand: staff, implement: staff } as typeof staffCtx.equipment;
  evaluateAllEquippedItems(staffCtx);
  assert.equal(pool(staffCtx, 'AC').length, 1, 'the same object in two slots is evaluated once');
});

// ── the delve: no switch for a bonus the item's own rules stamp ────────────

const ITEMS: Array<{ name: string; property: string; rules: RuleNode[] }> = [
  { name: 'Defensive Staff +2',
    property: 'Gain a +1 item bonus to your Fortitude, Reflex, and Will defenses. If you have the Staff of Defense class feature, you also gain a +1 item bonus to your AC.',
    rules: [stat('Fortitude Defense', '+1', { type: 'item' }), stat('Reflex Defense', '+1', { type: 'item' }), stat('Will Defense', '+1', { type: 'item' }), stat('AC', '+1', { type: 'item', requires: 'Staff of Defense' })] },
  { name: 'Elven Chain Shirt (heroic tier)',
    property: 'You gain a +1 item bonus to AC while wearing this shirt with light armor or no armor.',
    rules: [stat('AC', '+1', { type: 'Magic Item', 'not-wearing': 'armor:heavy' })] },
  { name: 'Shield of Prator',
    property: 'See Below:\r* You gain resist 10 to the following damage types: acid, cold, fire, lightning, and thunder.\r* You gain a +1 bonus to AC and Reflex while using the shield.',
    rules: [stat('AC', '+1', { type: 'magic item', wearing: 'armor:shield' }), stat('Reflex Defense', '+1', { type: 'magic item', wearing: 'armor:shield' })] },
  { name: 'Hyrsam Fiddle +1',
    property: 'See Below:\r* Bards can use this item as an implement for bard powers and bard paragon path powers.\r* When you hold a Hyrsam fiddle in one hand and a Hyrsam fiddlestick in the other, you gain a +1 shield bonus to your AC and Reflex.',
    rules: FIDDLE.rawRules!.slice(0, 2) },
];
const CTX = { level: 10, abilities: { str: 16, con: 14, dex: 14, int: 16, wis: 12, cha: 10 } as never, className: 'wizard' };

for (const item of ITEMS) {
  test(`the delve offers no manual switch for ${item.name}'s stamped defense bonus`, () => {
    const c = compileItem({ id: item.name, name: item.name, fields: { Property: item.property }, hasBuilderRules: true }, CTX);
    const manual = (c.property?.modifiers ?? []).filter(m => m.applies === 'defense' && m.predicate.kind === 'manual');
    assert.ok(manual.length > 0, 'the sentence compiles to a manual switch on its own');
    const lines = [...c.lines];
    const kept = withoutStampedDefenses(c.property!.modifiers, item.rules, lines, item.name);
    assert.equal(kept.filter(m => m.applies === 'defense' && m.predicate.kind === 'manual').length, 0, 'no switch left');
    assert.equal(lines.filter(l => l.verdict === 'manual').length, 0, 'and its line reads as the builder\'s');
  });
}

test('the seat (buildHeroSetup) carries no switch for an Elven Chain Shirt or a Defensive Staff it already stamps', () => {
  const stamp: HeroStamp = {
    maxHp: 60, surgesPerDay: 8, surgeValue: 15, speed: 6,
    abilities: { Str: 10, Con: 14, Dex: 14, Int: 18, Wis: 12, Cha: 10 },
    defenses: { ac: 22, fortitude: 19, reflex: 21, will: 20 }, proficiencies: [],
  };
  const seat = { id: 'hero', characterId: 'c-10', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
  const item = (name: string, slot: string, it: typeof ITEMS[number]) => ({
    id: name, name, slot, enhancement: 0, level: 9, category: 'item', fields: { Property: it.property }, hasBuilderRules: true, rawRules: it.rules,
  });
  const built = buildHeroSetup(
    { name: 'Wiz', level: 10, className: 'Wizard', payload: { version: 3, level: 10, selectedEquipment: [] } },
    stamp, new Map(), seat,
    { features: [], items: [item('Elven Chain Shirt (heroic tier)', 'armor', ITEMS[1]), item('Defensive Staff +2', 'implement', ITEMS[0])] },
  );
  const switches = (built.setup.modifiers ?? []).filter(m => m.applies === 'defense' && m.predicate.kind === 'manual');
  assert.deepEqual(switches.map(m => m.source), [], 'no manual defense switch from either item');
  assert.equal(built.lines.filter(l => l.verdict === 'manual' && /Elven Chain|Defensive Staff/.test(l.source)).length, 0);
});

test('a situational rule is no stamp: its switch stays; a half-stamped switch keeps the other half', () => {
  const c = compileItem({ id: 'x', name: 'Test Shield', fields: { Property: 'You gain a +1 bonus to AC and Reflex while using the shield.' }, hasBuilderRules: true }, CTX);
  const mods = c.property!.modifiers;
  assert.equal(withoutStampedDefenses(mods, [stat('AC', '+1', { condition: 'while you are bloodied' })]).length, mods.length,
    'a conditional rule is a reminder the stamp never counts');
  const half = withoutStampedDefenses(mods, [stat('AC', '+1', { wearing: 'armor:shield' })]);
  assert.deepEqual(half.find(m => m.applies === 'defense')?.defenses, ['ref'], 'only the stamped AC comes off');
  // The item's enhancement (or any other number) on the same defense is not this sentence's bonus.
  assert.equal(withoutStampedDefenses(mods, [stat('Armor Class', '+1', { type: 'Enhancement' }), stat('AC', '+2', { type: 'item' })]).length, mods.length);
});

// ── planTrainings: a recorded pin must fit its slot and cost no other slot ─

test('a pin whose slot category does not allow the skill is dropped; the matching places it', () => {
  const categories = { FIGHTER: ['Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'], $$CLASS: ['Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'], ANY: null };
  const plan = planTrainings([
    { key: 'fighter#0:0', category: 'FIGHTER' },
    { key: 'human#0:0', category: '$$CLASS', pinned: 'Arcana' },
    { key: 'feat#0:0', category: 'ANY' },
  ], ['Arcana', 'Athletics', 'Heal'], categories);
  assert.notEqual(plan.get('human#0:0'), 'Arcana', 'Arcana is no fighter skill');
  assert.equal(plan.get('feat#0:0'), 'Arcana', 'the any-skill slot takes it');
  assert.deepEqual([...plan.values()].sort(), ['Arcana', 'Athletics', 'Heal']);
});

test('the Athletics/Heal case: a pin that would starve a narrower slot is dropped', () => {
  const plan = planTrainings([
    { key: 'cls#0:0', category: 'ONLY_ATHLETICS' },
    { key: 'human#0:0', category: '$$CLASS', pinned: 'Athletics' },
  ], ['Athletics', 'Heal'], { ONLY_ATHLETICS: ['Athletics'], $$CLASS: ['Athletics', 'Heal'] });
  assert.equal(plan.get('cls#0:0'), 'Athletics');
  assert.equal(plan.get('human#0:0'), 'Heal');
});

test('a pin that fits and costs nothing still holds its slot (CB_Gold_L1_Human_Fighter: Heal)', () => {
  const fighter = ['Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'];
  const plan = planTrainings([
    { key: 'f#0:0', category: 'F' }, { key: 'f#0:1', category: 'F' }, { key: 'f#0:2', category: 'F' },
    { key: 'human#0:0', category: '$$CLASS', pinned: 'Heal' },
  ], ['Heal', 'Athletics', 'Streetwise', 'Intimidate'], { F: fighter, $$CLASS: fighter });
  assert.equal(plan.get('human#0:0'), 'Heal');
  assert.deepEqual([plan.get('f#0:0'), plan.get('f#0:1'), plan.get('f#0:2')].sort(), ['Athletics', 'Intimidate', 'Streetwise']);
});
