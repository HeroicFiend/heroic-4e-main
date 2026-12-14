/**
 * 0.8.317 (round 2) — a minimal altitude model.
 *
 * Until now the board was flat: `Position.elev` is the height of the GROUND a creature stands on (a ledge, a pit),
 * and fly, hover and levitate were movement permissions with no height to them; "move 4 squares vertically" was
 * reported (0.8.307). A creature now carries `Combatant.altitude` — squares above the ground under it (absent = 0,
 * on the ground) — and its height is `pos.elev + altitude` (`geometry.heightOf`), which is what adjacency, melee reach,
 * opportunity reach and distance measure (a creature 2 squares up is out of reach of a reach-1 swing; RC counts
 * distance in three dimensions by the larger of the horizontal and the vertical count).
 *
 * What moves it: the `ChangeAltitude` command (a creature that can fly climbs or dives as a move action out of its fly
 * speed; a hovering creature may come down), and the `rise` effect a power prints ("You can fly up to 4 squares
 * vertically … and hover there until the end of your next turn" — Levitation, Levitate, Boots of Levitation), which
 * also holds it up (`hover` for the printed clock) and remembers a printed soft landing ("When this flight ends, you
 * descend to the ground, taking no falling damage").
 *
 * What brings it down: a creature aloft with nothing holding it up — its flight or levitation ended — FALLS at the
 * end of its turn (RC p.208, Falling: 1d10 damage per 10 feet, i.e. per 2 squares, and it lands prone; a 1-square
 * drop does no damage). A soft landing the card printed lands it at once, unhurt. Knocked prone, stunned or knocked
 * out while aloft and unable to hover, it falls at once.
 *
 * Ceilings: a room may say how high it is (`RoomDef.ceiling`, else `Battlefield.ceiling`); no ceiling = open sky.
 * The delve generator's rooms are taken as 4 squares high (mapToEncounter). A creature's top may not pass the
 * ceiling: a Medium creature rises to ceiling − 1.
 */
import type { Cell, Combatant } from '../types.js';
import type { Ctx } from './ctx.js';
import { forbids, has } from '../conditions.js';
import { footprintCells, keyOf } from '../geometry.js';
import { continueHighFall, landFall, startHighFall } from './falling.js';

/** The ceiling the delve generator's rooms are given when the map says nothing (a dungeon room, 20 feet). */
export const DEFAULT_ROOM_CEILING = 4;

export const altitudeOf = (c: Combatant): number => Math.max(0, c.altitude ?? 0);

/** A fly speed it has right now — the sheet's, or one a power granted (`flying` with `data.value`). */
export function flySpeedOf(c: Combatant): number {
  // 0.8.351 (O-FLIGHT): "cannot fly" / "loses its fly speed" (Ground the Foe's aftereffect, Crippling Spiral) — none.
  if (forbids(c, 'fly')) return 0;
  let best = c.speeds?.fly ?? 0;
  for (const inst of c.conditions) if (inst.kind === 'flying') best = Math.max(best, typeof inst.data?.value === 'number' ? inst.data.value : c.speed);
  // 0.8.351 (O-FLIGHT): "its fly speed is 1" (Form of the Starmetal Warrior) — the lowest printed cap.
  for (const inst of c.conditions) if (inst.kind === 'restricted' && typeof inst.data?.flyCap === 'number' && best > 0) best = Math.min(best, inst.data.flyCap);
  // 0.8.351 (O-FLIGHT-B): "halve the target's fly speed" (Skyrender Weapon) — once however many hits, rounded down (RC).
  if (best > 0 && c.conditions.some(inst => inst.kind === 'restricted' && inst.data?.flyHalve)) best = Math.floor(best / 2);
  return best;
}

/** Can it hang in the air where it is — fly, hover or levitate? */
export function canStayAloft(c: Combatant): boolean {
  // 0.8.351 (O-FLIGHT): a creature that cannot fly is not held up by its own hover either (a levitation's `hover`
  // condition is not flight and still holds it — Levitate's own words bring it down).
  if (forbids(c, 'fly')) return has(c, 'hover');
  return flySpeedOf(c) > 0 || has(c, 'hover') || !!c.speeds?.hover || c.passives.traits.includes('hover');
}

/** Can it stay aloft while it cannot act (RC: a creature that hovers stays up when stunned)? */
function hoversHelpless(c: Combatant): boolean {
  return has(c, 'hover') || !!c.speeds?.hover || c.passives.traits.includes('hover');
}

/** A printed altitude limit on what holds it up ("You have an altitude limit of 4") — Infinity when none. */
export function hoverLimitOf(c: Combatant): number {
  let best = Infinity;
  for (const inst of c.conditions) {
    if ((inst.kind === 'hover' || inst.kind === 'flying') && typeof inst.data?.altitudeLimit === 'number') best = Math.min(best, inst.data.altitudeLimit);
  }
  return best;
}

/** The lowest ceiling over the creature's footprint at `at` (Infinity = open sky). Review: a room that says `null` is
 *  open sky whatever the battlefield says; a room that says nothing takes the battlefield's (the corridors' stone). */
export function ceilingAt(ctx: Ctx, c: Combatant, at: Cell = c.pos): number {
  const bf = ctx.s.battlefield;
  let best = Infinity;
  for (const f of footprintCells(at, c.sizeCells)) {
    const k = keyOf(f);
    const room = bf.rooms.find(r => r.cells.includes(k));
    const ceiling = room && room.ceiling !== undefined ? room.ceiling : bf.ceiling;
    if (typeof ceiling === 'number') best = Math.min(best, ceiling);
  }
  return best;
}

/** The highest altitude it may reach at `at`: its top under the ceiling (a Medium creature is 1 square tall). */
export function maxAltitude(ctx: Ctx, c: Combatant, at: Cell = c.pos): number {
  const ceiling = ceilingAt(ctx, c, at);
  return ceiling === Infinity ? Infinity : Math.max(0, ceiling - Math.max(1, c.sizeCells));
}

/** Put it at `n` squares up (clamped to the ground and the ceiling); says so in the log. */
export function setAltitude(ctx: Ctx, c: Combatant, n: number, why: string): void {
  const before = altitudeOf(c);
  const want = Math.max(0, Math.floor(n));
  // Rising stops at the ceiling and at a printed limit; coming down is never capped.
  const next = want > before ? Math.max(before, Math.min(want, maxAltitude(ctx, c), hoverLimitOf(c))) : want;
  if (next === before) return;
  if (next > 0) c.altitude = next; else { delete c.altitude; grounded(c); }
  ctx.note(next > 0 ? `${c.name} ${next > before ? 'rises' : 'drops'} to ${next} square${next === 1 ? '' : 's'} up (${why})` : `${c.name} lands (${why})`, 'info');
}

/** 0.8.317 (round 2, review): back on the ground, it is not flying any more. `moveMode: 'fly'` is the older rule's
 *  "this creature is in the air" (`addCondition`: a flyer knocked prone falls), so a creature that landed and kept it
 *  was dropped a square the next time it was knocked prone on the floor. Every arrival at altitude 0 clears it. */
function grounded(c: Combatant): void {
  if (c.moveMode === 'fly') c.moveMode = 'ground';
}

/** Down to the ground with no harm (a printed soft landing, a levitation ending). */
export function landSafely(ctx: Ctx, c: Combatant, why: string): void {
  if (altitudeOf(c) <= 0) return;
  delete c.altitude;
  grounded(c);
  ctx.note(`${c.name} descends to the ground unhurt (${why})`, 'info');
}

/** 0.8.348 (F-ALT): RC p.209 (Falling) caps a fall's damage at 50d10 — 100 squares. */
export { MAX_FALL_DICE } from './falling.js';

/**
 * RC p.209, Falling: 1d10 per 10 feet (2 squares) fallen, at most 50d10, and the creature lands prone — "unless it
 * somehow takes no damage from the fall". 0.8.348 (F-ALT), RC p.209 "Flying Creatures": a creature that falls WHILE
 * FLYING "descends the full distance of the fall but is likely to take less damage … subtract [its fly speed] from the
 * distance of the fall … If the difference is 0 or less, the creature lands without taking damage from the fall" (the
 * red dragon 8 squares up "lands safely and is not prone"). `opts.wings` = it falls while flying and can still use its
 * wings (knocked prone, past its altitude limit); a creature stunned or knocked out, or one whose flight ended, falls
 * the whole way. `opts.knockedProne` = the fall is a "knocked prone" (RC p.210, Falling Prone: "The creature isn't
 * actually prone until it lands and takes falling damage") — a landing that takes no damage ends that prone.
 */
export function fallFromAltitude(ctx: Ctx, c: Combatant, why: string, opts: { wings?: boolean; knockedProne?: boolean } = {}): void {
  const squares = altitudeOf(c);
  if (squares <= 0) return;
  const wings = opts.wings ? flySpeedOf(c) : 0;
  // 0.8.351 (O-FLIGHT): more than 100 squares up is a high-altitude fall (RC p.209) — 100 squares a turn, a flier's
  // DC 30 Athletics check first (engine/falling.ts).
  if (startHighFall(ctx, c, squares, { why, wings, knockedProne: !!opts.knockedProne })) return;
  delete c.altitude;
  grounded(c);
  const counted = Math.max(0, squares - wings);
  // 0.8.351 (O-FLIGHT): the landing is the one fall rule (falling.ts `landFall`) — the 50d10 cap, Acrobatics for a
  // trained creature, prone unless no damage.
  landFall(ctx, c, {
    squares, counted, why,
    ...(wings > 0 ? { slowed: `, its fly speed of ${wings} taking ${Math.min(wings, squares)} off the fall` } : {}),
    ...(opts.knockedProne ? { knockedProne: true } : {}),
  });
}

/** 0.8.348 (F-ALT): a stat block's "altitude limit N" (MM2 p.216, RC p.210 Flight Traits) — Infinity when none. Unlike a
 *  levitation's printed ceiling (`hoverLimitOf`, "You cannot go higher than 4 squares"), it does not stop the climb: "the
 *  creature falls at the end of its turn if it is flying higher than that limit". */
export function altitudeLimitOf(c: Combatant): number {
  const n = c.speeds?.altitudeLimit;
  return typeof n === 'number' && n >= 0 ? n : Infinity;
}

/** 0.8.348 (F-ALT): is it FLYING — up in the air, or moving by flight right now ("while flying", "against a flying
 *  creature", "a flying target crashes")? A creature with a fly speed standing on the floor is not. */
export function isFlying(c: Combatant): boolean {
  return altitudeOf(c) > 0 || c.moveMode === 'fly';
}

/**
 * End of its turn. Aloft with nothing holding it up any more → it falls the whole way (its flight ended). Past its
 * stat block's altitude limit → it crashes, slowed by its wings (RC p.210).
 *
 * 0.8.348 (F-ALT): the 0.8.318 rule that a flier unable to hover falls unless it moved 2 squares on its turn is gone.
 * That was the 2008 DMG's; the Rules Compendium (p.210, Remaining in the Air) says "A flying creature does not need to
 * take any particular action to remain aloft", and hover now means only that it stays up when stunned (MM2 p.217).
 */
export function fallIfUnsupported(ctx: Ctx, c: Combatant): void {
  if (altitudeOf(c) <= 0) { delete c.falling; return; }
  // 0.8.351 (O-FLIGHT): a high-altitude fall under way goes on at the end of its turn (falling.ts).
  if (c.falling) { continueHighFall(ctx, c, flySpeedOf(c)); return; }
  if (!canStayAloft(c)) { fallFromAltitude(ctx, c, 'its flight has ended'); return; }
  const limit = altitudeLimitOf(c);
  if (altitudeOf(c) > limit) fallFromAltitude(ctx, c, `it is above its altitude limit of ${limit}`, { wings: true });
}

/** A condition that held it up has just ended: a printed soft landing brings it down now; otherwise it falls at the
 *  end of its turn (`fallIfUnsupported`). */
export function supportEnded(ctx: Ctx, c: Combatant, softLanding: boolean): void {
  if (altitudeOf(c) <= 0 || canStayAloft(c)) return;
  if (softLanding) landSafely(ctx, c, 'the levitation ends');
}

/**
 * Knocked prone, stunned or out cold while aloft.
 *
 * 0.8.348 (F-ALT), RC p.210: "If a creature is knocked prone while it is flying, it falls. This means a flying creature
 * falls when it becomes unconscious or is subject to any other effect that knocks it prone" — hover does not hold it
 * up then; "a flying creature falls the instant it is stunned, unless it can hover". A creature knocked prone still
 * has its wings (its fly speed slows the fall); one stunned, petrified or unconscious falls the whole way.
 */
export function helplessInTheAir(ctx: Ctx, c: Combatant, kind: 'prone' | 'stunned' | 'unconscious' | 'petrified' | boolean): void {
  if (altitudeOf(c) <= 0) return;
  // A levitation with no fly speed (Levitate, Boots of Levitation) is not flight: RC's "knocked prone while it is
  // flying" does not reach it, and the card's own hover holds it up as it did before (it comes down when the levitation
  // ends — `supportEnded`).
  if (flySpeedOf(c) <= 0 && hoversHelpless(c)) return;
  const k = kind === true ? 'prone' : kind === false ? 'stunned' : kind;
  if (k === 'prone') { fallFromAltitude(ctx, c, 'knocked prone in the air', { wings: !has(c, 'unconscious') && !has(c, 'stunned'), knockedProne: true }); return; }
  if (k === 'unconscious') { fallFromAltitude(ctx, c, 'it falls unconscious in the air'); return; }
  if (!hoversHelpless(c)) fallFromAltitude(ctx, c, 'it cannot keep itself up');
}

/** 0.8.348 (F-ALT): RC p.210 (Moving Up and Down): "a creature can move straight up, straight down, or diagonally up or
 *  down. There is no additional cost for moving up or down" — the vertical counts like a diagonal, so a flight of N
 *  squares along the floor may also climb or dive N squares for nothing; only the rest is paid square for square. */
export function verticalExtraCost(pathSquares: number, from: number, to: number): number {
  return Math.max(0, Math.abs(to - from) - Math.max(0, pathSquares));
}

/** 0.8.348 (F-ALT): the altitude after each square of a flight from `from` to `to` over `n` squares — one square up
 *  or down with each step until it is there (the climb rides the diagonal); what is left is climbed on the last. */
export function altitudeSteps(from: number, to: number, n: number): number[] {
  const out: number[] = [];
  let cur = from;
  for (let i = 0; i < n; i++) {
    if (i === n - 1) cur = to;
    else if (cur < to) cur += 1;
    else if (cur > to) cur -= 1;
    out.push(cur);
  }
  return out;
}

/** 0.8.348 (F-ALT): put it at `n` squares up as one step of a flight (no note, no clamp beyond the ground — the plan
 *  checked the ceiling); arriving at 0 lands it. */
export function stepAltitude(c: Combatant, n: number): void {
  const next = Math.max(0, Math.floor(n));
  if (next > 0) c.altitude = next; else { delete c.altitude; grounded(c); }
}
