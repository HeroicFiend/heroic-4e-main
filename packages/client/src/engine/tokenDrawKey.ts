/**
 * 0.8.363 (NehLY8Ak: "every token on the screen flickers when I move my token").
 *
 * The token layer used to tear down EVERY token's sprite on any change to any token (one cell of one drag, one hit point,
 * one condition) and then wait for every token's art to load again before drawing them back: the whole layer stood empty
 * for a frame or more on each change, longer on a phone. The layer now keeps a token's sprite while what it DRAWS is
 * unchanged and only moves it; this is the "what it draws" — a string that changes exactly when the token's picture must
 * be built again.
 *
 * Position is left out on purpose (a move only moves the sprite), and so are the fields no part of the sprite reads and
 * that can be large (the stat block, the DM's notes, the trap, the spent powers). Everything else is kept, so a field
 * added later redraws the token rather than leaving a stale picture.
 */

/** Token fields the token's sprite never reads. `x`/`y` are its position, applied without a rebuild. */
export const TOKEN_FIELDS_NOT_DRAWN: ReadonlySet<string> = new Set([
  'x', 'y', 'floor', 'monsterData', 'gmNotes', 'trapData', 'usedPowers', 'updatedAt',
]);

/** A short, stable stand-in for a long string (a token's `data:` art can be hundreds of kilobytes). FNV-1a, 32-bit. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${s.length}:${(h >>> 0).toString(36)}`;
}

/** What a token's sprite draws from the token itself: every field but the position and the undrawn ones. */
export function tokenVisualKey(token: object): string {
  return JSON.stringify(token, (k, v) => {
    if (k && TOKEN_FIELDS_NOT_DRAWN.has(k)) return undefined;
    if (k === 'imageUrl' && typeof v === 'string' && v.length > 200) return shortHash(v);
    return v;
  });
}

/**
 * The full key for one token's sprite: what the viewer's settings make of every sprite (`context`), what this token's
 * own state on the table adds (selected, flanked, hidden from this viewer…), and the token.
 */
export function tokenDrawKey(context: string, flags: Record<string, boolean>, token: object): string {
  const f = Object.keys(flags).sort().filter(k => flags[k]).join(',');
  return `${context}|${f}|${tokenVisualKey(token)}`;
}

/** Which sprites a rebuild keeps and which it builds again (pure, for the tests). */
export function planTokenRebuild(
  next: ReadonlyArray<{ id: string; key: string }>,
  current: ReadonlyMap<string, string>,
): { keep: string[]; build: string[]; drop: string[] } {
  const keep: string[] = [];
  const build: string[] = [];
  const seen = new Set<string>();
  for (const t of next) {
    seen.add(t.id);
    if (current.get(t.id) === t.key) keep.push(t.id);
    else build.push(t.id);
  }
  const drop = [...current.keys()].filter(id => !seen.has(id));
  return { keep, build, drop };
}
