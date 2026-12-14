/**
 * One row per item, its enhancement tiers in a picker (0.8.325, Discord).
 *
 * "Flaming Weapon +1", "+2", "+3" … and "Command Circlet (heroic tier)" / "(paragon tier)" are ONE item at several
 * enhancement levels, and the item browser gave each a row of its own — a level-10 browse listed Magic Weapon three
 * times. Rows that share a base name and kind fold into one row at the place of the first; the row's tier picker
 * names what each tier costs and at what level. Presentation only: the browser's list, paging, filters and pins
 * still work on the rows themselves.
 *
 * Pure, so it can be tested without the drawer.
 */

export interface TierableItem {
  id: string;
  name: string;
  level: number | null;
  category?: string | null;
  magicItemType?: string | null;
  itemSlot?: string | null;
}

export interface ItemTier {
  /** The name without its tier ("Flaming Weapon"). */
  base: string;
  /** Sort order within the item: the +N, or heroic 1 / paragon 2 / epic 3. */
  rank: number;
  /** "+2", "Paragon tier". */
  label: string;
}

const TIER_SUFFIX = /^(.*?)\s+(?:\+(\d+)|\((heroic|paragon|epic) tier\))$/i;
const TIER_ORDER: Record<string, number> = { heroic: 1, paragon: 2, epic: 3 };

/** The tier a row's name prints, or null for a row with none. */
export function tierOf(name: string): ItemTier | null {
  const m = TIER_SUFFIX.exec(String(name ?? '').trim());
  if (!m || !m[1]) return null;
  if (m[2]) return { base: m[1], rank: Number(m[2]), label: `+${m[2]}` };
  const word = m[3].toLowerCase();
  return { base: m[1], rank: TIER_ORDER[word] ?? 0, label: `${word[0].toUpperCase()}${word.slice(1)} tier` };
}

export interface TierRow<T extends TierableItem> {
  /** Stable key: the row's own id for a single row, the item's base and kind for a folded one. */
  key: string;
  /** Lowest tier first. */
  members: T[];
  /** The folded row's name ("Magic Weapon"); null for a single row. */
  base: string | null;
}

/**
 * Fold a list into rows. Rows with a tier and the same base name, category, item type and slot share a row, placed
 * where the first of them was; everything else (and every pinned row — a pin is on one exact tier) stays single.
 */
export function foldTiers<T extends TierableItem>(items: readonly T[], isPinned: (id: string) => boolean = () => false): TierRow<T>[] {
  const rows: TierRow<T>[] = [];
  const byKey = new Map<string, TierRow<T>>();
  for (const item of items) {
    const t = tierOf(item.name);
    if (!t || isPinned(item.id)) { rows.push({ key: item.id, members: [item], base: null }); continue; }
    const key = `tier:${t.base.toLowerCase()}|${item.category ?? ''}|${item.magicItemType ?? ''}|${item.itemSlot ?? ''}`;
    const found = byKey.get(key);
    if (found) { found.members.push(item); continue; }
    const row: TierRow<T> = { key, members: [item], base: t.base };
    byKey.set(key, row);
    rows.push(row);
  }
  for (const r of rows) {
    if (r.members.length > 1) r.members.sort((a, b) => (tierOf(a.name)?.rank ?? 0) - (tierOf(b.name)?.rank ?? 0));
    // A base that folded nothing is a single row after all: it keeps its own name.
    if (r.members.length === 1) r.base = null;
  }
  return rows;
}

/** The tier a folded row shows before the player picks one: the highest at or below the character's level, else
 *  the lowest listed. */
export function defaultTier<T extends TierableItem>(members: readonly T[], characterLevel: number): T {
  const fits = members.filter(m => (m.level ?? 0) <= characterLevel);
  return fits[fits.length - 1] ?? members[0];
}
