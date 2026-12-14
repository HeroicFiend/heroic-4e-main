/**
 * Example names and height/weight ranges, read from a race's own compendium entry (qfGa8GHw: "include sample
 * height and weight ranges (and able to randomly determine them) … a random name button"; "A random name
 * feature should use the example names given for your race (and sex, when they make a distinction)").
 *
 * Nothing is typed in here: the lists come from the race entry's fields — "Male Names", "Female Names", "Names",
 * "<Race> Names", surname / clan / tribal name lists, "Average Height" ("4' 3\"-4' 9\""), "Average Weight"
 * ("160-220 lb."). A race whose entry gives no names gets no name button. Pure: no Vue, no fetch.
 */

export type BioSex = 'male' | 'female' | '';
export type FamilyKind = 'surname' | 'clan' | 'tribe';

export interface RaceNameLists {
  male: string[];
  female: string[];
  /** Names the entry gives without a sex ("Names", "Bladeling Names"). */
  any: string[];
  /** A family part the entry lists separately (Bladeling Surnames, Hobgoblin Clan Names, Goblin Tribal Names). */
  family: string[];
  familyKind: FamilyKind | null;
}

export interface Range { min: number; max: number }

export interface RaceBiographyData {
  names: RaceNameLists;
  /** Inches. */
  height: Range | null;
  /** Pounds. */
  weight: Range | null;
  /** The entry's own wording, shown beside the inputs. */
  heightText: string | null;
  weightText: string | null;
}

/** One printed list ("Adrik, Baern, Berend, … Vondal.") as names. */
export function splitNameList(text: string | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of String(text ?? '').split(/[,;\n]/)) {
    const name = raw.replace(/^\s*(?:and|or)\s+/i, '').replace(/[.\s]+$/, '').trim();
    if (!name || name.length > 40 || /\d/.test(name) || /[:()]/.test(name)) continue;
    if (name.split(/\s+/).length > 4) continue; // a sentence, not a name
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** The name lists a race entry's fields give. */
export function parseRaceNames(fields: Record<string, unknown> | null | undefined): RaceNameLists {
  const lists: RaceNameLists = { male: [], female: [], any: [], family: [], familyKind: null };
  if (!fields) return lists;
  for (const [rawKey, value] of Object.entries(fields)) {
    const key = rawKey.trim();
    if (typeof value !== 'string' || !/names?$/i.test(key)) continue;
    const names = splitNameList(value);
    if (!names.length) continue;
    if (/^male names?$/i.test(key)) lists.male.push(...names);
    else if (/^female names?$/i.test(key)) lists.female.push(...names);
    else if (/(?:sur|family |last )names?$/i.test(key)) { lists.family.push(...names); lists.familyKind ??= 'surname'; }
    else if (/clan names?$/i.test(key)) { lists.family.push(...names); lists.familyKind ??= 'clan'; }
    else if (/trib(?:al|e) names?$/i.test(key)) { lists.family.push(...names); lists.familyKind ??= 'tribe'; }
    else lists.any.push(...names);
  }
  return lists;
}

export function raceGivesNames(lists: RaceNameLists): boolean {
  return lists.male.length + lists.female.length + lists.any.length > 0;
}

/** The entry gives separate male and female lists. */
export function namesBySex(lists: RaceNameLists): boolean {
  return lists.male.length > 0 && lists.female.length > 0;
}

/** The given names to draw from for this sex: that sex's list when the entry has one, else every name it gives. */
export function namePool(lists: RaceNameLists, sex: BioSex): string[] {
  if (sex === 'male' && lists.male.length) return lists.male;
  if (sex === 'female' && lists.female.length) return lists.female;
  return [...new Set([...lists.male, ...lists.female, ...lists.any])];
}

function pick<T>(list: readonly T[], rng: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

/** A random name from the race's own lists (with its family part when it lists one); null when it gives none. */
export function randomRaceName(lists: RaceNameLists, sex: BioSex, rng: () => number = Math.random): string | null {
  const pool = namePool(lists, sex);
  if (!pool.length) return null;
  const given = pick(pool, rng);
  if (!lists.family.length) return given;
  const family = pick(lists.family, rng);
  if (lists.familyKind === 'clan') return `${given} of the ${family} clan`;
  if (lists.familyKind === 'tribe') return `${given} of the ${family} tribe`;
  return `${given} ${family}`;
}

/** "4' 3\"", "6'", "0'6\"" → inches. */
export function parseFeetInches(text: string): number | null {
  const m = /(\d+)\s*['′’]\s*(?:(\d+(?:\.\d+)?)\s*(?:["″”]|'')?)?/.exec(text);
  if (!m) return null;
  const inches = Number(m[1]) * 12 + (m[2] ? Number(m[2]) : 0);
  return Number.isFinite(inches) ? inches : null;
}

/** "Average Height" → a range in inches ("4' 3\"-4' 9\"" → 51–57). */
export function parseHeightRange(text: string | null | undefined): Range | null {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const parts = s.split(/\s*(?:[-–—]|\bto\b)\s*/i).filter(Boolean);
  if (parts.length !== 2) return null;
  const a = parseFeetInches(parts[0]);
  const b = parseFeetInches(parts[1]);
  if (a == null || b == null || a <= 0 || b <= 0) return null;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/** "Average Weight" → a range in pounds ("160-220 lb." → 160–220). */
export function parseWeightRange(text: string | null | undefined): Range | null {
  const s = String(text ?? '').replace(/,(?=\d{3})/g, '');
  const m = /(\d+(?:\.\d+)?)\s*(?:lbs?\.?)?\s*(?:[-–—]|\bto\b)\s*(\d+(?:\.\d+)?)\s*(?:lbs?|pounds)\b/i.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!(a > 0) || !(b > 0)) return null;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

export function formatHeight(inches: number): string {
  const total = Math.round(inches);
  return `${Math.floor(total / 12)}'${total % 12}"`;
}

export function formatWeight(lb: number): string {
  return `${Math.round(lb)} lb.`;
}

/** A whole number inside the range, both ends included. */
export function randomInRange(range: Range, rng: () => number = Math.random): number {
  const lo = Math.ceil(range.min);
  const hi = Math.floor(range.max);
  if (hi <= lo) return lo;
  return lo + Math.min(hi - lo, Math.floor(rng() * (hi - lo + 1)));
}

/** Everything the Biography section reads from one race entry. */
export function raceBiographyData(fields: Record<string, unknown> | null | undefined): RaceBiographyData {
  const f = fields ?? {};
  const field = (name: string): string | null => {
    const key = Object.keys(f).find(k => k.trim().toLowerCase() === name.toLowerCase());
    const v = key ? f[key] : null;
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  const heightText = field('Average Height');
  const weightText = field('Average Weight');
  return {
    names: parseRaceNames(f),
    height: parseHeightRange(heightText),
    weight: parseWeightRange(weightText),
    heightText,
    weightText,
  };
}
