/**
 * 0.8.351 (O-FLOW-UX, the delve flow leftovers owed since U-FLOW 1103 and T-TOUCH 1105). Pure rules, no Vue, no engine
 * import: VttPage, ProvingRunHud, ProvingActionBanner, EngineTargetPanel and SessionLogPanel read them, and
 * tests/unit/o-flow-ux-1105.test.ts pins them.
 */

// ── 1. The room card folded to one line in a phone's fight ───────────────────────────────────────────────────────

export interface FoldLineModel {
  currentRoom: number;
  round: number;
  phase: string | null;
  myTurn: boolean;
  actingName: string | null;
  turnHeroName?: string | null;
  foesLeft?: number;
}

/** The room card folds on a phone while the fight is on (T-TOUCH measured a 152 px strip of map between the cards on a
 *  Pixel-sized screen; the room card alone was 215 px of it). Everywhere else it stays whole. */
export function roomCardFolds(phone: boolean, phase: string | null): boolean {
  return phone && (phase === 'combat' || phase === 'surprise');
}

/** "Room 2/3 · Round 1 · Your turn · 3 foes" — the folded card's one line. */
export function roomFoldLine(m: FoldLineModel): string {
  const parts = [`Room ${m.currentRoom}/3`];
  // 0.8.361: the card folds outside a fight too (the player's button), where there is no round and no turn to name.
  const fighting = m.phase === 'combat' || m.phase === 'surprise' || m.phase == null;
  if (!fighting) { parts.push(m.phase === 'ended' ? 'Run over' : m.phase === 'rest' ? 'Resting' : 'Exploring'); return parts.join(' · '); }
  parts.push(m.phase === 'surprise' ? 'Surprise' : `Round ${m.round}`);
  if (m.actingName) parts.push(`${m.actingName} acting`);
  else if (m.myTurn) parts.push('Your turn');
  else if (m.turnHeroName) parts.push(`${m.turnHeroName}'s turn`);
  if ((m.foesLeft ?? 0) > 0) parts.push(`${m.foesLeft} foe${m.foesLeft === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

// ── 3. Traps as legend rows ───────────────────────────────────────────────────────────────────────────────────────

/** The part of a map trap the legend reads (engine/types.ts MapTrap). */
export interface LegendTrapInput {
  id: string;
  name: string;
  kind: 'trap' | 'hazard';
  sprung?: boolean;
  revealed?: boolean;
  proving?: { disarmed?: boolean } | null;
}

export interface LegendTrapRow { id: string; swatch: string; label: string; meaning: string }

/** MapEditorEngine.rebuildTraps's colours: a hazard is orange, a trap red. */
export const TRAP_SWATCH = '#d93a2b';
export const HAZARD_SWATCH = '#e67e22';

/** A trap a player may know about: a hazard always, a trap once spotted or set off — the map draws exactly these to a
 *  player (`rebuildTraps`, `playerVisible`), so the legend can never name a trap the map is hiding. */
export function trapKnown(t: LegendTrapInput): boolean {
  return t.kind === 'hazard' || !!t.sprung || !!t.revealed;
}

/** One legend row per trap or hazard the party knows of, in the map's colours, with what it is doing now. */
export function legendTrapRows(traps: readonly LegendTrapInput[]): LegendTrapRow[] {
  return traps.filter(trapKnown).map(t => {
    const disarmed = !!t.proving?.disarmed;
    const state = t.kind === 'hazard'
      ? 'A hazard: entering it is dangerous; a creature avoids it unless pushed in.'
      : disarmed ? 'Disarmed: it no longer springs.'
        : t.sprung ? 'Sprung (⚠): it has gone off; walking in may set it off again.'
          : 'Spotted (⚠): walking into it springs it; a hero beside it can try to disarm it (Thievery).';
    return { id: t.id, swatch: t.kind === 'hazard' ? HAZARD_SWATCH : TRAP_SWATCH, label: t.name || (t.kind === 'hazard' ? 'Hazard' : 'Trap'), meaning: state };
  });
}

// ── 7b. What is on one square (0.8.361) ─────────────────────────────────────────────────────

/**
 * 0.8.361 (Discord — "is there a way to point at a square on the map and be told what's on it? Like
 * difficult or damaging terrain, or critter auras or lingering AoE effects? … the legend doesn't help with figuring
 * out what's on a specific square"). The table's hover card already named the zones and auras under the pointer; these
 * are the rows for the rest of what a square can carry — its terrain marking, and a trap or hazard the party knows of —
 * in the Legend's own words, so the card and the Legend never disagree. Pure; the page adds them to the card.
 */
export interface SquareRow { id: string; title: string; detail: string; swatch: string }

const TERRAIN_WORDS: Record<string, { swatch: string; title: string; detail: string }> = {
  difficult: { swatch: '#e67e22', title: 'Difficult terrain', detail: 'Rubble, undergrowth: entering this square costs 2 squares of movement. No shifting into it unless a power says so.' },
  blocking: { swatch: '#e74c3c', title: 'Blocking terrain', detail: 'A pillar, a boulder: no one moves through this square, and it blocks line of effect.' },
  hindering: { swatch: '#2ecc71', title: 'Hindering terrain', detail: 'A pit or hazard: a creature avoids this square unless pushed, pulled or slid into it (it gets a saving throw first).' },
  challenging: { swatch: '#3498db', title: 'Challenging terrain', detail: 'Ice, a narrow ledge: a check to cross this square without falling.' },
  cover: { swatch: '#8e6f3e', title: 'Cover', detail: 'A creature in this square has cover: −2 to attack rolls against it.' },
  concealment: { swatch: '#9b8ec4', title: 'Concealment', detail: 'Fog, dim light: −2 to attack rolls against a creature in this square.' },
  squeeze: { swatch: '#d8b866', title: 'Squeeze', detail: 'A crack only Small or Tiny creatures can pass, slowly.' },
};

export function squareRows(
  cell: { x: number; y: number },
  terrain: ReadonlyArray<{ cell: string; type: string; visible?: boolean }>,
  traps: ReadonlyArray<LegendTrapInput & { x: number; y: number; w: number; h: number }>,
): SquareRow[] {
  const key = `${cell.x},${cell.y}`;
  const out: SquareRow[] = [];
  const seen = new Set<string>();
  for (const m of terrain) {
    if (m.cell !== key || m.visible === false || seen.has(m.type)) continue;
    seen.add(m.type);
    const w = TERRAIN_WORDS[m.type];
    out.push({ id: `terrain:${m.type}`, swatch: w?.swatch ?? '#888888', title: w?.title ?? `${m.type.charAt(0).toUpperCase()}${m.type.slice(1)} terrain`, detail: w?.detail ?? 'A terrain marking on this square.' });
  }
  const here = traps.filter(t => trapKnown(t) && cell.x >= t.x && cell.x < t.x + Math.max(1, t.w) && cell.y >= t.y && cell.y < t.y + Math.max(1, t.h));
  const rows = legendTrapRows(here);
  rows.forEach((r, i) => out.push({ id: `trap:${r.id}`, swatch: r.swatch, title: `${r.label} (${here[i].kind})`, detail: r.meaning }));
  return out;
}

// ── 8. Where a map pick docks (decision 11) ───────────────────────────────────────────────────────────────────────

/** A phone docks a map pick at the top edge (under the folded room card) or at the foot; a desktop in the map's
 *  corner or along the top edge. The player's choice is remembered per form factor. */
export type PickDockPlace = 'top' | 'bottom' | 'corner';
export interface PickDockPref { phone?: 'top' | 'bottom'; desktop?: 'corner' | 'top' }

export function pickDockPlace(phone: boolean, pref: PickDockPref | null | undefined): PickDockPlace {
  if (phone) return pref?.phone === 'bottom' ? 'bottom' : 'top';
  return pref?.desktop === 'top' ? 'top' : 'corner';
}

/** The toggle: the other place on this form factor, written into the remembered preference. */
export function togglePickDock(phone: boolean, pref: PickDockPref | null | undefined): PickDockPref {
  const now = pickDockPlace(phone, pref);
  return phone
    ? { ...(pref ?? {}), phone: now === 'top' ? 'bottom' : 'top' }
    : { ...(pref ?? {}), desktop: now === 'corner' ? 'top' : 'corner' };
}

/** The toggle's words: where the window would go. */
export function pickDockToggleLabel(phone: boolean, pref: PickDockPref | null | undefined): string {
  const now = pickDockPlace(phone, pref);
  if (phone) return now === 'top' ? 'Move to the bottom' : 'Move to the top';
  return now === 'corner' ? 'Move to the top edge' : 'Move to the corner';
}

export function readPickDockPref(raw: unknown): PickDockPref {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return {
    ...(o.phone === 'top' || o.phone === 'bottom' ? { phone: o.phone } : {}),
    ...(o.desktop === 'corner' || o.desktop === 'top' ? { desktop: o.desktop } : {}),
  };
}

// ── 2. A rest is one sentence in the log ─────────────────────────────────────────────────────────────────────────

/**
 * A short rest is written by three hands: the host's campaign-log line at the press ("The party catches its breath —
 * each hero says how many healing surges to spend; encounter powers return.", useDelveRun), the engine's note as the
 * surge windows open ("The party takes a short rest - each hero says…", turns.ts) and the engine's Rested entry ("The
 * party takes a short rest."). A partner read two different sentences for one rest. The engine's Rested entry is the
 * record; the other two are its echoes and fold into it.
 */
const REST_ECHO = /^\s*the party (?:catches its breath|takes a short rest|takes an extended rest)\b/i;
export function isRestEcho(text: string | null | undefined): boolean {
  return !!text && REST_ECHO.test(text);
}

/** An echo within this span of a Rested entry is that rest (a partner's tab can lag the host's by a few seconds). */
export const REST_ECHO_MS = 120_000;

/** True when `at` (an echo's time) sits within REST_ECHO_MS of one of the Rested entries' times. */
export function echoOfRest(at: number, restTimes: readonly number[]): boolean {
  return restTimes.some(t => Math.abs(at - t) <= REST_ECHO_MS);
}

// ── 7. An area attack's rows, each with its own parts ────────────────────────────────────────────────────────────

export interface RollPart { amount: number; label: string | null }

/**
 * Which of an attack's announced damage rolls one payment is made of. The whole set when it adds up; otherwise the
 * largest ordered subset that keeps the card's own roll (the first) and adds up exactly — an area attack rolls its
 * damage once for every target, so a rider that only one target earned (Hunter's Quarry) is in the set for the others
 * too. Null when nothing adds up (resisted, halved): the payment then stays one number, never a part that did not land.
 */
export function rollPartsFor(rolls: readonly RollPart[], amount: number): RollPart[] | null {
  if (!rolls.length || rolls.some(p => !Number.isFinite(p.amount) || p.amount < 0)) return null;
  const sum = (ps: readonly RollPart[]): number => ps.reduce((t, p) => t + p.amount, 0);
  if (sum(rolls) === amount) return [...rolls];
  if (rolls.length > 12) return null;
  const [first, ...rest] = rolls;
  let best: RollPart[] | null = null;
  // Subsets of the rest (up to 11 riders — 2048 masks), the card's roll always in.
  for (let mask = 0; mask < (1 << rest.length); mask++) {
    const pick = [first, ...rest.filter((_, i) => mask & (1 << i))];
    if (sum(pick) !== amount) continue;
    if (!best || pick.length > best.length) best = pick;
  }
  return best;
}
