/**
 * 0.8.351 (lane O-ROUTE-UX; O-GEN's board finding): the Gauntlet board said "Best run counts" while it listed every
 * attempt of a hero as its own row (O-GEN's two retreats of one hero read #1 and #2, one above the other). The board now
 * keeps each hero's (or party's) best run per board — tier, Parties/Solo, Official/Homebrew — with how many attempts it
 * took, and an "All attempts" toggle lists every run as before.
 *
 * Who a "hero" is: the characters the run was played with. The server stamps `heroKey` at submit from the clones'
 * `sourceCharId` (the saved characters they were copied from — the same hero across runs, whoever hosted); an entry from
 * before 0.8.351 (or a clone without the field) is keyed by its host and its roster's names and classes — one player's
 * same hero again, the closest the old rows allow.
 *
 * Pure: the server's board route and the page's own fallback (a direct read when the route is not there) group the same
 * way.
 */
import { boardOf, type GauntletBoardEntry } from './runTypes.js';

type KeyFields = Pick<GauntletBoardEntry, 'hostUid' | 'members'> & { heroKey?: string | null };

/** The key the server stamps: the source characters when every clone names one, else the host and the roster. */
export function heroKeyFor(o: { hostUid: string; members: ReadonlyArray<{ name: string; className: string | null }>; sourceCharIds?: ReadonlyArray<string | null | undefined> | null }): string {
  const ids = o.sourceCharIds ?? [];
  if (ids.length && ids.length === o.members.length && ids.every(id => !!id)) {
    return `c:${[...ids as string[]].sort().join('+')}`;
  }
  return rosterKey(o.hostUid, o.members);
}

function rosterKey(hostUid: string, members: ReadonlyArray<{ name: string; className: string | null }>): string {
  return `r:${hostUid}|${members.map(m => `${m.name.trim().toLowerCase()}/${(m.className ?? '').toLowerCase()}`).sort().join('+')}`;
}

/** An entry's hero: its stamped key, else its host and roster. */
export function heroKeyOf(e: KeyFields): string {
  return e.heroKey || rosterKey(e.hostUid, e.members ?? []);
}

/** Milliseconds of a Firestore timestamp as it reaches either side (a Timestamp, its JSON, a number), or null. */
export function entryMillis(t: unknown): number | null {
  if (t == null) return null;
  if (typeof t === 'number') return t;
  const o = t as { toMillis?: () => number; seconds?: number; _seconds?: number; nanoseconds?: number; _nanoseconds?: number };
  if (typeof o.toMillis === 'function') return o.toMillis();
  const s = o.seconds ?? o._seconds;
  return typeof s === 'number' ? s * 1000 + Math.floor((o.nanoseconds ?? o._nanoseconds ?? 0) / 1e6) : null;
}

export type BestRun<T> = T & { attempts: number };

/**
 * Each hero's best run on each board (tier × Parties/Solo × Official/Homebrew): the highest `rankScore`, the earlier run
 * on a tie (the first to post it keeps it; then the lower attempt number). `attempts` = that hero's runs on that board.
 * Sorted best first.
 */
export function bestRunPerHero<T extends KeyFields & Pick<GauntletBoardEntry, 'tier' | 'solo' | 'rankScore' | 'attemptNumber'> & { legality?: GauntletBoardEntry['legality']; createdAt?: unknown }>(entries: readonly T[]): Array<BestRun<T>> {
  const groups = new Map<string, { best: T; n: number }>();
  for (const e of entries) {
    const k = `${e.tier}|${e.solo ? 'solo' : 'party'}|${boardOf(e)}|${heroKeyOf(e)}`;
    const g = groups.get(k);
    if (!g) { groups.set(k, { best: e, n: 1 }); continue; }
    g.n += 1;
    if (better(e, g.best)) g.best = e;
  }
  return [...groups.values()].map(g => ({ ...g.best, attempts: g.n })).sort((a, b) => b.rankScore - a.rankScore || tieOrder(a, b));
}

function tieOrder(a: { createdAt?: unknown; attemptNumber: number }, b: { createdAt?: unknown; attemptNumber: number }): number {
  const ta = entryMillis(a.createdAt), tb = entryMillis(b.createdAt);
  if (ta != null && tb != null && ta !== tb) return ta - tb;
  return a.attemptNumber - b.attemptNumber;
}

function better(a: { rankScore: number; createdAt?: unknown; attemptNumber: number }, b: { rankScore: number; createdAt?: unknown; attemptNumber: number }): boolean {
  if (a.rankScore !== b.rankScore) return a.rankScore > b.rankScore;
  return tieOrder(a, b) < 0;
}
