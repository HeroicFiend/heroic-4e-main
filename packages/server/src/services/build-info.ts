/**
 * Build info service — parsed class/race data for the builder.
 *
 * Extracts structured data from the XML-derived fields:
 * - HP formula, surge count
 * - Defense bonuses
 * - Auto-trained skills + number of skill choices
 * - Class skill list
 * - Speed, size from race
 */

import { getPool } from '../db.js';

// Essentials classes use encounter/daily/utility powers normally, but their at-will
// attack options are auto-granted class features — not user-selectable power slots.
const ESSENTIALS_CLASSES = new Set([
  'Knight','Slayer','Sentinel','Scout','Mage','Warpriest','Hexblade','Cavalier',
  'Berserker','Binder','Blackguard','Vampire','Executioner','Bladesinger','Skald',
  'Protector','Elementalist','Hunter',"Sha'ir",'Witch','Thief',
]);

// Psionic Augmentation classes replace encounter attack powers with an augment system:
// at-will powers can be augmented by spending power points (Augment 1 = 1 PP, Augment 2 = 2 PP).
// They get no encounter attack power slots — only at-will, daily, and utility.
const PSIONIC_AUGMENT_CLASSES = new Set([
  'Ardent', 'Battlemind', 'Monk', 'Psion',
]);

const GENERIC_ROLE_CLASSES = new Set([
  'Any Class','Controller','Defender','Leader','Striker',
]);

export type SupportLevel = 'full' | 'essentials' | 'psionic' | 'partial' | 'hybrid' | 'unsupported';

export function getClassSupportLevel(className: string): SupportLevel {
  if (GENERIC_ROLE_CLASSES.has(className)) return 'unsupported';
  if (ESSENTIALS_CLASSES.has(className)) return 'essentials';
  if (PSIONIC_AUGMENT_CLASSES.has(className)) return 'psionic';
  // Hybrid classes use standard slot counts, but with per-class at-will distribution rules
  if (className.startsWith('Hybrid ')) return 'hybrid';
  return 'full';
}

export interface ClassBuildInfo {
  hpBase: number;
  hpPerLevel: number;
  surgeBase: number;
  defBonuses: Record<string, number>;
  autoSkills: string[];
  skillChoices: number;
  classSkills: string[];
  armorProf: string[];
  weaponProf: string[];
  implements: string[];
  buildOptions: string[];
  powerName: string;       // e.g. "Spells", "Prayers", "Powers"
  ritualCaster: boolean;   // true if class grants Ritual Casting as a class feature
  supportLevel: SupportLevel;
  supportNote: string;
}

export interface RaceBuildInfo {
  speed: number;
  /** The Speed field's extras beyond the number — "(swamp walk)",
   *  "fly 6 squares (altitude limit 1)" — book-accurate movement notes
   *  that exist ONLY as prose (no rules element), so the sheet must carry
   *  them as text or they vanish (Bullywug/Pixie). */
  speedNote?: string;
  size: string;
  vision: string;
  languages: string;
  skillBonuses: Array<{ skill: string; bonus: number }>;
  bonusSkillChoices: number;
  defBonuses: Record<string, number>;
  resistances: Array<{ type: string; formula: string }>;
  hasDilettante: boolean;
}

// The static slot tables (FEAT_LEVELS / POWER_SLOTS / POWER_REPLACEMENT_LEVELS
// / getFeatsAtLevel / getPowerSlots) were deleted 2026-07-23 with the V2
// builder and its /api/builder/slots endpoint — the only consumers. The
// canonical schedules live in @heroic4e/shared rules/constants.ts; V3 derives
// slots from Level-entry selection data, which is also correct for daily-less
// Essentials martial classes (Slayer/Knight/Thief have no Daily attack slots
// — the static table wrongly granted them Daily [1,5,9]).

export async function getClassBuildInfo(classId: string): Promise<ClassBuildInfo | null> {
  const { rows } = await getPool().query(
    `SELECT name, fields FROM entries WHERE id = $1`, [classId],
  );
  if (!rows[0]) return null;
  const className = rows[0].name;
  const f = rows[0].fields;

  // HP: "12+ Constitution Score" -> 12
  const hpBase = parseInt(f['Hit Points at 1st Level']?.match(/(\d+)/)?.[1] || '0', 10);
  const hpPerLevel = parseInt(f['Hit Points per Level Gained'] || '0', 10);

  // Surges: "7+ Constitution Modifier" -> 7
  const surgeBase = parseInt(f['Healing Surges']?.match(/(\d+)/)?.[1] || '0', 10);

  // Defenses: "+1 Fortitude, +1 Will" or "+2 Fortitude"
  const defBonuses: Record<string, number> = {};
  const defText = f['Bonus to Defense'] || '';
  for (const m of defText.matchAll(/\+(\d)\s+(Fortitude|Reflex|Will)/gi)) {
    defBonuses[m[2]] = parseInt(m[1], 10);
  }

  // Trained: "Religion. From ... choose 3 more ..." or "From ... choose 4 ..."
  const trainedText = f['Trained Skills'] || '';
  const autoMatch = trainedText.match(/^([A-Za-z ,]+)\.\s*From/);
  const autoSkills = autoMatch
    ? autoMatch[1].split(/,\s*and\s*|\s*,\s*/).map((s: string) => s.trim()).filter(Boolean)
    : [];

  const wordNums: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8
  };
  const choiceMatch = trainedText.match(/choose (\w+)/i);
  let skillChoices = 0;
  if (choiceMatch) {
    skillChoices = parseInt(choiceMatch[1], 10);
    if (isNaN(skillChoices)) skillChoices = wordNums[choiceMatch[1].toLowerCase()] || 0;
  }

  // Class skills: "Arcana (Int), Diplomacy (Cha), ..."
  const classSkillText = f['Class Skills'] || '';
  const classSkills = [...classSkillText.matchAll(/([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*\(/g)]
    .map(m => m[1]);

  // Proficiencies
  const armorProf = (f['Armor Proficiencies'] || '').split(/,\s*/).filter(Boolean);
  const weaponProf = (f['Weapon Proficiencies'] || '').split(/,\s*/).filter(Boolean);
  const implements_ = (f['Implements'] || '').split(/,\s*/).map((s: string) => s.trim()).filter(Boolean);

  // Build options: "Archer Ranger, Two-Blade Ranger, ..."
  const buildOptions = (f['Build Options'] || '').split(/,\s*/).map((s: string) => s.trim()).filter(Boolean);

  // Power name: what the class calls its powers ("Spells", "Prayers", "Powers", etc.)
  // Some XML entries have wrong values (e.g. Assassin imported as "Hexes") — override known bad ones.
  const POWER_NAME_OVERRIDES: Record<string, string> = {
    'Assassin': 'Powers',
  };
  const rawPowerName = (f['Power Name'] || 'Powers').trim();
  const powerName = POWER_NAME_OVERRIDES[className] ?? rawPowerName;

  // Ritual Caster: check if "Ritual Casting" appears in the class features list
  const classFeaturesText = f['Class Features'] || '';
  const ritualCaster = /Ritual Casting/i.test(classFeaturesText);

  const supportLevel = getClassSupportLevel(className);
  const supportNotes: Record<SupportLevel, string> = {
    full: '',
    essentials: 'Essentials class: at-will attack options are granted by class features — select encounter, daily, and utility powers normally.',
    psionic: 'Psionic Augmentation: at-will powers can be augmented by spending power points (Augment 1 = 1 PP, Augment 2 = 2 PP). There are no encounter attack power slots — augments fill that role. Select daily attack and utility powers normally.',
    partial: 'This class uses a non-standard power structure. Power slots and some features may not be fully accurate.',
    hybrid: 'Hybrid build: standard slot counts enforced. At-wills must come from different classes (per-class distribution enforced).',
    unsupported: 'Generic role — not a real class selection.',
  };

  return {
    hpBase, hpPerLevel, surgeBase, defBonuses,
    autoSkills, skillChoices, classSkills,
    armorProf, weaponProf, implements: implements_,
    buildOptions, powerName, ritualCaster,
    supportLevel, supportNote: supportNotes[supportLevel],
  };
}

// Racial trait internal IDs that grant defense bonuses.
// NOTE: Genasi soul traits (Firesoul/Earthsoul/Stormsoul/Voidsoul) are intentionally
// excluded — their bonuses depend on the manifestation the player picks, so this fixed
// table cannot hold them; the client's character builder settles them from that choice.
const RACIAL_DEF_BONUS_TRAITS: Record<string, Record<string, number>> = {
  'ID_FMP_RACIAL_TRAIT_646':  { Fortitude: 1, Reflex: 1, Will: 1 }, // Human Defense Bonuses
  'ID_FMP_RACIAL_TRAIT_350':  { Will: 1 },                           // Eladrin Will
  'ID_FMP_RACIAL_TRAIT_424':  { Will: 1 },                           // Githyanki Willpower
  'ID_FMP_RACIAL_TRAIT_710':  { Will: 1 },                           // Mental Defense (Githzerai)
  'ID_FMP_RACIAL_TRAIT_714':  { Reflex: 1 },                         // Goblin Reflexes
  'ID_FMP_RACIAL_TRAIT_800':  { Will: 1 },                           // Warforged Mind
  'ID_LAD_RACIAL_TRAIT_800':  { Will: 1 },                           // Structured Mind (Kalashtar)
  'ID_FMP_RACIAL_TRAIT_1143': { Will: 1 },                           // Mountain's Tenacity (Goliath)
};

const BONUS_SKILL_TRAIT = 'ID_FMP_RACIAL_TRAIT_34';
const DILETTANTE_TRAIT  = 'ID_FMP_RACIAL_TRAIT_643'; // Half-Elf Dilettante

// Racial traits that grant damage resistances.
// NOTE: Genasi soul resistances (Firesoul/Stormsoul/Windsoul/Voidsoul/Causticsoul) are
// intentionally excluded — they depend on the manifestation the player picks, so this fixed
// table cannot hold them; the client's character builder settles them from that choice.
const RACIAL_RESISTANCE_TRAITS: Record<string, Array<{ type: string; formula: string }>> = {
  'ID_FMP_RACIAL_TRAIT_39':   [{ type: 'Fire',     formula: '5 + ½ level' }], // Tiefling Fire Resistance
  'ID_FMP_RACIAL_TRAIT_1065': [{ type: 'Acid',     formula: '5 + ½ level' }], // Acid Resistance (Manual of the Planes)
  'ID_FMP_RACIAL_TRAIT_1138': [{ type: 'Necrotic', formula: '5 + ½ level' }, { type: 'Radiant', formula: '5 + ½ level' }], // Deva Astral Resistance
  'ID_FMP_RACIAL_TRAIT_2327': [{ type: 'Psychic',  formula: '5 / 10 / 15' }], // Shardmind Crystalline Mind
};

export async function getRaceBuildInfo(raceId: string): Promise<RaceBuildInfo | null> {
  // Accept either the row uuid or an internal id (ID_FMP_RACE_2) — the
  // builder store only carries internal ids.
  const col = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raceId) ? 'id' : 'internal_id';
  const entryResult = await getPool().query(`SELECT id, fields FROM entries WHERE ${col} = $1 AND category = 'race'`, [raceId]);
  if (!entryResult.rows[0]) return null;
  const traitResult = await getPool().query(
    `SELECT e.internal_id FROM entries e
     JOIN entry_relationships r ON r.from_entry_id = e.id
     WHERE r.to_entry_id = $1 AND r.relationship = 'racial_trait_of'`,
    [entryResult.rows[0].id],
  );
  const f = entryResult.rows[0].fields;
  const traitIds: string[] = traitResult.rows.map(r => r.internal_id).filter(Boolean);

  const speedRaw = (f['Speed'] || '').trim();
  const speedMatch = speedRaw.match(/(\d+)/);
  const speed = speedMatch ? parseInt(speedMatch[1], 10) : 6;
  // Everything after the leading "N squares" up to the first sentence end.
  const speedNote = speedRaw
    .replace(/^\d+\s*(?:squares?)?\s*/i, '')
    .split(/\.\s/)[0]
    .replace(/^[,;\s]+|[.\s]+$/g, '') || undefined;
  const size = f['Size']?.trim() || 'Medium';
  const vision = f['Vision']?.trim() || '';
  const languages = f['Languages']?.trim() || '';

  // Flat skill bonuses: "+2 Intimidate, +2 Stealth"
  const skillBonuses: Array<{ skill: string; bonus: number }> = [];
  const bonusText = f['Skill Bonuses'] || '';
  for (const m of bonusText.matchAll(/\+(\d)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)/g)) {
    skillBonuses.push({ skill: m[2], bonus: parseInt(m[1], 10) });
  }

  // Bonus trained skill choice (e.g. Human, Tiefling, Dragonborn)
  const bonusSkillChoices = traitIds.includes(BONUS_SKILL_TRAIT) ? 1 : 0;
  const hasDilettante = traitIds.includes(DILETTANTE_TRAIT);

  // Defense bonuses from racial traits
  const defBonuses: Record<string, number> = {};
  for (const id of traitIds) {
    const bonuses = RACIAL_DEF_BONUS_TRAITS[id];
    if (bonuses) {
      for (const [def, val] of Object.entries(bonuses)) {
        defBonuses[def] = (defBonuses[def] || 0) + val;
      }
    }
  }

  // Damage resistances from racial traits
  const resistances: Array<{ type: string; formula: string }> = [];
  for (const id of traitIds) {
    const resists = RACIAL_RESISTANCE_TRAITS[id];
    if (resists) resistances.push(...resists);
  }

  return { speed, speedNote, size, vision, languages, skillBonuses, bonusSkillChoices, defBonuses, resistances, hasDilettante };
}
