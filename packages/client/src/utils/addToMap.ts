/**
 * Update 2 (W1-ADD): the "Add to the map" dialog's small rules — how a monster reads on one line, which results the
 * level and kind filters keep, and how many of one monster a single press may add. Pure; tested in
 * tests/unit/u2-add-to-map.test.ts.
 */
export type MonsterRoleFilter = 'any' | 'minion' | 'standard' | 'elite' | 'solo';

interface MonsterFacts {
  name: string;
  level: number;
  role?: string | null;
  groupRole?: string | null;
  size?: string | null;
  hp?: number | null;
}

const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s);

/** "Level 3 Elite Brute · Large · 92 HP" — a minion says "1 HP" like its stat block, a standard monster drops the word. */
export function monsterLine(m: MonsterFacts): string {
  const group = (m.groupRole ?? '').toLowerCase();
  const kind = [group && group !== 'standard' ? cap(group) : '', m.role ? cap(String(m.role)) : ''].filter(Boolean).join(' ');
  const size = (m.size ?? '').toLowerCase();
  return [
    `Level ${m.level}${kind ? ` ${kind}` : ''}`,
    size && size !== 'medium' ? cap(size) : '',
    typeof m.hp === 'number' && m.hp > 0 ? `${m.hp} HP` : '',
  ].filter(Boolean).join(' · ');
}

/** The rows the filters keep, lowest level first, then by name. A blank bound is no bound. */
export function filterMonsters<T extends MonsterFacts>(
  list: ReadonlyArray<T>,
  f: { levelMin?: number | null; levelMax?: number | null; role?: MonsterRoleFilter },
): T[] {
  const min = typeof f.levelMin === 'number' && Number.isFinite(f.levelMin) ? f.levelMin : null;
  const max = typeof f.levelMax === 'number' && Number.isFinite(f.levelMax) ? f.levelMax : null;
  const role = f.role ?? 'any';
  return list
    .filter(m => (min == null || m.level >= min) && (max == null || m.level <= max)
      && (role === 'any' || (m.groupRole ?? 'standard').toLowerCase() === role))
    .slice()
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

/** One press adds between 1 and 20 of a monster. */
export const MAX_PER_ADD = 20;
export function clampCount(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.floor(n) : 1;
  return Math.max(1, Math.min(MAX_PER_ADD, v));
}
