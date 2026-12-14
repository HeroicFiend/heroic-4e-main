/**
 * 0.8.318 — the empty hand's attack. With no weapon in hand the sheet's Melee Basic Attack card printed no damage at
 * all and the delve rolled the 1d8 it guesses for a weapon it cannot name. An unarmed attack is an improvised
 * one-handed weapon, 1d4 and no proficiency bonus (PH p.215; the compendium's "Unarmed attack"), the "Unarmed" block
 * the offline Character Builder prints (CB_Gold_L1_Human_Fighter.dnd4e: +6 vs AC, 1d4+5 — Str +5, One-handed Weapon
 * Talent +1, no proficiency). A wand or an orb in the main hand is no weapon (the sheet's own 0.8.317 reading); a
 * weapon in hand does not move; a monk's Monk Unarmed Strike and a feature that sets the unarmed die keep their own.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { computePowerWorkup } from '../../packages/shared/src/powerMath.js';
import { baseEntryId } from '../../packages/client/src/utils/entryId.js';
import { attackCardBreakdown, damageCardBreakdown } from '../../packages/client/src/utils/statBreakdowns.js';
import { numbersFromCard } from '../../packages/client/src/utils/customSheet.ts';
import { wieldedWeaponSources } from '../../packages/client/src/utils/weaponRows.ts';
import {
  UNARMED_ATTACK_NAME, isNonWeaponImplementRow, unarmedDie, unarmedWeaponContext,
} from '../../packages/client/src/utils/unarmedAttack.ts';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { arenaSetup } from '../../packages/shared/src/proving/sim.ts';
import { quickMonsterSetup } from '../../packages/shared/src/proving/monsterKits.ts';
import type { PowerDef } from '../../packages/shared/src/combat/types.ts';

// ── The rule itself ─────────────────────────────────────────────────────────

describe('the unarmed attack (utils/unarmedAttack.ts)', () => {
  it('rolls 1d4, 1d6 for a Large character, and the die a feature sets for "Unarmed attack"', () => {
    assert.equal(unarmedDie(), '1d4');
    assert.equal(unarmedDie([], 'Medium'), '1d4');
    assert.equal(unarmedDie([], 'Large'), '1d6', 'Unarmed attack (Large) is 1d6 in the compendium');
    // Bladed Fists (Dragon 419) and the Elemental Initiate write exactly this rule node.
    const bladedFists = { targetName: 'Unarmed attack', targetType: 'Weapon', field: 'Damage', value: '1d6' };
    assert.equal(unarmedDie([bladedFists]), '1d6');
    // Improved Monk Unarmed Strike names the monk's weapon, not the fist.
    assert.equal(unarmedDie([{ targetName: 'Monk Unarmed Strike', targetType: 'Weapon', field: 'Damage', value: '1d10' }]), '1d4');
    // Two features: the better die.
    assert.equal(unarmedDie([bladedFists, { ...bladedFists, value: '1d8' }]), '1d8');
  });

  it('is an improvised one-handed weapon of the Unarmed group, with no proficiency bonus', () => {
    const ctx = unarmedWeaponContext();
    assert.deepEqual(
      { name: ctx.name, baseName: ctx.baseName, groups: ctx.groups, proficiencyBonus: ctx.proficiencyBonus, proficient: ctx.proficient, damageDice: ctx.damageDice, handsRequired: ctx.handsRequired, enhancement: ctx.enhancement, weaponCategory: ctx.weaponCategory, unarmed: ctx.unarmed },
      { name: UNARMED_ATTACK_NAME, baseName: 'Unarmed attack', groups: ['unarmed'], proficiencyBonus: 0, proficient: false, damageDice: '1d4', handsRequired: 'One-Handed', enhancement: 0, weaponCategory: 'improvised melee', unarmed: true },
    );
  });

  it('reads a wand, an orb, a rod or a holy symbol in the main hand as no weapon — never a staff, a weapon, or an Iron Wand', () => {
    assert.equal(isNonWeaponImplementRow({ name: 'Wand of Accuracy +2', magicItemType: 'Wand' }), true);
    assert.equal(isNonWeaponImplementRow({ name: 'Orb of Imposition +1', magicItemType: 'Orb' }), true);
    assert.equal(isNonWeaponImplementRow({ name: 'Rod of Corruption +1', implementGroup: 'Rod' }), true);
    assert.equal(isNonWeaponImplementRow({ name: 'Holy Symbol' }), true, 'the PHB gear row carries its type only in its name');
    assert.equal(isNonWeaponImplementRow({ name: 'Staff of Ruin +1', magicItemType: 'Staff' }), false, 'a staff is a quarterstaff');
    assert.equal(isNonWeaponImplementRow({ name: 'Longsword', weaponGroup: 'Heavy Blade' }), false);
    assert.equal(isNonWeaponImplementRow({ name: 'Monk Unarmed Strike', weaponGroup: '' }), false);
    assert.equal(isNonWeaponImplementRow({ name: 'Iron Wand +5', magicItemType: 'Wand', rawRules: [{ tag: 'modify', attrs: { Field: 'WeaponEquiv', value: 'mace:weapon' } }] }), false, 'swung as a mace');
    assert.equal(isNonWeaponImplementRow({ name: 'Longsword' }), false, 'a bare imported weapon names no implement type — left alone');
    assert.equal(isNonWeaponImplementRow(null), false);
  });
});

// ── The sheet's card and the custom print sheet's rows ─────────────────────

function extract(file: string, name: string): string {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  const source = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true);
  let found = '';
  const visit = (node: ts.Node) => { if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node.getText(source); ts.forEachChild(node, visit); };
  visit(source);
  assert(found, `Missing ${name}`);
  return ts.transpileModule(found, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}

// The live Melee Basic Attack fields and the sheet row the card is built from (as tests/unit/custom-sheet-weapons.test.ts).
const MBA_FIELDS = { Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.\rIncrease damage to 2[W] + Strength modifier damage at 21st level.', 'Attack Type': 'Melee weapon' };
const mbaPower = { id: 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK', name: 'Melee Basic Attack', attackType: 'Melee weapon', className: 'Wizard', usage: null, keywords: ['Weapon'] };
const mbaDetail = { fields: MBA_FIELDS, keywords: ['Weapon'], powerUsage: 'At-Will' };
type Ctx = Parameters<typeof wieldedWeaponSources>[0];

/** usePowerMath's workup for a basic attack at level 6, Str 18, over a given stat pool. */
function fakePowerMath(main: Ctx | null, statBonuses: Map<string, unknown[]> = new Map()) {
  return {
    weapon: { value: main }, mbaVariants: { value: [] as Ctx[] }, rbaVariants: { value: [] as Ctx[] },
    workupFor(arg: { id: string; name: string; keywords: string[]; fields: Record<string, string> }, override?: Ctx | null) {
      const weapon = override !== undefined ? override : main;
      return computePowerWorkup(
        { level: 6, abilityMods: { str: 4, con: 1, dex: 2, int: 3, wis: 0, cha: 0 }, stats: new Map(), statBonuses: statBonuses as never, weapon: weapon as never, implement: null },
        { name: arg.name, id: arg.id, keywords: arg.keywords.map(k => k.toLowerCase()), attackLine: arg.fields.Attack, hitLine: arg.fields.Hit, attackType: 'melee weapon', basicAttack: 'melee' },
      );
    },
  };
}
/** The sheet's own Melee Basic Attack card code (useSheetPowerCards.computedLines + usePowerMath.formatWorkupLines). */
function cardPrimary(pm: ReturnType<typeof fakePowerMath>) {
  const code = extract('../../packages/client/src/composables/useSheetPowerCards.ts', 'computedLines');
  const formatCode = extract('../../packages/client/src/composables/usePowerMath.ts', 'formatWorkupLines').replace(/^export /m, '');
  const format = new Function(`${formatCode};return formatWorkupLines;`)();
  const run = new Function('computedPowers', 'powerMath', 'opts', 'v3Store', 'formatWorkupLines', 'baseEntryId', 'attackCardBreakdown', 'damageCardBreakdown', `${code};return computedLines;`)(
    { value: true }, pm, {}, { level: 6 }, (wu: unknown, hit: string, cond: unknown) => format(wu, hit, cond), baseEntryId, attackCardBreakdown, damageCardBreakdown);
  const lines = run(mbaPower, mbaDetail, mbaPower.keywords) as { computedAttack: string | null; computedHit: string | null };
  return numbersFromCard({ computedAttack: (lines.computedAttack ?? '').split('   ·   ')[0], computedHit: (lines.computedHit ?? '').split('   ·   ')[0] });
}

describe('the sheet: the Melee Basic Attack card with an empty hand', () => {
  it('prints 1d4 and no proficiency bonus — the card printed no damage at all before', () => {
    assert.deepEqual(cardPrimary(fakePowerMath(null)), { attack: 7, defense: 'AC', damage: null }, 'the old reading: no weapon, no dice');
    assert.deepEqual(cardPrimary(fakePowerMath(unarmedWeaponContext())), { attack: 7, defense: 'AC', damage: '1d4+4' },
      'Str +4, half level +3, no proficiency; 1d4 + Str');
  });

  it('a sheet holding a weapon does not move', () => {
    const sword: Ctx = { name: 'Longsword', baseName: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8' } as Ctx;
    assert.deepEqual(cardPrimary(fakePowerMath(sword)), { attack: 10, defense: 'AC', damage: '1d8+4' });
  });

  it('a feature\'s unarmed proficiency and die land on it: Bladed Fists (+2 Unarmed group:attack, 1d6), the Elemental Initiate (+2 Unarmed attack:attack)', () => {
    const prof = (source: string) => [{ value: 2, type: 'proficiency', source, conditional: null }];
    const bladed = new Map<string, unknown[]>([['Unarmed group:attack', prof('Bladed Fists')]]);
    const fists = unarmedWeaponContext({ modifications: [{ targetName: 'Unarmed attack', targetType: 'Weapon', field: 'Damage', value: '1d6' }] });
    assert.deepEqual(cardPrimary(fakePowerMath(fists, bladed)), { attack: 9, defense: 'AC', damage: '1d6+4' });
    const initiate = new Map<string, unknown[]>([['Unarmed attack:attack', prof('Elemental Initiate Starting Feature')]]);
    assert.deepEqual(cardPrimary(fakePowerMath(unarmedWeaponContext(), initiate)), { attack: 9, defense: 'AC', damage: '1d4+4' });
    // A heavy blade's bonus stays the heavy blade's.
    const bladeOnly = new Map<string, unknown[]>([['Heavy Blade group:attack', [{ value: 1, type: 'feat', source: 'Weapon Focus', conditional: null }]]]);
    assert.deepEqual(cardPrimary(fakePowerMath(unarmedWeaponContext(), bladeOnly)), { attack: 7, defense: 'AC', damage: '1d4+4' });
  });

  it('usePowerMath swings it only with nothing to swing — after a stand-in, never over a monk\'s strike', () => {
    const src = readFileSync(new URL('../../packages/client/src/composables/usePowerMath.ts', import.meta.url), 'utf8');
    const branch = src.slice(src.indexOf('const equivItem = store.selectedEquipmentList.find'), src.indexOf('const impl = implItem.value;'));
    assert.ok(branch.indexOf('if (equivItem && st)') < branch.indexOf('MONK_STRIKE_RE') && branch.indexOf('MONK_STRIKE_RE') < branch.indexOf('unarmedWeaponContext('),
      'stand-in first, then the monk\'s strike, then the unarmed attack');
    assert.match(branch, /unarmedWeaponContext\(\{ modifications: store\.context\?\.modifications, size: store\.size \}\)/);
  });

  it('the custom print sheet gives it no weapon row — and never the wand in the hand', () => {
    const items = [{ id: 'wand', name: 'Wand of Accuracy +2', equippedSlot: 'mainHand', magicItemType: 'Wand' }];
    assert.deepEqual(wieldedWeaponSources(unarmedWeaponContext() as Ctx, [], items), []);
    // An off-hand dagger still gets its row beside the empty main hand.
    const dagger = { name: 'Dagger', baseName: 'Dagger', groups: ['light blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d4' } as Ctx;
    assert.deepEqual(wieldedWeaponSources(unarmedWeaponContext() as Ctx, [dagger], [{ id: 'd', name: 'Dagger', equippedSlot: 'offHand', weaponGroup: 'Light Blade' }]).map(s => [s.key, s.where]),
      [['d', 'off hand']]);
  });
});

// ── The delve seat (heroSetup through usePowerUsage) ───────────────────────

const WIZARD_STAMP: HeroStamp = {
  maxHp: 40, surgesPerDay: 6, surgeValue: 10, speed: 6,
  abilities: { Str: 12, Con: 12, Dex: 14, Int: 18, Wis: 10, Cha: 8 },
  trainedSkills: ['Arcana'], initiative: 3,
  grantedPowers: [{ id: 'g-mba', name: 'Melee Basic Attack' }],
  defenses: { ac: 16, fortitude: 13, reflex: 17, will: 15 },
  savingThrowBonus: 0, attackRiders: [],
};
const MBA = { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' } };
const CLEAVE = { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage, and an enemy adjacent to you takes damage equal to your Strength modifier.' } };
const seat = { id: 'tok-hero', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };

function heroWith(equipment: Array<Record<string, unknown>>, stamp: HeroStamp = WIZARD_STAMP, level = 6) {
  const payload = { version: 3, level, selectedPowers: { 'atwill-1': { id: 'p-cleave', name: 'Cleave' } }, selectedFeats: [], selectedEquipment: equipment, trainedSkills: [] };
  const details = new Map([['g-mba', MBA], ['p-cleave', CLEAVE]]);
  return buildHeroSetup({ name: 'Hero', level, className: 'Wizard', payload }, stamp, details as never, seat).setup;
}
const damageOf = (p: PowerDef | undefined) => (p?.hit.find(e => e.kind === 'damage') as { damage?: { dice?: string } } | undefined)?.damage?.dice ?? null;
const mbaOf = (setup: ReturnType<typeof heroWith>) => setup.powers.find(p => p.basic === 'melee');

describe('the delve seat with an empty hand', () => {
  it('an empty-handed wizard swings 1d4 and no proficiency bonus (Str +1, half level +3)', () => {
    const s = heroWith([]);
    assert.equal(s.weapon, null, 'the engine still sees an empty hand');
    assert.equal(s.unarmedDie, '1d4');
    assert.equal(mbaOf(s)?.attack?.bonus, 4);
    assert.equal(damageOf(mbaOf(s)), '1d4+1');
    assert.equal(damageOf(s.powers.find(p => p.name === 'Cleave')), '1d4+1', 'every weapon power, as the Character Builder prints them');
  });

  it('a wand in the main hand is no weapon: 1d4, no proficiency, and the wand\'s +2 is not lent to the swing', () => {
    const s = heroWith([{ id: 'w', name: 'Wand of Accuracy +2', equippedSlot: 'mainHand', magicItemType: 'Wand', implementGroup: 'Wand', enhancement: 2 }]);
    assert.equal(mbaOf(s)?.attack?.bonus, 4);
    assert.equal(damageOf(mbaOf(s)), '1d4+1');
    assert.equal(s.weapon?.dieExpr, '1d4', 'what the engine rolls for a [W] of its own');
    assert.equal(s.weapon?.enhancement ?? 0, 0);
  });

  it('a hero holding a weapon does not move', () => {
    const s = heroWith([{ id: 'ls', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }]);
    assert.equal(s.weapon?.name, 'Longsword');
    assert.equal(s.weapon?.dieExpr, '1d8');
    // Str +1, half level +3, longsword +3.
    assert.equal(mbaOf(s)?.attack?.bonus, 7);
    assert.equal(damageOf(mbaOf(s)), '1d8+1');
  });

  it('a Large hero or a feature\'s die comes through the stamp', () => {
    const s = heroWith([], { ...WIZARD_STAMP, unarmedDie: '1d6' });
    assert.equal(damageOf(mbaOf(s)), '1d6+1');
    assert.equal(s.unarmedDie, '1d6');
  });

  it('a monk keeps the Monk Unarmed Strike: 1d8 and +3 with the strike in the off hand or in the main hand', () => {
    const monk: HeroStamp = { ...WIZARD_STAMP, proficiencies: ['Weapon Proficiency (Monk Unarmed Strike)'] };
    const offHand = heroWith([{ id: 'mus', name: 'Monk Unarmed Strike', equippedSlot: 'offHand', weaponGroup: 'Unarmed' }], monk);
    // Str +1, half level +3, the strike's +3.
    assert.equal(mbaOf(offHand)?.attack?.bonus, 7);
    assert.equal(damageOf(mbaOf(offHand)), '1d8+1');
    assert.equal(offHand.unarmedDie, '1d8');
    const mainHand = heroWith([{ id: 'mus', name: 'Monk Unarmed Strike', equippedSlot: 'mainHand', weaponGroup: 'Unarmed' }], monk);
    assert.equal(mbaOf(mainHand)?.attack?.bonus, 7, 'was +6: the name table read "unarmed" as the 1d4 fist, +2');
    assert.equal(damageOf(mbaOf(mainHand)), '1d8+1', 'was 1d4+1');
  });

  it('the engine rolls the seat\'s unarmed die for a [W] it rolls itself with the hand empty', () => {
    const hero = heroWith([]);
    // A weapon power compiled from its own text (no sheet number): the engine rolls the [W].
    const raw: PowerDef = {
      id: 'tok-hero-raw', name: 'Raw Swing', action: 'standard', usage: { kind: 'atWill' }, keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }], miss: [], effect: [],
    } as PowerDef;
    const setup = { ...hero, powers: [...hero.powers, raw], pos: { x: 3, y: 4, elev: 0 } };
    const mob = quickMonsterSetup(6, 'brute', 'standard', { id: 'mob-1', pos: { x: 4, y: 4, elev: 0 } });
    const rng = seededRng(3);
    let state = createEncounter(arenaSetup(3, [setup], [mob]));
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    if (state.order[state.turnIndex] !== 'tok-hero') state = execute(state, { type: 'EndTurn', actorId: state.order[state.turnIndex] }, rng).state;
    const res = execute(state, { type: 'Attack', actorId: 'tok-hero', powerId: 'tok-hero-raw', targetIds: ['mob-1'] }, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons?.join('|'));
    const damageRolls = res.events.map(e => e.body as { type: string; kind?: string; expr?: string }).filter(b => b.type === 'RollMade' && b.kind === 'damage');
    assert.ok(damageRolls.length > 0, 'a hit rolled damage');
    assert.equal(damageRolls[0].expr, '1d4', 'not the old 1d8 guess');
    // A setup that carries no unarmed die (every run saved before this) keeps the old guess: replays do not move.
    const { unarmedDie: _drop, ...legacy } = setup;
    let old = createEncounter(arenaSetup(3, [legacy], [mob]));
    old = execute(old, { type: 'StartEncounter', actorId: 'host' }, seededRng(3)).state;
    const rng2 = seededRng(3);
    if (old.order[old.turnIndex] !== 'tok-hero') old = execute(old, { type: 'EndTurn', actorId: old.order[old.turnIndex] }, rng2).state;
    const res2 = execute(old, { type: 'Attack', actorId: 'tok-hero', powerId: 'tok-hero-raw', targetIds: ['mob-1'] }, rng2);
    const rolls2 = res2.events.map(e => e.body as { type: string; kind?: string; expr?: string }).filter(b => b.type === 'RollMade' && b.kind === 'damage');
    assert.equal(rolls2[0]?.expr, '1d8');
  });
});
