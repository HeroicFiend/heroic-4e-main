/**
 * Proving Grounds — the host loop's pure pieces (§3.15/§3.16).
 *
 * The live delve host (`useEncounterHost` on the client) and the headless
 * sim (`sim.ts`) drive the same engine the same way. Everything that can
 * be decided from the state alone lives here so both share it:
 *
 *   nextHostStep(state)      what the host must do next (brain turn, wait
 *                            for a seat, answer a decision, end a stalled
 *                            turn, run the between-rooms policy)
 *   roomClearedCommands      potions / milestone / first aid after a clear
 *   shouldRest / restSurgeCommand
 *                            the sim-tuned rest doctrine (one surge at a
 *                            time so the caller can watch the state)
 *   explorePath & friends    door-aware BFS for companions following the
 *                            party and for the sim's exploration driver
 *
 * Nothing here executes commands or touches rules.
 */

import type {
  Battlefield, Cell, Combatant, CombatantId, Command, Controller, Decision, DoorDef, EncounterState,
} from '../combat/types.js';
import { doorEdges as edgesOfDoor, keyOf } from '../combat/geometry.js';
import { hiddenFromSide, whyCannotAct } from '../combat/conditions.js';
import type { ProvingTier } from './budget.js';
import { byCodePoint } from '../combat/compare.js';
import { doorInReach } from '../combat/engine/commands.js';
import { skillBonus } from '../combat/engine/effects.js';

/**
 * 0.8.353 (lane O-GEN2 — OWED-0.8.351-after "a locked door still stops the companion (never picks a lock)"): can this
 * follower pick the lock at all — its Thievery (the engine's own `skillBonus`, the number `PickLock` rolls) plus the best
 * roll reaches the lock's DC (the engine's default 20 when the map names none). A follower that cannot waits for a hero.
 */
export function followerCanPick(c: Combatant, door: DoorDef): boolean {
  return skillBonus(c, 'Thievery') + 20 >= (door.lockDc ?? 20);
}

// ── Delve policy ──────────────────────────────────────────────────────────

export interface DelvePolicy {
  tier: ProvingTier;
  /** Engine room ids of the combat rooms, in delve order. */
  rooms: string[];
  restsRemaining: number;
  /** 1-based room numbers whose clear hands every hero a potion. */
  potionRooms: number[];
}

/** Living party members (PCs first by role: defenders lead), objects excluded. */
export function partyHeroes(state: EncounterState): Combatant[] {
  const rank = (c: Combatant): number => (c.role === 'defender' ? 0 : c.role === 'striker' ? 1 : c.role === 'leader' ? 2 : 3);
  return Object.values(state.combatants)
    .filter(c => c.side === 'party' && c.kind !== 'object' && !c.status.dead && !c.status.removed)
    .sort((a, b) => rank(a) - rank(b) || byCodePoint(a.id, b.id));
}

/** Party members who hold a seat or a bot: PCs and companions (not summons). */
export function partyMembers(state: EncounterState): Combatant[] {
  return partyHeroes(state).filter(c => !c.ownerId);
}

export function isConscious(c: Combatant): boolean {
  // 0.8.348 (D-TRAITS): a revenant dying but conscious (Unnatural Vitality, `status.dyingConscious`) is up.
  return !(c.status.dying && !c.status.dyingConscious) && !c.conditions.some(x => x.kind === 'unconscious');
}

export function partyHpFraction(state: EncounterState): number {
  const hs = Object.values(state.combatants).filter(c => c.side === 'party' && c.kind !== 'object' && !c.ownerId);
  const max = hs.reduce((s, c) => s + c.maxHp, 0);
  const hp = hs.reduce((s, c) => s + Math.max(0, c.hp), 0);
  return max > 0 ? hp / max : 0;
}

/** Commands the host issues once when combat room `roomId` (1-based
 *  `roomNo` in delve order) is credited: potions, the milestone after the
 *  second room, first aid for anyone dying. PCs only get potions (a
 *  companion has no surges to fuel one). */
export function roomClearedCommands(state: EncounterState, policy: DelvePolicy, roomNo: number): Command[] {
  const out: Command[] = [];
  const heroes = partyHeroes(state).filter(h => h.kind !== 'monster');
  if (policy.potionRooms.includes(roomNo)) {
    for (const h of heroes) {
      out.push({ type: 'GrantItem', actorId: 'host', targetId: h.id, consumable: { id: `potion-r${roomNo}`, name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1 } });
    }
  }
  if (roomNo === 2) out.push({ type: 'Milestone', actorId: 'host' });
  for (const h of partyHeroes(state)) {
    if (h.status.dying && h.surges > 0) out.push({ type: 'ApplyEffect', actorId: 'host', targetId: h.id, effect: { kind: 'heal', surge: true, allowUnconscious: true }, label: 'first aid' });
  }
  return out;
}

/** SB1 (wsLcj0LuopttBtAfFUMz, 71huIGQTTPdPRCtnWkIi): the delve is complete when EVERY combat room of the policy
 *  is credited in the engine's own record — never when the finale happens to fall first. A party that walked past
 *  room 2 to the finale was told the delve was complete, and the server (which counts the rooms the engine
 *  cleared) then refused the record as "rooms cleared do not match". */
export function delveComplete(state: EncounterState, policy: DelvePolicy): boolean {
  const cleared = new Set(state.history.thisEncounter.roomsCleared);
  return policy.rooms.length > 0 && policy.rooms.every(r => cleared.has(r));
}

/** The maintainer's decision (Nov 3 2026) on 71huIGQT: the delve is WON when the finale — the last combat room of the
 *  policy — is credited, whether every room fell first (`delveComplete`) or a main room still stands (a partial
 *  clear). The board scores the rooms actually cleared ("2/3 rooms"), and rooms rank first, so a full clear always
 *  outranks a partial one. While the finale's doors are warded until the other rooms fall (useDelveRun Start),
 *  the two answers coincide; they differ only where the ward is off or could not be placed. */
export function delveWon(state: EncounterState, policy: DelvePolicy): boolean {
  const finale = policy.rooms[policy.rooms.length - 1];
  return !!finale && state.history.thisEncounter.roomsCleared.includes(finale);
}

/** The sim-tuned rest call: rest when there are rests enough for every
 *  remaining room, when the party is worn, or before the finale. */
export function shouldRest(state: EncounterState, policy: DelvePolicy, roomNo: number, restsRemaining: number): boolean {
  const roomsLeft = policy.rooms.length - roomNo;
  if (roomsLeft <= 0 || restsRemaining <= 0) return false;
  const worn = partyHpFraction(state) < 0.6
    || partyHeroes(state).some(h => h.powers.some(p => p.expended && p.def.usage.kind === 'encounter'));
  return restsRemaining >= roomsLeft || worn || roomsLeft === 1;
}

/** One surge spend for `heroId` if it is below `targetFraction` of its
 *  maximum and has a surge; null when nothing to do. Legal out of combat. */
export function restSurgeCommand(state: EncounterState, heroId: CombatantId, targetFraction = 0.8): Command | null {
  const h = state.combatants[heroId];
  if (!h || h.status.dead || h.status.removed) return null;
  if (h.surges <= 0) return null;
  if (h.hp >= Math.floor(h.maxHp * targetFraction)) return null;
  return { type: 'ApplyEffect', actorId: 'host', targetId: h.id, effect: { kind: 'heal', surge: true, allowUnconscious: true }, label: 'rest' };
}

// ── What the host does next ───────────────────────────────────────────────

export type HostStep =
  | { kind: 'setup' }
  | { kind: 'ended' }
  /** Out of combat: run the delve policy, then wait for exploration/rests. */
  | { kind: 'between' }
  /** A pending decision the brain answers now (a bot's seat). */
  | { kind: 'brainDecision'; decision: Decision }
  /** A pending decision that belongs to a human seat: wait (with a deadline). */
  | { kind: 'seatDecision'; decision: Decision; controller: Controller }
  /** The brain acts for the current combatant. */
  | { kind: 'brainTurn'; actorId: CombatantId }
  /** A seat's combatant cannot act (stunned, dying…): the host ends the turn. */
  | { kind: 'autoEndTurn'; actorId: CombatantId; reason: string }
  /** A human seat is up: wait for its commands. */
  | { kind: 'seatTurn'; actorId: CombatantId; controller: Controller }
  /** Combat with nobody up (order empty): the host must repair or end it. */
  | { kind: 'stalled'; reason: string };

export function isBrainControlled(c: Combatant | undefined | null): boolean {
  return !!c && c.controller === 'brain';
}

export function nextHostStep(state: EncounterState): HostStep {
  if (state.phase === 'setup') return { kind: 'setup' };
  if (state.phase === 'ended') return { kind: 'ended' };
  if (state.pendingDecisions.length > 0) {
    // Brain seats answer first so a human's window never waits behind a bot.
    const bot = state.pendingDecisions.find(d => isBrainControlled(state.combatants[d.forId]));
    if (bot) return { kind: 'brainDecision', decision: bot };
    const d = state.pendingDecisions[0];
    const c = state.combatants[d.forId];
    if (!c) return { kind: 'brainDecision', decision: d };
    return { kind: 'seatDecision', decision: d, controller: c.controller };
  }
  if (state.phase === 'combat' || state.phase === 'surprise') {
    const id = state.turnIndex >= 0 ? state.order[state.turnIndex] : null;
    const actor = id ? state.combatants[id] : null;
    if (!id || !actor) return { kind: 'stalled', reason: 'no active turn' };
    if (actor.controller === 'brain') return { kind: 'brainTurn', actorId: id };
    // 0.8.317 (round 2): a DOMINATED creature takes no action of its own (RC p.230) — its dominator's seat was asked
    // at the start of the turn (engine/dominated.ts) and, that answered or left to the engine, the brain plays the
    // dominator's part. A seat's own hero dominated by a monster is played the same way instead of by its seat.
    if (actor.conditions.some(x => x.kind === 'dominated') && !whyCannotAct(actor)) return { kind: 'brainTurn', actorId: id };
    const cannot = whyCannotAct(actor);
    if (cannot) return { kind: 'autoEndTurn', actorId: id, reason: cannot };
    if (actor.status.dead || actor.status.removed) return { kind: 'autoEndTurn', actorId: id, reason: 'not in the fight' };
    return { kind: 'seatTurn', actorId: id, controller: actor.controller };
  }
  return { kind: 'between' };
}

// ── Exploration pathing (doors are crossable by opening them) ────────────

export interface ExploreGraph {
  bf: Battlefield;
  blocked: Set<string>;
  walls: Set<string>;
  doorEdges: Map<string, DoorDef>;
  closedCells: Map<string, DoorDef>;
}

const segKey = (a: Cell, b: Cell): string => `${a.x},${a.y}|${b.x},${b.y}`;

export function exploreGraph(state: EncounterState, avoidDoors?: Set<string>): ExploreGraph {
  const bf = state.battlefield;
  const blocked = new Set(bf.blocked);
  const walls = new Set<string>();
  for (const w of bf.walls ?? []) { walls.add(segKey(w.a, w.b)); walls.add(segKey(w.b, w.a)); }
  const doorEdges = new Map<string, DoorDef>();
  const closedCells = new Map<string, DoorDef>();
  for (const d of bf.doors) {
    // A door the party gave up on (a lock nobody can pick) is a wall — and so is a WARDED door (S10, D1): the
    // finale's ward lifts only when every main room is cleared, so no walker plans a path through it before then.
    if ((avoidDoors?.has(d.id) || (d.warded && wardStillHolds(state, d))) && d.state !== 'open') {
      for (const e of edgesOfDoor(d)) { walls.add(segKey(e.a, e.b)); walls.add(segKey(e.b, e.a)); }
      // A cell door that must not be opened is rock to the walker (a closed cell in `closedCells` is
      // passable to the search — the caller opens it — so it goes into `blocked` instead).
      for (const c of d.cells) blocked.add(keyOf(c));
      continue;
    }
    // 0.8.317 (generator v11): a double door answers for both of its leaves.
    for (const e of edgesOfDoor(d)) { doorEdges.set(segKey(e.a, e.b), d); doorEdges.set(segKey(e.b, e.a), d); }
    for (const c of d.cells) if (d.state !== 'open') closedCells.set(keyOf(c), d);
  }
  return { bf, blocked, walls, doorEdges, closedCells };
}

/** S10 (D1): a warded door's rooms are not all cleared yet. */
function wardStillHolds(state: EncounterState, d: DoorDef): boolean {
  if (!d.warded) return false;
  const cleared = new Set(state.history.thisEncounter.roomsCleared);
  return d.warded.untilCleared.some(r => !cleared.has(r));
}

function solid(g: ExploreGraph, c: Cell): boolean {
  return c.x < 0 || c.y < 0 || c.x >= g.bf.width || c.y >= g.bf.height || g.blocked.has(keyOf(c));
}

/** Can a walker step a→b while exploring, opening doors as needed? Returns
 *  the door that must be open for the step, if any. */
export function exploreStepOk(g: ExploreGraph, a: Cell, b: Cell): { ok: boolean; door: DoorDef | null } {
  if (solid(g, b)) return { ok: false, door: null };
  const dx = b.x - a.x, dy = b.y - a.y;
  const cellDoor = g.closedCells.get(keyOf(b)) ?? null;
  if (dx === 0 || dy === 0) {
    const seg = segKey(a, b);
    const door = g.doorEdges.get(seg) ?? null;
    if (g.walls.has(seg) && !door) return { ok: false, door: null };
    return { ok: true, door: door && door.state !== 'open' ? door : cellDoor };
  }
  // Diagonals: no corner cutting, no crossing walls or door edges.
  const c1 = { x: a.x + dx, y: a.y }, c2 = { x: a.x, y: a.y + dy };
  if (solid(g, c1) || solid(g, c2)) return { ok: false, door: null };
  if (g.closedCells.has(keyOf(c1)) || g.closedCells.has(keyOf(c2))) return { ok: false, door: null };
  const legs = [segKey(a, c1), segKey(c1, b), segKey(a, c2), segKey(c2, b)];
  if (legs.some(s => g.walls.has(s) || g.doorEdges.has(s))) return { ok: false, door: null };
  return { ok: true, door: cellDoor };
}

const DIRS: Cell[] = [
  { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
  { x: 1, y: 1 }, { x: -1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: -1 },
];

export function occupiedByCombatants(state: EncounterState, only?: (c: Combatant) => boolean): Set<string> {
  const occupied = new Set<string>();
  for (const c of Object.values(state.combatants)) {
    if (c.status.dead || c.status.removed || c.kind === 'object') continue;
    if (only && !only(c)) continue;
    for (let dy = 0; dy < c.sizeCells; dy++) for (let dx = 0; dx < c.sizeCells; dx++) occupied.add(keyOf({ x: c.pos.x + dx, y: c.pos.y + dy }));
  }
  return occupied;
}

/** S10 (D12): the squares living creatures of the OTHER side stand on, when `side` has SEEN them — walls to a
 *  walker of that side (RC p.201: you cannot move through an enemy's space; the engine refuses the step, so the
 *  planner must not draw it). Allies' squares stay passable; an unseen enemy is not on the walker's map and does
 *  not shape its path (the engine's refusal on the step is the moment it is found — `exploreRefusal` below).
 *  The matrix's barbarian stood behind a next-room monster in a doorway and sent the same refused Explore
 *  twenty times because the path ran through it. */
export function enemyOccupied(state: EncounterState, side: Combatant['side']): Set<string> {
  return occupiedByCombatants(state, c => c.side !== side && !hiddenFromSide(state, c, side) && c.status.seenBy.includes(side));
}

/** S10 (D12): the engine refused an Explore because a square on its path holds a creature the walker had not
 *  seen ("step 3 to (17,20): that square is occupied by …"): the walk up to the square before it is the honest
 *  move — the walker stops there, in sight of what stood in the way, and the contact rules take over. Returns
 *  the truncated path, or null when the refusal was something else or nothing is left of the walk. */
export function exploreRefusal(path: Cell[], reasons: string[]): Cell[] | null {
  for (const r of reasons) {
    const m = /^step (\d+) to \((-?\d+),(-?\d+)\): that square is occupied by/.exec(r);
    if (!m) continue;
    const n = Number(m[1]) - 1;
    return n > 0 ? path.slice(0, n) : null;
  }
  return null;
}

/** 0.8.323 (Zf0zKx6RorrHZ004sWd6): the squares of the traps the party KNOWS about — a plate that was
 *  spotted, or sprang, and is still armed. A walker the host plans for (the hired companion following its seat, the
 *  sim's leader) goes around them when another way exists; the seat's own drag stays the player's to aim, and a trap
 *  nobody has seen is on nobody's map. Turrets are tokens with squares of their own and are not plates. */
export function knownTrapCells(state: EncounterState): Set<string> {
  const out = new Set<string>();
  for (const o of Object.values(state.objects)) {
    if (o.kind !== 'trap' || o.hidden || o.destroyed || !o.trap || !o.trap.armed || o.trap.trigger === 'initiative') continue;
    for (const c of o.cells) out.add(keyOf(c));
  }
  return out;
}

/** BFS from `from` to any cell in `goal`; returns the path (exclusive of
 *  the start) or null. Allies' squares are passable in the search but
 *  never a goal; enemies' squares are walls (S10, D12). `side` is the
 *  walker's side (the party's unless said otherwise). `avoid` (0.8.323)
 *  are squares the walker would rather not cross — the known traps — and
 *  are walls on a first pass only: when no path is left without them, the
 *  search runs again as if they were plain floor, so a plate in a one-wide
 *  corridor never strands a follower. */
export function explorePath(state: EncounterState, g: ExploreGraph, from: Cell, goal: Set<string>, opts: { side?: Combatant['side']; avoid?: Set<string> } = {}): Cell[] | null {
  const occupied = occupiedByCombatants(state);
  const hostile = enemyOccupied(state, opts.side ?? 'party');
  const search = (avoid: Set<string> | null): Cell[] | null => {
    const prev = new Map<string, string | null>();
    const start = keyOf(from);
    prev.set(start, null);
    const queue: Cell[] = [from];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const ck = keyOf(cur);
      if (goal.has(ck) && ck !== start && !occupied.has(ck)) {
        const path: Cell[] = [];
        let k: string | null = ck;
        while (k && k !== start) { const [x, y] = k.split(',').map(Number); path.push({ x, y }); k = prev.get(k) ?? null; }
        return path.reverse();
      }
      for (const d of DIRS) {
        const to = { x: cur.x + d.x, y: cur.y + d.y };
        const tk = keyOf(to);
        if (prev.has(tk)) continue;
        if (hostile.has(tk)) continue;
        if (avoid && avoid.has(tk)) continue;
        const step = exploreStepOk(g, cur, to);
        if (!step.ok) continue;
        prev.set(tk, ck);
        queue.push(to);
      }
      if (queue.length > 20000) break;
    }
    return null;
  };
  if (opts.avoid && opts.avoid.size > 0 && !opts.avoid.has(keyOf(from))) {
    const clear = search(opts.avoid);
    if (clear) return clear;
  }
  return search(null);
}

/** Truncate a walk so it never ENDS on an occupied square (the engine
 *  lets you pass through allies, never stop on them). */
export function trimToFreeEnd(state: EncounterState, walk: Cell[]): Cell[] {
  const occupied = occupiedByCombatants(state);
  const out = [...walk];
  while (out.length && occupied.has(keyOf(out[out.length - 1]))) out.pop();
  return out;
}

/** One follower's step toward the leader while exploring: an `Explore`
 *  of up to its speed along a door-aware path, stopping short of closed
 *  doors; null when it is already within 2 squares or has no path. Call
 *  it per follower AFTER the previous one moved — a path planned from a
 *  stale picture ends on a square an ally just took (the engine rejects
 *  ending on an occupied square). */
export function followerExploreCommand(
  state: EncounterState, leaderId: CombatantId, followerId: CombatantId, avoidDoors?: Set<string>,
  /** 0.8.348 (w4XWsCKOQ0cOTgyROBEm, lane G-GEN): the squares the leader just walked (an `Explore` path, in order).
   *  0.8.354 (riuKjlpJEecMynGdq2rK #2 — "setting its follow distance … to 1+ if I anticipate getting swarmed in
   *  the door and wanting to use a close burst 1 targeting all creatures"): `gap` — the squares the follower keeps
   *  BETWEEN itself and its hero (0 = right behind, as before; `FOLLOW_GAP_MAX` at most). */
  opts: { trail?: Cell[]; gap?: number } = {},
): { command: Command; rationale: string } | null {
  const lead = state.combatants[leaderId];
  const me = state.combatants[followerId];
  if (!lead || !me || me.status.dead || me.status.removed || !isConscious(me)) return null;
  const gap = followGapOf(opts.gap);
  const apart = Math.max(Math.abs(me.pos.x - lead.pos.x), Math.abs(me.pos.y - lead.pos.y));
  const g = exploreGraph(state, avoidDoors);
  const avoid = knownTrapCells(state);
  let p: Cell[] | null = null;
  // 0.8.348 (w4XWsCKOQ0cOTgyROBEm): ONE STEP BEHIND. Given the leader's trail, the follower makes for the square the
  // leader passed through last — then the one before it, for a second follower whose first choice is taken — so it
  // walks the hero's own road a step behind rather than to whichever square near the hero is closest. A follower
  // already beside its hero stays put; with no trail square to reach, the old rule (anywhere within 2) applies.
  const trail = opts.trail ?? [];
  if (trail.length >= 2 + gap) {
    if (apart <= 1 + gap) return null;
    const leadKey = keyOf(lead.pos), mine = keyOf(me.pos);
    // (With a gap, the square the hero stood on `gap` steps earlier still: its road, that much farther back.)
    for (let i = trail.length - 2 - gap; i >= Math.max(0, trail.length - 4 - gap) && !p; i--) {
      const k = keyOf(trail[i]);
      if (k === leadKey || avoid.has(k)) continue;   // never aim for a known trap the hero chose to cross
      if (k === mine) return null;   // already on the hero's road, a step or two behind
      p = explorePath(state, g, me.pos, new Set([k]), { side: me.side, avoid });
    }
  }
  if (!p) {
    if (apart <= 2 + gap) return null;
    const near = new Set<string>();
    // Anywhere within 2 squares of the hero — with a gap, the ring that far out and no nearer.
    const far = 2 + gap;
    for (let dy = -far; dy <= far; dy++) for (let dx = -far; dx <= far; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) <= gap) continue;
      near.add(keyOf({ x: lead.pos.x + dx, y: lead.pos.y + dy }));
    }
    // 0.8.323: a follower plans around the traps the party has seen — the War Chanter had walked onto a
    // spotted plate that lay on the first shortest route to its seat's hero.
    p = explorePath(state, g, me.pos, near, { side: me.side, avoid });
  }
  if (!p || p.length === 0) return null;
  let mine: Cell[] = [];
  let c0: Cell = { x: me.pos.x, y: me.pos.y };
  for (const step of p) {
    const chk = exploreStepOk(g, c0, step);
    if (chk.door && chk.door.state !== 'open') {
      // 0.8.351 (lane O-GEN; w4XWsCKOQ0cOTgyROBEm — "the companion stops at closed doors"): a closed door the follower
      // stands at (its first step crosses it) it OPENS — the host plans again from the fresh state and it walks through.
      // A locked or warded door still stops it, short of the door, as before. Further along, it walks up to the door.
      if (mine.length === 0 && chk.door.state === 'closed' && !chk.door.warded && doorInReach(chk.door, me)) {
        return { command: { type: 'OpenDoor', actorId: me.id, doorId: chk.door.id }, rationale: `${me.name} opens the door to follow` };
      }
      // 0.8.353 (lane O-GEN2): a LOCKED door it stands at, it tries to pick (Thievery vs the lock's DC — out of a fight a
      // try costs nothing but the roll, so the host's follow step tries again on the hero's next step); a lock it cannot
      // pick at all, or a warded door, it waits at for a hero.
      if (mine.length === 0 && chk.door.state === 'locked' && !chk.door.warded && doorInReach(chk.door, me) && followerCanPick(me, chk.door)) {
        return { command: { type: 'PickLock', actorId: me.id, doorId: chk.door.id }, rationale: `${me.name} picks the lock to follow (Thievery vs DC ${chk.door.lockDc ?? 20})` };
      }
      break;
    }
    mine.push(step); c0 = step;
    if (mine.length >= Math.max(1, me.speed)) break;
  }
  // 0.8.354: with a gap it never ends nearer its hero than that (a road that bends back toward the hero, a short step).
  while (gap > 0 && mine.length && Math.max(Math.abs(mine[mine.length - 1].x - lead.pos.x), Math.abs(mine[mine.length - 1].y - lead.pos.y)) <= gap) mine.pop();
  mine = trimToFreeEnd(state, mine);
  if (!mine.length) return null;
  return { command: { type: 'Explore', actorId: me.id, path: mine }, rationale: gap > 0 ? `${me.name} follows, ${gap} square${gap === 1 ? '' : 's'} back` : `${me.name} follows` };
}

/** 0.8.354 (riuKjlpJ #2): the most squares a follower may be told to hang back, and a setting made safe. */
export const FOLLOW_GAP_MAX = 3;
export function followGapOf(raw: unknown): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) ? Math.max(0, Math.min(FOLLOW_GAP_MAX, n)) : 0;
}
/** The words for a follow distance ("right behind you", "1 square back"). */
export function followGapLabel(gap: number): string {
  const g = followGapOf(gap);
  return g === 0 ? 'right behind you' : `${g} square${g === 1 ? '' : 's'} back`;
}

/** S10 (D2, w4XWsCKOQ0cOTgyROBEm): the party members a SEAT's exploration step drags along — every brain-controlled
 *  party creature that holds its own turn (the hired companion, a bot hero), nearest to the leader first so the far
 *  ones path around the near ones. Summons and owned creatures (a spirit, a beast) ride their owner's own rules.
 *  The live host calls `followerExploreCommand` for each in this order, from the fresh state after every step. */
export function brainFollowerIds(state: EncounterState, leaderId: CombatantId): CombatantId[] {
  const lead = state.combatants[leaderId];
  if (!lead) return [];
  // 0.8.291 (Discord): the hired companion BELONGS to the seat that brought it
  // (`ownerId`, S7), and `partyMembers` drops every owned creature — so the Shield Sister stood at the entrance
  // through the whole exploration and spent the first fight catching up. An owned creature that holds its own
  // turn and moves on its own (not a shared-movement animal, which rides the owner's wake) follows like a bot hero.
  return partyHeroes(state)
    .filter(c => c.id !== leaderId && c.controller === 'brain' && !c.status.dead && !c.status.removed
      && (!c.ownerId || (c.companion?.acts === 'ownTurn' && !c.companion?.sharedMovement)))
    .sort((a, b) => {
      const da = Math.max(Math.abs(a.pos.x - lead.pos.x), Math.abs(a.pos.y - lead.pos.y));
      const db = Math.max(Math.abs(b.pos.x - lead.pos.x), Math.abs(b.pos.y - lead.pos.y));
      return da - db || byCodePoint(a.id, b.id);
    })
    .map(c => c.id);
}
