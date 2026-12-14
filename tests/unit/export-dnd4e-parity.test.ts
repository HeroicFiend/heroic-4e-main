/**
 * 0.8.314 — STRUCTURAL parity of our .dnd4e export against a real Character Builder save.
 *
 * A user (tracker 2YWfZzjscCgagEcKuMTU) could not open our export in the offline Character Builder. Nobody
 * here owns that program, so this test cannot say the file loads. What it CAN say is that our file has the
 * same SHAPE as a save that does: the same element names at the same depth, the same attribute names on each
 * of them. Values are deliberately not compared — a different character has different numbers.
 *
 * The fixture is tests/parity/files/Hunter_1.dnd4e, a real level-1 CB save.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { needsFiles } from './helpers/needs-files.ts';

const FIXTURE = fileURLToPath(new URL('../parity/files/Hunter_1.dnd4e', import.meta.url));

/** A fixture-equivalent character: the same level-1 elf, the same shape of picks. */
function hunterSheet() {
  const r = <T>(v: T) => ({ value: v });
  const ability = (name: string, key: string, base: number, total: number, mod: number) => ({ name, key, base, total, mod });
  return {
    identity: r({
      name: 'Kaeltor', level: 1, alignment: 'Unaligned', race: 'Elf', class: 'Hunter', size: 'Medium',
      languages: ['Common', 'Elven'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_4', classInternalId: 'ID_FMP_CLASS_788',
      paragonPath: null, epicDestiny: null,
    }),
    combat: r({ hp: 22, bloodied: 11, surgeValue: 5, surges: 6, ac: 17, fort: 12, ref: 16, will: 13, initiative: 5, speed: 7 }),
    abilities: r([
      ability('Strength', 'Str', 11, 11, 0), ability('Constitution', 'Con', 10, 10, 0),
      ability('Dexterity', 'Dex', 18, 20, 5), ability('Intelligence', 'Int', 10, 10, 0),
      ability('Wisdom', 'Wis', 14, 16, 3), ability('Charisma', 'Cha', 8, 8, -1),
    ]),
    skills: r([
      { name: 'Nature', total: 10, trained: true, racialBonus: 2 },
      { name: 'Arcana', total: 0, trained: false, racialBonus: 0 },
    ]),
    powersByUsage: r({
      'At-Will': [{ id: 'ID_FMP_POWER_1450', internalId: 'ID_FMP_POWER_1450', name: 'Elven Accuracy', usage: 'Encounter', type: 'Attack', level: 1, attackType: 'Personal', keywords: [], displayText: 'Racial Power' }],
    }),
    feats: r({ items: [{ name: 'Bow Expertise', id: 'uuid-bow', internalId: 'ID_FMP_FEAT_3124' }] }),
    racialTraits: r({ label: 'Racial Traits', items: [{ name: 'Elven Accuracy', id: 'ID_FMP_RACIAL_TRAIT_359', internalId: 'ID_FMP_RACIAL_TRAIT_359' }] }),
    classFeatures: r({ label: 'Class Features', items: [{ name: 'Archery Style', internalId: 'ID_FMP_CLASS_FEATURE_3322' }] }),
    paragonPath: r({ label: 'Paragon Path', items: [] }),
    epicDestiny: r({ label: 'Epic Destiny', items: [] }),
    equipment: r([
      { name: 'Longsword', baseName: 'Longsword', internalId: 'ID_FMP_WEAPON_19', quantity: 1, isWeapon: true, equippedAsWeapon: true },
      { name: 'Leather Armor', baseName: 'Leather Armor', internalId: 'ID_FMP_ARMOR_2', quantity: 1, equipped: true, isArmor: true },
      { name: "Adventurer's Kit", baseName: "Adventurer's Kit", internalId: 'ID_FMP_GEAR_1', quantity: 1 },
    ]),
    passivePerception: r(19),
    passiveInsight: r(14),
    rituals: r([]),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}

/** Every element path in a document, as "parent/child/grandchild", with the set of attribute names seen. */
function shapeOf(xml: string): Map<string, Set<string>> {
  const doc = new DOMParser({ onError: () => {} } as ConstructorParameters<typeof DOMParser>[0]).parseFromString(xml, 'text/xml');
  const out = new Map<string, Set<string>>();
  const walk = (node: Element, path: string[]): void => {
    const here = [...path, node.nodeName];
    const key = here.join('/');
    if (!out.has(key)) out.set(key, new Set());
    const set = out.get(key)!;
    for (let i = 0; i < (node.attributes?.length ?? 0); i++) set.add(node.attributes[i].name);
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = node.childNodes[i] as Element;
      if (c.nodeType === 1) walk(c, here);
    }
  };
  walk(doc.documentElement as unknown as Element, []);
  return out;
}

const NEEDS_FIXTURE = needsFiles('tests/parity/files/Hunter_1.dnd4e');
const fixtureShape = () => shapeOf(readFileSync(FIXTURE, 'utf8'));
const ourShape = shapeOf(exportDnd4eXml(hunterSheet()));

/** The paths a level-1 CB save has that we now claim to write too. */
const CLAIMED = [
  'D20Character',
  'D20Character/CharacterSheet',
  'D20Character/CharacterSheet/Details',
  'D20Character/CharacterSheet/Details/name',
  'D20Character/CharacterSheet/Details/Level',
  'D20Character/CharacterSheet/Details/Notes',
  'D20Character/CharacterSheet/AbilityScores',
  'D20Character/CharacterSheet/AbilityScores/Strength',
  'D20Character/CharacterSheet/StatBlock',
  'D20Character/CharacterSheet/StatBlock/Stat',
  'D20Character/CharacterSheet/StatBlock/Stat/alias',
  'D20Character/CharacterSheet/StatBlock/Stat/statadd',
  'D20Character/CharacterSheet/RulesElementTally',
  'D20Character/CharacterSheet/RulesElementTally/RulesElement',
  'D20Character/CharacterSheet/LootTally',
  'D20Character/CharacterSheet/LootTally/loot',
  'D20Character/CharacterSheet/LootTally/loot/RulesElement',
  'D20Character/CharacterSheet/PowerStats',
  'D20Character/CharacterSheet/PowerStats/Power',
  'D20Character/CharacterSheet/PowerStats/Power/specific',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon/RulesElement',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon/AttackBonus',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon/Damage',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon/AttackStat',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon/Defense',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon/HitComponents',
  'D20Character/CharacterSheet/PowerStats/Power/Weapon/DamageComponents',
  'D20Character/CharacterSheet/Companions',
  'D20Character/CharacterSheet/Journal',
  'D20Character/Level',
  'D20Character/Level/RulesElement',
  'D20Character/Level/RulesElement/RulesElement',
  'D20Character/Level/RulesElement/RulesElement/RulesElement',
  'D20Character/Level/loot',
  'D20Character/Level/loot/RulesElement',
  'D20Character/textstring',
];

test('every element path we claim exists in the real CB save too', NEEDS_FIXTURE, () => {
  const notInFixture = CLAIMED.filter(p => !fixtureShape().has(p));
  assert.deepEqual(notInFixture, [], 'we invented an element the fixture does not have');
  const weMiss = CLAIMED.filter(p => !ourShape.has(p));
  assert.deepEqual(weMiss, [], 'we claim a path the export does not actually write');
});

test('our attribute names on each shared path are a subset of what the CB save uses', NEEDS_FIXTURE, () => {
  const extras: string[] = [];
  for (const [path, ours] of ourShape) {
    const theirs = fixtureShape().get(path);
    if (!theirs) continue; // paths we do not share are covered by the test below
    for (const a of ours) if (!theirs.has(a)) extras.push(`${path}@${a}`);
  }
  assert.deepEqual(extras, [], 'we write an attribute the CB save never writes');
});

test('we write no element the CB save has never heard of', NEEDS_FIXTURE, () => {
  // Hunter_1 is not the whole truth about CB's format — it is one save, from one build, by one player.
  // 0.8.315 had the offline builder auto-build and save its own character, and that file carries an
  // empty <D20CampaignSetting> that Hunter_1 does not (tests/parity/files/CB_Gold_L1_Human_Fighter.dnd4e).
  // Anything added here needs a real CB-authored save that has it.
  const ALSO_IN_A_CB_AUTHORED_SAVE = ['D20Character/D20CampaignSetting'];
  const invented = [...ourShape.keys()]
    .filter(p => !fixtureShape().has(p) && !ALSO_IN_A_CB_AUTHORED_SAVE.includes(p));
  assert.deepEqual(invented, []);
});

test("the CB save's own shape that we still cannot produce is a known, named list", NEEDS_FIXTURE, () => {
  // Paths the fixture has and we do not. This list IS the honest answer to "what is still missing" — when a
  // future change closes one of them, delete the line.
  const STILL_MISSING = [
    // Every rules element and loot element CB writes carries its compendium text as <specific> children and a
    // description text node. We write the element, not its body — the compendium is server-side here.
    'D20Character/CharacterSheet/RulesElementTally/RulesElement/specific',
    'D20Character/CharacterSheet/LootTally/loot/RulesElement/specific',
    // The per-power workup the sheet model does not carry.
    'D20Character/CharacterSheet/PowerStats/Power/Weapon/Conditions',
    // CB's grant containment runs 5-7 deep (Level > Class > Grants > Class Feature > Class Feature > Feat).
    // Ours stops at 4 (Level > Class > Grants > Class Feature) because the sheet flattens features.
    'D20Character/Level/RulesElement/RulesElement/RulesElement/RulesElement/RulesElement',
    'D20Character/Level/RulesElement/RulesElement/RulesElement/RulesElement/RulesElement/RulesElement',
  ];
  const missing = [...fixtureShape().keys()].filter(p => !ourShape.has(p)).sort();
  if (process.env.DND4E_SHAPE_DUMP) console.log(JSON.stringify(missing, null, 2));
  assert.deepEqual(missing.filter(p => !STILL_MISSING.includes(p)), [],
    'a new hole opened in the export shape — add it here on purpose or close it');
  // And the list stays honest in the other direction: nothing claimed missing that we actually write.
  assert.deepEqual(STILL_MISSING.filter(p => !missing.includes(p)), [],
    'STILL_MISSING names a path the export already writes — delete the line');
});
