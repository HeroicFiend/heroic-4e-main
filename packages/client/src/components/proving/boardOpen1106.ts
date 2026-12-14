/**
 * 0.8.353 (lane O-GEN2 — OWED-0.8.351-after, O-GEN's handed-on observation: "the page opens on the Parties board, so a
 * solo run is found only after pressing Solo"). Where the Gauntlet board opens.
 *
 * O-ROUTE-UX (0.8.351) opened it on Solo when the TIER had only solo runs that week. The ask is the viewer's: a viewer
 * whose own runs this week are all solo should land on their own board, whatever the rest of the tier holds. So:
 *   - a signed-in viewer with runs this week: the tier of their best run (unless they picked a tier), and Solo when every
 *     run of theirs on that tier is solo (Parties when any is a party run);
 *   - anyone else: O-ROUTE-UX's rule — Solo when the tier has solo runs and no party run.
 * Pure (no store, no fetch): the page passes the entries and the viewer's uid.
 */
export interface BoardOpenEntry { tier: string; solo: boolean; hostUid: string; rankScore: number }

export function boardOpenOn<E extends BoardOpenEntry>(
  entries: readonly E[], opts: { tier: string; viewerUid?: string | null; tierPicked?: boolean; onBoard?: (e: E) => boolean },
): { tier: string; solo: boolean; why: 'yours' | 'tier' } {
  const onBoard = opts.onBoard ?? (() => true);
  const mine = opts.viewerUid ? entries.filter(e => e.hostUid === opts.viewerUid && onBoard(e)) : [];
  if (mine.length) {
    const best = [...mine].sort((a, b) => b.rankScore - a.rankScore)[0];
    const tier = opts.tierPicked ? opts.tier : best.tier;
    const here = mine.filter(e => e.tier === tier);
    if (here.length) return { tier, solo: here.every(e => e.solo), why: 'yours' };
  }
  const here = entries.filter(e => e.tier === opts.tier && onBoard(e));
  return { tier: opts.tier, solo: !here.some(e => !e.solo) && here.some(e => e.solo), why: 'tier' };
}
