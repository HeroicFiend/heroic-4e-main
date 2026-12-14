/**
 * 0.8.363 (f2hg2QAF "Readaloud text shows up every time I enter VTT", leD8SvPg "DM-requested checks show up every
 * time I refresh VTT"): what a player has already dealt with at the table, remembered.
 *
 * The read-aloud box and a DM's roll request ride on the session document until the DM sends the next one; whether this
 * player had dismissed or answered them lived only in the page (`shownReadAloudIds`, `answeredRequestIds`), so every
 * reload — or the same player on another device — asked again. The same fault sat under a granted free attack
 * (`dismissedGrantIds`) and, per device only, a rest the DM called (localStorage).
 *
 * Now each one-shot prompt is remembered per user and campaign in one small document, `campaigns/{id}/promptsSeen/{uid}`
 * (the player's own; the DM team may read it — that is how the DM sees who answered a check and with what), mirrored in
 * this browser so the first paint already knows. The pure parts are here; composables/useRememberedPrompts.ts runs them.
 */

/** Prompt ids with when they were dealt with (ms). */
export type SeenMap = Record<string, number>;

/** Most ids kept: a long campaign must not grow the document without end (the rule caps it too). */
export const SEEN_CAP = 200;

/** The map with `id` added, the oldest dropped past the cap. */
export function rememberId(seen: Readonly<SeenMap>, id: string, now: number, cap = SEEN_CAP): SeenMap {
  const next: SeenMap = { ...seen, [id]: now };
  const ids = Object.keys(next);
  if (ids.length <= cap) return next;
  const keep = ids.sort((a, b) => next[b] - next[a]).slice(0, cap);
  return Object.fromEntries(keep.map(k => [k, next[k]]));
}

/** Two copies (this browser's, the server's) as one: every id either has seen, the later time. */
export function mergeSeen(a: Readonly<SeenMap> | null | undefined, b: Readonly<SeenMap> | null | undefined, cap = SEEN_CAP): SeenMap {
  const out: SeenMap = {};
  for (const src of [a ?? {}, b ?? {}]) {
    for (const [k, v] of Object.entries(src)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.max(out[k] ?? 0, v);
    }
  }
  const ids = Object.keys(out);
  if (ids.length <= cap) return out;
  return Object.fromEntries(ids.sort((x, y) => out[y] - out[x]).slice(0, cap).map(k => [k, out[k]]));
}

/** A player's answer to a DM's roll request, as the DM reads it. */
export interface RollAnswer {
  name: string;
  skill: string;
  expression: string;
  results: number[];
  total: number;
  dc: number | null;
  at: number;
}

/** The answers to one request across the table's players (the DM's view), in the order they came. */
export function answersFor(
  docs: ReadonlyArray<{ uid: string; answers?: Record<string, RollAnswer> | null }>,
  requestId: string,
): Array<RollAnswer & { uid: string; success: boolean | null }> {
  const out: Array<RollAnswer & { uid: string; success: boolean | null }> = [];
  for (const d of docs) {
    const a = d.answers?.[requestId];
    if (!a || typeof a.total !== 'number') continue;
    out.push({ ...a, uid: d.uid, success: a.dc != null ? a.total >= a.dc : null });
  }
  return out.sort((x, y) => x.at - y.at);
}

/** The keys a one-shot prompt is remembered under. */
export const promptKey = {
  readAloud: (id: string) => `ra:${id}`,
  rollRequest: (id: string) => `rr:${id}`,
  freeAttack: (id: string) => `fa:${id}`,
  rest: (charId: string, id: string) => `rest:${charId}:${id}`,
  // 0.8.363 (lane T1): the rest of the table's one-shots.
  /** The "Level N!" notice for a character that has the XP for level N. */
  levelUp: (charId: string, level: number) => `lvl:${charId}:${level}`,
  /** A zone's sustain / expiry reminder to the DM at one creature's turn (the turn record's number). */
  zoneTurn: (turnKey: string, zoneId: string, state: string) => `zt:${turnKey}:${zoneId}:${state}`,
  /** The DM's three first-run steps at a by-hand table, hidden. */
  tableSteps: () => 'steps:table',
};
