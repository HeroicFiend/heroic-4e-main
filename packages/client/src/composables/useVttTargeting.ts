/**
 * VTT targeting mode (table-complete phase 1).
 *
 * A power's own range line drives the template: burst/blast/area painted
 * on the grid, affected tokens highlighted, then a per-target selection
 * the resolution step (phase 2) consumes. All geometry is 4e squares —
 * parseRangeLine/burstCells/blastCells from shared are the authority.
 *
 * Flow: startTargeting(power, rangeLine, attackerToken)
 *   → cursor moves place the template (area forms) or pick a target
 *     (melee/ranged) → lockAt() freezes it → caller reads `selection`
 *   → confirm/cancel clears the overlay.
 */
import { ref, computed } from 'vue';
import {
  parseRangeLine, burstCells, blastCells, squareDistance,
  nearestCloseBlastPlacement,
  type ParsedRangeLine, type GridBounds,
} from '@heroic4e/shared/rules/rangeLine.js';
import { parseTargetLine } from '@heroic4e/shared/rules/targetLine.js';
import { areaBurstCells, closeBlastCells } from '@heroic4e/shared/combat/geometry.js';
import type { Terrain } from '@heroic4e/shared/combat/geometry.js';
import type { AreaSpec } from '@heroic4e/shared/combat/types.js';
import { needsTemplate } from '../components/proving/engineUi.js';
import type { MapToken } from '../engine/types.js';
import type { VttPower } from './usePowerUsage.js';

export interface TargetingTokenRef {
  id: string;
  name: string;
  x: number;
  y: number;
  size?: number;
  isPlayerControlled?: boolean;
  hidden?: boolean;
}

export interface TargetingState {
  power: VttPower;
  parsed: ParsedRangeLine;
  attackerId: string;
  /** Template cells (grid coords) — empty until placed for cursor forms. */
  cells: Array<{ x: number; y: number }>;
  /** Wall form accumulates cells click by click — melee/ranged multi-target
   *  picks reuse the same accumulator. */
  wallCells: Array<{ x: number; y: number }>;
  locked: boolean;
  valid: boolean;
  /** A close blast's AIMED top-left square — the placement the aiming chose,
   *  before terrain trimming removed any of its cells. The engine rebuilds the
   *  whole N x N from the origin it is handed, so this is what must be sent: the
   *  top-left of what SURVIVED trimming sits further in, toward the caster, and
   *  a blast whose far squares were cut then rebuilds displaced onto the caster
   *  ("blast overlaps the attacker"). Null for every other form. */
  anchor: { x: number; y: number } | null;
  /** Token ids inside the template (attacker excluded). */
  affectedIds: string[];
  /** The user's target picks — starts as the enemy subset of affected. */
  selectedIds: string[];
  /** Does the card's own Target line admit the caster? "You or one ally in the
   *  burst" (Inspiring Word) does; "each enemy in the burst" never does. The
   *  chip row offers the caster only when this is true, so a warlord can heal
   *  himself and a wizard still cannot tick himself into his own fireball. */
  selfEligible: boolean;
  /** The chips the row offers: every creature in the template, less the caster unless `selfEligible`, and — where
   *  the engine compiled the card's side — less the side it can never target (0.8.317). */
  eligibleIds: string[];
  /** Has a cursor/tap ever placed this template? Distinguishes "not
   *  aimed yet" from "aimed somewhere that covers nothing", which look
   *  identical from cells/valid alone. */
  aimed: boolean;
  /** Has a real hover (pointermove) ever moved this template? A mouse
   *  previews continuously before clicking; a finger never hovers, so
   *  the absence of this is one of the two signals that an incoming
   *  click is a tap. */
  hovered: boolean;
  /** Touch aiming: the cell a first tap aimed at, waiting for a second
   *  tap on the SAME cell to lock. Null when nothing is pending. */
  pendingCell: { x: number; y: number } | null;
  /** How many squares a melee/ranged power may pick — "One or two
   *  creatures" (Twin Strike, Split the Tree) locked at ONE square, so
   *  the second target could never exist ("only rolled once
   *  despite two targets"). 1 for everything else. */
  maxTargets: number;
}

/** Explicit small counts on the Target line → pick count. "Each/all in
 *  area" is template semantics, not a pick count, and stays 1. */
function parseTargetCount(line: string | null | undefined): number {
  if (!line) return 1;
  const s = line.toLowerCase();
  if (/\b(each|every|all)\b/.test(s)) return 1;
  if (/\bfour\b/.test(s)) return 4;
  if (/\bthree\b/.test(s)) return 3;
  if (/\btwo\b/.test(s)) return 2;
  return 1;
}

/** Does a token's footprint (size×size) overlap any template cell? */
function tokenInCells(t: TargetingTokenRef, cellSet: Set<string>): boolean {
  const s = Math.max(1, Math.round(t.size ?? 1));
  for (let dy = 0; dy < s; dy++) {
    for (let dx = 0; dx < s; dx++) {
      if (cellSet.has(`${Math.round(t.x) + dx},${Math.round(t.y) + dy}`)) return true;
    }
  }
  return false;
}

/** Legacy shim — the real logic now lives in shared parseTargetLine
 *  (sides relative to the attacker, self-inclusion). Kept for callers
 *  that only need the old binary. */
export function targetLinePreselectsAllies(targetLine: string | null | undefined): boolean {
  const parsed = parseTargetLine(targetLine);
  return parsed != null && parsed.kind !== 'enemies';
}

/** The 4e range line a COMPILED area prints — the inverse of parseRangeLine
 *  for every form that can be aimed. `null` for personal (nothing to aim) and
 *  for no area at all. */
export function rangeLineFromArea(area: AreaSpec | null | undefined): string | null {
  if (!area) return null;
  switch (area.kind) {
    case 'melee': return area.weapon ? 'Melee weapon' : `Melee ${area.reach}`;
    case 'ranged': return area.weapon ? 'Ranged weapon' : `Ranged ${area.range}`;
    case 'closeBurst': return `Close burst ${area.size}`;
    case 'closeBlast': return `Close blast ${area.size}`;
    case 'areaBurst': return `Area burst ${area.size} within ${area.within}`;
    case 'wall': return `Area wall ${area.length} within ${area.within}`;
    default: return null;
  }
}

/** Do two parsed range lines describe the same geometry?
 *
 *  The qualifier counts. "Melee spirit 1" and "Melee 1" parse to the same form,
 *  size and range but are NOT the same line: the spirit form originates from
 *  the companion's square, not the hero's. Reading them as equal let the
 *  compiled string win and dropped the word — the opposite of what the
 *  resolution below promises for a non-template disagreement. */
function sameGeometry(a: ParsedRangeLine, b: ParsedRangeLine): boolean {
  return a.form === b.form && a.size === b.size && a.range === b.range
    && (a.qualifier ?? null) === (b.qualifier ?? null);
}

/**
 * Which range line a card aims from.
 *
 * A card is not always a printed card. An optional-area size choice (Enlarged
 * Dragon Breath's "Close blast 3 or 5" becomes two cards sharing one use) and
 * any other engine-built card carry NO sheet range line, so reading the sheet
 * alone left them unaimable: targeting declined, the attack reached the engine
 * with no origin, and the engine refused it ("blast needs an origin"). The
 * compiled area is the geometry the engine will actually resolve — for a
 * blast, burst, area or wall it recomputes the cells from that area and only
 * takes the origin from the template — so it is the authority here, and the
 * sheet line is what the parser falls back to.
 *
 * Priority: a range the player explicitly picked → the compiled area whenever
 * it prints a template → the sheet line → the compiled area. Where both exist
 * and agree the compiled area is preferred and the result is the same string.
 * Where they disagree on a non-template form the sheet line keeps the call: it
 * carries qualifiers the compiled spec flattens ("Melee weapon", "Ranged 5/10",
 * spirit origins).
 */
export function resolveTargetingRange(input: {
  /** A size/mode the player chose on the optional-range banner. */
  chosen?: string | null;
  /** The card's own range text, from the power detail fields or the sheet power. */
  sheetRange?: string | null;
  /** The area the engine compiled for this card, when the card has one. */
  area?: AreaSpec | null;
}): string | null {
  const chosen = input.chosen?.trim();
  if (chosen) return chosen;
  const compiled = rangeLineFromArea(input.area);
  const sheet = input.sheetRange?.trim() || null;
  if (!compiled) return sheet;
  if (!sheet) return compiled;
  const parsedSheet = parseRangeLine(sheet);
  if (!parsedSheet) return compiled;
  const parsedCompiled = parseRangeLine(compiled);
  if (parsedCompiled && sameGeometry(parsedCompiled, parsedSheet)) return compiled;
  return needsTemplate(input.area) ? compiled : sheet;
}

export function useVttTargeting(deps: {
  tokens: () => TargetingTokenRef[];
  /** Paint/clear the engine overlay. */
  showTemplate: (cells: Array<{ x: number; y: number }>, opts: { affectedTokenIds?: string[]; valid?: boolean }) => void;
  clearTemplate: () => void;
  /** Grid extent, when the caller knows it — close-blast placements that
   *  would hang off the map are then skipped in favour of ones that fit.
   *  Omitted (or undefined) means "unbounded": nothing is skipped. */
  bounds?: () => GridBounds | undefined;
  /** Proving Grounds only: the compiled battlefield this seat can see.
   *  When present, a close blast's preview is trimmed by the SAME rule
   *  the engine resolves with (geometry.closeBlastCells: blocking
   *  terrain, closed doors, and line of effect from the nearest cell of
   *  the caster's footprint), so the highlighted cells are exactly the
   *  cells that will be hit. The two-seat journey saw 18 of 25 cells
   *  trimmed on resolution and three blasts that resolved against
   *  nobody, because the preview promised the full square.
   *  Absent in the ordinary VTT, which has no engine to agree with and
   *  keeps painting the untrimmed square. */
  terrain?: () => Terrain | null | undefined;
}) {
  const state = ref<TargetingState | null>(null);

  const active = computed(() => !!state.value);

  /** The two forms a cursor places whole — blast and burst. Walls and
   *  single-target picks read the clicked cell directly and accumulate
   *  visibly, so they neither wait for a second tap nor go blocked. */
  function isCursorPlacedArea(form: ParsedRangeLine['form']): boolean {
    return form === 'closeBlast' || form === 'areaBurst';
  }

  /** A template aimed by a first tap and waiting for the confirming one.
   *  The aoe bar says so, which is the whole point: the placement is on
   *  screen and the finger has not committed to it yet. */
  const aoeAwaitingTap = computed(() => {
    const s = state.value;
    return !!s && !s.locked && isCursorPlacedArea(s.parsed.form)
      && s.pendingCell !== null && s.cells.length > 0;
  });

  /** A blast or burst that HAS been aimed but whose cells cover nothing
   *  — the whole placement sits behind a wall or a closed door. The aoe
   *  bar shows this in place of the aiming hint, and no lock is possible
   *  while it holds. Only reachable with an engine battlefield: without
   *  the terrain dep neither template is ever trimmed, so neither is
   *  ever empty. */
  const aoeBlocked = computed(() => {
    const s = state.value;
    return !!s && !s.locked && s.aimed
      && isCursorPlacedArea(s.parsed.form) && s.cells.length === 0;
  });

  function attackerToken(): TargetingTokenRef | null {
    const s = state.value;
    return s ? deps.tokens().find(t => t.id === s.attackerId) ?? null : null;
  }

  /** Cells of a burst N surrounding a creature's WHOLE footprint —
   *  anchoring on the top-left cell shorted Large+ creatures' far sides. */
  function burstAroundFootprint(x: number, y: number, fp: number, n: number): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    for (let yy = y - n; yy <= y + fp - 1 + n; yy++) {
      for (let xx = x - n; xx <= x + fp - 1 + n; xx++) out.push({ x: xx, y: yy });
    }
    return out;
  }

  /** Chebyshev distance from a cell to the nearest cell of a footprint —
   *  4e reach/range measures from the creature's edge, not its corner. */
  function distToFootprint(ax: number, ay: number, fp: number, cx: number, cy: number): number {
    const dx = Math.max(ax - cx, cx - (ax + fp - 1), 0);
    const dy = Math.max(ay - cy, cy - (ay + fp - 1), 0);
    return Math.max(dx, dy);
  }

  function attackerFootprint(atk: TargetingTokenRef): number {
    return Math.max(1, Math.round(atk.size ?? 1));
  }

  /** The cells a close blast at `anchor` actually covers. With an engine
   *  battlefield in hand this is the engine's own answer — same function,
   *  same terrain — so the preview cannot promise cells the resolution
   *  will trim. Without one (the ordinary VTT) it is the plain N×N
   *  square. A placement the engine calls illegal falls back to the
   *  square rather than painting nothing: the aiming only ever offers
   *  legal placements, so that branch means the two disagree, and a
   *  visible square is a better failure than an empty one. */
  /** The cells an area burst actually covers. With an engine
   *  battlefield in hand this is the engine's own answer —
   *  areaBurstCells, the same function attack.ts resolves with — so the
   *  preview cannot promise squares the resolution will trim. Without
   *  one (the ordinary VTT) it is the plain (2N+1)² square, which is
   *  never empty, so nothing about that path changes. */
  function burstCellsFor(cx: number, cy: number, size: number): Array<{ x: number; y: number }> {
    const t = deps.terrain?.();
    if (!t) return burstCells(cx, cy, size);
    return areaBurstCells(t, { x: cx, y: cy }, size);
  }

  function blastCellsFor(
    anchor: { x: number; y: number }, size: number,
    ax: number, ay: number, fp: number,
  ): Array<{ x: number; y: number }> {
    const t = deps.terrain?.();
    if (!t) return blastCells(anchor.x, anchor.y, size);
    const trimmed = closeBlastCells(t, { x: ax, y: ay }, fp, anchor, size);
    return trimmed.legal ? trimmed.cells : blastCells(anchor.x, anchor.y, size);
  }

  function startTargeting(power: VttPower, rangeLine: string | null, attacker: TargetingTokenRef, targetLine?: string | null): boolean {
    const parsed = parseRangeLine(rangeLine ?? power.attackType);
    if (!parsed || parsed.form === 'personal') return false;
    const s: TargetingState = {
      power, parsed, attackerId: attacker.id,
      cells: [], wallCells: [], locked: false, valid: false, aimed: false, anchor: null,
      hovered: false, pendingCell: null,
      affectedIds: [], selectedIds: [], selfEligible: false, eligibleIds: [],
      maxTargets: (parsed.form === 'melee' || parsed.form === 'ranged')
        ? parseTargetCount(targetLine) : 1,
    };
    state.value = s;
    // Close forms anchored on the attacker: burst is fully determined —
    // paint and lock immediately. Blast waits for a direction.
    if (parsed.form === 'closeBurst') {
      lockCells(burstAroundFootprint(
        Math.round(attacker.x), Math.round(attacker.y),
        attackerFootprint(attacker), parsed.size ?? 1), true);
    }
    return true;
  }

  /** Compute the template for the cursor's grid cell (unlocked forms). */
  /** A real hover from the pointer. Only this marks the template as
   *  hovered — clickCell re-aims through aimAt, so a tap can never
   *  masquerade as a mouse having moved. */
  function moveCursor(cx: number, cy: number): void {
    const s = state.value;
    if (!s || s.locked) return;
    s.hovered = true;
    aimAt(cx, cy);
  }

  /** Place the template for a cell, without claiming a hover happened. */
  function aimAt(cx: number, cy: number): void {
    const s = state.value;
    if (!s || s.locked) return;
    const atk = attackerToken();
    if (!atk) return;
    const ax = Math.round(atk.x), ay = Math.round(atk.y);
    const fp = attackerFootprint(atk);
    const { parsed } = s;

    if (parsed.form === 'areaBurst') {
      const inRange = parsed.range === undefined || distToFootprint(ax, ay, fp, cx, cy) <= parsed.range;
      s.aimed = true;
      // Same rule as the blast: a burst can trim to NOTHING (its origin
      // walled off from every square it would cover), and an empty
      // template must not read as valid or be lockable.
      const cells = burstCellsFor(cx, cy, parsed.size ?? 1);
      preview(cells, inRange && cells.length > 0);
      return;
    }
    if (parsed.form === 'closeBlast') {
      const size = parsed.size ?? 1;
      // PHB p.272 / RC p.216: a close blast N is ANY N×N square adjacent
      // to the caster's space that does not overlap it, and 4e adjacency
      // includes diagonals — so the squares touching the caster at a
      // single corner are legal placements and must be aimable.
      //
      // The old code picked an edge-anchored E/W or N/S branch and
      // clamped the perpendicular anchor into
      // [caster - size + 1, caster + fp - 1]; that range always contains
      // the caster's own row-or-column coordinate, so whichever branch
      // won, the square stayed flush against the caster's row or column
      // and the corner placements were unreachable BY CONSTRUCTION (not
      // just by where the mouse landed) — the ordinary VTT disagreed
      // with this codebase's own AreaTemplates.computeCloseBlast and
      // with the engine's geometry.closeBlastCells. Choose the legal
      // square nearest the cursor instead: every rules-legal placement
      // is reachable, and nothing illegal is.
      const anchor = nearestCloseBlastPlacement(ax, ay, fp, size, cx, cy, deps.bounds?.());
      s.aimed = true;
      if (!anchor) { preview([], false); return; }
      // With an engine battlefield in hand the placement can trim to
      // NOTHING — every square of it behind a wall or a closed door.
      // That is not a valid preview: locking it would freeze a template
      // covering no squares, which the bar would then offer to Confirm
      // and which sends an attack with no cells and no rejection. Mark
      // it invalid so the overlay shows it as such, the bar can say why,
      // and clickCell refuses it. Untrimmed (the ordinary VTT, no
      // terrain dep) an N×N square is never empty, so this never fires
      // there and that behaviour is unchanged.
      const cells = blastCellsFor(anchor, size, ax, ay, fp);
      // Keep the placement itself, not just the squares it survived as.
      s.anchor = { x: anchor.x, y: anchor.y };
      preview(cells, cells.length > 0);
      return;
    }
    if (parsed.form === 'melee' || parsed.form === 'ranged') {
      const reach = parsed.form === 'melee' ? (parsed.range ?? 1) : parsed.range;
      const inRange = reach === undefined || distToFootprint(ax, ay, fp, cx, cy) <= reach;
      preview(s.maxTargets > 1 ? [...s.wallCells, { x: cx, y: cy }] : [{ x: cx, y: cy }], inRange);
      return;
    }
    if (parsed.form === 'wall') {
      // Preview the NEXT wall segment; clicks accumulate via clickCell.
      const next = [...s.wallCells, { x: cx, y: cy }];
      const legal = wallLegal(next, parsed, ax, ay);
      preview(next, legal);
    }
  }

  function wallLegal(cells: Array<{ x: number; y: number }>, parsed: ParsedRangeLine, ax: number, ay: number): boolean {
    if (cells.length > (parsed.size ?? 4)) return false;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (parsed.range !== undefined && squareDistance(ax, ay, c.x, c.y) > parsed.range) return false;
      if (i > 0 && squareDistance(cells[i - 1].x, cells[i - 1].y, c.x, c.y) > 1) return false;
      if (cells.findIndex(o => o.x === c.x && o.y === c.y) !== i) return false;
    }
    return true;
  }

  /** Click on the grid: locks area forms, picks targets for single-target
   *  forms, extends walls. Returns true when the template just locked. */
  function clickCell(cx: number, cy: number, opts?: { touch?: boolean }): boolean {
    const s = state.value;
    if (!s) return false;
    const atk = attackerToken();
    if (!atk) return false;
    const ax = Math.round(atk.x), ay = Math.round(atk.y);
    const fp = attackerFootprint(atk);
    const { parsed } = s;
    if (s.locked) {
      // 0.8.332 (G1vB6fbptYeVr5tjodxO — Arc Lightning "one or two creatures" locked on its first pick): a
      // melee or ranged multi-pick that locked short of its count (Done, or a tap that committed early) took no
      // further token — the chips only toggle what the lock already covered, so the second creature could not be
      // added without clearing and starting over. A click on another creature in reach now joins it to the picks
      // and re-locks; anything else on a locked template is still ignored.
      const multiPick = (parsed.form === 'melee' || parsed.form === 'ranged') && s.maxTargets > 1;
      if (!multiPick || s.cells.length >= s.maxTargets) return false;
      const reach = parsed.form === 'melee' ? (parsed.range ?? 1) : parsed.range;
      if (reach !== undefined && distToFootprint(ax, ay, fp, cx, cy) > reach) return false;
      if (s.cells.some(c => c.x === cx && c.y === cy)) return false;
      const here = affectedIn([{ x: cx, y: cy }]);
      if (!here.length) return false;
      const next = [...s.cells, { x: cx, y: cy }];
      s.wallCells = next;
      lockCells(next, true);
      return true;
    }

    if (parsed.form === 'areaBurst') {
      if (parsed.range !== undefined && distToFootprint(ax, ay, fp, cx, cy) > parsed.range) return false;
      // Touch aims on the first tap and commits on a second tap of the
      // same cell, exactly as the close blast does — a burst is the
      // larger template of the two, so committing one sight-unseen was
      // the worse of the two surprises.
      const tap = opts?.touch === true || !s.hovered;
      const sameCell = s.pendingCell?.x === cx && s.pendingCell?.y === cy;
      aimAt(cx, cy);
      if (s.cells.length === 0) { s.pendingCell = null; return false; }
      if (tap && !sameCell) { s.pendingCell = { x: cx, y: cy }; return false; }
      s.pendingCell = null;
      lockCells(s.cells, true);
      return true;
    }
    if (parsed.form === 'closeBlast') {
      // Aim at the clicked cell, then lock it. A touch pointerdown has no
      // preceding pointermove, so on a tablet there was no preview to
      // lock and a close blast could not be placed by finger AT ALL —
      // every other form reads the clicked cell directly, and only the
      // blast depended on a cursor having passed by first. With a mouse
      // the preview is already on this cell, so this recomputes the same
      // square and one click still aims and locks exactly as before.
      // A finger never hovers, so a tap used to aim and lock in one go
      // and the placement was never SEEN before it committed. Touch
      // therefore aims on the first tap and locks on a second tap of the
      // same cell; a tap elsewhere re-aims. "Touch" is either an
      // explicit pointerType from the caller or the absence of any hover
      // on this template — a pen or an assistive click that never moved
      // the cursor gets the same courtesy.
      //
      // A mouse is unchanged: it has hovered, so one click still aims at
      // the clicked cell and locks it.
      const tap = opts?.touch === true || !s.hovered;
      const sameCell = s.pendingCell?.x === cx && s.pendingCell?.y === cy;
      aimAt(cx, cy);
      // Zero cells = the placement is entirely behind cover: stay in
      // aiming mode rather than locking an empty template, and leave the
      // bar showing why (aoeBlocked). Nothing is pending either --
      // there is no placement to confirm.
      if (s.cells.length === 0) { s.pendingCell = null; return false; }
      if (tap && !sameCell) { s.pendingCell = { x: cx, y: cy }; return false; }
      s.pendingCell = null;
      lockCells(s.cells, true);
      return true;
    }
    if (parsed.form === 'melee' || parsed.form === 'ranged') {
      const reach = parsed.form === 'melee' ? (parsed.range ?? 1) : parsed.range;
      if (reach !== undefined && distToFootprint(ax, ay, fp, cx, cy) > reach) return false;
      if (s.maxTargets <= 1) { lockCells([{ x: cx, y: cy }], true); return true; }
      // Multi-pick ("one or two creatures"): accumulate like the wall
      // form; the Done button locks early with fewer picks.
      if (s.wallCells.some(c => c.x === cx && c.y === cy)) return false;
      const next = [...s.wallCells, { x: cx, y: cy }];
      s.wallCells = next;
      if (next.length >= s.maxTargets) { lockCells(next, true); return true; }
      preview(next, true);
      return false;
    }
    if (parsed.form === 'wall') {
      // Walls deliberately keep the one-tap-per-segment flow. They do not
      // have the problem two-tap solves: every tap appends ONE known cell
      // and repaints the accumulated wall, so a finger already sees the
      // template grow, and "Done" (finishWall) already exists to stop
      // early. Requiring a confirming tap on the last placed cell would
      // repurpose a gesture wallLegal currently rejects as a duplicate,
      // duplicate the Done button, and make the final segment behave
      // unlike every segment before it. The one unpreviewed commit left
      // is the tap that reaches the wall's full length, which locks at
      // once — a single known cell, not a whole template.
      const next = [...s.wallCells, { x: cx, y: cy }];
      if (!wallLegal(next, parsed, ax, ay)) return false;
      s.wallCells = next;
      if (next.length >= (parsed.size ?? 4)) { lockCells(next, true); return true; }
      preview(next, true);
      return false;
    }
    return false;
  }

  /** Wall form and multi-target picks: lock early with fewer cells. */
  function finishWall(): boolean {
    const s = state.value;
    if (!s || s.wallCells.length === 0) return false;
    const multiPick = (s.parsed.form === 'melee' || s.parsed.form === 'ranged') && s.maxTargets > 1;
    if (s.parsed.form !== 'wall' && !multiPick) return false;
    lockCells(s.wallCells, true);
    return true;
  }

  function preview(cells: Array<{ x: number; y: number }>, valid: boolean): void {
    const s = state.value;
    if (!s) return;
    s.cells = cells;
    s.valid = valid;
    s.affectedIds = affectedIn(cells);
    deps.showTemplate(cells, { affectedTokenIds: s.affectedIds, valid });
  }

  function lockCells(cells: Array<{ x: number; y: number }>, valid: boolean): void {
    const s = state.value;
    if (!s) return;
    s.cells = cells;
    s.valid = valid;
    s.locked = true;
    s.affectedIds = affectedIn(cells);
    // The power's Target line decides who preselects. Sides are relative
    // to the ATTACKER (a monster's "each enemy" means the party); the
    // caster is included only when the line (or RAW area-burst self-hit)
    // says so. Unparseable lines default to enemies — chips stay
    // toggleable regardless.
    const spec = parseTargetLine(s.power.target) ?? { kind: 'enemies' as const, self: 'never' as const };
    const atkId = s.attackerId;
    const atk = deps.tokens().find(x => x.id === atkId);
    const atkSide = !!atk?.isPlayerControlled;
    const areaForm = s.parsed.form === 'areaBurst' || s.parsed.form === 'wall';
    // 0.8.308 (m7DIroNMb1ex0zydnwWd — Majestic Word, "Close burst 5 … You or one ally in
    // burst"): the ENGINE's compiled filter answers the self question wherever it has one, and it is the
    // engine that accepts or refuses the use. The printed line is still read — it carries the "ifInArea"
    // nuance the compiled filter flattens — but it can no longer be the reason a caster is refused its own
    // heal when the engine would take it, which is what a card with no printed line on the bar produced.
    const engineFilter = s.power.targetFilter ?? null;
    s.selfEligible = engineFilter === 'allyOrSelf' || engineFilter === 'self'
      || spec.self === 'always' || (spec.self === 'ifInArea' && areaForm);
    // Same rule for the SIDE: a card the engine put on the bar carries no printed line, and the
    // fall-back preselected the caster's enemies for an ally-only heal.
    const kind = engineFilter === 'ally' || engineFilter === 'allyOrSelf' || engineFilter === 'self' ? 'allies'
      : engineFilter === 'enemy' ? 'enemies'
        : engineFilter === 'creature' ? 'creatures'
          : spec.kind;
    const sideFits = (id: string): boolean => {
      const t = deps.tokens().find(x => x.id === id);
      if (!t) return false;
      if (id === atkId) return s.selfEligible;
      const sameSide = !!t.isPlayerControlled === atkSide;
      return kind === 'creatures' ? true : kind === 'allies' ? sameSide : !sameSide;
    };
    // 0.8.317 (round 2): where the ENGINE compiled the card's side (a delve), the chip row offers only that side —
    // an "each ally in the burst" heal listed every enemy it covered beside the allies, and the engine refuses a
    // pick from the wrong side, so those chips were dead controls. With only the printed line to go on (a table
    // with no engine) every creature stays on the row, toggleable, as before: that reader misreads mixed lines
    // ("Each enemy in burst that is adjacent to you or an ally" reads as allies) and the table must be able to
    // override it.
    const sideKnown = engineFilter != null;
    s.eligibleIds = s.affectedIds.filter(id => id === atkId ? s.selfEligible : (!sideKnown || sideFits(id)));
    s.selectedIds = s.affectedIds.filter(sideFits);
    deps.showTemplate(cells, { affectedTokenIds: s.selectedIds, valid });
  }

  function affectedIn(cells: Array<{ x: number; y: number }>): string[] {
    const set = new Set(cells.map(c => `${c.x},${c.y}`));
    return deps.tokens()
      .filter(t => !t.hidden && tokenInCells(t, set))
      .map(t => t.id);
  }

  function toggleTarget(tokenId: string): void {
    const s = state.value;
    if (!s || !s.locked) return;
    if (!s.affectedIds.includes(tokenId)) return;
    s.selectedIds = s.selectedIds.includes(tokenId)
      ? s.selectedIds.filter(id => id !== tokenId)
      : [...s.selectedIds, tokenId];
    deps.showTemplate(s.cells, { affectedTokenIds: s.selectedIds, valid: s.valid });
  }

  function cancel(): void {
    state.value = null;
    deps.clearTemplate();
  }

  return { state, active, aoeBlocked, aoeAwaitingTap, startTargeting, moveCursor, clickCell, finishWall, toggleTarget, cancel };
}


/** Convenience for callers building TargetingTokenRefs from MapTokens. */
export function toTargetingRef(t: MapToken): TargetingTokenRef {
  const u = t as unknown as { size?: number; isPlayerControlled?: boolean; hidden?: boolean };
  return {
    id: t.id, name: t.name ?? 'Token', x: t.x, y: t.y,
    size: u.size, isPlayerControlled: u.isPlayerControlled, hidden: u.hidden,
  };
}
