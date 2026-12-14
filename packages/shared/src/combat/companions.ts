/**
 * Update 1 (S7, Phase 7) — the creatures a combatant OWNS, as one set of queries the engine, the predicates, the
 * view and the brain share.
 *
 * Three shapes of ownership:
 *  - the shaman's SPIRIT COMPANION is a conjuration (`Conjuration.companion === 'spirit'`): a square on the board
 *    the shaman's spirit powers are made from, that enemies can attack (it uses the shaman's defenses; a single
 *    hit at the threshold ends it), that moves beside the shaman's move action;
 *  - the ranger's BEAST, the sentinel's ANIMAL and a SUMMON are combatants with `ownerId` and `companion.acts ===
 *    'ownersTurn'`: they are skipped in the initiative order and act on the owner's turn, paying from the owner's
 *    budget;
 *  - a FAMILIAR is the same kind of combatant with no attack of its own; the delve's companion CHARACTER (the
 *    Shield Sister) keeps its own turn (`acts: 'ownTurn'`).
 *
 * "Adjacent to your spirit companion" measures to the spirit's square; with no spirit up it measures to the beast,
 * the animal, the familiar — whichever owned creature stands (`companionSpot`). A power with `AreaSpec.origin`
 * names which one it is made from, and is refused when that one is absent.
 */

import type { AreaOrigin, Cell, Combatant, CombatantId, Conjuration, EncounterState } from './types.js';
import { canTakeImmediate, canTakeOpportunityAction, immediateSpent, IMMEDIATE_SPENT, whyCannotAct } from './conditions.js';
import { seesCreature } from './modifiers.js';
import { buildTerrain, distanceBetween, footprintCells, isSolid, occupiedBy, parseKey } from './geometry.js';
import { opportunityAllowanceKey } from './engine/opportunity.js';

/** The owner's spirit companion, when it is up. */
export function spiritOf(state: EncounterState, ownerId: CombatantId): Conjuration | null {
  return state.conjurations.find(cj => cj.ownerId === ownerId && cj.companion === 'spirit') ?? null;
}

/** The living creatures `ownerId` owns (a summon, the beast, the familiar, the companion character). */
export function ownedCreatures(state: EncounterState, ownerId: CombatantId, kind?: NonNullable<Combatant['companion']>['kind'] | Array<NonNullable<Combatant['companion']>['kind']>): Combatant[] {
  const kinds = kind == null ? null : Array.isArray(kind) ? kind : [kind];
  return Object.values(state.combatants).filter(c => c.ownerId === ownerId && !c.status.dead && !c.status.removed
    && (!kinds || (c.companion ? kinds.includes(c.companion.kind) : kinds.includes('summon'))));
}

/** An owned creature that acts on its owner's turn (the summons of older records carry no `companion`: they do). */
export function actsOnOwnersTurn(c: Combatant): boolean {
  return c.ownerId != null && (c.companion?.acts ?? (c.kind === 'monster' ? 'ownersTurn' : 'ownTurn')) === 'ownersTurn';
}

export interface CompanionSpot {
  id: string;
  cells: Cell[];
  conjuration?: Conjuration;
  combatant?: Combatant;
}

/**
 * Where the owner's companion of a kind stands: `spirit` → the spirit conjuration; `beast` → the beast or animal
 * companion; `familiar` → the familiar; `conjuration` → the conjuration the power made (`sourcePowerId`); no kind
 * → the spirit, else the beast or animal, else the familiar, else any owned creature (a summon).
 */
export function companionSpot(state: EncounterState, ownerId: CombatantId, which?: AreaOrigin, powerId?: string): CompanionSpot | null {
  const cjSpot = (cj: Conjuration | null): CompanionSpot | null => cj ? { id: cj.id, cells: cj.cells.map(parseKey), conjuration: cj } : null;
  const cSpot = (c: Combatant | undefined): CompanionSpot | null => c ? { id: c.id, cells: footprintCells(c.pos, c.sizeCells), combatant: c } : null;
  switch (which) {
    case 'spirit': return cjSpot(spiritOf(state, ownerId));
    case 'beast': return cSpot(ownedCreatures(state, ownerId, ['beast', 'animal'])[0]);
    case 'familiar': return cSpot(ownedCreatures(state, ownerId, 'familiar')[0]);
    case 'conjuration': return cjSpot(state.conjurations.find(cj => cj.ownerId === ownerId && (!powerId || cj.sourcePowerId === powerId)) ?? null);
    default:
      // The delve's hired companion character is never "your companion" in a card's sense.
      return cjSpot(spiritOf(state, ownerId)) ?? cSpot(ownedCreatures(state, ownerId, ['beast', 'animal'])[0]) ?? cSpot(ownedCreatures(state, ownerId, 'familiar')[0]) ?? cSpot(ownedCreatures(state, ownerId, 'summon')[0]);
  }
}

function cellsNear(a: Cell[], b: Cell[], within: number): boolean {
  for (const x of a) for (const y of b) if (Math.max(Math.abs(x.x - y.x), Math.abs(x.y - y.y)) <= within) return true;
  return false;
}

/** The creature stands adjacent to (or on, for a shape it shares) the owner's companion. */
export function adjacentToCompanion(state: EncounterState, c: Combatant, ownerId: CombatantId, which?: AreaOrigin): boolean {
  const spot = companionSpot(state, ownerId, which);
  if (!spot || spot.id === c.id) return false;
  return cellsNear(footprintCells(c.pos, c.sizeCells), spot.cells, 1);
}

/** The creature stands within `squares` of the owner's companion (0 = in its space). */
export function withinOfCompanion(state: EncounterState, c: Combatant, ownerId: CombatantId, squares: number, which?: AreaOrigin): boolean {
  const spot = companionSpot(state, ownerId, which);
  if (!spot || spot.id === c.id) return false;
  return cellsNear(footprintCells(c.pos, c.sizeCells), spot.cells, squares);
}

/** The owner of an owned creature, else the creature itself (the payer of its actions, the "you" of its text). */
export function ownerOf(state: EncounterState, c: Combatant): Combatant {
  return (c.ownerId && state.combatants[c.ownerId]) || c;
}

export type CompanionCommandState =
  | { mode: 'commanded'; ownerId: CombatantId; family: 'ranger-beast' | 'sentinel-animal' }
  | { mode: 'independent' }
  | { mode: 'unresolved'; reason: string };

export type CompanionOpportunityCommandPreview =
  | { mode: 'commanded'; commandCost: { payerId: CombatantId; actionCost: 'immediateInterrupt' | 'opportunity' }; legal: boolean; reason?: string }
  | { mode: 'independent' }
  | { mode: 'unresolved'; reason: string };

/**
 * Source-bound command state, without action costs or turn restrictions. `null` preserves ordinary creatures and
 * unmarked owned creatures. Failed Ranger sight remains unresolved because the engine has no hearing oracle.
 */
export function companionCommandState(state: EncounterState, taker: Combatant): CompanionCommandState | null {
  const family = taker.companion?.sharedMovement;
  if (!family) return null;
  if (!actsOnOwnersTurn(taker) || !taker.ownerId) return { mode: 'unresolved', reason: 'companion command source is inconsistent with its turn ownership' };
  const owner = state.combatants[taker.ownerId];
  if (!owner) return family === 'ranger-beast'
    ? { mode: 'independent' }
    : { mode: 'unresolved', reason: 'Sentinel animal has no owner to command it' };
  if (owner.status.dead || owner.status.removed) return family === 'ranger-beast'
    ? { mode: 'independent' }
    : { mode: 'unresolved', reason: 'Sentinel owner death or removal does not grant independent action' };
  if (whyCannotAct(owner)) return { mode: 'independent' };

  if (family === 'sentinel-animal') {
    if (distanceBetween(owner, taker) > 20) return { mode: 'independent' };
  } else {
    // 0.8.331 (fix-engine-1003, review #5): the one sight predicate (`seesCreature`).
    const seesOwner = seesCreature(buildTerrain(state.battlefield, state.zones), taker, owner);
    if (!seesOwner) return { mode: 'unresolved', reason: 'Ranger command communication is unresolved without a hearing oracle' };
  }

  return { mode: 'commanded', ownerId: owner.id, family };
}

/** Dynamic normal-action payer; ownership itself never changes when a companion becomes independent. */
export function normalActionPayer(state: EncounterState, actor: Combatant): Combatant {
  const command = companionCommandState(state, actor);
  if (command?.mode === 'independent') return actor;
  return actor.ownerId && actsOnOwnersTurn(actor) ? state.combatants[actor.ownerId] ?? actor : actor;
}

/** A living owner's turn remains the participation window, including an incapacitated owner's turn. */
export function sharesOwnerParticipation(state: EncounterState, actor: Combatant): boolean {
  if (!actsOnOwnersTurn(actor)) return false;
  if (!actor.companion?.sharedMovement) return true;
  const owner = actor.ownerId ? state.combatants[actor.ownerId] : undefined;
  return !!owner && !owner.status.dead && !owner.status.removed;
}

export function actsDuringTurn(state: EncounterState, actor: Combatant, turnId: CombatantId | null): boolean {
  const activation = actor.actions.companionActivation;
  if (companionCommandState(state, actor)?.mode === 'independent' && activation?.round === state.round) return turnId === activation.turnId;
  if (turnId === actor.id) return !sharesOwnerParticipation(state, actor);
  return actsOnOwnersTurn(actor) && turnId === actor.ownerId
    && (sharesOwnerParticipation(state, actor) || actor.history.turnStartedRound === state.round);
}

export function companionNormalReason(state: EncounterState, actor: Combatant): string | null {
  const command = companionCommandState(state, actor);
  return command?.mode === 'unresolved' ? 'companion commandability unresolved: ' + command.reason : null;
}

export function independentSentinel(state: EncounterState, actor: Combatant): boolean {
  return actor.companion?.sharedMovement === 'sentinel-animal' && companionCommandState(state, actor)?.mode === 'independent';
}

/** Apply the printed owner reaction cost only when the companion's OA is commanded. */
export function companionOpportunityCommandPreview(state: EncounterState, taker: Combatant, mover: Combatant): CompanionOpportunityCommandPreview | null {
  const command = companionCommandState(state, taker);
  if (!command || command.mode !== 'commanded') return command;
  const owner = state.combatants[command.ownerId];
  const actionCost = command.family === 'ranger-beast' ? 'immediateInterrupt' as const : 'opportunity' as const;
  const commandCost = { payerId: owner.id, actionCost };
  const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] ?? null : null;
  if (turnId === owner.id) return { mode: 'commanded', commandCost, legal: false, reason: `${actionCost === 'opportunity' ? 'opportunity' : 'immediate'} actions cannot be taken on your own turn` };
  if (actionCost === 'immediateInterrupt') {
    if (immediateSpent(owner)) return { mode: 'commanded', commandCost, legal: false, reason: IMMEDIATE_SPENT };
    if (!canTakeImmediate(owner)) return { mode: 'commanded', commandCost, legal: false, reason: `${owner.name} cannot take immediate actions` };
  } else {
    if (!canTakeOpportunityAction(owner, mover.id, false)) return { mode: 'commanded', commandCost, legal: false, reason: `${owner.name} cannot take this opportunity action` };
    if (owner.actions.oaUsedThisTurnAgainst.includes(opportunityAllowanceKey(state, mover.id))) return { mode: 'commanded', commandCost, legal: false, reason: 'opportunity action already used this turn' };
  }
  return { mode: 'commanded', commandCost, legal: true };
}

/** "the nearest unoccupied space" the recalled companion appears in: the first
 *  free square of the owner's own ring outward, so the creature comes back
 *  beside the person who called it. */
export function recallSpot(state: EncounterState, owner: Combatant, pet: Combatant): Cell | null {
  for (let ring = 1; ring <= 5; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const cell: Cell = { x: owner.pos.x + dx, y: owner.pos.y + dy };
        if (cell.x < 0 || cell.y < 0 || cell.x >= state.battlefield.width || cell.y >= state.battlefield.height) continue;
        if (footprintCells(cell, pet.sizeCells).some(k => occupiedBy(state, k, pet.id))) continue;
        return cell;
      }
    }
  }
  return null;
}

/**
 * pass69 (companions) — a companion that shares its owner's movement travels
 * WITH its owner between rooms.
 *
 * "You take actions so that it can act" (HotFK) and "Using your actions IN
 * COMBAT, you control your beast companion" (Martial Power) are the combat
 * economy. Out of combat the creature walks beside its owner — the animal
 * "relies on you for strict guidance while you are within 20 squares of it",
 * and it cannot do that from another room. The delve's `Explore` command moved
 * the owner alone, so a Sentinel arrived at the next room with the bear still
 * standing at the entrance twenty squares back, a round or more from the fight
 * the sheet is written around, and a Ranger's beast likewise.
 *
 * Each creature falls in BEHIND its owner — the square the owner just left
 * first (`opts.from`), then the squares behind that, and only then the ring
 * around the owner. A companion that took the nearest free square outright
 * ended up in FRONT of its owner in a one-square corridor and walled the party
 * in behind its own wolf, which the live delve found at once. A creature
 * already at the owner's heels (within `keepUpWithin`) is left where it is, so
 * a short step does not shuffle it; one with nowhere to stand is left where it
 * is rather than dropped.
 */
export function followOwnerSpots(
  state: EncounterState, owner: Combatant, opts: { keepUpWithin?: number; from?: Cell | null } = {},
): Array<{ pet: Combatant; to: Cell }> {
  const within = opts.keepUpWithin ?? 2;
  const terrain = buildTerrain(state.battlefield, state.zones);
  const taken = new Set<string>();
  const out: Array<{ pet: Combatant; to: Cell }> = [];
  const dist = (a: Cell, b: Cell): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  /** The wake first, then outward from the owner. */
  const candidates = (): Cell[] => {
    const cells: Cell[] = [];
    const seen = new Set<string>();
    const push = (c: Cell): void => { const k = `${c.x},${c.y}`; if (!seen.has(k)) { seen.add(k); cells.push(c); } };
    if (opts.from) {
      push(opts.from);
      const wake: Cell[] = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        wake.push({ x: opts.from.x + dx, y: opts.from.y + dy });
      }
      // Furthest from the owner first: the party trails, it does not lead.
      wake.sort((a, b) => dist(b, owner.pos) - dist(a, owner.pos));
      for (const c of wake) push(c);
    }
    for (let ring = 1; ring <= 6; ring++) {
      for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        push({ x: owner.pos.x + dx, y: owner.pos.y + dy });
      }
    }
    return cells;
  };
  const order = candidates();
  for (const pet of ownedCreatures(state, owner.id)) {
    if (!pet.companion?.sharedMovement || !actsOnOwnersTurn(pet)) continue;
    if (pet.status.dead || pet.status.removed) continue;
    if (distanceBetween(owner, pet) <= within) continue;
    const spot = order.find(cell => {
      if (cell.x === owner.pos.x && cell.y === owner.pos.y) return false;
      const cells = footprintCells(cell, pet.sizeCells);
      if (cells.some(k => k.x < 0 || k.y < 0 || k.x >= state.battlefield.width || k.y >= state.battlefield.height)) return false;
      return !cells.some(k => isSolid(terrain, k) || taken.has(`${k.x},${k.y}`) || occupiedBy(state, k, pet.id));
    });
    if (!spot) continue;
    for (const k of footprintCells(spot, pet.sizeCells)) taken.add(`${k.x},${k.y}`);
    out.push({ pet, to: spot });
  }
  return out;
}

/**
 * Why the owner cannot call this dismissed companion back right now, or null.
 *
 * The action cost is NOT checked here — `propose` adds the minor action and the
 * view adds the turn — so the one list of source reasons is shared and cannot
 * drift between the command and the button that dispatches it.
 */
export function whyCannotRecall(state: EncounterState, owner: Combatant, pet: Combatant | undefined): string | null {
  if (!pet || pet.ownerId !== owner.id) return 'that is not your companion';
  if (pet.companion?.sharedMovement !== 'sentinel-animal') return `${pet.name} is not a companion that can be called back`;
  if (pet.status.dead) return `${pet.name} is dead`;
  if (!pet.status.removed) return `${pet.name} is already here`;
  if (owner.surges <= 0) return `${owner.name} has no healing surge to spend`;
  if (!recallSpot(state, owner, pet)) return 'no unoccupied space nearby';
  return null;
}

/** The dismissed companions this owner could call back (removed, not dead). */
export function dismissedCompanionsOf(state: EncounterState, ownerId: CombatantId): Combatant[] {
  return Object.values(state.combatants).filter(c => c.ownerId === ownerId
    && c.companion?.sharedMovement === 'sentinel-animal' && !!c.status.removed && !c.status.dead);
}
