/**
 * 0.8.314 — our own importer must still read our own export.
 *
 * The .dnd4e writer changed shape for a user (2YWfZzjscCgagEcKuMTU): root attributes, a <Level> tree,
 * charelem/legality everywhere, typed loot, CB's skill Stats. The reader (utils/importDnd4e.ts) has to come
 * through all of that unbothered. scripts/net-dnd4e-roundtrip.mjs does the live version of this against a dev
 * server and the tester account; this is the part that can run with no server at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { parseDnd4eFile } from '../../packages/client/src/utils/importDnd4e.ts';

// The importer reads an XML DOM; node has none. xmldom is what the parity harness already uses.
(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

function sheet() {
  const r = <T>(v: T) => ({ value: v });
  const ability = (name: string, key: string, base: number, total: number, mod: number) => ({ name, key, base, total, mod });
  return {
    identity: r({
      name: 'Kaeltor', level: 6, alignment: 'Unaligned', race: 'Elf', class: 'Wizard', size: 'Medium',
      languages: ['Common', 'Elven'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_4', classInternalId: 'ID_FMP_CLASS_9',
      paragonPath: null, epicDestiny: null,
    }),
    combat: r({ hp: 40, bloodied: 20, surgeValue: 10, surges: 8, ac: 19, fort: 15, ref: 19, will: 18, initiative: 4, speed: 6 }),
    abilities: r([
      ability('Strength', 'Str', 10, 10, 0), ability('Constitution', 'Con', 14, 14, 2),
      ability('Dexterity', 'Dex', 13, 13, 1), ability('Intelligence', 'Int', 18, 20, 5),
      ability('Wisdom', 'Wis', 12, 14, 2), ability('Charisma', 'Cha', 8, 8, -1),
    ]),
    skills: r([
      { name: 'Arcana', total: 13, trained: true, racialBonus: 0 },
      { name: 'Nature', total: 7, trained: false, racialBonus: 2 },
    ]),
    powersByUsage: r({
      'At-Will': [{ id: 'uuid-mm', internalId: 'ID_FMP_POWER_163', name: 'Magic Missile', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Ranged 20', keywords: ['Arcane'], displayText: 'Wizard Attack 1' }],
      Encounter: [{ id: 'uuid-fs', internalId: 'ID_FMP_POWER_2272', name: 'Fire Shroud', usage: 'Encounter', type: 'Attack', level: 3, attackType: 'Close burst 2', keywords: ['Arcane', 'Fire'], displayText: 'Wizard Attack 3' }],
    }),
    feats: r({ items: [{ name: 'Staff Expertise', id: 'uuid-se', internalId: 'ID_FMP_FEAT_3151' }] }),
    racialTraits: r({ label: 'Racial Traits', items: [{ name: 'Elven Accuracy', internalId: 'ID_FMP_RACIAL_TRAIT_359' }] }),
    classFeatures: r({ label: 'Class Features', items: [{ name: 'Arcane Implement Mastery', internalId: 'ID_FMP_CLASS_FEATURE_1' }] }),
    paragonPath: r({ label: 'Paragon Path', items: [] }),
    epicDestiny: r({ label: 'Epic Destiny', items: [] }),
    equipment: r([
      { name: 'Wand Implement', baseName: 'Wand Implement', internalId: 'ID_FMP_GEAR_14', quantity: 1, slot: 'implement' },
      { name: 'Leather Armor', baseName: 'Leather Armor', internalId: 'ID_FMP_ARMOR_2', quantity: 1, equipped: true, isArmor: true },
    ]),
    passivePerception: r(15),
    passiveInsight: r(15),
    rituals: r([{ id: 'r-1', internalId: 'ID_FMP_RITUAL_206', name: "Traveler's Chant", source: 'acquired' }]),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}

const parsed = parseDnd4eFile(exportDnd4eXml(sheet()));
const byType = (t: string) => parsed.elements.filter(e => e.type === t).map(e => e.name);

test('the reader still finds the name, level and ability scores in what we write', () => {
  assert.equal(parsed.name, 'Kaeltor');
  assert.equal(parsed.level, 6);
  // The StatBlock carries the FINAL scores and <AbilityScores> the pre-racial bases; the import prefers the
  // bases so a racial bonus cannot apply twice.
  assert.deepEqual(parsed.abilities, { Str: 10, Con: 14, Dex: 13, Int: 20, Wis: 14, Cha: 8 });
  assert.deepEqual(parsed.baseAbilities, { Str: 10, Con: 14, Dex: 13, Int: 18, Wis: 12, Cha: 8 });
});

test('race, class, feats, powers and rituals survive the trip by internal id', () => {
  assert.deepEqual(byType('Race'), ['Elf']);
  assert.deepEqual(byType('Class'), ['Wizard']);
  assert.deepEqual(byType('Feat'), ['Staff Expertise']);
  // 0.8.351: Level1Rules' own grants (Bull Rush, Grab, the opportunity attack, Second Wind) ride along, as in every
  // builder save; the importer skips them as universal actions.
  assert.deepEqual(byType('Power').filter(n => !/Basic Attack|Bull Rush|Grab|Opportunity|Second Wind/.test(n)), ['Magic Missile', 'Fire Shroud']);
  assert.deepEqual(byType('Ritual'), ["Traveler's Chant"]);
  const feat = parsed.elements.find(e => e.type === 'Feat');
  assert.equal(feat?.internalId, 'ID_FMP_FEAT_3151', 'the CB id, not our uuid');
});

test('trained skills now survive — the export writes the Skill Training elements the reader looks for', () => {
  assert.deepEqual(byType('Skill Training'), ['Arcana']);
});

test('a trained skill comes back at +5 ONCE — the statadds cite a charelem, so nothing is read as house content', () => {
  // Every <statadd> cites the element that put it there. Without that, the reader cannot tell who owns
  // "Arcana Trained", files it as CBLoader house content, and carries its +5 across as a custom bonus ON TOP
  // of the Skill Training element — the skill re-imported at +10.
  const carried = parsed.linkedStats.filter(ls => /trained/i.test(ls.source));
  assert.deepEqual(carried, [], `a Trained statlink was carried as a custom bonus: ${JSON.stringify(carried)}`);
  assert.deepEqual(parsed.danglingStatLinks, [], 'every statlink resolves to a Stat the file defines');
  // Nothing at all should come across as an unowned linked statistic from our own file.
  assert.deepEqual(parsed.linkedStats, []);
});

test('typed loot round-trips as the item it is, not as Gear', () => {
  const loot = parsed.elements.filter(e => ['Weapon', 'Armor', 'Gear', 'Magic Item'].includes(e.type));
  assert.deepEqual(loot.map(e => `${e.name}:${e.type}`).sort(), ['Leather Armor:Armor', 'Wand Implement:Gear']);
});
