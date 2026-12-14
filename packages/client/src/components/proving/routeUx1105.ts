/**
 * 0.8.351 (lane O-ROUTE-UX; OWED-1105 item 9 — U-ROUTE's "Still not done"): the drawn route and the hero's Search, made
 * readable on the map. Pure rules here (tests/unit/o-route-ux-1105.test.ts); VttPage paints and places.
 *
 *  - Threatened squares: while a route is drawn, the squares the hero would provoke by leaving are shaded — the
 *    engine's own answer, carried by the view (`PlayerView.threatened`, shared/combat/threatSquares.ts).
 *  - A long press on your own hero starts a route on a touch screen (the hero card's Draw route stays).
 *  - The route panel docks away from the route: at the foot unless the route's squares (or the next squares lit) sit
 *    under it, then at the top edge; while a finger is down on the map it folds to a one-line strip.
 *  - A Search shows on the map (the squares in the hero's sight, by the engine's sight test, and each creature found) and
 *    in a result banner, not only in the log.
 */
import type { EncounterEvent, PlayerView } from '@heroic4e/shared/combat/types.js';
import { buildTerrain } from '@heroic4e/shared/combat/geometry.js';
import { searchReachesSquare } from '@heroic4e/shared/combat/searchReach1106.js';
import type { BannerBeat } from './engineUi.js';

export interface Cell2 { x: number; y: number }
export interface ScreenBox { left: number; top: number; right: number; bottom: number }

// ── Threatened squares ──────────────────────────────────────────────────────

/**
 * 0.8.353 (O-FLOW-UX2): what the drawn route changes about the shading.
 *  - `shift`: the route is a shift — only the squares a shift provokes from (`threatened.shiftCells`, a "provokes when
 *    it shifts" rule; usually none) are shaded, not the walk's.
 *  - `spent`: the foes the route as drawn already provokes (the engine's `propose()` of it, `Legality.provokes`) — each
 *    has spent its one opportunity attack against the hero this turn by then, so its squares further along are not red.
 *    A foe still threatening the square with another foe keeps that square red for the other.
 * The view itself is recomputed with every engine change, so an ally's interrupt that stops a foe's opportunity attacks
 * or an opportunity attack spent mid-walk (a parked walk) shows on the next view.
 */
export interface ThreatOpts { shift?: boolean; spent?: ReadonlyArray<{ by: string; atStep?: number }> | null }

function threatList(v: Pick<PlayerView, 'threatened'> | null | undefined, meId: string | null | undefined, o: ThreatOpts = {}): Array<{ x: number; y: number; by: string[] }> {
  const th = v?.threatened;
  if (!th || !meId || th.moverId !== meId) return [];
  const spent = new Set((o.spent ?? []).map(p => p.by));
  const cells = o.shift ? th.shiftCells ?? [] : th.cells;
  return cells.map(c => ({ x: c.x, y: c.y, by: c.by.filter(id => !spent.has(id)) })).filter(c => c.by.length > 0);
}

/** The squares to shade for `meId`'s route: the view's threatened squares when they are this hero's (the view computes
 *  them for whichever of the side's creatures has the turn), as the route's mode and its spent foes leave them. */
export function threatCellsFor(v: Pick<PlayerView, 'threatened'> | null | undefined, meId: string | null | undefined, o: ThreatOpts = {}): Cell2[] {
  return threatList(v, meId, o).map(c => ({ x: c.x, y: c.y }));
}

/** The overlay's label: who threatens, said once ("Threatened by Orc, Goblin"), and which foes the drawn route already
 *  provokes ("Orc swings at step 2"); null when nothing is left to say. */
export function threatLabel(v: (Pick<PlayerView, 'threatened' | 'combatants'> & Partial<Pick<PlayerView, 'lostToHiding'>>) | null | undefined, meId: string | null | undefined, o: ThreatOpts = {}): string | null {
  const th = v?.threatened;
  if (!th || !meId || th.moverId !== meId) return null;
  const nameOf = (id: string): string => v?.combatants.find(c => c.id === id)?.name ?? 'an enemy';
  const cells = threatList(v, meId, o);
  const ids = [...new Set(cells.flatMap(c => c.by))];
  const names = ids.map(nameOf);
  const parts: string[] = [];
  if (names.length) parts.push(`Threatened by ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`);
  else if (o.shift && th.cells.length) parts.push('A shift provokes from none of them');
  const spentShown = (o.spent ?? []).filter(p => th.cells.some(c => c.by.includes(p.by)));
  if (spentShown.length) parts.push(spentShown.map(p => `${nameOf(p.by)} swings${p.atStep != null ? ` at step ${p.atStep + 1}` : ''} (its other squares are clear after)`).join('; '));
  // The engine lets a foe the party cannot see swing too (an opportunity attack needs the TAKER to see the mover, not the
  // other way round — movement.ts `threatReasonFrom`); its squares are not the seat's to know, so they are never shaded.
  // When the party watched one slip away (`lostToHiding`), say so; the route's own step list names its swing ("provokes
  // an enemy") once the route is drawn through its reach — the engine's `propose()` counts every taker.
  if (parts.length && (v?.lostToHiding ?? 0) > 0) parts.push(`${v!.lostToHiding === 1 ? 'an enemy' : 'enemies'} you lost sight of may also swing`);
  return parts.length ? parts.join(' · ') : null;
}

// ── Long press on your hero ─────────────────────────────────────────────────

/** Whether a long press at `cell` starts a drawn route: in a delve, on my turn in a fight, on my own hero's squares,
 *  with no route drawn, no charge armed and no window of mine open. */
export function longPressStartsRoute(o: {
  proving: boolean; myTurn: boolean; inFight: boolean; routing: boolean; charging: boolean; windowOpen: boolean;
  me: { pos: Cell2; sizeCells?: number } | null; cell: Cell2 | null;
}): boolean {
  if (!o.proving || !o.myTurn || !o.inFight || o.routing || o.charging || o.windowOpen || !o.me || !o.cell) return false;
  const n = Math.max(1, o.me.sizeCells ?? 1);
  return o.cell.x >= o.me.pos.x && o.cell.x < o.me.pos.x + n && o.cell.y >= o.me.pos.y && o.cell.y < o.me.pos.y + n;
}

// ── Where the route panel docks ─────────────────────────────────────────────

/** The squares' box on screen (canvas pixels → page pixels by the caller), padded by `pad`. Null for no squares. */
export function screenBoxOf(points: ReadonlyArray<{ x: number; y: number }>, half: number, pad = 8): ScreenBox | null {
  if (!points.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x - half); right = Math.max(right, p.x + half);
    top = Math.min(top, p.y - half); bottom = Math.max(bottom, p.y + half);
  }
  return { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
}

const overlap = (a: ScreenBox, b: ScreenBox): number => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
};

/**
 * Where the route panel goes: 'bottom' (its home, above the bottom bar) unless the route's box would sit under it, then
 * 'top' (under the room card) — and when both would cover squares, the one that covers fewer. The panel is centred
 * horizontally (on `centerX`, the map's middle; the viewport's by default), `width` wide and `height` tall; `bottomInset` /
 * `topInset` are the page pixels between the panel and the viewport's foot / top.
 */
export function pickRoutePanelDock(route: ScreenBox | null, o: { vw: number; vh: number; width: number; height: number; bottomInset: number; topInset: number; centerX?: number }): 'bottom' | 'top' {
  if (!route) return 'bottom';
  const left = (o.centerX ?? o.vw / 2) - o.width / 2;
  const bottomBox: ScreenBox = { left, right: left + o.width, top: o.vh - o.bottomInset - o.height, bottom: o.vh - o.bottomInset };
  const topBox: ScreenBox = { left, right: left + o.width, top: o.topInset, bottom: o.topInset + o.height };
  const atBottom = overlap(route, bottomBox);
  if (!atBottom) return 'bottom';
  const atTop = overlap(route, topBox);
  return atTop < atBottom ? 'top' : 'bottom';
}

// ── The hero's Search, on the map and in a banner ───────────────────────────

export interface SearchResult {
  searcherId: string;
  /** The Perception check's total (the RollMade the search makes), when the batch carried it. */
  total: number | null;
  /** Each creature checked: its name as the engine wrote it, the Stealth it beat or failed, found or not. */
  checks: Array<{ name: string; dc: number | null; found: boolean }>;
}

/** The searches in one batch of events (by any creature the seat sees act): `Perception (search)` rolls and the
 *  `search for <name>` checks that follow them. */
export function searchResultsOf(events: readonly EncounterEvent[]): SearchResult[] {
  const out: SearchResult[] = [];
  let cur: SearchResult | null = null;
  for (const e of events) {
    const b = e.body;
    if (b.type === 'RollMade' && b.kind === 'skill' && b.label === 'Perception (search)' && b.combatantId) {
      cur = { searcherId: b.combatantId, total: b.value, checks: [] };
      out.push(cur);
      continue;
    }
    if (b.type === 'SkillChecked' && b.skill === 'Perception' && typeof b.purpose === 'string' && b.purpose.startsWith('search for ')) {
      if (!cur || cur.searcherId !== b.combatantId) { cur = { searcherId: b.combatantId, total: b.total, checks: [] }; out.push(cur); }
      cur.checks.push({ name: b.purpose.slice('search for '.length), dc: b.dc, found: b.success === true });
    }
  }
  return out;
}

/** The banner for a search: "Ayla searches — Perception 18", then what was found (with the Stealth it beat) and how many
 *  hiders it missed. A missed creature is named only as the engine's own note names it (the log already says so). */
export function searchBeat(r: SearchResult, nameOf: (id: string) => string, byParty: boolean, holdMs = 4200): BannerBeat {
  const found = r.checks.filter(c => c.found);
  const missed = r.checks.filter(c => !c.found);
  const parts: string[] = [];
  if (found.length) parts.push(`Found ${found.map(c => `${c.name}${c.dc != null ? ` (Stealth ${c.dc})` : ''}`).join(', ')}`);
  if (missed.length) parts.push(`still hidden: ${missed.length === 1 ? missed[0].name : `${missed.length} creatures`}`);
  if (!parts.length) parts.push('Nothing found');
  return {
    kind: 'result',
    id: `search-${r.searcherId}-${r.total ?? 'x'}-${r.checks.map(c => c.name).join('|')}`,
    title: `${nameOf(r.searcherId)} searches${r.total != null ? ` — Perception ${r.total}` : ''}`,
    sub: parts.join(' · '),
    tone: found.length ? 'good' : 'neutral',
    byParty,
    holdMs,
  };
}

/**
 * The squares a search shows: `looked` = the squares the search reaches within `radius` (0.8.353: the engine's own rule,
 * `searchReachesSquare` — before, the squares the searcher saw, which the engine did not bound by); `found` = the squares of each creature it found that the view now shows. A creature it
 * did not find is never marked (its square is not the seat's to know).
 */
export function searchSquares(v: Pick<PlayerView, 'combatants' | 'battlefield' | 'zones'>, r: SearchResult, radius = 12): { looked: Cell2[]; found: Cell2[] } {
  const me = v.combatants.find(c => c.id === r.searcherId);
  if (!me) return { looked: [], found: [] };
  const foundNames = new Set(r.checks.filter(c => c.found).map(c => c.name));
  const found: Cell2[] = [];
  for (const c of v.combatants) {
    if (c.side === me.side || !foundNames.has(c.name) || c.status?.hiddenFrom?.includes(me.id)) continue;
    const n = Math.max(1, c.sizeCells ?? 1);
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) found.push({ x: c.pos.x + dx, y: c.pos.y + dy });
  }
  // A search's lines are lines of effect: a cloud on the board changes none of them.
  const t = buildTerrain(v.battlefield);
  const viewer = { pos: me.pos, sizeCells: Math.max(1, me.sizeCells ?? 1) };
  const looked: Cell2[] = [];
  const bf = v.battlefield;
  for (let y = Math.max(0, me.pos.y - radius); y <= Math.min(bf.height - 1, me.pos.y + radius); y++) {
    for (let x = Math.max(0, me.pos.x - radius); x <= Math.min(bf.width - 1, me.pos.x + radius); x++) {
      const k = `${x},${y}`;
      if (t.blocked.has(k) || t.closedDoors.has(k)) continue;
      // 0.8.353 (O-FLOW-UX2): the engine's own reach of a search (searchReach1106.ts — walls, rock and closed doors stop
      // it, a cloud or the dark does not), so the shaded squares are exactly where the search can find someone.
      if (searchReachesSquare(t, viewer, { x, y })) looked.push({ x, y });
    }
  }
  return { looked, found };
}

// ── The phone's Targets band, folded into the bottom stack ──────────────────

/**
 * The one line the Targets panel folds to on a phone with a card primed (O-FLOW-UX's folding pattern — the room card and
 * the notes fold the same way): what is primed, how many are marked or what to do next, and the primary button beside
 * it. `title` is the card (or the creature looked at); `sub` the count, else the gate's reason.
 */
export function foldedTargetsLine(m: { power: { name: string } | null; targets: ReadonlyArray<unknown>; whyNot: string | null; canRoll: boolean }, lookName: string | null): { title: string; sub: string } {
  if (!m.power) return { title: lookName ? `Looking at ${lookName}` : 'Targets', sub: m.targets.length ? `${m.targets.length} marked` : '' };
  const n = m.targets.length;
  const sub = n ? `${n} target${n === 1 ? '' : 's'}` : (m.whyNot ?? 'tap a target on the map');
  return { title: m.power.name, sub };
}
