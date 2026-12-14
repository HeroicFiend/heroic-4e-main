/**
 * 0.8.351 — lane O-GRAMMAR-B (the Nov 5 everything release): the engine halves of the lane's grammar items, in their own
 * module so effects.ts / modifiers.ts / commands.ts / movement.ts change by a call each.
 *
 *  - item 1: Underfoot Hustle's "move through enemies' squares" is the one shift's (not every shift that turn);
 *  - item 3: a parent card's window for its child ("Until the end of your next turn, you can use the Echoing Boom Attack
 *    power") is kept on the user as a marker while it is open — `self.powerActive` reads it, so the child is offered only
 *    while the window stands and is refused once it has closed;
 *  - item 4: forced moves aimed at a named anchor (a summoned creature, a conjuration, a companion) or at a set of squares
 *    (the zone a card names, outside the burst, beside any creature).
 */
import type { Cell, Combatant, Effect, MoveDestination } from '../types.js';
import type { Ctx } from './ctx.js';
import type { EffectEnv } from './effects.js';
import { addCondition, endCondition } from './effects.js';
import { chebyshev, footprintCells } from '../geometry.js';
import { ownedCreatures } from '../companions.js';
import { conditionModifiers, evalPredicate, selfEval, selfJudgedPredicate } from '../modifiers.js';
import { fireTriggers } from './triggers.js';
import { traitActive } from '../conditions.js';

// ── Item 1: the one shift's crossing ───────────────────────────────────────────────────────────────────────────────────

/** End the crossing a single shift was granted (`ConditionData.oneShift`) — called when that shift's walk ends, when the
 *  effect that granted it finishes without walking, and before any other shift or move of the creature. */
export function endOneShiftCrossing(ctx: Ctx, mover: Combatant): void {
  for (const x of mover.conditions.filter(c => c.kind === 'custom' && c.data?.grantsTrait === 'shiftThroughEnemies' && c.data?.oneShift)) {
    endCondition(ctx, mover, x.id, 'expired');
  }
}

/** Every creature still holding a one-shift crossing (the effect that granted it is over). */
export function endAllOneShiftCrossings(ctx: Ctx): void {
  for (const c of ctx.living()) endOneShiftCrossing(ctx, c);
}

// ── Item 3: a parent's window, kept on its user ────────────────────────────────────────────────────────────────────────

/** The marker an open window leaves on its user (the `affectedBy` handler, when the effect is a `window`): a `custom`
 *  condition labelled with the parent's name — what `self.powerActive` (combat/oGrammarB.ts `windowVerdict`) looks for —
 *  on the printed clock, or a sustained one ("Sustain Minor: The effect persists"). A second use of the parent while the
 *  window is open replaces the marker (a fresh clock), never stacks a second one. */
export function applyPowerWindow(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'affectedBy' }>, env: EffectEnv, label: string): void {
  const w = e.window!;
  const duration = e.sustain ? { kind: 'sustain' as const, action: e.sustain, ownerId: actor.id, lastSustainedRound: ctx.s.round } : e.duration;
  for (const x of actor.conditions.filter(c => c.kind === 'custom' && c.data?.powerWindow && c.sourceLabel === label)) endCondition(ctx, actor, x.id, 'superseded');
  // "Until the mark ends": a mark carries no card name (`applyMark` labels it 'mark'), so the marks the user placed this
  // round — the card's own line placed them just before this sentence — are remembered by id.
  const markIds = w.holds?.includes('marked')
    ? ctx.living().flatMap(c => c.conditions.filter(x => x.kind === 'marked' && x.sourceId === actor.id && (x.appliedRound ?? ctx.s.round) === ctx.s.round).map(x => x.id))
    : [];
  addCondition(ctx, actor, 'custom', duration, {
    sourceId: actor.id, sourceLabel: label, attackId: env.attackId,
    data: { label: e.label, text: `can use ${w.child}${w.qualifier ? ` (${w.qualifier})` : ''}`, powerWindow: { child: w.child, ...(w.holds?.length ? { holds: [...w.holds] } : {}), ...(w.qualifier ? { qualifier: w.qualifier } : {}), ...(markIds.length ? { markIds } : {}),
      // 0.8.353 (O-GRAMMAR-E item 7): the parent's target, for the qualifiers judged against it.
      ...(env.targetId ? { targetId: env.targetId } : {}) } },
  });
}

// ── Item 4: anchors and square sets for forced moves ───────────────────────────────────────────────────────────────────

/** A one-square ghost of `actor` standing on `cells` (a conjuration's squares) — the anchor a destination measures from. */
function ghostOn(actor: Combatant, id: string, cells: Cell[]): Combatant {
  const xs = cells.map(c => c.x), ys = cells.map(c => c.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const size = Math.max(1, Math.max(...xs) - x0 + 1, Math.max(...ys) - y0 + 1);
  return { ...actor, id, name: id, pos: { x: x0, y: y0, elev: 0 }, sizeCells: size };
}

const norm = (s: string | null | undefined): string => String(s ?? '').trim().toLowerCase().replace(/^(?:the|your|a|an)\s+/, '');

/**
 * Item 4: the creature or conjuration "the anomaly", "the wicker man", "the balor", "the zephyr" names, for the card's
 * user: the user itself when it IS that creature (a summoned balor's own attack: "the balor slides the target … adjacent
 * to the balor"), else a creature the user (or the user's owner) owns whose name or companion label holds the noun, else
 * the user's conjuration (newest first) whose label holds it — a conjuration is a square, so a ghost of the user stands
 * on its cells. Null when nothing on the board answers to it (the move then says so and goes nowhere special).
 */
export function namedAnchor(ctx: Ctx, actor: Combatant, noun: string): Combatant | null {
  const want = norm(noun);
  if (!want) return null;
  const holds = (s: string | null | undefined): boolean => { const n = norm(s); return !!n && (n === want || n.includes(want)); };
  if (holds(actor.name) || holds(actor.companion?.label)) return actor;
  const owners = [actor.id, ...(actor.ownerId ? [actor.ownerId] : [])];
  for (const id of owners) {
    const own = ownedCreatures(ctx.s, id).find(c => holds(c.name) || holds(c.companion?.label));
    if (own) return own;
  }
  for (const id of owners) {
    const cj = [...ctx.s.conjurations].reverse().find(x => x.ownerId === id && holds(x.label));
    if (cj?.cells?.length) return ghostOn(actor, cj.id, cj.cells.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; }));
  }
  return null;
}


/** Item 4: does `cell` satisfy a square-set destination for this mover? */
export function squareSetOk(ctx: Ctx, dest: MoveDestination, cell: Cell, mover: Combatant, actor: Combatant, env: EffectEnv, anchorName?: string): boolean {
  const area = env.areaCells ?? null;
  const inArea = (c: Cell): boolean => !!area?.some(a => a.x === c.x && a.y === c.y);
  const foot = footprintCells(cell, mover.sizeCells);
  switch (dest) {
    case 'adjacentToCreature':
      // "to a square adjacent to any creature" (Inexplicable Attraction): any creature but the mover, the user included.
      return ctx.living().some(o => o.id !== mover.id && o.kind !== 'object' && foot.some(f => Math.max(0, chebyshev(f, o.pos) - (o.sizeCells - 1)) <= 1));
    case 'adjacentToFoeOfMover':
      // 0.8.353 (O-GRAMMAR-E item 6 — Corralling Song): beside a creature hostile to the mover.
      return ctx.living().some(o => o.id !== mover.id && o.side !== mover.side && o.kind !== 'object' && foot.some(f => Math.max(0, chebyshev(f, o.pos) - (o.sizeCells - 1)) <= 1));
    case 'outsideArea':
      // "to a square outside the burst" (Stone Root Spirit): no square of the mover inside the power's own area.
      return !!area?.length && foot.every(f => !inArea(f));
    case 'inArea':
      return !!area?.length && foot.some(inArea);
    case 'adjacentToArea':
      // "to a square adjacent to the burst" (Watery Sphere's miss): outside the area, beside one of its squares.
      return !!area?.length && foot.every(f => !inArea(f)) && foot.some(f => area.some(a => chebyshev(a, f) === 1));
    case 'inNamedZone': {
      // "to a square within the zone created by guarded land" (Land's Rebuke): a zone of the user's (or its owner's) whose
      // label holds the name.
      const want = norm(anchorName);
      const zones = ctx.s.zones.filter(z => (z.ownerId === actor.id || (!!actor.ownerId && z.ownerId === actor.ownerId)) && (!want || norm(z.label).includes(want)));
      return zones.some(z => foot.some(f => z.cells.includes(`${f.x},${f.y}`)));
    }
    default: return true;
  }
}


// ── Item 2: the extra shift square ─────────────────────────────────────────────────────────────────────────────────────

/** Item 2 (Moving Perfection: "when you shift, you can shift 1 extra square"; Swift Predator, in beast form): squares added
 *  to every shift `c` makes — its own standing `shiftDistance` modifiers whose condition is its own state and holds now. */
export function shiftDistanceBonus(c: Combatant): number {
  let n = 0;
  for (const m of [...c.modifiers, ...conditionModifiers(c)]) {
    if (m.applies !== 'shiftDistance') continue;
    if (m.predicate.kind === 'always' || (selfJudgedPredicate(m.predicate) && evalPredicate(m.predicate, selfEval(c)).applies === true)) n += m.value;
  }
  return Math.max(0, n);
}

// ── Item 6: what a successful Heal check to stabilize sets off, and what it costs ──────────────────────────────────────

/** Item 6 (River of Life Gloves, Sanctified Touch): the healer's Heal check stabilized `target` — "You succeed on a Heal
 *  check to stabilize a dying creature" answers (`stabilizedCreature`). Called by the Stabilize command and First Aid's
 *  stabilize after `stabilizeDying` took. A stabilize with no check (a power or an item that says so) is not this event. */
export function afterHealStabilize(ctx: Ctx, healer: Combatant, target: Combatant): void {
  fireTriggers(ctx, { when: 'stabilizedCreature', subjectId: healer.id, otherId: target.id, phase: 'reaction' });
}

/** Item 6 (Combat Medic): the action the Stabilize command / First Aid's stabilize costs this healer. */
export function stabilizeAction(c: Combatant): 'minor' | 'standard' {
  return traitActive(c, 'stabilizeAsMinor') ? 'minor' : 'standard';
}
