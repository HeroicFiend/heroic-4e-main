/**
 * Which bucket a feat row belongs in on the Feats step — racial, class,
 * multiclass or general.
 *
 * The racial test used to run against a hand-typed list of race names, and
 * that list was always behind the compendium: a user's Hobgoblin found
 * "Hobgoblin Weapon Training" and "Hobgoblin Phalanx Soldier" filed under
 * General, because 'hobgoblin' was never typed into it. The list the builder
 * ALREADY loads for the Race step is the compendium's own answer to "what is
 * a race", so the caller passes that in and this only falls back to the small
 * hard list when the races have not arrived yet (first paint, offline).
 *
 * Pure and data-in/data-out so it can be tested without a store.
 */

export interface FeatCategoryInput {
  printPrereqs?: string | null;
  multiclassTarget?: string | null;
}

export type FeatCategory = 'racial' | 'class' | 'multiclass' | 'general';

/** Last-resort race names — only consulted when the compendium list is empty. */
export const FALLBACK_RACE_NAMES: readonly string[] = [
  'dragonborn', 'dwarf', 'eladrin', 'elf', 'halfling', 'half-elf', 'half-orc',
  'human', 'tiefling', 'genasi', 'goliath', 'deva', 'gnome', 'changeling', 'warforged',
  'shifter', 'kalashtar', 'minotaur', 'githzerai', 'shardmind', 'wilden', 'revenant',
  'drow', 'mul', 'thri-kreen', 'shadar-kai', 'pixie', 'satyr', 'hamadryad', 'bugbear',
  'kobold', 'hobgoblin', 'goblin', 'orc', 'githyanki', 'duergar', 'gnoll', 'bladeling',
  'vryloka', 'shade', 'kenku', 'bullywug', 'svirfneblin',
];

export const CLASS_NAMES: readonly string[] = [
  'fighter', 'wizard', 'cleric', 'rogue', 'ranger', 'paladin', 'warlock',
  'warlord', 'barbarian', 'bard', 'druid', 'sorcerer', 'avenger', 'invoker', 'shaman',
  'warden', 'ardent', 'battlemind', 'monk', 'psion', 'runepriest', 'seeker', 'artificer',
  'assassin', 'swordmage', 'vampire', 'blackguard', 'cavalier', 'hexblade', 'knight',
  'sentinel', 'scout', 'hunter', 'mage', 'warpriest', 'slayer', 'berserker', 'skald',
  'binder', 'executioner', 'bladesinger',
];

/**
 * Normalise a race NAME (as the compendium prints it) into the tokens a
 * prerequisite could say. "Longtooth Shifter" is both itself and a shifter;
 * "Half-Elf" is only itself (never "elf" — PHB is explicit about that).
 */
export function raceTokens(name: string): string[] {
  const lower = name.trim().toLowerCase();
  if (!lower) return [];
  const out = [lower];
  // Subrace suffix: the LAST word of a two-word race is the parent race name
  // a prereq may use ("Prerequisite: Shifter" takes both shifter subraces).
  const words = lower.split(/\s+/);
  if (words.length > 1 && !lower.startsWith('half-')) out.push(words[words.length - 1]);
  return out;
}

/** Build the lookup set the categoriser reads. Empty input → the fallback. */
export function buildRaceNameSet(compendiumRaceNames: readonly string[]): Set<string> {
  const names = compendiumRaceNames.length > 0 ? compendiumRaceNames : FALLBACK_RACE_NAMES;
  const set = new Set<string>();
  for (const n of names) for (const t of raceTokens(n)) set.add(t);
  // The fallback words are cheap and never wrong — keep them alongside the
  // compendium list so a source filter that hid a race's own entry does not
  // also move that race's feats into General.
  for (const n of FALLBACK_RACE_NAMES) set.add(n);
  return set;
}

/** Word-boundary test that tolerates the hyphens race names carry. */
const MENTION_CACHE = new Map<string, RegExp>();
function mentions(haystack: string, needle: string): boolean {
  if (!needle) return false;
  let re = MENTION_CACHE.get(needle);
  if (!re) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i');
    MENTION_CACHE.set(needle, re);
  }
  return re.test(haystack);
}

/** The race set sorted longest-first, once per set. The categoriser runs on
 *  every row of a 200-row page and re-sorted a 50-name array each time. */
const ORDERED_RACES = new WeakMap<ReadonlySet<string>, string[]>();
function orderedRaces(raceNames: ReadonlySet<string>): string[] {
  let ordered = ORDERED_RACES.get(raceNames);
  if (!ordered) {
    // Longest first so "half-elf" is not read as "elf" when both are in.
    ordered = [...raceNames].sort((a, b) => b.length - a.length);
    ORDERED_RACES.set(raceNames, ordered);
  }
  return ordered;
}

/** Origin-worded racial prerequisites — "any race with the Fey origin",
 *  "Shadow origin" — are racial too, even though they name no race. */
const ORIGIN_PREREQ = /\b(?:natural|fey|shadow|immortal|elemental|aberrant)\s+origin\b/i;
/** "any race with …", "any <race> …" — the phrase itself files it as racial. */
const ANY_RACE_PREREQ = /\bany race\b/i;

export function categorizeFeat(
  feat: FeatCategoryInput,
  raceNames: ReadonlySet<string>,
  classNames: readonly string[] = CLASS_NAMES,
): FeatCategory {
  if (feat.multiclassTarget) return 'multiclass';
  const prereqs = (feat.printPrereqs || '').toLowerCase();
  if (!prereqs) return 'general';
  // Racial feats: a prereq that names a race, or one worded as an origin
  // ("any race with the Fey origin") rather than a race.
  if (ORIGIN_PREREQ.test(prereqs) || ANY_RACE_PREREQ.test(prereqs)) return 'racial';
  for (const race of orderedRaces(raceNames)) {
    if (mentions(prereqs, race)) return 'racial';
  }
  const classIndicators = ['class', 'power source', 'role', 'class feature', 'channel divinity'];
  if (classIndicators.some(ci => prereqs.includes(ci))) return 'class';
  // A bare class name IS a class prereq ("Assassin", "Fighter, ranger, or
  // warlord") — those all filed under General, so the Class chip showed
  // nothing for classes whose feats never say the word "class"
  // ("no class feats for assassin").
  if (classNames.some(cn => mentions(prereqs, cn))) return 'class';
  return 'general';
}
