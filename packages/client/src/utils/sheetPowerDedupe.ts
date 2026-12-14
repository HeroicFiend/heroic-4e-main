/**
 * One card per power. A sheet can hold the same power twice: once as a PICK (an imported .dnd4e file
 * slotted paragon-path powers as if they had been chosen — imports before 0.8.278 did — and still slots a
 * class-feature power and another race's power, Assassin's Shroud and a Revenant's Drow Cloud of Darkness,
 * because whether the builder grants those depends on the class entry or the feat behind them) and once as
 * a GRANT (the builder's replay grants it again). Tracker B4rmS8ppOOlYPmbL0QlL: eleven such cards
 * across two imported characters.
 *
 * The pick keeps its card (its slot, its usage group); the grant that names the same power is dropped.
 * Picks carry the entry id and the internal id; grants are keyed by internal id.
 */
export function grantedNotAlsoSelected<T extends { id: string }>(
  granted: readonly T[],
  selected: Iterable<{ id: string; internalId?: string | null }>,
): T[] {
  const picked = new Set<string>();
  for (const p of selected) {
    picked.add(p.id);
    if (p.internalId) picked.add(p.internalId);
  }
  return granted.filter(g => !picked.has(g.id));
}
