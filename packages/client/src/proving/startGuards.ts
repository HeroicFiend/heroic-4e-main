/**
 * 0.8.365 — a practice delve that never starts, or starts with no hero.
 *
 * On the live site a practice run made in one quick go (pick a character, "Start solo", "Start the Delve" the moment
 * it lit) sat at "Starting…" for 150 s with the hero strip reading "tester 0/0": the table had not read the hero yet,
 * and the Start's preparation waited on a read that never came back, with no error, no toast and no record. Two
 * guards, both pure so the unit test drives them:
 *
 *  - `runSeatProblem`: the lobby reads the run back before it hands it to the table, and a run whose member row does
 *    not list every hero's copy, or whose copy has no build or no stamp, is refused there (useProvingRun.ts).
 *  - `boundedStep`: every read the Start's preparation waits on has a time limit, so a read that hangs ends in
 *    "Could not prepare the party: … Please retry." with the button back, instead of "Starting…" forever
 *    (useDelveRun.ts start). Nothing is written before the preparation ends, so a timed-out step leaves no trace.
 */

/** Long enough for one hero's whole derivation (its own reads time out at 30 s) plus the round trips around it. */
export const START_STEP_MS = 45_000;

/** `work`, or a rejection naming `what` once `ms` pass without it. */
export function boundedStep<T>(work: Promise<T> | T, what: string, ms: number = START_STEP_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} seconds`)), ms);
  });
  return Promise.race([Promise.resolve(work), timeout]).finally(() => clearTimeout(timer));
}

export interface SeatRowRead { characterIds?: unknown }
export interface SeatCloneRead { id: string; payload?: unknown; cachedStats?: unknown; campaignIds?: unknown }

/**
 * Why a freshly made run is not ready for its table, or null when it is: the host's member row lists every hero's
 * copy, and every copy exists with its build and its derived stamp.
 */
export function runSeatProblem(row: SeatRowRead | null, cloneIds: string[], clones: Array<SeatCloneRead | null>): string | null {
  if (!cloneIds.length) return 'no hero was picked';
  if (!row) return 'your seat was not saved';
  const linked = Array.isArray(row.characterIds) ? row.characterIds : [];
  const missing = cloneIds.filter(id => !linked.includes(id));
  if (missing.length) return 'your hero was not linked to the run';
  for (const id of cloneIds) {
    const c = clones.find(x => x?.id === id) ?? null;
    if (!c) return 'your hero\'s copy was not saved';
    if (!c.payload || typeof c.payload !== 'object') return 'your hero\'s copy has no build';
    if (!c.cachedStats || typeof c.cachedStats !== 'object') return 'your hero\'s copy has no stats';
  }
  return null;
}
