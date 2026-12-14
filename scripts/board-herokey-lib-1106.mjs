// 0.8.353 (lane O-FLOW-UX2, item 7): the pure half of the Gauntlet board heroKey reconcile (board-herokey-reconcile-1106.mjs).
// No Firestore here — the script reads, this decides. Unit-tested in tests/unit/o-flow-ux2-1106-board.test.ts.
//
// An entry from before 0.8.351 has no `heroKey`; the board keys it by host + roster names and classes, so a renamed
// hero, or the same hero hosted by another player, reads as a different "hero". The stamp the server writes since
// 0.8.351 is `heroKeyFor({ hostUid, members, sourceCharIds })` (shared/proving/boardBest1105.ts): `c:` + the sorted
// saved-character ids the run's clones were copied from. For an old row:
//   1. its clones, when they still exist (`sourceCharId` on each) — exact;
//   2. else each roster member's saved character found by name (+ class) among the run's members' own characters, when
//      exactly ONE matches — "where the names map uniquely";
//   3. else left alone (ambiguous: two saved characters of that name; unmatched: none — renamed or deleted).

/** The `c:` key the server stamps (boardBest1105.ts `heroKeyFor`, the source-character branch). */
export function sourceKey(ids) {
  return `c:${[...ids].sort().join('+')}`;
}

const norm = (s) => String(s ?? '').trim().toLowerCase();

/**
 * Decide one entry. `entry`: { members: [{ name, className }], heroKey? }. `clones`: the run's clone docs that still
 * exist ([{ name, className, sourceCharId }]) or null. `saved`: the saved (non-clone) characters of the run's member uids
 * ([{ id, name, className }]).
 * Returns { kind: 'stamped' | 'clones' | 'names' | 'ambiguous' | 'unmatched' | 'empty', heroKey? }.
 */
export function decideHeroKey(entry, clones, saved) {
  if (entry.heroKey) return { kind: 'stamped' };
  const members = Array.isArray(entry.members) ? entry.members : [];
  if (!members.length) return { kind: 'empty' };
  if (Array.isArray(clones) && clones.length === members.length && clones.every(c => typeof c.sourceCharId === 'string' && c.sourceCharId)) {
    return { kind: 'clones', heroKey: sourceKey(clones.map(c => c.sourceCharId)) };
  }
  const ids = [];
  let ambiguous = false;
  for (const m of members) {
    const byName = saved.filter(c => norm(c.name) === norm(m.name));
    const exact = byName.filter(c => norm(c.className) === norm(m.className));
    const pick = exact.length ? exact : byName;
    if (pick.length === 1 && !ids.includes(pick[0].id)) { ids.push(pick[0].id); continue; }
    if (pick.length > 1) ambiguous = true;
    else return { kind: 'unmatched' };
  }
  if (ambiguous || ids.length !== members.length) return { kind: 'ambiguous' };
  return { kind: 'names', heroKey: sourceKey(ids) };
}

/** The roster key the board uses for an unstamped row (boardBest1105.ts `rosterKey`). */
export function rosterKey(hostUid, members) {
  return `r:${hostUid}|${members.map(m => `${norm(m.name)}/${norm(m.className)}`).sort().join('+')}`;
}

/** How many best-per-hero rows a board shows, before and after (the same grouping as bestRunPerHero). */
export function boardRows(entries, keyOf) {
  const g = new Set();
  for (const e of entries) g.add(`${e.weekId}|${e.tier}|${e.solo ? 'solo' : 'party'}|${e.legality ?? 'official'}|${keyOf(e)}`);
  return g.size;
}
