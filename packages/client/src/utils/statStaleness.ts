/**
 * Saved-stamp staleness.
 *
 * A character doc carries `cachedStats` — the derived numbers the sheet, the
 * VTT and the party panel read without running the engine. It is written at
 * save time, so a rule fix landed since then leaves it stale, and the sheet
 * and the delve disagree until the character is saved again.
 *
 * Measured across 916 community saves: 289 (31.6%) differ from a fresh
 * derivation on at least one field — speed on 175 (−1 on 173 of them, 174 of
 * which wear armour with a printed speed penalty the stamp predates), surges
 * on 87, the four defences on 53/41/36/33, surge value on 27, max HP on 21
 * and ability scores on 12.
 *
 * Only one dimension of that was ever surfaced (the feat-attack-bonus
 * "saved before September 1" note). This turns the comparison into a compact,
 * named list: which numbers change, from what to what.
 */

export interface StatDrift {
  /** Machine key, e.g. "defenses.ac". */
  key: string;
  /** What a player calls it. */
  label: string;
  saved: number;
  fresh: number;
}

/** The scalar fields a stamp and a fresh derivation can be compared on, in
 *  the order a player reads them. Anything not listed (resistances, granted
 *  powers, trained skills, attack riders) is a list, not a number, and is
 *  deliberately out: a diff of those is not compact and not actionable. */
const COMPARED: Array<{ key: string; label: string }> = [
  { key: 'maxHp', label: 'Max HP' },
  { key: 'surgesPerDay', label: 'Healing surges' },
  { key: 'surgeValue', label: 'Surge value' },
  { key: 'speed', label: 'Speed' },
  { key: 'initiative', label: 'Initiative' },
  { key: 'defenses.ac', label: 'AC' },
  { key: 'defenses.fortitude', label: 'Fortitude' },
  { key: 'defenses.reflex', label: 'Reflex' },
  { key: 'defenses.will', label: 'Will' },
  { key: 'abilities.Str', label: 'Strength' },
  { key: 'abilities.Con', label: 'Constitution' },
  { key: 'abilities.Dex', label: 'Dexterity' },
  { key: 'abilities.Int', label: 'Intelligence' },
  { key: 'abilities.Wis', label: 'Wisdom' },
  { key: 'abilities.Cha', label: 'Charisma' },
];

function numberAt(source: unknown, key: string): number | undefined {
  let node: unknown = source;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'number' && Number.isFinite(node) ? node : undefined;
}

/**
 * Which numbers a re-save would change. A field absent from either side is
 * skipped — an older stamp that never carried a field is not evidence that
 * the field changed, and saying so would cry wolf on every legacy save.
 */
export function stampDrift(saved: unknown, fresh: unknown): StatDrift[] {
  if (!saved || typeof saved !== 'object' || !fresh || typeof fresh !== 'object') return [];
  const out: StatDrift[] = [];
  for (const { key, label } of COMPARED) {
    const a = numberAt(saved, key);
    const b = numberAt(fresh, key);
    if (a === undefined || b === undefined || a === b) continue;
    out.push({ key, label, saved: a, fresh: b });
  }
  return out;
}

/** The compact list, as one sentence: "Speed 6 → 5, AC 17 → 18". */
export function describeDrift(drift: StatDrift[]): string {
  return drift.map(d => `${d.label} ${d.saved} → ${d.fresh}`).join(', ');
}
