/**
 * 0.8.317 — the custom print sheet's weapon rows are the sheet's OWN weapon contexts: usePowerMath's main hand (or
 * the stand-in it swings — an Iron Wand as a mace, Feral Armor's claws) and its variants (a double weapon's other
 * end, the off hand), each priced by the same workup the sheet's Melee Basic Attack card runs. The card's own code
 * (useSheetPowerCards.computedLines + usePowerMath.formatWorkupLines) is lifted out of its module and run beside the
 * rows, the way tests/unit/bug-wave-3.test.ts does, and the numbers must agree.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as Vue from 'vue';
import { computePowerWorkup, PROJECTILE_WEAPON_GROUPS } from '../../packages/shared/src/powerMath.js';
import { baseEntryId } from '../../packages/client/src/utils/entryId.js';
import { attackCardBreakdown, damageCardBreakdown } from '../../packages/client/src/utils/statBreakdowns.js';
import { numbersFromCard, type WeaponRow } from '../../packages/client/src/utils/customSheet.ts';
import { HELD_IMPLEMENT_TYPES, implementTypeOf } from '../../packages/client/src/composables/equipmentSlot.ts';
import * as weaponRowsModule from '../../packages/client/src/utils/weaponRows.ts';
import * as weaponRangeFlagsModule from '../../packages/client/src/utils/weaponRangeFlags.ts';
// 0.8.351 (O-TRAITS): useWeaponRows reads the reach a feature gives a weapon (utils/weaponReach.ts).
import * as weaponReachModule from '../../packages/client/src/utils/weaponReach.ts';
import { carriedWeaponItems, carriedWeaponSources, mayBeCarriedWeapon, numbersFromWorkup, weaponItemOf, weaponRowsFrom, wieldedWeaponSources, type WeaponItemLike } from '../../packages/client/src/utils/weaponRows.ts';

function extract(file: string, name: string): string {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  const source = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true);
  let found = '';
  const visit = (node: ts.Node) => { if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node.getText(source); ts.forEachChild(node, visit); };
  visit(source);
  assert(found, `Missing ${name}`);
  return ts.transpileModule(found, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}

// The live Melee Basic Attack fields (bare \r and all) and the sheet row the card is built from.
const MBA_FIELDS = { Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.\rIncrease damage to 2[W] + Strength modifier damage at 21st level.', 'Attack Type': 'Melee weapon' };
const mbaPower = { id: 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK', name: 'Melee Basic Attack', attackType: 'Melee weapon', className: 'Warlock', usage: null, keywords: ['Weapon'] };
const mbaDetail = { fields: MBA_FIELDS, keywords: ['Weapon'], powerUsage: 'At-Will' };
/** What the card hands the workup (computedLines' `powerArg`), which the rows are given too. */
const mbaArg = { id: mbaPower.id, name: mbaPower.name, keywords: mbaPower.keywords, attackType: mbaPower.attackType, fields: MBA_FIELDS, className: mbaPower.className, usage: 'At-Will' };

type Ctx = { name: string; baseName?: string; groups: string[]; proficiencyBonus: number; proficient: boolean; damageDice: string; enhancement?: number; weaponCategory?: string; properties?: string[] };

/** A stand-in for usePowerMath: its contexts, and a workupFor that runs the real shared workup the way
 *  usePowerMath.workupFor does for a basic attack (level 6, Str 18). */
function fakePowerMath(main: Ctx | null, variants: Ctx[]) {
  return {
    weapon: { value: main }, mbaVariants: { value: variants }, rbaVariants: { value: [] as Ctx[] },
    workupFor(arg: typeof mbaArg, override?: Ctx | null) {
      const weapon = override !== undefined ? override : main;
      const keywords = arg.keywords.map(k => k.toLowerCase());
      return computePowerWorkup(
        { level: 6, abilityMods: { str: 4, con: 1, dex: 2, int: 0, wis: 0, cha: 3 }, stats: new Map(), statBonuses: new Map(), weapon: weapon as never, implement: null },
        { name: arg.name, id: arg.id, keywords, attackLine: arg.fields.Attack, hitLine: arg.fields.Hit, attackType: 'melee weapon', basicAttack: 'melee' },
      );
    },
  };
}

/** The sheet's Melee Basic Attack card lines, from the sheet's own code. */
function cardLines(pm: ReturnType<typeof fakePowerMath>) {
  const code = extract('../../packages/client/src/composables/useSheetPowerCards.ts', 'computedLines');
  const formatCode = extract('../../packages/client/src/composables/usePowerMath.ts', 'formatWorkupLines').replace(/^export /m, '');
  const format = new Function(`${formatCode};return formatWorkupLines;`)();
  const run = new Function('computedPowers', 'powerMath', 'opts', 'v3Store', 'formatWorkupLines', 'baseEntryId', 'attackCardBreakdown', 'damageCardBreakdown', `${code};return computedLines;`)(
    { value: true }, pm, {}, { level: 6 }, (wu: unknown, hit: string, cond: unknown) => format(wu, hit, cond), baseEntryId, attackCardBreakdown, damageCardBreakdown);
  return run(mbaPower, mbaDetail, mbaPower.keywords) as { computedAttack: string; computedHit: string };
}
/** The card's lines split into its weapons: the main hand first, then one "<label>: …" per variant. */
const segments = (lines: { computedAttack: string; computedHit: string }) => {
  const atk = lines.computedAttack.split('   ·   ');
  const hit = lines.computedHit.split('   ·   ');
  return atk.map((a, i) => numbersFromCard({ computedAttack: a.replace(/^[^:()]+:\s*/, ''), computedHit: (hit[i] ?? '').replace(/^[^:()]+:\s*/, '') }));
};
function rowsFor(pm: ReturnType<typeof fakePowerMath>, items: WeaponItemLike[]) {
  const wielded = wieldedWeaponSources(pm.weapon.value, [...pm.mbaVariants.value, ...pm.rbaVariants.value], items);
  return weaponRowsFrom(wielded, {
    numbers: (_kind, ctx) => numbersFromWorkup(pm.workupFor(mbaArg, ctx)),
    isProjectile: () => false,
    canRangedBasic: () => false,
    range: () => null,
  });
}

test('an Iron Wand the sheet swings as a mace gets a row, with the numbers the Melee Basic Attack card prints', () => {
  const wand: Ctx = { name: 'Iron Wand (as Mace)', baseName: 'Iron Wand', groups: ['mace'], proficiencyBonus: 2, proficient: true, damageDice: '1d8', enhancement: 1, weaponCategory: 'simple melee' };
  const items: WeaponItemLike[] = [{ id: 'wand', name: 'Iron Wand', equippedSlot: 'mainHand' }, { id: 'robe', name: 'Robe', equippedSlot: 'armor' }];
  const pm = fakePowerMath(wand, []);
  const rows = rowsFor(pm, items);
  assert.deepEqual(rows.map(r => [r.key, r.name, r.where]), [['wand', 'Iron Wand (as Mace)', 'main hand']]);
  const [card] = segments(cardLines(pm));
  assert.ok(card && rows[0].melee, 'both computed');
  assert.deepEqual(rows[0].melee, card);
  // Stored with no weapon group and no compendium fields in hand, the wand is no carried-weapon candidate (with its
  // WeaponEquiv field it is — see "a carried staff" below).
  assert.deepEqual(carriedWeaponItems(items, []).map(i => i.id), []);
});

test('Feral Armor\'s claws (no weapon in hand) print as a row from the armor slot', () => {
  const claws: Ctx = { name: 'Feral Armor (as Feral Armor Claw)', baseName: 'Feral Armor', groups: ['light blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8', weaponCategory: 'military melee' };
  const pm = fakePowerMath(claws, []);
  const rows = rowsFor(pm, [{ id: 'feral', name: 'Feral Armor', equippedSlot: 'armor' }]);
  assert.deepEqual(rows.map(r => [r.key, r.where]), [['feral', 'armor']]);
  const [card] = segments(cardLines(pm));
  assert.ok(card && rows[0].melee, 'both computed');
  assert.deepEqual(rows[0].melee, card);
});

test("a double weapon's other end gets its own row, matching the line the card appends for it", () => {
  const urgrosh: Ctx = { name: 'Urgrosh', baseName: 'Urgrosh', groups: ['axe', 'spear'], proficiencyBonus: 2, proficient: true, damageDice: '1d12', weaponCategory: 'superior melee' };
  const second: Ctx = { name: 'Urgrosh - Secondary end', baseName: 'Urgrosh - Secondary end', groups: ['spear'], proficiencyBonus: 2, proficient: true, damageDice: '1d8', weaponCategory: 'superior melee' };
  const items: WeaponItemLike[] = [{ id: 'urg', name: 'Urgrosh', equippedSlot: 'mainHand', weaponGroup: 'axe, spear', isDoubleWeapon: true, doubleSecondary: { id: 'urg2', name: 'Urgrosh - Secondary end' } }];
  const pm = fakePowerMath(urgrosh, [second]);
  const rows = rowsFor(pm, items);
  assert.deepEqual(rows.map(r => [r.key, r.name, r.where]), [['urg', 'Urgrosh', 'main hand'], ['urg#secondary', 'Urgrosh - Secondary end', 'off hand']]);
  const card = segments(cardLines(pm));
  assert.equal(card.length, 2, 'the card carries a line for each end');
  assert.deepEqual(rows[0].melee, card[0]);
  assert.deepEqual(rows[1].melee, card[1]);
  assert.notDeepEqual(rows[0].melee, rows[1].melee, 'the ends roll different dice');
});

test('each wielded weapon is listed once; the carried ones follow; a non-weapon never is', () => {
  const sword: Ctx = { name: 'Longsword', baseName: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8' };
  const dagger: Ctx = { name: 'Dagger', baseName: 'Dagger', groups: ['light blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d4', properties: ['light thrown'] };
  const bow: Ctx = { name: 'Longbow', baseName: 'Longbow', groups: ['bow'], proficiencyBonus: 2, proficient: true, damageDice: '1d10' };
  const items: WeaponItemLike[] = [
    { id: 'sword', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'heavy blade' },
    { id: 'dagger', name: 'Dagger', equippedSlot: 'offHand', weaponGroup: 'light blade' },
    { id: 'bow', name: 'Longbow', weaponGroup: 'bow' },
    { id: 'kit', name: "Adventurer's Kit" },
  ];
  // A thrown off-hand dagger sits in BOTH variant lists; it prints once.
  const wielded = wieldedWeaponSources(sword, [dagger, dagger], items);
  assert.deepEqual(wielded.map(w => [w.key, w.where]), [['sword', 'main hand'], ['dagger', 'off hand']]);
  const carried = carriedWeaponItems(items, wielded);
  assert.deepEqual(carried.map(i => i.id), ['bow']);
  const sources = [...wielded, ...carriedWeaponSources(carried.map(item => ({ item, ctx: bow })))];
  assert.deepEqual(sources.map(s => [s.key, s.where]), [['sword', 'main hand'], ['dagger', 'off hand'], ['bow', null]]);
});

// ── Review, round 3 ────────────────────────────────────────────────────────────

/** Top-level functions and consts lifted out of a module by name, as plain JS (types erased, `export` dropped). */
function declarations(file: string, names: string[]): string {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  const source = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true);
  const parts: string[] = [];
  const found = new Set<string>();
  for (const st of source.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && names.includes(st.name.text)) { parts.push(st.getText(source)); found.add(st.name.text); }
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && names.includes(d.name.text)) { parts.push(st.getText(source)); found.add(d.name.text); }
      }
    }
  }
  for (const n of names) assert(found.has(n), `Missing ${n}`);
  return ts.transpileModule(parts.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
    .outputText.replace(/^export /gm, '');
}

type Stats = { dice: string; prof: number; category: string; name: string; group: string; hands?: string } | null;
/** usePowerMath's own stand-in reading (its module reads import.meta.env, so it cannot be imported in Node). */
const equiv = new Function('implementTypeOf', 'HELD_IMPLEMENT_TYPES',
  `${declarations('../../packages/client/src/composables/usePowerMath.ts', ['weaponEquivKey', 'standInStats', 'mainHandSwings', 'enhancementOf', 'weaponEquivKeyOf', 'WEAPON_EQUIV_STATS'])}
return { standInStats, mainHandSwings, enhancementOf };`,
)(implementTypeOf, HELD_IMPLEMENT_TYPES) as {
  standInStats: (it: object, fields: Record<string, string>, heldOnly?: boolean) => Stats;
  mainHandSwings: (mh: object, fields: Record<string, string>, standIn: unknown) => boolean;
  enhancementOf: (fields: Record<string, string>) => number;
};

/** The primary numbers of the card's lines (the variant segments aside); damage null where the card has none. */
const cardPrimary = (lines: { computedAttack: string | null; computedHit: string | null }) =>
  numbersFromCard({ computedAttack: (lines.computedAttack ?? '').split('   ·   ')[0], computedHit: (lines.computedHit ?? '').split('   ·   ')[0] });

/** The rows' own workup deps, over a fake power math. */
const rowDeps = (pm: ReturnType<typeof fakePowerMath>) => ({
  numbers: (_kind: 'melee' | 'ranged', ctx: Ctx) => numbersFromWorkup(pm.workupFor(mbaArg, ctx)),
  isProjectile: () => false,
  canRangedBasic: () => false,
  range: () => null,
});

// Compendium fields as heroic4e.com/api/entries served them on 2026-09-23 (wand, staffs, Quarterstaff, Iron Wand), the
// rows the .dnd4e import stores; the orb's and Feral Armor's are the shapes the code reads (a superior implement's
// Group, a WeaponEquiv rule node).
const WAND_IMPLEMENT = { item: { id: 'wand', name: 'Wand Implement', equippedSlot: 'mainHand' }, fields: { Category: 'Gear' } };
const STAFF_OF_MISSILE_MASTERY = { item: { id: 'staff', name: 'Staff of Missile Mastery +2', magicItemType: 'Staff' }, fields: { 'Magic Item Type': 'Staff', Enhancement: '+2 attack rolls and damage rolls', Property: 'When you use magic missile with this implement, you gain an item bonus to the damage equal to the staff \'s enhancement bonus.' } };
const GUARDIAN_STAFF = { item: { id: 'gstaff', name: 'Guardian staff', weaponGroup: 'Staff' }, fields: { Group: 'Staff', Properties: 'Energized (force), Shielding', WeaponEquiv: 'ID_FMP_WEAPON_10' } };
const STAFF_IMPLEMENT = { item: { id: 'simpl', name: 'Staff Implement' }, fields: { Category: 'Gear' } };
const QUARTERSTAFF = { item: { id: 'qs', name: 'Quarterstaff' }, fields: { Group: 'Staff', Damage: '1d8', 'Hands Required': 'Two-Handed', 'Weapon Category': 'Simple Melee', 'Proficiency Bonus': '2' } };
const IRON_WAND = { item: { id: 'iwand', name: 'Iron Wand +5', magicItemType: 'Wand' }, fields: { 'Magic Item Type': 'Wand', WeaponEquiv: 'mace:weapon' } };
const ACCURATE_ORB = { item: { id: 'orb', name: 'Accurate orb', weaponGroup: 'Orb' }, fields: { Group: 'Orb', Properties: 'Accurate' } };
const FERAL_ARMOR = { item: { id: 'feral', name: 'Feral Armor', rawRules: [{ tag: 'modify', attrs: { Field: 'WeaponEquiv', value: 'Feral Armor Claw' } }] }, fields: {} as Record<string, string> };
const LONGSWORD_FIELDS = { Group: 'Heavy Blade', Damage: '1d8', 'Weapon Category': 'Military Melee', 'Proficiency Bonus': '3' };

/** The real composables/useWeaponRows.ts, run in Node: real Vue and weaponRows, a stand-in builder store, and
 *  usePowerMath's own rangedBasicAbilityForWeapon. */
function loadUseWeaponRows(store: object) {
  const js = ts.transpileModule(readFileSync(new URL('../../packages/client/src/composables/useWeaponRows.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const ranged = new Function('PROJECTILE_WEAPON_GROUPS',
    `${declarations('../../packages/client/src/composables/usePowerMath.ts', ['PROJECTILE_GROUPS', 'wieldsProjectile', 'rangedBasicAbilityForWeapon'])}
return { rangedBasicAbilityForWeapon };`,
  )(PROJECTILE_WEAPON_GROUPS);
  const modules: Record<string, unknown> = {
    vue: Vue,
    '@heroic4e/shared': { PROJECTILE_WEAPON_GROUPS },
    '../stores/builder-v3.js': { useBuilderV3Store: () => store },
    './usePowerMath.js': ranged,
    '../utils/weaponRows.js': weaponRowsModule,
    // 0.8.351 (O-WEAPONS): the printed range under the build's weapon flags (Crossbow Savant).
    '../utils/weaponRangeFlags.js': weaponRangeFlagsModule,
    '../utils/weaponReach.js': weaponReachModule,
  };
  const mod = { exports: {} as Record<string, unknown> };
  new Function('require', 'exports', 'module', js)((id: string) => {
    assert(id in modules, `unexpected import ${id}`);
    return modules[id];
  }, mod.exports, mod);
  return mod.exports.useWeaponRows as (opts: object) => { rows: Vue.Ref<WeaponRow[]>; ready: Vue.Ref<boolean> };
}
const settle = async () => { for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 0)); await Vue.nextTick(); } };

test('review 3 #1: the weapon rows follow the character\'s math — raising Strength re-derives them, as it does the card', async () => {
  const sword: Ctx = { name: 'Longsword', baseName: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8' };
  const abilities = Vue.reactive({ str: 4 });
  const store = Vue.reactive({
    selectedEquipmentList: [{ id: 'sword', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }],
    level: 6, className: 'Fighter', proficiencies: [] as string[],
  });
  // usePowerMath's mathInput is a computed over the store; the card's workup reads it every time.
  const mathInput = Vue.computed(() => ({ level: 6, abilityMods: { str: abilities.str, con: 1, dex: 2, int: 0, wis: 0, cha: 3 }, stats: new Map(), statBonuses: new Map(), weapon: sword, implement: null }));
  const pm = {
    weapon: Vue.ref<Ctx | null>(sword), mbaVariants: Vue.ref<Ctx[]>([]), rbaVariants: Vue.ref<Ctx[]>([]), mathInput,
    workupFor(arg: typeof mbaArg, override?: Ctx | null) {
      return computePowerWorkup(
        { ...mathInput.value, weapon: (override ?? sword) as never },
        { name: arg.name, id: arg.id, keywords: arg.keywords.map(k => k.toLowerCase()), attackLine: arg.fields.Attack, hitLine: arg.fields.Hit, attackType: 'melee weapon', basicAttack: 'melee' },
      );
    },
    basicContextFor: async () => null,
  };
  const useWeaponRows = loadUseWeaponRows(store);
  const scope = Vue.effectScope();
  const wr = scope.run(() => useWeaponRows({ powerMath: pm, basicPower: () => null, itemFields: () => null }))!;
  await settle();
  assert.deepEqual(wr.rows.value.map(r => r.melee), [{ attack: 10, defense: 'AC', damage: '1d8+4' }], 'Str +4, half level +3, proficiency +3');
  abilities.str = 6;
  await settle();
  assert.deepEqual(wr.rows.value.map(r => r.melee), [{ attack: 12, defense: 'AC', damage: '1d8+6' }], 'the row moved with the math');
  scope.stop();
});

test('review 3 #2: a wand in the main hand is no weapon — no row, and the sheet\'s card no longer lends it to the melee basic attack', () => {
  // usePowerMath's reading: no dice, no stand-in — the hand holds no weapon.
  assert.equal(equiv.standInStats(WAND_IMPLEMENT.item, WAND_IMPLEMENT.fields), null);
  assert.equal(equiv.mainHandSwings(WAND_IMPLEMENT.item, WAND_IMPLEMENT.fields, null), false);
  // A superior implement's Group is its implement type, not a weapon group.
  assert.equal(equiv.mainHandSwings(ACCURATE_ORB.item, ACCURATE_ORB.fields, equiv.standInStats(ACCURATE_ORB.item, ACCURATE_ORB.fields)), false);
  // Still swung: a real weapon; a stand-in; a row stored as a weapon whose entry did not load (the old reading).
  assert.equal(equiv.mainHandSwings({ name: 'Longsword' }, LONGSWORD_FIELDS, null), true);
  assert.equal(equiv.mainHandSwings(IRON_WAND.item, IRON_WAND.fields, equiv.standInStats(IRON_WAND.item, IRON_WAND.fields)), true);
  assert.equal(equiv.mainHandSwings({ name: 'Longsword', weaponGroup: 'Heavy Blade' }, {}, null), true);

  // Round 2's context for a magic wand in the hand: a "weapon" with no dice. The rows skip such a context...
  const oldWand: Ctx = { name: 'Wand of Accuracy +2', baseName: 'Wand of Accuracy +2', groups: [], proficiencyBonus: 0, proficient: false, damageDice: '', enhancement: 2 };
  assert.deepEqual(wieldedWeaponSources(oldWand, [], [{ id: 'wand', name: 'Wand of Accuracy +2', equippedSlot: 'mainHand' }]), []);
  // ...and the card: the old context lent the wand's +2 to a weapon attack; the empty hand the sheet now reads does not.
  const lent = cardPrimary(cardLines(fakePowerMath(oldWand, [])));
  const unarmed = cardPrimary(cardLines(fakePowerMath(null, [])));
  assert.deepEqual(lent, { attack: 9, defense: 'AC', damage: null });
  assert.deepEqual(unarmed, { attack: 7, defense: 'AC', damage: null }, 'Str +4, half level +3 — no implement enhancement on a weapon attack');

  // Feral Armor's claws are what the sheet swings then — the row is the armour's, not the wand's.
  const claws: Ctx & { standIn: boolean } = { name: 'Feral Armor (as Feral Armor Claw)', baseName: 'Feral Armor', groups: ['light blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8', standIn: true };
  const items: WeaponItemLike[] = [{ id: 'wand', name: 'Wand Implement', equippedSlot: 'mainHand' }, { id: 'feral', name: 'Feral Armor', equippedSlot: 'armor' }];
  assert.deepEqual(wieldedWeaponSources(claws, [], items).map(s => [s.key, s.name, s.where]), [['feral', 'Feral Armor (as Feral Armor Claw)', 'armor']]);
});

test('review 3 #4: an item with a weapon row never prints again as gear — the rows decide, one test (weaponItemOf)', () => {
  // An imported Longsword carries no stored weapon group; the sheet still swings it, from its compendium fields.
  const sword: Ctx = { name: 'Longsword', baseName: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8' };
  const staff: Ctx & { standIn: boolean } = { name: 'Staff of Missile Mastery +2 (as Quarterstaff)', baseName: 'Staff of Missile Mastery +2', groups: ['staff'], proficiencyBonus: 2, proficient: true, damageDice: '1d8', enhancement: 2, weaponCategory: 'simple melee', standIn: true };
  const equipment = [
    { id: 'sword', name: 'Longsword', equippedSlot: 'mainHand' },
    { id: 'staff', name: 'Staff of Missile Mastery +2', magicItemType: 'Staff' },
    { id: 'kit', name: 'Adventurer\'s Kit' },
  ];
  const pm = fakePowerMath(sword, []);
  const rows = weaponRowsFrom([
    ...wieldedWeaponSources(sword, [], equipment),
    ...carriedWeaponSources([{ item: equipment[1], ctx: staff }]),
  ], rowDeps(pm));
  assert.deepEqual(rows.map(r => [r.key, r.itemId, r.standIn]), [['sword', 'sword', false], ['staff', 'staff', true]]);
  assert.deepEqual(rows.map(weaponItemOf), ['sword', null], 'a weapon owns its item; a stand-in (a staff, still an implement) does not');
  // The page's worn and carried lists drop exactly the items a row owns.
  const owned = new Set(rows.map(weaponItemOf).filter(Boolean));
  assert.deepEqual(equipment.filter(e => !owned.has(e.id)).map(e => e.id), ['staff', 'kit']);
  // And the page reads that one test — not the stored weapon group, which an imported weapon lacks.
  const page = readFileSync(new URL('../../packages/client/src/pages/SheetCustomPrintPage.vue', import.meta.url), 'utf8');
  const gear = page.slice(page.indexOf('const gear = computed('), page.indexOf('// ── Feats, traits, skills'));
  assert.match(gear, /weapons\.rows\.value\.map\(weaponItemOf\)/);
  assert.doesNotMatch(gear, /isWeapon/);
});

test('review 3 #4/#6: two weapons the import filed under one id (kaeltor12\'s two greatbows) print as two rows with their own keys', () => {
  const supreme: Ctx = { name: 'Supreme Skirmisher\'s Greatbow +2', baseName: 'Greatbow', groups: ['bow'], proficiencyBonus: 2, proficient: true, damageDice: '1d12', enhancement: 2 };
  const duelist: Ctx = { name: 'Duelist\'s Greatbow +1', baseName: 'Greatbow', groups: ['bow'], proficiencyBonus: 2, proficient: true, damageDice: '1d12', enhancement: 1 };
  const items: WeaponItemLike[] = [
    { id: 'gb', name: 'Greatbow', enchantment: { name: 'Duelist\'s Bow +1' } },
    { id: 'gb', name: 'Greatbow', equippedSlot: 'mainHand', weaponGroup: 'Bow', enchantment: { name: 'Supreme Skirmisher\'s Bow +2' } },
  ];
  const wielded = wieldedWeaponSources(supreme, [], items);
  assert.equal(wielded[0].item, items[1], 'the one in the hand');
  // The twin in the pack is still a carried weapon — "already listed" goes by the row, not the shared id.
  assert.deepEqual(carriedWeaponItems(items, wielded, () => ({ Group: 'Bow', Damage: '1d12' })), [items[0]]);
  const rows = weaponRowsFrom([...wielded, ...carriedWeaponSources([{ item: items[0], ctx: duelist }])], rowDeps(fakePowerMath(supreme, [])));
  assert.deepEqual(rows.map(r => [r.key, r.itemId, r.where]), [['gb', 'gb', 'main hand'], ['gb~2', 'gb', null]], 'unique keys for the print toggles and the page');
});

test('review 3 #6: a carried staff is a quarterstaff and gets its row like any carried weapon; a worn stand-in does not', () => {
  // Candidates for a carried row: the staff as the .dnd4e import stores it (no group, Magic Item Type Staff), an Iron
  // Wand by its WeaponEquiv field — not a plain wand, and not armour whose claws work only while it is worn.
  const fieldsOf: Record<string, Record<string, string>> = { staff: STAFF_OF_MISSILE_MASTERY.fields, wand: WAND_IMPLEMENT.fields, iwand: IRON_WAND.fields, feral: {} };
  const carriedIds = carriedWeaponItems(
    [STAFF_OF_MISSILE_MASTERY.item, { ...WAND_IMPLEMENT.item, equippedSlot: null }, IRON_WAND.item, { id: 'feral', name: 'Feral Armor' }, { id: 'kit', name: 'Adventurer\'s Kit' }],
    [], id => fieldsOf[id]).map(i => i.id);
  assert.deepEqual(carriedIds, ['staff', 'iwand']);
  assert.equal(mayBeCarriedWeapon(STAFF_IMPLEMENT.item, STAFF_IMPLEMENT.fields), true, 'the PHB\'s Staff Implement, by its name');

  // What basicContextFor prices them as (standInStats, held-only): every staff is the Quarterstaff; the Iron Wand a mace.
  const quarterstaff = { dice: '1d8', prof: 2, category: 'Simple Melee', name: 'Quarterstaff', group: 'staff', hands: 'Two-Handed' };
  assert.deepEqual(equiv.standInStats(STAFF_OF_MISSILE_MASTERY.item, STAFF_OF_MISSILE_MASTERY.fields, true), quarterstaff);
  assert.deepEqual(equiv.standInStats(GUARDIAN_STAFF.item, GUARDIAN_STAFF.fields, true), quarterstaff);
  assert.deepEqual(equiv.standInStats(STAFF_IMPLEMENT.item, STAFF_IMPLEMENT.fields, true), quarterstaff);
  assert.equal(equiv.standInStats(QUARTERSTAFF.item, QUARTERSTAFF.fields, true), null, 'the Quarterstaff is a weapon of its own');
  assert.equal(equiv.standInStats(IRON_WAND.item, IRON_WAND.fields, true)?.name, 'Mace');
  assert.equal(equiv.standInStats(FERAL_ARMOR.item, FERAL_ARMOR.fields, true), null, 'claws are swung while the armour is worn, not drawn');
  assert.equal(equiv.standInStats(FERAL_ARMOR.item, FERAL_ARMOR.fields)?.name, 'Feral Armor Claw', 'worn, the sheet still swings them');
  // The import stores the staff without its +2; its own Enhancement field supplies it ("a MAGIC quarterstaff").
  assert.equal(equiv.enhancementOf(STAFF_OF_MISSILE_MASTERY.fields), 2);
  assert.equal(equiv.enhancementOf(WAND_IMPLEMENT.fields), 0);

  // The carried row prints what the sheet's card prints for the same staff in the hand.
  const asQuarterstaff: Ctx & { standIn: boolean } = { name: 'Staff of Missile Mastery +2 (as Quarterstaff)', baseName: 'Staff of Missile Mastery +2', groups: ['staff'], proficiencyBonus: 2, proficient: true, damageDice: '1d8', enhancement: 2, weaponCategory: 'simple melee', standIn: true };
  const [row] = weaponRowsFrom(carriedWeaponSources([{ item: STAFF_OF_MISSILE_MASTERY.item, ctx: asQuarterstaff }]), rowDeps(fakePowerMath(null, [])));
  assert.equal(row.name, 'Staff of Missile Mastery +2 (as Quarterstaff)');
  assert.equal(row.where, null, 'carried');
  assert.deepEqual(row.melee, { attack: 11, defense: 'AC', damage: '1d8+6' }, 'Str +4, half level +3, proficiency +2, enhancement +2');
  assert.deepEqual(row.melee, cardPrimary(cardLines(fakePowerMath(asQuarterstaff, []))));
});
