/**
 * Lane D (0.8.315) — write a real .dnd4e from OUR exporter so the offline WotC Character Builder
 * can be asked to open it. Not a test; a fixture generator for the CB automation.
 *
 *   node --import tsx scripts/cb-verify/gen-cb-export.ts
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';

const r = <T>(v: T) => ({ value: v });
/** Built the way useSheetData builds it: `racial` is the WHOLE gap between base and total, not the
 *  racial bonus. A fixture that sets it to the racial +2 by hand is not the shape the app produces,
 *  and hid the fact that the export wrote no ability increases at all in the real client. */
const ability = (name: string, key: string, base: number, total: number, mod: number) =>
  ({ name, key, base, racial: total - base, boost: 0, total, mod });

/** Level 1 Human Fighter — the simplest legal PHB character we can describe. */
function humanFighter() {
  return {
    identity: r({
      name: 'Lane D Fighter', level: 1, alignment: 'Unaligned', race: 'Human', class: 'Fighter', size: 'Medium',
      languages: ['Common'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3',
      paragonPath: null, epicDestiny: null,
    }),
    combat: r({ hp: 30, bloodied: 15, surgeValue: 7, surges: 11, ac: 18, fort: 15, ref: 13, will: 12, initiative: 1, speed: 5 }),
    abilities: r([
      ability('Strength', 'Str', 16, 18, 4), ability('Constitution', 'Con', 14, 14, 2),
      ability('Dexterity', 'Dex', 13, 13, 1), ability('Intelligence', 'Int', 10, 10, 0),
      ability('Wisdom', 'Wis', 12, 12, 1), ability('Charisma', 'Cha', 8, 8, -1),
    ]),
    skills: r([
      { name: 'Athletics', total: 9, trained: true, racialBonus: 0 },
      { name: 'Endurance', total: 7, trained: true, racialBonus: 0 },
      { name: 'Intimidate', total: 5, trained: true, racialBonus: 0 },
    ]),
    powersByUsage: r({
      'At-Will': [
        { id: 'p-cleave', internalId: 'ID_FMP_POWER_992', name: 'Cleave', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: ['Martial', 'Weapon'], displayText: 'Fighter Attack 1', fields: { 'Action Type': 'Standard Action', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' } },
        { id: 'p-reaping', internalId: 'ID_FMP_POWER_997', name: 'Reaping Strike', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: ['Martial', 'Weapon'], displayText: 'Fighter Attack 1', fields: { 'Action Type': 'Standard Action', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' } },
      ],
      Encounter: [
        { id: 'p-steel', internalId: 'ID_FMP_POWER_1008', name: 'Steel Serpent Strike', usage: 'Encounter', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: ['Martial', 'Weapon'], displayText: 'Fighter Attack 1', fields: { 'Action Type': 'Standard Action', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.' } },
      ],
      Daily: [
        { id: 'p-brute', internalId: 'ID_FMP_POWER_1524', name: 'Brute Strike', usage: 'Daily', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: ['Martial', 'Reliable', 'Weapon'], displayText: 'Fighter Attack 1', fields: { 'Action Type': 'Standard Action', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '3[W] + Strength modifier damage.' } },
      ],
    }),
    feats: r({ items: [{ name: 'Toughness', id: 'f-tough', internalId: 'ID_FMP_FEAT_171' }] }),
    racialTraits: r({
      label: 'Racial Traits',
      items: [
        { name: 'Bonus Feat', internalId: 'ID_FMP_RACIAL_TRAIT_29' },
        { name: 'Bonus Skill', internalId: 'ID_FMP_RACIAL_TRAIT_34' },
        { name: 'Human Defense Bonuses', internalId: 'ID_FMP_RACIAL_TRAIT_646' },
      ],
    }),
    classFeatures: r({
      label: 'Class Features',
      items: [
        { name: 'Combat Challenge', internalId: 'ID_FMP_CLASS_FEATURE_54' },
        { name: 'Combat Superiority', internalId: 'ID_FMP_CLASS_FEATURE_401' },
      ],
    }),
    paragonPath: r({ label: 'Paragon Path', items: [] }),
    epicDestiny: r({ label: 'Epic Destiny', items: [] }),
    equipment: r([
      { name: 'Longsword', baseName: 'Longsword', internalId: 'ID_FMP_WEAPON_19', quantity: 1, equipped: true, equippedAsWeapon: true, isWeapon: true },
      { name: 'Chainmail', baseName: 'Chainmail', internalId: 'ID_FMP_ARMOR_4', quantity: 1, equipped: true, isArmor: true },
      { name: 'Light Shield', baseName: 'Light Shield', internalId: 'ID_FMP_ARMOR_7', quantity: 1, equipped: true, isArmor: true, slot: 'shield' },
      { name: "Adventurer's Kit", baseName: "Adventurer's Kit", internalId: 'ID_FMP_GEAR_1', quantity: 1 },
    ]),
    // The picks the export reads instead of doing arithmetic on the scores.
    raceAbilityBonuses: r(['Strength']),
    abilityIncreases: r([]),
    classBuild: r(null),
    passivePerception: r(11),
    passiveInsight: r(11),
    rituals: r([]),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}

const pw = (id: string, internalId: string, name: string, usage: string, level: number) =>
  ({ id, internalId, name, usage, type: 'Attack', level, attackType: 'Melee weapon', keywords: ['Martial', 'Weapon'], displayText: `Fighter Attack ${level}` });

/** Level 5: feats at 1/2/4, the two level-4 ability increases, a level-5 daily. */
function humanFighter5() {
  const s = humanFighter() as unknown as Record<string, { value: unknown }>;
  s.identity = { value: { ...(s.identity.value as object), name: 'Lane D Fighter 5', level: 5 } };
  s.combat = { value: { hp: 58, bloodied: 29, surgeValue: 14, surges: 11, ac: 20, fort: 19, ref: 15, will: 14, initiative: 3, speed: 5 } };
  // Strength 16 base +2 Human, +1 at level 4; Constitution 14 +1 at level 4.
  s.abilities = { value: [
    ability('Strength', 'Str', 16, 19, 4), ability('Constitution', 'Con', 14, 15, 2),
    ability('Dexterity', 'Dex', 13, 13, 1), ability('Intelligence', 'Int', 10, 10, 0),
    ability('Wisdom', 'Wis', 12, 12, 1), ability('Charisma', 'Cha', 8, 8, -1),
  ] };
  s.feats = { value: { items: [
    { name: 'Toughness', id: 'f1', internalId: 'ID_FMP_FEAT_171' },
    { name: 'Weapon Focus', id: 'f2', internalId: 'ID_FMP_FEAT_233' },
    { name: 'Durable', id: 'f3', internalId: 'ID_FMP_FEAT_131' },
  ] } };
  s.powersByUsage = { value: {
    'At-Will': [pw('p1', 'ID_FMP_POWER_992', 'Cleave', 'At-Will', 1), pw('p2', 'ID_FMP_POWER_997', 'Reaping Strike', 'At-Will', 1)],
    Encounter: [pw('p3', 'ID_FMP_POWER_1008', 'Steel Serpent Strike', 'Encounter', 1), pw('p5', 'ID_FMP_POWER_1015', 'Passing Attack', 'Encounter', 3)],
    Daily: [pw('p4', 'ID_FMP_POWER_1524', 'Brute Strike', 'Daily', 1), pw('p6', 'ID_FMP_POWER_1436', 'Rain of Steel', 'Daily', 5)],
  } };
  s.abilityIncreases = { value: [
    { level: 4, name: 'Strength' }, { level: 4, name: 'Constitution' },
  ] };
  return s as unknown as Parameters<typeof exportDnd4eXml>[0];
}

/** Level 11: paragon tier, a paragon path and its level-11 feature and power. */
function humanFighter11() {
  const s = humanFighter5() as unknown as Record<string, { value: unknown }>;
  s.identity = { value: {
    ...(s.identity.value as object), name: 'Lane D Fighter 11', level: 11,
    paragonPath: 'Kensei', paragonPathInternalId: 'ID_FMP_PARAGON_PATH_21',
  } };
  s.combat = { value: { hp: 94, bloodied: 47, surgeValue: 23, surges: 12, ac: 25, fort: 24, ref: 20, will: 19, initiative: 6, speed: 5 } };
  // +1 to every ability at level 11 on top of the level-4 and level-8 increases.
  s.abilities = { value: [
    ability('Strength', 'Str', 16, 21, 5), ability('Constitution', 'Con', 14, 17, 3),
    ability('Dexterity', 'Dex', 13, 14, 2), ability('Intelligence', 'Int', 10, 11, 0),
    ability('Wisdom', 'Wis', 12, 13, 1), ability('Charisma', 'Cha', 8, 9, -1),
  ] };
  s.paragonPath = { value: { label: 'Kensei', items: [
    { name: 'Kensei Focus', internalId: 'ID_FMP_CLASS_FEATURE_452' },
    { name: 'Kensei Mastery', internalId: 'ID_FMP_CLASS_FEATURE_453' },
  ] } };
  s.abilityIncreases = { value: [
    { level: 4, name: 'Strength' }, { level: 4, name: 'Constitution' },
    { level: 8, name: 'Strength' }, { level: 8, name: 'Constitution' },
  ] };
  const p = s.powersByUsage.value as Record<string, unknown[]>;
  s.powersByUsage = { value: {
    ...p,
    Encounter: [...p.Encounter, pw('p7', 'ID_FMP_POWER_1119', 'Unstoppable', 'Encounter', 7)],
    Daily: [...p.Daily, pw('p8', 'ID_FMP_POWER_1092', 'Thicket of Blades', 'Daily', 9)],
  } };
  return s as unknown as Parameters<typeof exportDnd4eXml>[0];
}

const out = resolve(process.cwd(), '.local/cb-verify');
mkdirSync(out, { recursive: true });
for (const [file, sheet] of [
  ['OURS_L1_Human_Fighter.dnd4e', humanFighter()],
  ['OURS_L5_Human_Fighter.dnd4e', humanFighter5()],
  ['OURS_L11_Kensei.dnd4e', humanFighter11()],
] as const) {
  const target = resolve(out, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, exportDnd4eXml(sheet), 'utf8');
  console.log('wrote', target);
}
