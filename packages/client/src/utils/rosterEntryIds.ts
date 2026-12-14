/**
 * An encounter row's link to its compendium entry.
 *
 * "Print statblocks", the Encounter Tracker and the table all find a monster's stat block by the row's
 * `entryId`. The random generator made its rows without one until 0.8.358 (6yk0xdU9yDe8BFS15ohh:
 * "Random Encounter has no Statblocks"), so every drafted or saved random encounter is a list of names with
 * no blocks behind them. New rows carry the id; these helpers find it for the old ones — by the row's exact
 * name at its level, which is what the generator took from the entry in the first place.
 */

export interface RowNeedingEntry {
  name: string;
  level: number;
  source: 'compendium' | 'homebrew' | 'custom';
  role?: string;
  entryId?: string;
  monsterData?: string;
}

export interface EntryHit {
  id: string;
  name: string;
  category?: string;
  level?: number | null;
}

/** A row the compendium should be able to answer for: made from it, and holding no block of its own. */
export function needsEntryId(r: RowNeedingEntry): boolean {
  return r.source === 'compendium' && !r.entryId && !r.monsterData && !!r.name.trim();
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The entry a row names, out of a search's hits: the same name (case and spacing aside), a monster — or a
 * trap or hazard for a row the generator marked as one — and the row's level when more than one entry has
 * the name (the Monster Manual and the Monster Vault each print a "Goblin Cutter"; the levels tell them
 * apart when they differ, and when they do not either block is the monster the row means).
 */
export function pickEntryFor(r: RowNeedingEntry, hits: EntryHit[]): EntryHit | null {
  const wantTrap = /trap|hazard/i.test(r.role ?? '');
  const named = hits.filter(h => norm(h.name) === norm(r.name));
  const ofKind = named.filter(h => (wantTrap ? h.category === 'trap' : h.category === 'monster'));
  const pool = ofKind.length ? ofKind : named.filter(h => h.category === 'monster' || h.category === 'trap');
  return pool.find(h => h.level === r.level) ?? pool[0] ?? null;
}

/**
 * Fill in the `entryId` of every row that needs one. `search(name, level)` is the compendium's search; a
 * failed search leaves its row as it was (it prints in the "not printable" list, as before). Returns how
 * many rows were healed. Rows with the same name and level share one search.
 */
export async function healRosterEntryIds<T extends RowNeedingEntry>(
  rows: T[],
  search: (name: string, level: number) => Promise<EntryHit[]>,
): Promise<number> {
  const asked = new Map<string, Promise<EntryHit[]>>();
  let healed = 0;
  await Promise.all(rows.filter(needsEntryId).map(async (r) => {
    const key = `${norm(r.name)}|${r.level}`;
    if (!asked.has(key)) asked.set(key, search(r.name, r.level).catch(() => []));
    const hit = pickEntryFor(r, await asked.get(key)!);
    if (hit) { r.entryId = hit.id; healed += 1; }
  }));
  return healed;
}
