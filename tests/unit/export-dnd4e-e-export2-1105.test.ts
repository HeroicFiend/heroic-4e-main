/**
 * 0.8.351 (lane E-EXPORT2, owed list item 37): the .dnd4e Weapon blocks in the Character Builder's own wording and
 * per-power item lists, the Unarmed block, Bull Rush and Grab, Level1Rules' own grants. Held against the builder's
 * saves in tests/parity/files (the CB_Gold_* saves the maintainer's offline builder wrote, and six real player saves).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { cbComponentLine, dnd4eWeaponLine, dnd4eWeaponRows, exportDnd4eXml, type Dnd4eWeaponNumbers } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { needsFiles } from './helpers/needs-files.ts';

const FILES = 'tests/parity/files';
/** The six real player saves a public copy does not carry; the builder's own lines the test reads are spread over all of them. */
const SIX_REAL_SAVES = ['Hunter_1', 'Dwrf_Axe', 'ShadarKai_Wizard6', 'Frakk30', 'Fighter_Assassin_21', 'kaeltor12'].map(n => `${FILES}/${n}.dnd4e`);
const saves = readdirSync(FILES).filter(f => f.endsWith('.dnd4e')).map(f => readFileSync(`${FILES}/${f}`, 'utf8'));
/** Every component line the builder wrote, in any save. */
const goldenLines = new Set(saves.flatMap(x => [...x.matchAll(/<(?:Hit|Damage)Components>([\s\S]*?)<\/(?:Hit|Damage)Components>/g)]
  .flatMap(m => m[1].split('\n').map(l => l.trim().replace(/&apos;/g, "'")).filter(Boolean))));

test('the builder wrote these lines; our workup terms come out as exactly them', needsFiles(...SIX_REAL_SAVES), () => {
  const cases: Array<[{ label: string; value: number; type?: string }, string]> = [
    [{ label: 'Str mod', value: 5, type: 'base' }, '+5 Strength modifier.'],
    [{ label: 'Int mod (your pick)', value: 5, type: 'base' }, '+5 Intelligence modifier.'],
    [{ label: '(½ level)', value: 12, type: 'base' }, '+12 half your level.'],
    [{ label: 'power bonus (in attack line)', value: 2, type: 'base' }, '+2 power modifier.'],
    [{ label: 'proficiency (Longsword)', value: 3, type: 'proficiency' }, '+3 proficiency bonus.'],
    [{ label: 'enhancement (Longsword +2)', value: 2, type: 'enhancement' }, '+2 enhancement bonus.'],
    [{ label: 'Weapon Focus (Bow) (Feat)', value: 2, type: 'feat' }, '+2 Feat bonus - Weapon Focus (Bow)'],
    [{ label: 'Weapon Talent (Class Feature)', value: 1, type: 'untyped' }, '+1 bonus - Weapon Talent'],
    [{ label: 'Tempest Technique (Hybrid) (Class Feature)', value: 1, type: 'untyped' }, '+1 bonus - Tempest Technique (Hybrid)'],
    [{ label: 'Iron Armbands of Power (paragon tier)', value: 4, type: 'item' }, '+4 item bonus - Iron Armbands of Power (paragon tier)'],
    [{ label: "Superior Warlock's Ally (Power)", value: 3, type: 'power' }, "+3 Power bonus - Superior Warlock's Ally"],
  ];
  for (const [term, want] of cases) {
    assert.equal(cbComponentLine(term), want);
  }
  // Every one of them is a line some builder save carries, character for character.
  const missing = cases.map(c => c[1]).filter(l => !goldenLines.has(l));
  assert.deepEqual(missing, [], 'lines no builder save carries');
});

test('Sure Strike with an empty hand: the golden Human Fighter\'s block, line for line', () => {
  // CB_Gold_L1_Human_Fighter.dnd4e: Sure Strike, Unarmed — 8, 1d4+0, Strength, AC, and four hit components.
  const line = dnd4eWeaponLine('Unarmed', {
    attack: { total: 8, defense: 'AC', ability: 'Str', terms: [
      { label: 'Str mod', value: 5, type: 'base' },
      { label: 'power bonus (in attack line)', value: 2, type: 'base' },
      { label: 'One-handed Weapon Talent (Class Feature)', value: 1, type: 'untyped' },
    ] },
    damage: { expression: '1d4', terms: [] },
  });
  assert.deepEqual(line, {
    weapon: 'Unarmed', attackBonus: 8, damage: '1d4+0', attackStat: 'Strength', defense: 'AC',
    hitComponents: ['+2 power modifier.', '+5 Strength modifier.', '+0 half your level.', '+1 bonus - One-handed Weapon Talent'],
    damageComponents: [],
  });
  const golden = readFileSync(`${FILES}/CB_Gold_L1_Human_Fighter.dnd4e`, 'utf8');
  const block = golden.slice(golden.indexOf('<Power name="Sure Strike" >'));
  // The checkout may carry CRLF.
  const hit = /<HitComponents> ([\s\S]*?)\r?\n\r?\n/.exec(block)![1].split(/\r?\n/);
  assert.deepEqual(line.hitComponents, hit);
  // A term that sums to +0 drops it (Hunter_1: Melee Basic Attack, Longsword, "1d8" with Strength +0).
  assert.equal(dnd4eWeaponLine('Longsword', { attack: null, damage: { expression: '1d8+0', terms: [{ label: 'Str mod', value: 0 }] } }).damage, '1d8');
});

// ── Which items a power lists ──────────────────────────────────────────────────────────────────────────────────────
const row = (name: string, o: Record<string, unknown> = {}) => ({ name, baseName: name, ...o });

test('the builder\'s lists: a melee weapon is not on a ranged power; a thrown one is; the wand is on implement powers only', () => {
  const gear = [
    row('Longsword', { equippedAsWeapon: true, isWeapon: true }),
    row('Greatbow', { isWeapon: true, equippedAsOffhand: true }),
    row('Dagger', { isWeapon: true, equippedAsOffhand: true, weaponProperties: 'Light Thrown, Off-Hand' }),
    row('Wand Implement', { slot: 'implement' }),
    row('Leather Armor', { equipped: true }),
  ];
  const names = (sel: { rows: number[]; unarmed: boolean }) => [...sel.rows.map(i => gear[i].name), ...(sel.unarmed ? ['Unarmed'] : [])];
  // Hunter_1.dnd4e: Melee Basic Attack → Longsword, Dagger, Unarmed; Ranged Basic Attack → Greatbow, Dagger, Unarmed.
  assert.deepEqual(names(dnd4eWeaponRows({ name: 'Melee Basic Attack', keywords: ['Weapon'], attackType: 'Melee weapon' }, gear, null)), ['Longsword', 'Dagger', 'Unarmed']);
  assert.deepEqual(names(dnd4eWeaponRows({ name: 'Ranged Basic Attack', keywords: ['Weapon'], attackType: 'Ranged weapon' }, gear, null)), ['Greatbow', 'Dagger', 'Unarmed']);
  // kaeltor12.dnd4e: a "Melee or Ranged weapon" power lists both.
  assert.deepEqual(names(dnd4eWeaponRows({ name: 'Evasive Strike', keywords: ['Martial', 'Weapon'], attackType: 'Melee or Ranged weapon' }, gear, null)), ['Longsword', 'Greatbow', 'Dagger', 'Unarmed']);
  // ShadarKai_Wizard6.dnd4e: Magic Missile → the wand, then Unarmed.
  assert.deepEqual(names(dnd4eWeaponRows({ name: 'Magic Missile', keywords: ['Arcane', 'Implement'], attackType: 'Ranged 20' }, gear, null)), ['Wand Implement', 'Unarmed']);
  // CB_Gold_*: Bull Rush Attack → Unarmed alone; Combat Challenge, Second Wind → no block.
  assert.deepEqual(names(dnd4eWeaponRows({ name: 'Bull Rush Attack', keywords: [], attackType: 'Melee 1', hasAttack: true }, gear, null)), ['Unarmed']);
  assert.deepEqual(names(dnd4eWeaponRows({ name: 'Second Wind', keywords: ['Healing'], attackType: 'Personal' }, gear, null)), []);
  // With the sheet's numbers, they decide: only the items it worked the power out with.
  assert.deepEqual(names(dnd4eWeaponRows({ name: 'Twin Strike', keywords: ['Weapon'], attackType: 'Melee or Ranged weapon' }, gear, ['Greatbow'])), ['Greatbow']);
});

function sheet(powers: Record<string, unknown[]>, equipment: unknown[]) {
  const r = <T>(v: T) => ({ value: v });
  return {
    identity: r({ name: 'Blocks', level: 4, race: 'Human', class: 'Fighter', classInternalId: 'ID_FMP_CLASS_4', languages: [] }),
    combat: r({ hp: 40, bloodied: 20, surgeValue: 10, surges: 10, ac: 18, fort: 16, ref: 13, will: 12, initiative: 2, speed: 5 }),
    abilities: r([]), skills: r([]), powersByUsage: r(powers), feats: r({ items: [] }), equipment: r(equipment),
    passivePerception: r(12), passiveInsight: r(12),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}
const powerBlock = (xml: string, name: string) => {
  const at = xml.indexOf(`<Power name="${name}" >`);
  return at < 0 ? '' : xml.slice(at, xml.indexOf('</Power>', at));
};

test('the export: Bull Rush and Grab follow the basic attacks with their Unarmed numbers; a utility has no block', () => {
  const unarmedLine = (def: string) => ({ weapon: 'Unarmed', attackBonus: 6, damage: null, attackStat: 'Strength', defense: def,
    hitComponents: ['+4 Strength modifier.', '+2 half your level.'], damageComponents: [] });
  const numbers: Dnd4eWeaponNumbers = new Map([
    ['Melee Basic Attack', [
      { weapon: 'Longsword', attackBonus: 9, damage: '1d8+4', attackStat: 'Strength', defense: 'AC', hitComponents: [], damageComponents: [] },
      { ...unarmedLine('AC'), damage: '1d4+4' },
    ]],
    ['Bull Rush Attack', [unarmedLine('Fortitude')]],
    ['Grab Attack', [unarmedLine('Reflex')]],
  ]);
  const xml = exportDnd4eXml(sheet({ Utility: [{ id: 'u1', name: 'Boundless Endurance', usage: 'Utility', keywords: ['Healing', 'Stance'] }] },
    [row('Longsword', { equippedAsWeapon: true, isWeapon: true, internalId: 'ID_FMP_WEAPON_19' })]), undefined, numbers);
  const order = ['Melee Basic Attack', 'Ranged Basic Attack', 'Bull Rush Attack', 'Grab Attack', 'Boundless Endurance'].map(n => xml.indexOf(`<Power name="${n}" >`));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'basic attacks, Bull Rush, Grab, then the sheet\'s powers');
  assert.match(powerBlock(xml, 'Bull Rush Attack'), /<Weapon name="Unarmed" >\s*<AttackBonus> 6 <\/AttackBonus>\s*<Damage>  <\/Damage>\s*<AttackStat> Strength <\/AttackStat>\s*<Defense> Fortitude <\/Defense>/);
  assert.match(powerBlock(xml, 'Grab Attack'), /<Defense> Reflex <\/Defense>/);
  assert.match(powerBlock(xml, 'Melee Basic Attack'), /<Weapon name="Longsword" >[\s\S]*<Weapon name="Unarmed" >\s*<AttackBonus> 6 <\/AttackBonus>\s*<Damage> 1d4\+4 <\/Damage>/);
  assert.doesNotMatch(powerBlock(xml, 'Boundless Endurance'), /<Weapon /);
  assert.doesNotMatch(powerBlock(xml, 'Ranged Basic Attack'), /Longsword/);
});

test('Level1Rules carries its own grants, as every golden save does: Bull Rush, Grab, the opportunity attack, Second Wind', () => {
  const xml = exportDnd4eXml(sheet({}, []));
  const tree = xml.slice(xml.indexOf('<Level>'));
  const l1 = tree.slice(tree.indexOf('name="Level1Rules"'), tree.indexOf('name="DetailsRules"'));
  const powers = [...l1.matchAll(/name="([^"]*)" type="Power" internal-id="([^"]*)"/g)].map(m => `${m[1]}|${m[2]}`);
  const golden = readFileSync(`${FILES}/CB_Gold_L25_Witch.dnd4e`, 'utf8');
  const gtree = golden.slice(golden.indexOf('<Level>'));
  const gl1 = gtree.slice(gtree.indexOf('name="Level1Rules"'), gtree.indexOf('name="DetailsRules"'));
  const gpowers = [...gl1.matchAll(/name="([^"]*)" type="Power" internal-id="([^"]*)"/g)].map(m => `${m[1]}|${m[2]}`);
  assert.deepEqual(powers, gpowers);
});

// ── 7. crit: alternates, riders, an explicit None, the sheet card's line ────────────────────────────────────────────
import { critCardLine, critRowFor, itemCrit } from '../../packages/client/src/export/critDice.ts';
import { macroPowerFromCard, powerMacro } from '../../packages/client/src/export/exportRoll20Macros.ts';
import { exportFoundryVttJson } from '../../packages/client/src/export/exportFoundryVtt.ts';

test('itemCrit reads the whole Critical line: base dice, each alternate with its printed scope, riders, None', () => {
  assert.deepEqual(itemCrit('+1d6 damage per plus, or +1d10 damage per plus against a bloodied target', 2),
    { dice: '2d6', none: false, alternates: [{ dice: '2d10', scope: 'against a bloodied target' }], riders: false,
      line: '+1d6 damage per plus, or +1d10 damage per plus against a bloodied target' });
  assert.deepEqual(itemCrit('+1d6 damage per plus (+1d10 per plus against a bloodied enemy)', 3).alternates,
    [{ dice: '3d10', scope: 'against a bloodied enemy' }]);
  const dazed = itemCrit('+1d6 damage per plus, and the target is dazed (save ends)', 2);
  assert.equal(dazed.dice, '2d6');
  assert.equal(dazed.riders, true);
  const prone = itemCrit('The target is knocked prone.', 1);
  assert.equal(prone.dice, null);
  assert.equal(prone.riders, true);
  assert.deepEqual(itemCrit('None', 3), { dice: null, none: true, alternates: [], riders: false, line: 'None' });
  assert.deepEqual(itemCrit(null, 2), { dice: '2d6', none: false, alternates: [], riders: false, line: null });
});

test('Roll20: an alternate is its own Crit row, labelled with its scope; riders go out as the printed line', () => {
  const card = { name: 'Cleave', keywords: ['Weapon'], computedAttack: 'Str (+9) vs. AC', computedHit: '1d8+7 damage' };
  const m = powerMacro(macroPowerFromCard(card as never,
    itemCrit('+1d6 damage per plus, or +1d10 damage per plus against a bloodied target, and the target is dazed (save ends)', 2)));
  assert.match(m, /\{\{Crit=\[\[8\+7\+2d6\]\]\}\}/);
  assert.match(m, /\{\{Crit \(against a bloodied target\)=\[\[8\+7\+2d10\]\]\}\}/);
  assert.match(m, /\{\{Critical=\+1d6 damage per plus, or \+1d10 damage per plus against a bloodied target, and the target is dazed \(save ends\)\}\}/);
  // A plain string still works (the 0.8.349 callers).
  assert.match(powerMacro(macroPowerFromCard(card as never, '2d6')), /\{\{Crit=\[\[8\+7\+2d6\]\]\}\}/);
});

test('Foundry: "None" writes the explicit 0 (the system rolls critDamageForm || 0); alternates and riders go into the description', () => {
  const r = <T>(v: T) => ({ value: v });
  const s = {
    identity: r({ name: 'Crit', level: 5, race: 'Human', class: 'Fighter', languages: [] }),
    combat: r({ hp: 40, bloodied: 20, surgeValue: 10, surges: 10, ac: 18, fort: 16, ref: 13, will: 12, initiative: 2, speed: 5 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }),
    racialTraits: r({ items: [] }), classFeatures: r({ items: [] }), paragonPath: r({ items: [] }), epicDestiny: r({ items: [] }),
    equipment: r([
      { name: 'Plain Mace +1', baseName: 'Mace', quantity: 1, equippedAsWeapon: true, isWeapon: true, enhancement: 1 },
      { name: 'Vicious Axe +2', baseName: 'Battleaxe', quantity: 1, isWeapon: true, enhancement: 2 },
    ]),
    rituals: r([]), passivePerception: r(10), passiveInsight: r(10), proficiencies: r({ weapons: [], implements: [], armor: [] }),
  } as never;
  const json = JSON.parse(exportFoundryVttJson(s, row => row.name === 'Plain Mace +1' ? itemCrit('None', 1)
    : itemCrit('+1d12 damage per plus, and the target is dazed until the end of your next turn', 2)));
  const mace = json.items.find((i: { name: string }) => i.name === 'Plain Mace +1');
  assert.equal(mace.system.critDamageForm, '0');
  assert.equal(mace.system.critDamageFormImp, '0');
  const axe = json.items.find((i: { name: string }) => i.name === 'Vicious Axe +2');
  assert.equal(axe.system.critDamageForm, '2d12');
  assert.match(axe.system.description.value, /<strong>Critical:<\/strong> \+1d12 damage per plus, and the target is dazed/);
});

test('the sheet card\'s Critical line: shown where the item has one, with its alternates and riders; none for a plain weapon', () => {
  assert.equal(critCardLine('8+7', itemCrit('+1d6 damage per plus, or +1d10 damage per plus against a bloodied target', 2)),
    '8+7 + 2d6 damage; against a bloodied target: 8+7 + 2d10');
  assert.equal(critCardLine('8+7', itemCrit('+1d6 damage per plus, and the target is dazed (save ends)', 1)),
    '8+7 + 1d6 damage; as printed: +1d6 damage per plus, and the target is dazed (save ends)');
  assert.equal(critCardLine('8+7', itemCrit(null, 0)), null, 'a mundane weapon: maximized damage only, no line');
  assert.equal(critCardLine('8+7', itemCrit('None', 2)), null);
  const rows = [
    { name: 'Longsword +2', baseName: 'Longsword', equippedAsWeapon: true },
    { name: 'Greatbow', baseName: 'Greatbow' },
    { name: 'Rod of Corruption +2', baseName: 'Rod of Corruption', slot: 'implement' },
  ];
  assert.equal(critRowFor({ keywords: ['Weapon'], attackType: 'Melee weapon' }, rows, {})?.name, 'Longsword +2');
  assert.equal(critRowFor({ keywords: ['Weapon'] }, rows, { weaponName: 'Greatbow' })?.name, 'Greatbow');
  assert.equal(critRowFor({ keywords: ['Implement'] }, rows, {})?.name, 'Rod of Corruption +2');
  assert.equal(critRowFor({ keywords: ['Arcane'], attackType: 'Close burst 1' }, rows, {}), null);
});

// ── 4a. an unanswered Human bonus feat slot keeps the schedule in step ──────────────────────────────────────────────
test('an unanswered bonus feat slot moves the schedule with it: the later feats keep their own levels', () => {
  const r = <T>(v: T) => ({ value: v });
  const feats = ['Alpha', 'Bravo', 'Charlie', 'Delta'].map((name, i) => ({ name, id: `u${i}`, internalId: `ID_FMP_FEAT_90${i}` }));
  const human = (lvl: number, featList = feats) => ({
    identity: r({ name: 'Brannoc', level: lvl, race: 'Human', class: 'Fighter', languages: ['Common'], raceInternalId: 'ID_FMP_RACE_7' }),
    combat: r({ hp: 29, bloodied: 14, surgeValue: 7, surges: 11, ac: 17, fort: 16, ref: 13, will: 12, initiative: 2, speed: 5 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: featList }), equipment: r([]),
    passivePerception: r(10), passiveInsight: r(10),
  }) as never;
  const entries = new Map([
    ['ID_FMP_RACE_7', { internalId: 'ID_FMP_RACE_7', name: 'Human', elementType: 'Race', rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_29', type: 'Racial Trait' } }] }],
    ['ID_FMP_RACIAL_TRAIT_29', { internalId: 'ID_FMP_RACIAL_TRAIT_29', name: 'Bonus Feat', elementType: 'Racial Trait', rules: [{ tag: 'select', attrs: { type: 'Feat', number: '1' } }] }],
  ]);
  /** level → the feat names its <Level> holds, outside the race's own tree. */
  const featLevels = (xml: string) => {
    const out: Record<number, string[]> = {};
    for (const m of xml.split(/<Level>\r?\n/).slice(1).entries()) {
      const body = m[1].split('</Level>')[0].replace(/<RulesElement name="Human" type="Race"[\s\S]*?<\/RulesElement>\s*<\/RulesElement>/, '');
      out[m[0] + 1] = [...body.matchAll(/name="([^"]*)" type="Feat"/g)].map(x => x[1]);
    }
    return out;
  };
  const layout = { entries, choices: {}, nameOf: () => undefined, bonusPicksAnswered: true };
  // Level 4: three feat places (1, 2, 4) plus the bonus slot — four feats. Bravo was the bonus slot's: left for the
  // builder to ask, and Charlie and Delta stay at 2 and 4 (0.8.349 put Bravo at 2, Charlie at 4 and dropped Delta).
  const xml = exportDnd4eXml(human(4), layout);
  assert.deepEqual(featLevels(xml), { 1: ['Alpha'], 2: ['Charlie'], 3: [], 4: ['Delta'] });
  assert.match(xml, /<RulesElement name="Bonus Feat" type="Racial Trait"[^>]*>\s*<RulesElement name="" type=""/, 'the bonus slot is the empty placeholder');
  // No surplus (the player took no bonus feat): nothing moves.
  assert.deepEqual(featLevels(exportDnd4eXml(human(4, feats.slice(0, 3)), layout)), { 1: ['Alpha'], 2: ['Bravo'], 3: [], 4: ['Charlie'] });
  // The store answered (a record or the Feats step's default): the slot holds it and the schedule is untouched.
  const answered = exportDnd4eXml(human(4), { ...layout, choices: { 'Feat:ID_FMP_RACIAL_TRAIT_29': 'ID_FMP_FEAT_901' } });
  assert.deepEqual(featLevels(answered), { 1: ['Alpha'], 2: ['Charlie'], 3: [], 4: ['Delta'] });
  assert.match(answered, /<RulesElement name="Bonus Feat" type="Racial Trait"[^>]*>\s*<RulesElement name="Bravo" type="Feat"/);
});

// ── 6. the layout against the builder's: grants the character does not have stay out of the tally ─────────────────
import { layoutElement } from '../../packages/client/src/export/dnd4eLayout.ts';
import { buildDnd4eWeaponNumbers } from '../../packages/client/src/export/dnd4eWeaponNumbers.ts';

test('a grant the character does not have (unmet requires, a level not reached) is in the tree, bare, and not in the tally', () => {
  const entries = new Map([
    ['ID_FMP_CLASS_FEATURE_2988', { internalId: 'ID_FMP_CLASS_FEATURE_2988', name: 'Domain Features', elementType: 'Class Feature', rules: [
      { tag: 'grant', attrs: { name: 'ID_FMP_CLASS_FEATURE_2865', type: 'Class Feature', requires: 'ID_FMP_TRAIT_PACKAGE_707' } },
      { tag: 'grant', attrs: { name: 'ID_FMP_CLASS_FEATURE_3102', type: 'Class Feature', Level: '13' } },
      { tag: 'grant', attrs: { name: 'ID_FMP_CLASS_FEATURE_2841', type: 'Class Feature' } },
    ] }],
    ['ID_FMP_CLASS_FEATURE_2865', { internalId: 'ID_FMP_CLASS_FEATURE_2865', name: 'Channel Divinity (Storm)', elementType: 'Class Feature', rules: [] }],
    ['ID_FMP_CLASS_FEATURE_3102', { internalId: 'ID_FMP_CLASS_FEATURE_3102', name: 'Level 13 Domain Encounter Power', elementType: 'Class Feature', rules: [] }],
    ['ID_FMP_CLASS_FEATURE_2841', { internalId: 'ID_FMP_CLASS_FEATURE_2841', name: 'Sun Domain Features', elementType: 'Class Feature', rules: [] }],
  ]);
  const input = { entries, choices: {}, nameOf: () => undefined, atWills: [], chosenTrainings: [], feats: [], extraLanguages: [], raceAbilityBonuses: [], classBuild: null, level: 11 };
  const node = layoutElement('ID_FMP_CLASS_FEATURE_2988', input as never);
  assert.deepEqual(node.children.map(c => [c.name, !!c.inactive]), [
    ['Channel Divinity (Storm)', true], ['Level 13 Domain Encounter Power', true], ['Sun Domain Features', false]]);
  // The builder's own save of this warpriest (CB_Gold_L11_Warpriest.dnd4e) writes all three in the tree and only the
  // Sun Domain's in its tally.
  const golden = readFileSync(`${FILES}/CB_Gold_L11_Warpriest.dnd4e`, 'utf8');
  const gTally = golden.split('<RulesElementTally>')[1].split('</RulesElementTally>')[0];
  assert.match(golden.split('</RulesElementTally>')[1], /name="Channel Divinity \(Storm\)"/);
  assert.doesNotMatch(gTally, /Channel Divinity \(Storm\)|Level 13 Domain Encounter Power/);
  assert.match(gTally, /Sun Domain Features/);
});

test('the Ranged Basic Attack\'s Unarmed block with nothing to throw: Dexterity vs. AC and the unarmed die, as the builder prints it', () => {
  const math = { weapon: { value: { name: 'Mace', baseName: 'Mace', groups: ['mace'] } }, implement: { value: null }, mbaVariants: { value: [] }, rbaVariants: { value: [] } };
  const asked: string[] = [];
  const workup = (power: { name?: string | null; fields?: Record<string, string> | null }, w?: unknown) => {
    asked.push(`${power.name}|${power.fields?.Hit ?? ''}|${w === null ? 'none' : 'held'}`);
    // The sheet's workup refuses a ranged basic attack with a melee weapon or an empty hand.
    if (power.name === 'Ranged Basic Attack') return { attack: null, damage: null };
    return { attack: { total: 5, defense: 'AC', ability: 'Dex', terms: [{ label: 'Dex mod', value: 0, type: 'base' }, { label: '(½ level)', value: 5, type: 'base' }] },
      damage: { expression: '1d4', terms: [{ label: 'Dex mod', value: 0, type: 'base' }] } };
  };
  const out = buildDnd4eWeaponNumbers([], new Map(), math, workup as never, { unarmed: { name: 'Unarmed attack', baseName: 'Unarmed attack', groups: ['unarmed'], unarmed: true, damageDice: '1d4' } });
  const rba = out.get('Ranged Basic Attack');
  // CB_Gold_L11_Warpriest.dnd4e: Ranged Basic Attack, Unarmed — 5, 1d4, Dexterity, "+0 Dexterity modifier." "+5 half your level."
  assert.deepEqual(rba, [{ weapon: 'Unarmed', attackBonus: 5, damage: '1d4', attackStat: 'Dexterity', defense: 'AC',
    hitComponents: ['+0 Dexterity modifier.', '+5 half your level.'], damageComponents: ['+0 Dexterity modifier.'] }]);
  // A ranged weapon attack with the empty hand (so the build's weapon bonuses count), the level-21 step in its Hit line.
  assert.ok(asked.includes('Ranged attack (empty hand)|1[W] + Dexterity modifier damage. Level 21: 2[W] + Dexterity modifier damage.|held'), asked.join(' / '));
});

import { grantTargetId } from '../../packages/client/src/export/dnd4eLayout.ts';

test('a grant by name gets the id the builder writes (Shield Proficiency (Spiked) under Light), keeping its name', () => {
  const entries = new Map([['ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)', { internalId: 'ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)',
    name: 'Shield Proficiency (Light)', elementType: 'Proficiency', rules: [{ tag: 'grant', attrs: { name: 'Shield Proficiency (Spiked)', type: 'Proficiency' } }] }]]);
  assert.equal(grantTargetId('Shield Proficiency (Spiked)', 'Proficiency', { entries }), 'ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(SPIKED)');
  // A weapon proficiency our data grants by name may be one the 2010 builder never had (Arytoth): never a made-up id.
  assert.equal(grantTargetId('Weapon Proficiency (Arytoth)', 'Proficiency', { entries }), 'Weapon Proficiency (Arytoth)');
  assert.equal(grantTargetId('ID_FMP_FEAT_1', 'Feat', { entries }), 'ID_FMP_FEAT_1');
  assert.equal(grantTargetId('Something', 'Class Feature', { entries }), 'Something', 'no rule for it: the name, as before');
  const input = { entries, choices: {}, nameOf: () => undefined, atWills: [], chosenTrainings: [], feats: [], extraLanguages: [], raceAbilityBonuses: [], classBuild: null };
  const node = layoutElement('ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)', input as never);
  // CB_Gold_L1_Hybrid_FC.dnd4e writes exactly this child.
  assert.deepEqual(node.children.map(c => [c.name, c.type, c.internalId]),
    [['Shield Proficiency (Spiked)', 'Proficiency', 'ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(SPIKED)']]);
  assert.match(readFileSync(`${FILES}/CB_Gold_L1_Hybrid_FC.dnd4e`, 'utf8'), /name="Shield Proficiency \(Spiked\)" type="Proficiency" internal-id="ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_\(SPIKED\)"/);
});

test('Unaligned is the empty DetailsRules slot, as in every golden save; a chosen alignment is the element', () => {
  const r = <T>(v: T) => ({ value: v });
  const s = (alignment: string) => ({
    identity: r({ name: 'A', level: 1, race: 'Human', class: 'Fighter', languages: [], alignment }),
    combat: r({ hp: 20, bloodied: 10, surgeValue: 5, surges: 9, ac: 15, fort: 13, ref: 12, will: 11, initiative: 1, speed: 6 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }), equipment: r([]),
    passivePerception: r(10), passiveInsight: r(10),
  }) as never;
  const details = (xml: string) => { const t = xml.split(/<Level>\r?\n/)[1]; return t.slice(t.indexOf('name="DetailsRules"'), t.indexOf('name="Expansion1"')); };
  assert.doesNotMatch(details(exportDnd4eXml(s('Unaligned'))), /type="Alignment"/);
  assert.match(details(exportDnd4eXml(s('Good'))), /name="Good" type="Alignment" internal-id="ID_FMP_ALIGNMENT_3"/);
  assert.doesNotMatch(readFileSync(`${FILES}/CB_Gold_L25_Witch.dnd4e`, 'utf8'), /type="Alignment"/);
});

test('the builder lists every carried weapon a power fits, held or not; the basic attacks step up at 21; typed bonuses first', () => {
  const ctx = (name: string, groups: string[], properties: string[] = []) => ({ name, baseName: name, groups, properties });
  const math = {
    weapon: { value: ctx('Greatbow', ['bow']) }, implement: { value: null }, mbaVariants: { value: [] }, rbaVariants: { value: [] },
    // Hunter_1.dnd4e: a Longsword and a Dagger carried, not wielded, and both on its Melee Basic Attack.
    carried: { value: [ctx('Longsword', ['heavy blade']), ctx('Greatbow', ['bow']), ctx('Dagger', ['light blade'], ['light thrown', 'off-hand'])] },
  };
  const hits: string[] = [];
  const workup = (power: { name?: string | null; fields?: Record<string, string> | null }) => {
    hits.push(power.fields?.Hit ?? '');
    return { attack: { total: 5, defense: 'AC', ability: 'Str', terms: [] }, damage: { expression: '1d8', terms: [] } };
  };
  const out = buildDnd4eWeaponNumbers([], new Map(), math, workup as never, { unarmed: { name: 'Unarmed attack', baseName: 'Unarmed attack', groups: ['unarmed'], unarmed: true } });
  assert.deepEqual(out.get('Melee Basic Attack')?.map(l => l.weapon), ['Longsword', 'Dagger', 'Unarmed']);
  assert.deepEqual(out.get('Ranged Basic Attack')?.map(l => l.weapon), ['Greatbow', 'Dagger', 'Unarmed']);
  assert.ok(hits.filter(Boolean).every(h => /Level 21: 2\[W\]/.test(h)), 'the basic attacks carry their level-21 line');
  assert.deepEqual(dnd4eWeaponLine('Greatbow', { attack: { total: 9, defense: 'AC', ability: 'Dex', terms: [
    { label: 'Dex mod', value: 5, type: 'base' }, { label: 'Weapon Talent (Class Feature)', value: 1, type: 'untyped' },
    { label: 'Bow Expertise (Feat)', value: 1, type: 'feat' }, { label: 'proficiency (Greatbow)', value: 2, type: 'proficiency' }] }, damage: null }).hitComponents,
  // Hunter_1.dnd4e's own Ranged Basic Attack with the Greatbow, line for line.
  ['+5 Dexterity modifier.', '+0 half your level.', '+2 proficiency bonus.', '+1 Feat bonus - Bow Expertise', '+1 bonus - Weapon Talent']);
});

import { unknownToBuilder } from '../../packages/client/src/export/cbWeaponKeyedIds.ts';
test('a proficiency the builder never defined goes out by name, never as an id it would refuse the file over', () => {
  assert.equal(unknownToBuilder('ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(ARYTOTH)'), true);
  assert.equal(unknownToBuilder('ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(SPIKED)'), false);
  assert.equal(unknownToBuilder('ID_FMP_FEAT_1'), false);
  // The tester's level-25 fighter (0.8.351 Export modal probe): Arena Training grants an Arytoth arena weapon the builder lacks.
  assert.equal(unknownToBuilder('ID_INTERNAL_ARENA_WEAPON_(ARYTOTH)'), true);
  assert.equal(unknownToBuilder('ID_INTERNAL_ARENA_WEAPON_(ALHULAK)'), false);
  const r = <T>(v: T) => ({ value: v });
  const entries = new Map([['ID_INTERNAL_PROFICIENCY_WEAPON_GROUP_(AXE)', { internalId: 'ID_INTERNAL_PROFICIENCY_WEAPON_GROUP_(AXE)', name: 'Weapon Group (Axe)', elementType: 'Proficiency',
    rules: [{ tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(ARYTOTH)', type: 'Proficiency' } }, { tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(BATTLEAXE)', type: 'Proficiency' } }] }],
    ['ID_FMP_RACE_2', { internalId: 'ID_FMP_RACE_2', name: 'Dwarf', elementType: 'Race', rules: [{ tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_WEAPON_GROUP_(AXE)', type: 'Proficiency' } }] }]]);
  const xml = exportDnd4eXml({
    identity: r({ name: 'D', level: 1, race: 'Dwarf', class: 'Fighter', languages: [], raceInternalId: 'ID_FMP_RACE_2' }),
    combat: r({ hp: 20, bloodied: 10, surgeValue: 5, surges: 9, ac: 15, fort: 13, ref: 12, will: 11, initiative: 1, speed: 5 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }), equipment: r([]), passivePerception: r(10), passiveInsight: r(10),
  } as never, { entries, choices: {}, nameOf: (id: string) => id.includes('ARYTOTH') ? 'Weapon Proficiency (Arytoth)' : id.includes('BATTLEAXE') ? 'Weapon Proficiency (Battleaxe)' : undefined });
  assert.doesNotMatch(xml, /ARYTOTH/);
  assert.match(xml, /name="Weapon Proficiency \(Arytoth\)" type="Proficiency" charelem/);
  assert.match(xml, /internal-id="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_\(BATTLEAXE\)"/);
});

test('blocks follow the order the sheet worked them out in (kaeltor12: the bows before the Longsword on a Melee or Ranged power)', () => {
  const gear = [{ name: 'Longsword', baseName: 'Longsword', isWeapon: true }, { name: 'Greatbow +2', baseName: 'Greatbow', isWeapon: true }];
  const sel = dnd4eWeaponRows({ name: 'Evasive Strike', keywords: ['Weapon'], attackType: 'Melee or Ranged weapon' }, gear, ['Greatbow', 'Longsword', 'Unarmed']);
  assert.deepEqual(sel, { rows: [1, 0], unarmed: true });
});
