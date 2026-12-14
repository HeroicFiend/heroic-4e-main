/**
 * Source book abbreviations and classification.
 *
 * Ported from Sheep-y Converter.java lines 123-207.
 * These are used to:
 * 1. Seed the source_books table with abbreviations
 * 2. Classify books by type for filtering
 * 3. Support the "show only PHB content" use case in the frontend
 */

export interface BookDefinition {
  name: string;
  abbreviation: string;
  bookType: 'core' | 'supplement' | 'setting' | 'magazine' | 'other';
}

/**
 * Abbreviation map ported from Sheep-y Converter.java.
 * Names must match the source= attribute values in the XML exactly.
 */
export const BOOK_ABBREVIATIONS: Record<string, string> = {
  "Adventurer's Vault": "AV",
  "Adventurer's Vault 2": "AV2",
  "Arcane Power": "AP",
  "Dark Sun Campaign Setting": "DSCS",
  "Dark Sun Creature Catalog": "DSCC",
  "Divine Power": "DP",
  "Draconomicon: Chromatic Dragons": "Drac",
  "Draconomicon: Metallic Dragons": "Drac2",
  "Dungeon Master's Guide": "DMG",
  "Dungeon Master's Guide 2": "DMG2",
  "Eberron Campaign Setting": "ECS",
  "Eberron Player's Guide": "EPG",
  "Forgotten Realms Campaign Guide": "FRCG",
  "Forgotten Realms Player's Guide": "FRPG",
  "Heroes of Shadow": "HoS",
  "Heroes of the Elemental Chaos": "HotEC",
  "Heroes of the Feywild": "HotF",
  "Into the Unknown: The Dungeon Survival Handbook": "DSH",
  "Manual of the Planes": "MotP",
  "Martial Power": "MP",
  "Martial Power 2": "MP2",
  "Monster Manual": "MM",
  "Monster Manual 2": "MM2",
  "Monster Manual 3": "MM3",
  "Monster Vault": "MV",
  "Monster Vault: Threats to the Nentir Vale": "MV:TttNV",
  "Mordenkainen's Magnificent Emporium": "MME",
  "Neverwinter Campaign Setting": "NCS",
  "Player Essentials: Heroes of Shadow": "HoS",
  "Player Essentials: Heroes of the Fallen Lands": "HotFL",
  "Player Essentials: Heroes of the Forgotten Kingdoms": "HotFK",
  "Player's Handbook": "PHB",
  "Player's Handbook 2": "PHB2",
  "Player's Handbook 3": "PHB3",
  "Player's Handbook Races: Dragonborn": "PHBRDb",
  "Player's Handbook Races: Tiefling": "PHBRTi",
  "Primal Power": "PP",
  "Psionic Power": "PsP",
  "The Book of Vile Darkness": "BoVD",
  "The Plane Above": "TPA",
  "The Plane Below": "TPB",
  "The Shadowfell: Gloomwrought and Beyond": "SfGaB",
  "Tivaan's Companion Cards": "TCC",
};

/**
 * Classify books by type. Used for filtering in the UI.
 * Dragon/Dungeon magazines are detected by name pattern.
 */
export function classifyBook(name: string): BookDefinition['bookType'] {
  const lower = name.toLowerCase();
  if (lower.includes('dragon magazine') || lower.includes('dungeon magazine')) return 'magazine';
  if (lower.includes('campaign')) return 'setting';
  if (lower === 'core' || lower === 'rules compendium') return 'core';

  const coreTitles = [
    "Player's Handbook", "Player's Handbook 2", "Player's Handbook 3",
    "Dungeon Master's Guide", "Dungeon Master's Guide 2",
    "Monster Manual", "Monster Manual 2", "Monster Manual 3",
    "Rules Compendium",
  ];
  if (coreTitles.includes(name)) return 'core';

  return 'supplement';
}

/**
 * Shorten a Dragon/Dungeon magazine name.
 * "Dragon Magazine 382" -> "Dra382", "Dungeon Magazine 200" -> "Dun200"
 */
export function abbreviateSource(name: string): string {
  if (BOOK_ABBREVIATIONS[name]) return BOOK_ABBREVIATIONS[name];
  const dragonMatch = name.match(/^Dragon Magazine (\d+)$/);
  if (dragonMatch) return `Dra${dragonMatch[1]}`;
  const dungeonMatch = name.match(/^Dungeon Magazine (\d+)$/);
  if (dungeonMatch) return `Dun${dungeonMatch[1]}`;
  return name;
}
