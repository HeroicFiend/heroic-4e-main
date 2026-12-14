/**
 * 0.8.349 (lane E-EXPORT, the .dnd4e owed list): compendium text inside elements, Weapon-block numbers, the race
 * bonus slots as the store answers them, official-id vs community-id saves, held gear that never loaded, and the
 * crit dice in the Roll20 macro and the Foundry weapon.
 *
 * Verified against the builder's own saves where they say anything (tests/parity/files/CB_Gold_*.dnd4e,
 * Hunter_1.dnd4e); the desktop Character Builder itself was NOT driven for these (no windows on the maintainer's machine
 * this session) — the golden-save shape is the evidence.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { exportDnd4eXml, dnd4eWeaponLine, type Dnd4eWeaponNumbers } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { layoutElement, type BundleEntry, type LayoutInput } from '../../packages/client/src/export/dnd4eLayout.ts';
import { choicesWithBonusPicks, compendiumTextIds, loadCompendiumText, unhydratedGear } from '../../packages/client/src/export/exportLayout.ts';
import { buildDnd4eWeaponNumbers } from '../../packages/client/src/export/dnd4eWeaponNumbers.ts';
import { critDiceForRow, itemCritDice } from '../../packages/client/src/export/critDice.ts';
import { powerMacro } from '../../packages/client/src/export/exportRoll20Macros.ts';
import { exportFoundryVttJson } from '../../packages/client/src/export/exportFoundryVtt.ts';
import { closureTwins, type ClosureEntry } from '../../packages/client/src/utils/importDnd4e.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const golden = readFileSync(here('../parity/files/CB_Gold_L1_Human_Fighter.dnd4e'), 'utf8');

function sheet() {
  const r = <T>(v: T) => ({ value: v });
  const ability = (name: string, key: string, base: number, total: number, mod: number) => ({ name, key, base, total, mod });
  return {
    identity: r({
      name: 'Brannoc', level: 1, alignment: 'Unaligned', race: 'Human', class: 'Fighter', size: 'Medium',
      languages: ['Common'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3', paragonPath: null, epicDestiny: null,
    }),
    combat: r({ hp: 29, bloodied: 14, surgeValue: 7, surges: 11, ac: 17, fort: 16, ref: 13, will: 12, initiative: 2, speed: 5 }),
    abilities: r([ability('Strength', 'Str', 18, 20, 5)]),
    skills: r([]),
    powersByUsage: r({
      'At-Will': [{ id: 'p-sure', internalId: 'ID_FMP_POWER_1606', name: 'Sure Strike', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: ['Martial', 'Weapon'], displayText: 'Fighter Attack 1', className: 'Fighter' }],
    }),
    feats: r({ items: [{ name: 'Human Perseverance', id: 'uuid-hp', internalId: 'ID_FMP_FEAT_47' }] }),
    racialTraits: r({ label: 'Racial Traits', items: [{ name: 'Bonus Feat', internalId: 'ID_FMP_RACIAL_TRAIT_29' }] }),
    classFeatures: r({ label: 'Class Features', items: [] }),
    paragonPath: r({ label: 'Paragon Path', items: [] }),
    epicDestiny: r({ label: 'Epic Destiny', items: [] }),
    equipment: r([
      { name: 'Longsword', baseName: 'Longsword', id: 'uuid-ls', internalId: 'ID_FMP_WEAPON_19', quantity: 1, equippedAsWeapon: true, isWeapon: true, enhancement: 0 },
    ]),
    rituals: r([]),
    passivePerception: r(10), passiveInsight: r(10),
    proficiencies: r({ weapons: [], implements: [], armor: [] }),
  } as never;
}

/** The golden's own Short Descriptions (and the prod entry-details fields — 205 of the seven goldens' 207 rows read the
 *  same text through /api/builder/entry-details on 2026-11-03; the other two were internal ids now asked for too). */
const TEXT = new Map<string, Record<string, string>>([
  ['ID_FMP_RACE_7', { 'Short Description': 'The most ambitious of races, humans count among their number the greatest heroes ...and the greatest villains.' }],
  ['ID_FMP_RACIAL_TRAIT_29', { 'Short Description': 'Gain extra feat at 1st level', Level: '1' }],
  ['ID_FMP_FEAT_47', { 'Short Description': '+1 to saving throws', Tier: 'Heroic' }],
  ['ID_FMP_POWER_1606', { 'Short Description': 'never written on a power' }],
  ['ID_FMP_WEAPON_19', { 'Full Text': 'Longsword Military one-handed melee weapon', Weight: '4', Gold: '15', Damage: '1d8', 'Proficiency Bonus': '3', Group: 'Heavy Blade' }],
]);
const BUNDLE: Map<string, BundleEntry> = new Map([
  ['ID_FMP_RACE_7', { internalId: 'ID_FMP_RACE_7', name: 'Human', elementType: 'Race', rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_29', type: 'Racial Trait' } }] }],
  ['ID_FMP_RACIAL_TRAIT_29', { internalId: 'ID_FMP_RACIAL_TRAIT_29', name: 'Bonus Feat', elementType: 'Racial Trait', rules: [{ tag: 'select', attrs: { type: 'Feat', number: '1' } }] }],
]);

// ── 2. compendium text ──────────────────────────────────────────────────────────────────────────────────────────────

test('the tally carries the Short Description on races, traits and feats — byte-for-byte the golden line — and never on a power', () => {
  const xml = exportDnd4eXml(sheet(), { entries: BUNDLE, choices: {}, nameOf: () => undefined, text: TEXT });
  const tally = xml.slice(xml.indexOf('<RulesElementTally>'), xml.indexOf('</RulesElementTally>'));
  for (const sd of ['The most ambitious of races, humans count among their number the greatest heroes ...and the greatest villains.',
    'Gain extra feat at 1st level', '+1 to saving throws']) {
    const line = `<specific name="Short Description" > ${sd} </specific>`;
    assert.ok(golden.includes(line), `golden carries ${sd}`);
    assert.ok(tally.includes(line), `export carries ${sd}`);
  }
  assert.ok(!xml.includes('never written on a power'));
  // Only the Short Description — the trait's Level and the feat's Tier stay out of the tally, as in the goldens.
  assert.ok(!/<specific name="(Level|Tier)" > (1|Heroic) <\/specific>\s*<\/RulesElement>/.test(tally));
});

test('the LootTally item carries its card; the <Level> copy and the <Weapon> reference stay bare', () => {
  const xml = exportDnd4eXml(sheet(), { entries: BUNDLE, choices: {}, nameOf: () => undefined, text: TEXT });
  const loot = xml.slice(xml.indexOf('<LootTally>'), xml.indexOf('</LootTally>'));
  assert.match(loot, /<RulesElement name="Longsword" type="Weapon" internal-id="ID_FMP_WEAPON_19"[^>]* >\s*<specific name="Full Text" > Longsword Military one-handed melee weapon <\/specific>/);
  assert.match(loot, /<specific name="Proficiency Bonus" > 3 <\/specific>/);
  const tree = xml.slice(xml.indexOf('</D20CampaignSetting>'));
  assert.ok(!tree.includes('<specific name="Full Text"'));
  const powers = xml.slice(xml.indexOf('<PowerStats>'), xml.indexOf('</PowerStats>'));
  assert.ok(!powers.includes('<specific name="Full Text"'));
  // Without the text map, exactly the old bare shape.
  const bare = exportDnd4eXml(sheet(), { entries: BUNDLE, choices: {}, nameOf: () => undefined });
  assert.ok(!bare.includes('Short Description') && !bare.includes('Full Text'));
});

test('compendiumTextIds asks for elements and items, never scaffolding; loadCompendiumText chunks at 150 and keeps strings', async () => {
  const ids = compendiumTextIds({
    identity: { value: {} },
    feats: { value: { items: [{ internalId: 'ID_FMP_FEAT_47' }] } },
    equipment: { value: [{ id: 'uuid-ls', internalId: 'ID_FMP_WEAPON_19', enchantment: { id: 'ID_FMP_MAGIC_ITEM_1' } }] },
  }, ['ID_FMP_RACE_7', 'ID_INTERNAL_GRANTS_HUMAN', 'ID_INTERNAL_LEVEL_1', 'ID_INTERNAL_PROFICIENCY_SIMPLE_MELEE',
    "ID_INTERNAL_CLASS_FEATURE_RAVEN_GUARDIAN'S_ENDURANCE_(DEXTERITY)"]);
  assert.deepEqual(ids.sort(), ['ID_FMP_FEAT_47', 'ID_FMP_MAGIC_ITEM_1', 'ID_FMP_RACE_7', 'ID_FMP_WEAPON_19',
    "ID_INTERNAL_CLASS_FEATURE_RAVEN_GUARDIAN'S_ENDURANCE_(DEXTERITY)"].sort());
  const calls: number[] = [];
  const many = Array.from({ length: 151 }, (_, i) => `ID_FMP_FEAT_${i}`);
  const text = await loadCompendiumText(many, async (_path, body) => {
    const asked = (body as { ids: string[] }).ids;
    calls.push(asked.length);
    if (calls.length === 2) throw new Error('rate limited');
    return { entries: asked.map(id => ({ internalId: id, fields: { 'Short Description': `sd ${id}`, Level: 3 } })) };
  });
  assert.deepEqual(calls, [150, 1]);
  assert.equal(text.size, 150, 'a failed request leaves its ids out, the rest stay');
  assert.deepEqual(text.get('ID_FMP_FEAT_0'), { 'Short Description': 'sd ID_FMP_FEAT_0' });
});

// ── 2. Weapon-block numbers ─────────────────────────────────────────────────────────────────────────────────────────

test('a workup becomes the builder\'s Weapon-block numbers', () => {
  const line = dnd4eWeaponLine('Longsword', {
    attack: { total: 8, defense: 'AC', ability: 'Str', terms: [{ label: 'Str mod', value: 5 }, { label: '(½ level)', value: 0 }, { label: 'proficiency (Longsword)', value: 3 }] },
    damage: { expression: '1d8+0', terms: [] },
  });
  // 0.8.351 (E-EXPORT2): the builder's wording ("+3 proficiency bonus.") and its "+0" on a roll with no term at all.
  assert.deepEqual(line, {
    weapon: 'Longsword', attackBonus: 8, damage: '1d8+0', attackStat: 'Strength', defense: 'AC',
    hitComponents: ['+5 Strength modifier.', '+0 half your level.', '+3 proficiency bonus.'], damageComponents: [],
  });
  assert.equal(dnd4eWeaponLine('x', { attack: null, damage: { expression: '2d6+10', terms: [] } }).damage, '2d6+10');
});

test('the export fills the numbers into the matching <Weapon> block; an item or Unarmed the sheet computed nothing with is not listed', () => {
  const numbers: Dnd4eWeaponNumbers = new Map([
    ['p-sure', [{ weapon: 'Longsword', attackBonus: 10, damage: '1d8', attackStat: 'Strength', defense: 'AC', hitComponents: ['+5 Strength modifier.', '+2 power bonus (in attack line).', '+3 proficiency (Longsword).'], damageComponents: [] }]],
    ['Melee Basic Attack', [{ weapon: 'Longsword', attackBonus: 8, damage: '1d8+5', attackStat: 'Strength', defense: 'AC', hitComponents: ['+5 Strength modifier.'], damageComponents: ['+5 Strength modifier.'] }]],
  ]);
  const xml = exportDnd4eXml(sheet(), undefined, numbers);
  const power = (name: string) => { const i = xml.indexOf(`<Power name="${name}" >`); return xml.slice(i, xml.indexOf('</Power>', i)); };
  const sure = power('Sure Strike');
  assert.match(sure, /<Weapon name="Longsword" >[\s\S]*<AttackBonus> 10 <\/AttackBonus>\s*<Damage> 1d8 <\/Damage>\s*<AttackStat> Strength <\/AttackStat>\s*<Defense> AC <\/Defense>\s*<HitComponents> \+5 Strength modifier\.\n\+2 power bonus \(in attack line\)\.\n\+3 proficiency \(Longsword\)\.\n\n\s*<\/HitComponents>/);
  // 0.8.351: blocks follow the sheet's numbers — no Unarmed line computed, no Unarmed block; a Ranged Basic Attack the
  // sheet worked nothing out for names no longsword.
  assert.doesNotMatch(sure, /<Weapon name="Unarmed" >/);
  assert.match(power('Melee Basic Attack'), /<Damage> 1d8\+5 <\/Damage>/);
  assert.doesNotMatch(power('Ranged Basic Attack'), /<Weapon /);
});

test('buildDnd4eWeaponNumbers: weapon powers per held weapon, implement powers with the implement, no attack line no numbers', () => {
  const ctx = (name: string, groups: string[], properties: string[] = []) => ({ name, baseName: name, groups, properties });
  const math = {
    weapon: { value: ctx('Longsword', ['heavy blade']) },
    implement: { value: ctx('Rod', []) },
    mbaVariants: { value: [ctx('Dagger', ['light blade'], ['light thrown'])] },
    rbaVariants: { value: [ctx('Dagger', ['light blade'], ['light thrown']), ctx('Longbow', ['bow'])] },
  };
  const seen: string[] = [];
  const workup = (power: { name?: string | null }, c?: { name: string } | null, impl?: { name: string } | null) => {
    seen.push(`${power.name}@${c === null ? 'none' : c?.name ?? (impl === null ? 'no-implement' : 'implement')}`);
    return { attack: { total: 7, defense: 'AC', ability: 'Str', terms: [] }, damage: { expression: '1d8+4', terms: [] } };
  };
  const out = buildDnd4eWeaponNumbers([
    { id: 'w', name: 'Cleave', attackType: 'Melee weapon', keywords: ['Weapon'] },
    { id: 'i', name: 'Hand of Radiance', attackType: 'Ranged 10', keywords: ['Implement', 'Radiant'] },
    { id: 'u', name: 'Inspiring Word', attackType: null, keywords: ['Healing'] },
  ], new Map([
    ['w', { fields: { Attack: 'Strength vs. AC', Hit: '1[W]' } }],
    ['i', { fields: { Attack: 'Wisdom vs. Reflex', Hit: '1d4' } }],
    ['u', { fields: { Effect: 'heal' } }],
  ]), math, workup, { unarmed: { name: 'Unarmed attack', baseName: 'Unarmed attack', groups: ['unarmed'], unarmed: true } });
  // 0.8.351 (E-EXPORT2): every list ends with the Unarmed line, as the builder's saves do.
  assert.deepEqual(out.get('w')?.map(l => l.weapon), ['Longsword', 'Dagger', 'Unarmed']);
  assert.deepEqual(out.get('i')?.map(l => l.weapon), ['Rod', 'Unarmed']);
  assert.equal(out.has('u'), false);
  assert.deepEqual(out.get('Melee Basic Attack')?.map(l => l.weapon), ['Longsword', 'Dagger', 'Unarmed']);
  assert.deepEqual(out.get('Ranged Basic Attack')?.map(l => l.weapon), ['Dagger', 'Longbow', 'Unarmed']);
  assert.deepEqual(out.get('Bull Rush Attack')?.map(l => l.weapon), ['Unarmed']);
  assert.deepEqual(out.get('Grab Attack')?.map(l => l.weapon), ['Unarmed']);
  assert.ok(seen.includes('Hand of Radiance@implement'));
  // The Unarmed line is the empty hand with no implement, whatever the keywords (0.8.351: a Weapon-and-Implement power
  // had taken the pact blade into its Unarmed line).
  assert.ok(seen.includes('Hand of Radiance@Unarmed attack'), 'the implement power\'s Unarmed line: empty hand, no implement');
  assert.ok(seen.includes('Cleave@Unarmed attack'), 'the weapon power\'s Unarmed line is the empty hand');
  assert.ok(seen.includes('Bull Rush Attack@none'));
});

// ── 1. the race bonus slots ─────────────────────────────────────────────────────────────────────────────────────────

const witch = JSON.parse(readFileSync(here('../data/cb/witch25-bundle.json'), 'utf8')) as Record<string, BundleEntry>;
function humanInput(extra: Partial<LayoutInput> = {}): LayoutInput {
  return {
    entries: new Map(Object.entries(witch)), choices: {}, nameOf: id => witch[id]?.name,
    atWills: [], chosenTrainings: ['Nature', 'Insight'], className: 'Witch',
    feats: [{ name: 'Aberrant Mark of Contagion', internalId: 'ID_FMP_FEAT_1367' }, { name: 'Aberrant Mark of Madness', internalId: 'ID_FMP_FEAT_1368' }],
    extraLanguages: [], raceAbilityBonuses: ['Intelligence'], classBuild: null, ...extra,
  };
}
const traitChild = (node: ReturnType<typeof layoutElement>, traitId: string): ReturnType<typeof layoutElement> | undefined => {
  for (const c of node.children) {
    if (c.internalId === traitId) return c;
    const hit = traitChild(c, traitId);
    if (hit) return hit;
  }
  return undefined;
};

test('the Human Bonus Feat holds what the store answered, and is the empty slot when the store answered nothing', () => {
  // The store's answer (record or the Feats step's default) for the bonus feat.
  const { choices, answered } = choicesWithBonusPicks({}, { feats: [{ key: 'Feat:ID_FMP_RACIAL_TRAIT_29', value: 'ID_FMP_FEAT_1368' }], skills: [] });
  assert.equal(answered, true);
  const withPick = traitChild(layoutElement('ID_FMP_RACE_7', humanInput({ choices, bonusPicksAnswered: true })), 'ID_FMP_RACIAL_TRAIT_29');
  assert.deepEqual(withPick?.children.map(c => c.name), ['Aberrant Mark of Madness']);
  // The store had no answer: the slot is empty (`name="" type=""`), the builder asks — never the schedule's first feat.
  const none = choicesWithBonusPicks({}, { feats: [{ key: 'Feat:ID_FMP_RACIAL_TRAIT_29', value: null }], skills: [] });
  const empty = traitChild(layoutElement('ID_FMP_RACE_7', humanInput({ choices: none.choices, bonusPicksAnswered: true })), 'ID_FMP_RACIAL_TRAIT_29');
  assert.deepEqual(empty?.children.map(c => [c.name, c.type]), [['', '']]);
  // A caller that never asked the store (headless, fixtures): the old guess, unchanged.
  const guessed = traitChild(layoutElement('ID_FMP_RACE_7', humanInput()), 'ID_FMP_RACIAL_TRAIT_29');
  assert.deepEqual(guessed?.children.map(c => c.name), ['Aberrant Mark of Contagion']);
});

test('the Human Bonus Skill: an unanswered slot stays empty for the plan; a recorded one holds its skill', () => {
  const skillsOf = (input: LayoutInput) => {
    const trait = traitChild(layoutElement('ID_FMP_RACE_7', input), 'ID_FMP_RACIAL_TRAIT_34');
    return trait?.children.map(c => c.name || '(placeholder)');
  };
  const recorded = skillsOf(humanInput({ choices: { 'Skill Training:ID_FMP_RACIAL_TRAIT_34': 'Insight' }, bonusPicksAnswered: true }));
  assert.ok(recorded?.includes('Insight'));
  const open = skillsOf(humanInput({ bonusPicksAnswered: true }));
  assert.ok(open && open.every(n => n === '(placeholder)'), `all placeholders: ${open}`);
  // A recorded value always beats the store's default, and a key the store records already is left alone.
  assert.deepEqual(choicesWithBonusPicks({ 'Feat:X': 'A' }, { feats: [{ key: 'Feat:X', value: 'B' }] }).choices, { 'Feat:X': 'A' });
  assert.equal(choicesWithBonusPicks({}, null).answered, false);
});

// ── 3. official-id vs community-id saves ────────────────────────────────────────────────────────────────────────────

test('an official-pack Hunter save maps onto the community class by name (and level) within the class closure', () => {
  const closure = (JSON.parse(readFileSync(here('../data/cb/hunter-closure-1103.json'), 'utf8')) as { entries: ClosureEntry[] }).entries;
  // Hunter_1.dnd4e's own names and ids (written with the official data pack).
  const named = new Map([
    ['ID_FMP_CLASS_FEATURE_3322', { name: 'Archery Style', type: 'Class Feature' }],
    ['ID_FMP_CLASS_FEATURE_3327', { name: 'Aspects of the Wild (Hunter)', type: 'Class Feature' }],
    ['ID_FMP_CLASS_FEATURE_3335', { name: 'Level 7 Aspect of the Wild (Hunter)', type: 'Class Feature' }],
    ['ID_FMP_CLASS_FEATURE_3351', { name: 'Level 17 Aspect of the Wild', type: 'Class Feature' }],
    ['ID_FMP_CLASS_FEATURE_3326', { name: 'Disruptive Shot', type: 'Class Feature' }],
    // An option, not in the closure (found by search instead), and a power of the same name as a feature.
    ['ID_FMP_CLASS_FEATURE_3323', { name: 'Bow Hunter', type: 'Class Feature' }],
  ]);
  const out = closureTwins(named, new Set(), closure);
  assert.equal(out.get('ID_FMP_CLASS_FEATURE_3322'), 'ID_DBB_CLASS_FEATURE_100010');
  assert.equal(out.get('ID_FMP_CLASS_FEATURE_3327'), 'ID_DBB_CLASS_FEATURE_100014');
  assert.equal(out.get('ID_FMP_CLASS_FEATURE_3335'), 'ID_DBB_CLASS_FEATURE_100020');
  // "Level 17 Aspect of the Wild" (official) is ours "Level 17 Aspect of the Wild (Hunter)"; never the level-7 one.
  assert.equal(out.get('ID_FMP_CLASS_FEATURE_3351'), 'ID_DBB_CLASS_FEATURE_10000030');
  // The Class Feature "Disruptive Shot", not the Power of the same name.
  assert.equal(out.get('ID_FMP_CLASS_FEATURE_3326'), 'ID_DBB_CLASS_FEATURE_100012');
  assert.equal(out.has('ID_FMP_CLASS_FEATURE_3323'), false);
});

test('closureTwins: a known id maps only across id families; two candidates or a non-class qualifier map nothing', () => {
  const closure: ClosureEntry[] = [
    { internalId: 'ID_DBB_CLASS_FEATURE_1', name: 'Archery Style', elementType: 'Class Feature' },
    { internalId: 'ID_FMP_CLASS_FEATURE_9', name: 'Wild Step', elementType: 'Class Feature' },
    { internalId: 'ID_DBB_CLASS_FEATURE_2', name: 'Twin Path (Ranger)', elementType: 'Class Feature' },
    { internalId: 'ID_DBB_CLASS_FEATURE_3', name: 'Twin Path (Scout)', elementType: 'Class Feature' },
    { internalId: 'ID_DBB_CLASS_FEATURE_4', name: 'Transcendent Blessing', elementType: 'Class Feature' },
  ];
  const named = new Map([
    ['ID_FMP_CLASS_FEATURE_100', { name: 'Archery Style', type: 'Class Feature' }],   // known, official → community twin
    ['ID_FMP_CLASS_FEATURE_101', { name: 'Wild Step', type: 'Class Feature' }],       // known, same family → left
    ['ID_FMP_CLASS_FEATURE_102', { name: 'Twin Path', type: 'Class Feature' }],       // two twins → left
    ['ID_FMP_CLASS_FEATURE_103', { name: 'Transcendent Blessing (Sun)', type: 'Class Feature' }], // not a class word
  ]);
  const out = closureTwins(named, new Set(['ID_FMP_CLASS_FEATURE_100', 'ID_FMP_CLASS_FEATURE_101']), closure);
  assert.deepEqual([...out], [['ID_FMP_CLASS_FEATURE_100', 'ID_DBB_CLASS_FEATURE_1']]);
});

// ── 4. held gear that never loaded ──────────────────────────────────────────────────────────────────────────────────

test('unhydratedGear names worn armour and held weapons whose base never landed, nothing else', () => {
  assert.deepEqual(unhydratedGear([
    { name: 'Scale Armor', internalId: 'ID_FMP_ARMOR_6', equippedSlot: 'armor' },                       // bare: listed
    { name: 'Craghammer', internalId: 'ID_FMP_WEAPON_80', equippedSlot: 'mainHand', weaponGroup: 'hammer' },
    { name: 'Heavy Shield', internalId: 'ID_FMP_ARMOR_10', equippedSlot: 'offHand', shieldBonus: 2 },
    { name: 'Torch', internalId: 'ID_FMP_GEAR_40', equippedSlot: 'mainHand' },                         // gear: never judged
    { name: 'Ring of Freedom', internalId: 'ID_FMP_MAGIC_ITEM_9', equippedSlot: 'ring1' },
    { name: 'Longsword', internalId: 'ID_FMP_WEAPON_19', equippedSlot: null },                         // carried, not held
  ]), ['Scale Armor']);
});

// ── 6. crit dice ────────────────────────────────────────────────────────────────────────────────────────────────────

test('itemCritDice reads the item\'s Critical line through the shared grammar, else the +1d6 per plus default', () => {
  assert.equal(itemCritDice('+1d6 damage per plus', 2), '2d6');
  assert.equal(itemCritDice('+1d8 fire damage per plus', 3), '3d8');
  assert.equal(itemCritDice('+6d6 damage', 5), '6d6');
  assert.equal(itemCritDice('None', 2), null);
  assert.equal(itemCritDice(null, 2), '2d6');
  assert.equal(itemCritDice(null, 0), null);
  // The enchantment's line wins over the base item's; a uuid with an instance suffix still finds its card.
  const cards = new Map<string, Record<string, string>>([
    ['ench-uuid', { Critical: '+1d10 damage per plus' }], ['base-uuid', { Critical: '+1d6 damage per plus' }],
  ]);
  assert.equal(critDiceForRow({ id: 'base-uuid#2', enhancement: 2, enchantment: { id: 'ID_FMP_MAGIC_ITEM_5' }, enchantUuid: 'ench-uuid' }, id => cards.get(id)), '2d10');
  assert.equal(critDiceForRow({ id: 'base-uuid#2', enhancement: 1 }, id => cards.get(id)), '1d6');
});

test('Roll20: the Crit row is the maximized damage plus the weapon\'s crit dice', () => {
  const m = powerMacro({ name: 'Cleave', computedAttack: 'Str (+9) vs. AC', computedHit: '1d8+7 damage', crit: '2d6' });
  assert.match(m, /\{\{Crit=\[\[8\+7\+2d6\]\]\}\}/);
  assert.match(powerMacro({ name: 'Cleave', computedAttack: 'Str (+9) vs. AC', computedHit: '1d8+7 damage' }), /\{\{Crit=\[\[8\+7\]\]\}\}/);
});

test('Foundry: a weapon with known crit dice carries them as critDamageForm / critDamageFormImp', () => {
  const s = sheet() as unknown as { equipment: { value: Array<Record<string, unknown>> } };
  s.equipment.value[0].enhancement = 2;
  const json = JSON.parse(exportFoundryVttJson(s as never, row => (row.name === 'Longsword' ? '2d10' : null)));
  const sword = json.items.find((i: { name: string }) => i.name === 'Longsword');
  assert.equal(sword.system.critDamageForm, '2d10');
  assert.equal(sword.system.critDamageFormImp, '2d10');
  const plain = JSON.parse(exportFoundryVttJson(s as never));
  assert.equal(plain.items.find((i: { name: string }) => i.name === 'Longsword').system.critDamageForm, undefined);
});
