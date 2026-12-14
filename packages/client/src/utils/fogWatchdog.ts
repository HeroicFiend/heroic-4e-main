/**
 * 0.8.353 (T-FOG; plan decision 4) — the fog watchdog: "Sometimes I lose vision of most of a room even while in the
 * middle" (pwBszNhgW4I7Tzyl8xyy, KQkJRYgULKtJsDCHf6wl). Three lanes replayed the reported runs and found the engine's
 * sight right at every saved point, and the map's shading equal to it; nobody reproduced the loss. So whatever darkens
 * the map lives in the page between saves, and the next time it happens the run should carry data.
 *
 * Pure (no Vue, no store, no Firestore): the composable `useFogWatchdog` feeds it what the fog last did (`FogPassInfo`,
 * from `useFogSync.lastPass`) and what the engine's view says now (`FogTruth`), and it decides when to raise a
 * breadcrumb. Three alarms:
 *   - `fog_drop`: a finished shading pass lit sharply fewer squares than the one before it while no hero moved and no
 *     door or cloud changed (the drop the reports describe);
 *   - `fog_stale`: for several seconds the shading has been drawn from other squares (or other doors / clouds) than the
 *     view now has, with no pass on the way — a fog that stopped following (a recompute skipped and never retried, a
 *     hero that stopped seeing, a stuck stroke);
 *   - `fog_mismatch`: the inputs agree, yet the painted set lacks a sharp part of the engine's own answer;
 *   - `explored_shrink`: the remembered squares shrank sharply during a run (a fog doc echo replacing the trail);
 *   - 0.8.353 (T-FOG2, En8Z3glh "I can see through walls"): `fog_overlit` — the inputs agree, yet the painted set lights
 *     squares the engine does NOT see (the other direction of `fog_mismatch`; T-FOG's watchdog only looked for dark
 *     squares, so a wall's far side lit or remembered went unreported); `fog_client_pass` — a delve shaded from the map's
 *     own raycaster (`useFogSync`'s client path), which lit and stamped squares behind walls before the engine's view
 *     existed. A delve no longer takes that path (`delveFogSource`); the alarm is the guard that it stays so;
 *     `fog_foreign_pass` — the lit squares on the map are not the ones this table's fog last wrote: another writer (the
 *     fog of a table the tab had LEFT, whose watchers outlived it, re-shading from the old run's map) — a user's
 *     ghost: their room going dark to a few squares, and squares behind this map's walls lit and remembered.
 * Each alarm is rate-limited: one per kind per cool-down, a few per kind per tab.
 */

/** What one shading pass of `useFogSync` was drawn from. */
export interface FogPassInfo {
  /** When the pass was applied (ms). */
  at: number;
  /** 'engine' = the engine's sight over the view's battlefield; 'client' = the map's raycaster; 'none' = no viewer. */
  kind: 'engine' | 'client' | 'none';
  /** The corner lines are finished (an engine pass still tracing them is a partial answer that only grows). */
  settled: boolean;
  /** Each seeing token's square the pass used: id → "x,y". */
  viewers: ReadonlyMap<string, string>;
  /** The doors and clouds the pass shaded with (`fogTerrainKey`); '' for a client pass. */
  terrainKey: string;
  /** Squares lit. */
  visible: number;
  /** 0.8.353 (T-FOG2): the lit set this pass wrote (`currentlyVisibleCells` is replaced by every pass). */
  painted?: ReadonlySet<string>;
  /** 0.8.367 (lane N, 85114FjK): what started the pass (a token moved, the engine moved a creature, a door …). */
  reason?: string;
}

/** What the engine's view says the fog should be drawn from right now. */
export interface FogTruth {
  /** The party's creatures that have a token on the map: id → "x,y". */
  heroes: ReadonlyMap<string, string>;
  /** The view's doors and clouds (`fogTerrainKey`). */
  terrainKey: string;
}

export type FogAlarmKind = 'fog_drop' | 'fog_stale' | 'fog_mismatch' | 'explored_shrink' | 'fog_overlit' | 'fog_client_pass' | 'fog_foreign_pass';

export interface FogAlarm {
  kind: FogAlarmKind;
  /** Squares lit before (the previous finished pass) and now. */
  before?: number;
  after?: number;
  /** For `fog_stale`: how long the shading has disagreed with the view (ms), and what disagreed. */
  staleMs?: number;
  why?: string[];
  /** For `fog_mismatch`: the engine's answer and how much of it the map left dark. */
  engine?: number;
  missing?: number;
  /** For `explored_shrink`: the remembered squares before and after. */
  exploredBefore?: number;
  exploredAfter?: number;
  /** For `fog_overlit`: how many painted squares the engine does not see, and a few of them ("x,y"). */
  extra?: number;
  extraSample?: string[];
}

/** The doors and sight-blocking clouds a shading depends on, as one key: closed (or locked) door ids, the clouds' squares. */
export function fogTerrainKey(
  bf: { doors?: ReadonlyArray<{ id: string; state: string }> } | null | undefined,
  zones: ReadonlyArray<{ cells: readonly string[] }> | null | undefined,
): string {
  if (!bf) return '';
  const shut = (bf.doors ?? []).filter(d => d.state !== 'open').map(d => d.id).sort().join(',');
  const clouds = (zones ?? []).map(z => [...z.cells].sort().join(' ')).sort().join(';');
  return `${shut}|${clouds}`;
}

/** The same squares for the same ids (extra viewers in `pass` — a light, a conjuration that sees — are fine). */
export function viewersDisagree(pass: ReadonlyMap<string, string>, heroes: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [id, at] of heroes) {
    const seen = pass.get(id);
    if (seen === undefined) out.push(`${id.slice(0, 8)} not seeing (at ${at})`);
    else if (seen !== at) out.push(`${id.slice(0, 8)} seen from ${seen}, stands on ${at}`);
  }
  return out;
}

export interface FogWatchdogOptions {
  emit: (alarm: FogAlarm) => void;
  now?: () => number;
  /** A drop counts when it loses more than this share of the squares (default 0.2). */
  dropRatio?: number;
  /** …and at least this many squares (default 12). */
  minSquares?: number;
  /** A disagreement counts once it has lasted this long (default 4 s; 15 s while a stroke is live). */
  staleMs?: number;
  staleWhileLatchedMs?: number;
  /** One alarm per kind per this long (default 60 s), and at most `maxPerKind` per kind per tab (default 3). */
  cooldownMs?: number;
  maxPerKind?: number;
}

export interface FogWatchdog {
  /** Every shading pass (and the explored size after it). Only finished passes are judged. `paintedNow`: the lit set on
   *  the map now — not the one `pass` wrote means some other writer replaced it (`fog_foreign_pass`). */
  observe(pass: FogPassInfo, truth: FogTruth | null, explored: number, paintedNow?: ReadonlySet<string>): void;
  /** A clock tick: has the shading stopped following the view? `latchLive` = a stroke is holding the fog. */
  audit(pass: FogPassInfo | null, truth: FogTruth | null, latchLive: boolean): FogAlarm | null;
  /** The painted set against the engine's (cached) answer, when the inputs agree. `judgeExtra`: the pass saw from the
   *  party alone (no lit token), so a painted square the engine does not see is a fault (`fog_overlit`). */
  compare(painted: ReadonlySet<string>, engine: ReadonlySet<string>, opts?: { judgeExtra?: boolean }): FogAlarm | null;
  /** Forget the history (a new run, a map reload). */
  reset(): void;
  /** For the report line and the tests. */
  stats(): { emitted: Record<string, number>; staleSince: number | null; lastSettled: number | null };
}

export function createFogWatchdog(o: FogWatchdogOptions): FogWatchdog {
  const now = o.now ?? (() => Date.now());
  const dropRatio = o.dropRatio ?? 0.2;
  const minSquares = o.minSquares ?? 12;
  const staleMs = o.staleMs ?? 4000;
  const staleLatchedMs = o.staleWhileLatchedMs ?? 15000;
  const cooldownMs = o.cooldownMs ?? 60_000;
  const maxPerKind = o.maxPerKind ?? 3;
  const emitted: Record<string, number> = {};
  const lastAt: Record<string, number> = {};
  let prev: { visible: number; heroes: string; terrain: string } | null = null;
  let prevExplored: number | null = null;
  let staleSince: number | null = null;
  let staleRaised = false;

  const sig = (m: ReadonlyMap<string, string>): string => [...m].map(([id, at]) => `${id}@${at}`).sort().join('|');

  function raise(a: FogAlarm): boolean {
    const t = now();
    const n = emitted[a.kind] ?? 0;
    if (n >= maxPerKind) return false;
    if (lastAt[a.kind] != null && t - lastAt[a.kind] < cooldownMs) return false;
    emitted[a.kind] = n + 1;
    lastAt[a.kind] = t;
    try { o.emit(a); } catch { /* a breadcrumb never breaks play */ }
    return true;
  }

  return {
    observe(pass, truth, explored, paintedNow) {
      // 0.8.353 (T-FOG2): a delve never shades from the map's own raycaster (it lit squares behind walls and they were
      // remembered for good) — the composable only observes while a delve run is on.
      if (pass.kind === 'client') raise({ kind: 'fog_client_pass', after: pass.visible });
      // …and nobody but this table's fog writes the lit squares (an emptied set is a map load, not a pass).
      if (paintedNow && pass.painted && paintedNow !== pass.painted && paintedNow.size > 0) {
        raise({ kind: 'fog_foreign_pass', before: pass.visible, after: paintedNow.size });
      }
      if (prevExplored != null && explored < prevExplored) {
        const lost = prevExplored - explored;
        if (lost >= Math.max(20, minSquares) && lost / prevExplored > dropRatio) {
          raise({ kind: 'explored_shrink', exploredBefore: prevExplored, exploredAfter: explored });
        }
      }
      prevExplored = explored;
      if (!pass.settled || !truth) return;
      const cur = { visible: pass.visible, heroes: sig(truth.heroes), terrain: truth.terrainKey };
      if (prev && prev.heroes === cur.heroes && prev.terrain === cur.terrain && prev.visible >= minSquares) {
        const lost = prev.visible - cur.visible;
        if (lost >= minSquares && lost / prev.visible > dropRatio) raise({ kind: 'fog_drop', before: prev.visible, after: cur.visible });
      }
      prev = cur;
    },
    audit(pass, truth, latchLive) {
      if (!truth || !truth.heroes.size || pass?.kind === 'client') { staleSince = null; staleRaised = false; return null; }
      // No pass at all while the view places the party: the map has never been shaded from the engine (a reload whose
      // map load is still on its way paints every square dark).
      const why = pass ? viewersDisagree(pass.viewers, truth.heroes) : ['never shaded since the page loaded'];
      if (pass?.kind === 'engine' && pass.terrainKey !== truth.terrainKey) why.push('doors or clouds changed since the last shading');
      if (!why.length) { staleSince = null; staleRaised = false; return null; }
      const t = now();
      if (staleSince == null) { staleSince = t; return null; }
      const waited = t - staleSince;
      if (staleRaised || waited < (latchLive ? staleLatchedMs : staleMs)) return null;
      const a: FogAlarm = { kind: 'fog_stale', staleMs: waited, why: why.slice(0, 6), after: pass?.visible ?? 0 };
      if (raise(a)) { staleRaised = true; return a; }
      return null;
    },
    compare(painted, engine, opts) {
      let out: FogAlarm | null = null;
      // 0.8.353 (T-FOG2): lit where the engine sees nothing — one square is already a wall's far side on the map.
      if (opts?.judgeExtra) {
        const extra: string[] = [];
        for (const k of painted) if (!engine.has(k)) extra.push(k);
        if (extra.length) {
          const a: FogAlarm = { kind: 'fog_overlit', engine: engine.size, after: painted.size, extra: extra.length, extraSample: extra.slice(0, 8) };
          if (raise(a)) out = a;
        }
      }
      if (engine.size < minSquares) return out;
      let missing = 0;
      for (const k of engine) if (!painted.has(k)) missing++;
      if (missing < minSquares || missing / engine.size <= dropRatio) return out;
      const a: FogAlarm = { kind: 'fog_mismatch', engine: engine.size, after: painted.size, missing };
      return raise(a) ? a : out;
    },
    reset() { prev = null; prevExplored = null; staleSince = null; staleRaised = false; },
    stats() { return { emitted: { ...emitted }, staleSince, lastSettled: prev?.visible ?? null }; },
  };
}

// ── The last thing the person did (for the breadcrumb and the run-screen report) ───────────────────────────────

export interface UiAction { label: string; at: number }

/** A short, name-free label for a DOM event: what was pressed or typed, never what was typed INTO. `names` are the
 *  creatures' names the label must not carry (a button reading "End Ardentia's turn" becomes "End X's turn"). */
export function uiActionLabel(
  ev: { type: string; key?: string; target?: unknown },
  names: readonly string[] = [],
  cell?: { x: number; y: number } | null,
): string | null {
  const el = ev.target as { tagName?: string; closest?: (s: string) => unknown; isContentEditable?: boolean } | null;
  const tag = el?.tagName?.toLowerCase() ?? '';
  if (ev.type === 'keydown') {
    if (tag === 'input' || tag === 'textarea' || el?.isContentEditable) return null; // never what was typed
    const k = ev.key ?? '';
    return k.length === 1 ? 'key' : `key ${k.slice(0, 16)}`;
  }
  if (ev.type === 'visibilitychange' || ev.type === 'resize' || ev.type === 'blur' || ev.type === 'focus') return ev.type;
  if (ev.type === 'wheel') return 'wheel (zoom)';
  if (tag === 'canvas') return `map ${ev.type === 'pointerdown' ? 'press' : 'release'}${cell ? ` ${cell.x},${cell.y}` : ''}`;
  if (ev.type === 'pointerup') return null; // off the map, the click that follows names the button
  const btn = (el?.closest?.('button, [role="button"], a') ?? null) as { textContent?: string | null; getAttribute?: (n: string) => string | null } | null;
  if (!btn) return null;
  let text = (btn.getAttribute?.('aria-label') || btn.getAttribute?.('title') || btn.textContent || '').replace(/\s+/g, ' ').trim();
  for (const n of [...names].filter(n => n && n.length > 1).sort((a, b) => b.length - a.length)) text = text.split(n).join('X');
  text = text.replace(/[^\p{L}\p{N} '.,:+\-–—()/]/gu, '').slice(0, 40);
  return `${ev.type === 'pointerdown' ? 'press' : 'click'} "${text || '?'}"`;
}

/** 0.8.367 (lane N, 85114FjK — "all three enemy tokens vanished" after a teleport): how a foe in the seat's
 *  view is on the map — drawn, or why not (no token, the token's hidden flag, or the shading leaves its square dark). */
export type FoeDrawn = 'drawn' | 'no token' | 'hidden' | 'dark';

/**
 * The run screen's Report: the foes the engine says this seat sees against the ones the map draws — "foes drawn 1/3
 * (Hamadryad: dark; Kuo-Toa Mad One: no token)". Four looks at that report rebuilt the dungeon and never saw it; the next
 * one says which of the three layers lost the tokens. Empty when the seat sees no foe.
 */
export function foesDrawnText(foes: ReadonlyArray<{ id: string; name: string }>, drawn: (id: string) => FoeDrawn): string {
  if (!foes.length) return '';
  const why = foes.map(f => ({ name: f.name, at: drawn(f.id) }));
  const missing = why.filter(w => w.at !== 'drawn');
  return `foes drawn ${foes.length - missing.length}/${foes.length}${missing.length ? ` (${missing.map(m => `${m.name}: ${m.at}`).join('; ')})` : ''}`;
}
