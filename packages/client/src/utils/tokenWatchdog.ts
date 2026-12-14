/**
 * Update 2 (W1-DRIFT) — the token watchdog: a user's "the token wasn't anywhere … I was able to center to a blank
 * corridor" (mlwAXAnnjTOnllnFflg0). The run's record had the hero in the fight room; the map did not show her. That
 * matched a bug 0.8.349 closed (a late copy of an older map write could hide a token or put it back on an old square
 * until its own numbers next changed), but nothing in a record can PROVE what a screen showed. So the screen now says:
 * in a fight the engine runs, a party creature whose map token is missing, hidden or off the engine's square for
 * longer than a walk takes is (a) put right on this screen and (b) reported once, with the two positions.
 *
 * Pure (no Vue, no store, no Firestore), like utils/fogWatchdog.ts: the page feeds it the engine's party and the map's
 * tokens on its run clock and acts on what comes back. Tested in tests/unit/u2-token-watchdog.test.ts.
 */

export interface EngineCreature { id: string; x: number; y: number }
export interface MapTokenFact { x: number; y: number; hidden: boolean }
export type DriftKind = 'missing' | 'hidden' | 'offSquare';
export interface TokenDrift {
  id: string;
  kind: DriftKind;
  engine: { x: number; y: number };
  token: { x: number; y: number } | null;
  /** How long this screen has shown it wrong (ms). */
  forMs: number;
}

export interface TokenWatchdogOptions {
  /** A token may trail the engine this long before it is called a drift (a walk's animation, a write on its way). */
  graceMs?: number;
  /** Reports per tab, all creatures together. */
  maxReports?: number;
}

export function createTokenWatchdog(opts: TokenWatchdogOptions = {}) {
  const graceMs = opts.graceMs ?? 6000;
  const maxReports = opts.maxReports ?? 3;
  /** id → the drift first seen (kind, since) and the engine square it was judged against. */
  const since = new Map<string, { kind: DriftKind; at: number; square: string }>();
  const reported = new Set<string>();
  let reports = 0;

  /**
   * One look. `busy`: the person is dragging a token or a move is animating — nothing is judged (and the clocks do not
   * run). Returns the drifts older than the grace: `repair` every time one is found, `report` once per creature and
   * kind (and at most `maxReports` per tab).
   */
  function audit(
    now: number,
    party: ReadonlyArray<EngineCreature>,
    tokens: ReadonlyMap<string, MapTokenFact>,
    busy: boolean,
  ): { repair: TokenDrift[]; report: TokenDrift[] } {
    const repair: TokenDrift[] = [];
    const report: TokenDrift[] = [];
    if (busy) { since.clear(); return { repair, report }; }
    const live = new Set<string>();
    for (const c of party) {
      const t = tokens.get(c.id) ?? null;
      const kind: DriftKind | null = !t ? 'missing' : t.hidden ? 'hidden' : (t.x !== c.x || t.y !== c.y) ? 'offSquare' : null;
      if (!kind) { since.delete(c.id); continue; }
      live.add(c.id);
      const square = `${c.x},${c.y}`;
      const seen = since.get(c.id);
      // A creature that has moved on since the drift was first seen starts its clock again: it is being walked.
      if (!seen || seen.kind !== kind || seen.square !== square) { since.set(c.id, { kind, at: now, square }); continue; }
      const forMs = now - seen.at;
      if (forMs < graceMs) continue;
      const drift: TokenDrift = { id: c.id, kind, engine: { x: c.x, y: c.y }, token: t ? { x: t.x, y: t.y } : null, forMs };
      repair.push(drift);
      const key = `${c.id}|${kind}`;
      if (!reported.has(key) && reports < maxReports) { reported.add(key); reports += 1; report.push(drift); }
    }
    for (const id of [...since.keys()]) if (!live.has(id)) since.delete(id);
    return { repair, report };
  }

  function reset(): void { since.clear(); }

  return { audit, reset, stats: () => ({ watching: since.size, reports }) };
}
