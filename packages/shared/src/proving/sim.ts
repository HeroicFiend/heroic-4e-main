/**
 * Proving Grounds — the host loop, headless (§3.19 sim battery).
 *
 * `runEncounter` drives an EncounterSetup through the real engine exactly
 * the way the delve host will: StartEncounter, then — while exploring —
 * walk the party toward the next uncleared room and open its door; while
 * in combat, hand every turn to the brain (monsters) or the hero bot
 * (party), answer decisions, EndTurn; between rooms apply the delve
 * policy (potions, milestone after room 2, short rests with surge
 * spending). Nothing here touches rules: every change of state is an
 * engine command, so a sim run is a replayable command log.
 *
 * Two fixtures ship with it: `buildSyntheticDelve` (three rooms in a
 * corridor, budgeted by budget.ts and populated with quick kits) for the
 * balance sweep, and `arenaSetup` for table-mode fights. Whole Forge
 * delves come through mapToEncounter.ts.
 */

import type {
  Battlefield, Cell, Combatant, Command, DoorDef, EncounterEvent, EncounterOptions, EncounterSetup, EncounterState,
  EngineRng, MonsterSetup, PcSetup, Position, RoomDef,
} from '../combat/types.js';
import { createEncounter, execute } from '../combat/engine.js';
import { seededRng } from '../combat/rng.js';
import { doorEdges, keyOf } from '../combat/geometry.js';
import { mulberry32, seedFrom, type Rng } from './rng.js';
import { monsterPlaybook, runBrainTurn, commandSignature, type PlaybookFor } from './brain.js';
import { heroPlaybookFor } from './heroBot.js';
import { roomSlots, tierConfig, type DoctrineKnobs, type ProvingTier } from './budget.js';
import { quickMonsterSetup, type QuickRole } from './monsterKits.js';
import {
  exploreGraph, explorePath, exploreStepOk, knownTrapCells, trimToFreeEnd, partyHeroes, isConscious, partyHpFraction,
  roomClearedCommands, shouldRest, restSurgeCommand, followerExploreCommand, exploreRefusal,
  type DelvePolicy,
} from './hostLoop.js';

// ── Options and results ───────────────────────────────────────────────────

export const simPlaybookFor: PlaybookFor = (c) => (c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role));

export interface SimOptions {
  seed: number;
  /** Safety cap on brain turns (default 800). */
  maxTurns?: number;
  playbookFor?: PlaybookFor;
  /** Present for delves: rests, potions, milestone, room order. */
  delve?: DelvePolicy;
  keepEvents?: boolean;
  trace?: boolean;
}

export interface SimCommandRecord { round: number; actorId: string; type: Command['type']; signature: string; rationale?: string; legal: boolean; reasons?: string[] }

export interface SimResult {
  outcome: 'victory' | 'wipe' | 'retreat' | 'stalemate';
  /** Combat rounds fought (summed across rooms). */
  rounds: number;
  roomsCleared: number;
  surgesSpent: number;
  /** Party members that dropped to 0 hp at least once. */
  knockouts: number;
  /** Brain commands the engine rejected (must be 0). */
  rejected: number;
  /** Turns started for unalerted combatants (must be 0). */
  unalertedTurns: number;
  commands: SimCommandRecord[];
  events: EncounterEvent[];
  state: EncounterState;
  /** Determinism digest: same seed → same digest. */
  digest: string;
  partyHpFraction: number;
  explorationTicks: number;
  turns: number;
  notes: string[];
}

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

// Exploration pathing lives in hostLoop.ts (shared with the live host).

// ── The host loop ─────────────────────────────────────────────────────────

interface Loop {
  state: EncounterState;
  engineRng: EngineRng;
  brainRng: Rng;
  events: EncounterEvent[];
  commands: SimCommandRecord[];
  rejected: number;
  opts: SimOptions;
  playbookFor: PlaybookFor;
  notes: string[];
  roomsHandled: Set<string>;
  restsRemaining: number;
  knockedOut: Set<string>;
  stuck: number;
  /** Lock attempts per door; after enough failures the party looks elsewhere. */
  doorFails: Map<string, number>;
}

const MAX_DOOR_ATTEMPTS = 6;

function avoidedDoors(L: Loop): Set<string> {
  const out = new Set<string>();
  for (const [id, n] of L.doorFails) if (n >= MAX_DOOR_ATTEMPTS) out.add(id);
  return out;
}

function run(L: Loop, cmd: Command, rationale?: string): boolean {
  const res = execute(L.state, cmd, L.engineRng);
  L.state = res.state;
  if (L.opts.keepEvents) L.events.push(...res.events);
  for (const e of res.events) {
    if (e.body.type === 'Dying' && L.state.combatants[e.body.combatantId]?.side === 'party') L.knockedOut.add(e.body.combatantId);
  }
  L.commands.push({ round: L.state.round, actorId: cmd.actorId, type: cmd.type, signature: commandSignature(cmd), legal: res.legality.legal, ...(L.opts.trace && rationale ? { rationale } : {}), ...(res.legality.legal ? {} : { reasons: res.legality.reasons }) });
  if (!res.legality.legal) L.rejected += 1;
  return res.legality.legal;
}

const heroes = partyHeroes;
const conscious = isConscious;

/** Between rooms: potions, milestone, rest. Returns true when it issued commands. */
function delvePolicy(L: Loop): boolean {
  const d = L.opts.delve;
  if (!d) return false;
  let acted = false;
  const cleared = L.state.history.thisEncounter.roomsCleared;
  d.rooms.forEach((roomId, idx) => {
    if (!cleared.includes(roomId) || L.roomsHandled.has(roomId)) return;
    L.roomsHandled.add(roomId);
    const roomNo = idx + 1;
    for (const cmd of roomClearedCommands(L.state, d, roomNo)) { run(L, cmd); acted = true; }
    if (shouldRest(L.state, d, roomNo, L.restsRemaining)) {
      L.restsRemaining -= 1;
      run(L, { type: 'ShortRest', actorId: 'host' });
      for (const h of heroes(L.state)) {
        let guard = 0;
        while (guard++ < 6) {
          const cmd = restSurgeCommand(L.state, h.id);
          if (!cmd || !run(L, cmd)) break;
        }
      }
      L.notes.push(`rest after room ${roomNo}`);
      acted = true;
    }
  });
  return acted;
}

/** One exploration step for the party: the leader walks toward the next
 *  uncleared combat room (opening doors), the others keep up. Returns
 *  false when nothing can be done (all rooms cleared or no path). */
function exploreStep(L: Loop): boolean {
  const s = L.state;
  const d = L.opts.delve;
  const g = exploreGraph(s, avoidedDoors(L));
  const party = heroes(s).filter(conscious);
  if (party.length === 0) return false;
  const targetRooms = (d ? d.rooms : s.battlefield.rooms.map(r => r.id))
    .map(id => s.battlefield.rooms.find(r => r.id === id))
    .filter((r): r is RoomDef => !!r && r.status !== 'cleared' && r.members.some(m => { const c = s.combatants[m]; return c && c.side === 'enemy' && !c.status.dead && !c.status.removed; }));
  if (targetRooms.length === 0) return false;
  const leader = party[0];
  const goal = new Set(targetRooms[0].cells);
  // 0.8.323: the bot leader, like a follower, walks around the traps the party has already seen when it can.
  const path = explorePath(s, g, leader.pos, goal, { avoid: knownTrapCells(s) });
  if (!path || path.length === 0) { L.notes.push(`no path from ${keyOf(leader.pos)} to ${targetRooms[0].id}`); return false; }
  // Walk until a closed door blocks the way or the leader's speed is spent.
  let cur: Cell = { x: leader.pos.x, y: leader.pos.y };
  let walk: Cell[] = [];
  let door: DoorDef | null = null;
  for (const step of path) {
    const chk = exploreStepOk(g, cur, step);
    if (chk.door && chk.door.state !== 'open') { door = chk.door; break; }
    walk.push(step);
    cur = step;
    if (walk.length >= Math.max(1, leader.speed)) break;
  }
  walk = trimToFreeEnd(s, walk);
  let acted = false;
  if (walk.length > 0) {
    acted = run(L, { type: 'Explore', actorId: leader.id, path: walk }, `${leader.name} explores`);
    // S10 (D12): a creature the party had not seen stands on the walk — stop short of it (the engine's
    // refusal names the step); contact does the rest. One retry; a second refusal counts as stuck.
    if (!acted) {
      const last = L.commands[L.commands.length - 1];
      const shorter = exploreRefusal(walk, last?.reasons ?? []);
      if (shorter) acted = run(L, { type: 'Explore', actorId: leader.id, path: shorter }, `${leader.name} stops short of something in the way`);
    }
    if (L.state.phase !== 'exploration') return true;
  }
  if (door && walk.length === 0) {
    // Whoever stands at the door opens it: the leader when it is in a
    // flank, else the ally already crowding the doorway.
    const inFlank = (h: Combatant): boolean => {
      // An edge door is worked from its flank squares (a double door: any of its four); a door that occupies
      // squares of its own, from beside them.
      const cheb = (c: { x: number; y: number }): number => Math.max(Math.abs(c.x - h.pos.x), Math.abs(c.y - h.pos.y));
      return doorEdges(door!).some(e => cheb(e.a) === 0 || cheb(e.b) === 0) || door!.cells.some(c => cheb(c) <= 1);
    };
    const opener = [L.state.combatants[leader.id], ...party.slice(1).map(h => L.state.combatants[h.id])].find(h => h && inFlank(h));
    if (opener) {
      const fails = L.doorFails.get(door.id) ?? 0;
      const cmd: Command = door.state === 'locked'
        ? (fails % 2 === 0 ? { type: 'PickLock', actorId: opener.id, doorId: door.id } : { type: 'ForceDoor', actorId: opener.id, doorId: door.id })
        : { type: 'OpenDoor', actorId: opener.id, doorId: door.id };
      acted = run(L, cmd, `${opener.name} opens ${door.id}`) || acted;
      const after = L.state.battlefield.doors.find(x => x.id === door.id);
      if (after && after.state !== 'open') L.doorFails.set(door.id, fails + 1);
      if (L.state.phase !== 'exploration') return true;
    }
  }
  // Followers close up on the leader, one at a time from the fresh state.
  for (const h of party.slice(1)) {
    const f = followerExploreCommand(L.state, leader.id, h.id, avoidedDoors(L));
    if (!f) continue;
    acted = run(L, f.command, f.rationale) || acted;
    if (L.state.phase !== 'exploration') return true;
  }
  return acted;
}

export function runEncounter(setup: EncounterSetup, opts: SimOptions): SimResult {
  const L: Loop = {
    state: createEncounter(setup),
    engineRng: seededRng(opts.seed, 'dice'),
    brainRng: mulberry32(seedFrom(opts.seed, 'brain')),
    events: [], commands: [], rejected: 0, opts,
    playbookFor: opts.playbookFor ?? simPlaybookFor,
    notes: [], roomsHandled: new Set(), restsRemaining: opts.delve?.restsRemaining ?? 0, knockedOut: new Set(), stuck: 0, doorFails: new Map(),
  };
  run(L, { type: 'StartEncounter', actorId: 'host' });
  const maxTurns = opts.maxTurns ?? 800;
  let turns = 0;
  let rounds = 0;
  let lastRoundKey = '';
  let unalertedTurns = 0;
  let guard = 0;
  while (L.state.phase !== 'ended' && guard++ < maxTurns * 4) {
    const s = L.state;
    if (s.phase === 'exploration' || s.phase === 'cleared') {
      const handled = delvePolicy(L);
      if (handled) continue;
      const moved = exploreStep(L);
      if (!moved) {
        L.stuck += 1;
        if (L.stuck > 3) {
          // Every target room cleared (side rooms are optional) or no path.
          const anyTarget = (opts.delve?.rooms ?? s.battlefield.rooms.map(r => r.id)).some(id => { const r = s.battlefield.rooms.find(x => x.id === id); return r && r.status !== 'cleared'; });
          run(L, { type: 'EndEncounter', actorId: 'host', outcome: anyTarget ? 'manual' : 'victory' });
          if (anyTarget) L.notes.push('exploration stuck');
          break;
        }
      } else L.stuck = 0;
      continue;
    }
    if (s.phase === 'combat' || s.phase === 'surprise') {
      const id = s.turnIndex >= 0 ? s.order[s.turnIndex] : null;
      if (!id) { run(L, { type: 'EndEncounter', actorId: 'host', outcome: 'manual' }); L.notes.push('no active turn in combat'); break; }
      const actor = s.combatants[id];
      const roundKey = `${s.history.thisEncounter.roomsCleared.length}:${s.round}`;
      if (roundKey !== lastRoundKey) { rounds += 1; lastRoundKey = roundKey; }
      if (actor && !actor.status.alerted) unalertedTurns += 1;
      turns += 1;
      if (turns > maxTurns) { run(L, { type: 'EndEncounter', actorId: 'host', outcome: 'manual' }); L.notes.push('turn cap'); break; }
      const res = runBrainTurn(L.state, id, L.engineRng, L.brainRng, L.playbookFor);
      L.state = res.state;
      if (opts.keepEvents) L.events.push(...res.events);
      for (const e of res.events) if (e.body.type === 'Dying' && L.state.combatants[e.body.combatantId]?.side === 'party') L.knockedOut.add(e.body.combatantId);
      for (const c of res.commands) L.commands.push({ round: L.state.round, actorId: id, type: c.command.type, signature: commandSignature(c.command), legal: c.legal, ...(opts.trace ? { rationale: c.rationale } : {}), ...(c.legal ? {} : { reasons: c.reasons }) });
      L.rejected += res.rejected;
      // Safety: a turn that did not advance (a suspended decision nobody answered) is ended by the host.
      const after = L.state;
      const stillId = after.turnIndex >= 0 ? after.order[after.turnIndex] : null;
      if (stillId === id && (after.phase === 'combat' || after.phase === 'surprise')) {
        for (const d of [...after.pendingDecisions]) run(L, { type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
        if (!run(L, { type: 'EndTurn', actorId: id }, 'host ends a stalled turn')) { run(L, { type: 'EndEncounter', actorId: 'host', outcome: 'manual' }); L.notes.push(`stalled on ${id}`); break; }
      }
      continue;
    }
    break;
  }
  const state = L.state;
  const outcome: SimResult['outcome'] = state.outcome === 'victory' ? 'victory' : state.outcome === 'wipe' ? 'wipe' : state.outcome === 'retreat' ? 'retreat' : 'stalemate';
  const digest = `${state.rngLog.length}:${fnv(L.commands.map(c => c.signature).join('|'))}:${fnv(state.rngLog.join(','))}`;
  return {
    outcome,
    rounds,
    roomsCleared: state.history.thisEncounter.roomsCleared.filter(r => !opts.delve || opts.delve.rooms.includes(r)).length,
    surgesSpent: state.history.thisEncounter.surgesSpent,
    knockouts: L.knockedOut.size,
    rejected: L.rejected,
    unalertedTurns,
    commands: L.commands,
    events: L.events,
    state,
    digest,
    partyHpFraction: partyHpFraction(state),
    explorationTicks: state.explorationTicks,
    turns,
    notes: L.notes,
  };
}

// ── Fixtures: arena and the synthetic delve ───────────────────────────────

export const DELVE_DEFAULT_OPTIONS: EncounterOptions = {
  mode: 'delve',
  exploration: true,
  autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true },
  knockOutPolicy: 'kill',
  reactionWindowMs: 0,
  autoPlayerReactions: true,
  autoWipe: true,
  stalemateRounds: 6,
  maxRounds: 30,
  monstersCoupDeGrace: false,
};

export const ARENA_DEFAULT_OPTIONS: EncounterOptions = {
  ...DELVE_DEFAULT_OPTIONS,
  exploration: false,
};

/** An open room with solid border walls and a short wall bar in the
 *  middle (enough terrain for LoS and pathing to matter). */
export function arenaBattlefield(width = 24, height = 18, terrain: { difficult?: string[]; hazard?: string[]; cover?: string[]; bar?: boolean } = {}): Battlefield {
  const blocked = new Set<string>();
  for (let x = 0; x < width; x++) { blocked.add(`${x},0`); blocked.add(`${x},${height - 1}`); }
  for (let y = 0; y < height; y++) { blocked.add(`0,${y}`); blocked.add(`${width - 1},${y}`); }
  if (terrain.bar !== false) { const midX = Math.floor(width / 2); for (let y = 4; y < height - 6; y++) blocked.add(`${midX},${y}`); }
  return {
    width, height, blocked: [...blocked],
    difficult: terrain.difficult ?? [], hazard: terrain.hazard ?? [], cover: terrain.cover ?? [], superiorCover: [],
    ...(terrain.hazard?.length ? { hazardDamage: Object.fromEntries(terrain.hazard.map(k => [k, { amount: 5, type: 'fire' }])) } : {}),
    doors: [], rooms: [],
  };
}

export function arenaSetup(seed: number, party: PcSetup[], monsters: MonsterSetup[], battlefield = arenaBattlefield(), options: Partial<EncounterOptions> = {}): EncounterSetup {
  return { seed, battlefield, combatants: [...party, ...monsters], objects: [], options: { ...ARENA_DEFAULT_OPTIONS, ...options } };
}

export interface SyntheticDelveOptions {
  seed: number;
  level: number;
  partySize: number;
  tier: ProvingTier;
  /** Builds the party for the spawn positions handed to it. */
  party: (positions: Position[]) => PcSetup[];
  options?: Partial<EncounterOptions>;
  /** Every third delve fields a leader kit; every fifth a bloodied-nuke brute (variety). */
  variety?: number;
  /** Doctrine overrides for the balance sweep. */
  knobs?: Partial<DoctrineKnobs>;
}

export interface SyntheticDelve {
  setup: EncounterSetup;
  policy: DelvePolicy;
  rooms: Array<{ id: string; xp: number; monsters: string[] }>;
}

const ROOM_W = 8, ROOM_H = 8, CORRIDOR = 3, ENTRANCE = 6;

/** Three 8×8 rooms east of a 6×6 entrance, joined by 3-square, two-wide
 *  corridors with a closed double door (two edge doors) at each room
 *  mouth — the party enters two abreast, like a Forge doorway rather than
 *  a murder hole; seeded terrain features; garrisons from `roomSlots`
 *  populated with quick kits. */
export function buildSyntheticDelve(o: SyntheticDelveOptions): SyntheticDelve {
  const rng = mulberry32(seedFrom(o.seed, 'synthetic', o.tier, o.partySize, o.level));
  const cfg = tierConfig(o.tier);
  const height = ROOM_H + 4;
  const entranceX0 = 1, entranceY0 = 3;
  const floor = new Set<string>();
  const rooms: RoomDef[] = [];
  const doors: DoorDef[] = [];
  for (let y = entranceY0; y < entranceY0 + ENTRANCE; y++) for (let x = entranceX0; x < entranceX0 + ENTRANCE; x++) floor.add(`${x},${y}`);
  rooms.push({ id: 'entrance', cells: [...floor], status: 'cleared', members: [] });
  const corridorY = entranceY0 + Math.floor(ENTRANCE / 2) - 1; // 5 (and 6: two wide)
  let x0 = entranceX0 + ENTRANCE; // corridor start
  const roomCells: Record<string, string[]> = {};
  for (let r = 1; r <= 3; r++) {
    for (let x = x0; x < x0 + CORRIDOR; x++) { floor.add(`${x},${corridorY}`); floor.add(`${x},${corridorY + 1}`); }
    const rx0 = x0 + CORRIDOR;
    const cells: string[] = [];
    for (let y = 2; y < 2 + ROOM_H; y++) for (let x = rx0; x < rx0 + ROOM_W; x++) { floor.add(`${x},${y}`); cells.push(`${x},${y}`); }
    const id = `room-${r}`;
    rooms.push({ id, cells, status: 'held', members: [] });
    roomCells[id] = cells;
    doors.push({ id: `door-${r}a`, cells: [], edge: { a: { x: rx0 - 1, y: corridorY }, b: { x: rx0, y: corridorY } }, state: 'closed', rooms: [id, id] });
    doors.push({ id: `door-${r}b`, cells: [], edge: { a: { x: rx0 - 1, y: corridorY + 1 }, b: { x: rx0, y: corridorY + 1 } }, state: 'closed', rooms: [id, id] });
    x0 = rx0 + ROOM_W;
  }
  const width = x0 + 1;
  const blocked: string[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (!floor.has(`${x},${y}`)) blocked.push(`${x},${y}`);

  // Terrain features (mirrors delve.ts v4): difficult blob, cover, a hazard.
  const difficult: string[] = [], cover: string[] = [], hazard: string[] = [];
  const taken = new Set<string>();
  const interior = (cells: string[]): string[] => cells.filter(k => { const [x, y] = k.split(',').map(Number); return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => floor.has(`${x + dx},${y + dy}`)) && y !== corridorY && y !== corridorY + 1; });
  const blob = (cells: string[], size: number, into: string[]): void => {
    const free = cells.filter(k => !taken.has(k));
    if (!free.length) return;
    const anchor = free[Math.floor(rng() * free.length)];
    const [ax, ay] = anchor.split(',').map(Number);
    const out = [anchor];
    const growth = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([dx, dy]) => `${ax + dx},${ay + dy}`).filter(k => free.includes(k));
    while (out.length < size && growth.length) out.push(growth.splice(Math.floor(rng() * growth.length), 1)[0]);
    for (const k of out) { taken.add(k); into.push(k); }
  };
  for (const r of rooms.slice(1)) {
    const cells = interior(r.cells);
    blob(cells, 2 + Math.floor(rng() * 3), difficult);
    if (rng() < 0.75) blob(cells, 1 + Math.floor(rng() * 2), cover);
  }

  // Garrisons.
  const monsters: MonsterSetup[] = [];
  const out: SyntheticDelve['rooms'] = [];
  const variety = o.variety ?? o.seed;
  const roles: QuickRole[] = ['brute', 'soldier', 'skirmisher', 'artillery', 'lurker', 'controller'];
  for (let r = 1; r <= 3; r++) {
    const id = `room-${r}`;
    const slots = roomSlots({ level: o.level, partySize: o.partySize, tier: o.tier, room: r as 1 | 2 | 3, rng, ...(o.knobs ? { knobs: o.knobs } : {}) });
    const free = roomCells[id].filter(k => !taken.has(k) && Number(k.split(',')[0]) >= Number(roomCells[id][0].split(',')[0]) + 2);
    const ids: string[] = [];
    let xp = 0;
    let firstStandard = true;
    for (const slot of slots) {
      for (let i = 0; i < slot.count; i++) {
        const level = slot.levelMin + Math.floor(rng() * (slot.levelMax - slot.levelMin + 1));
        const role: QuickRole = slot.groupRole === 'minion' ? (rng() < 0.5 ? 'skirmisher' : 'soldier') : roles[Math.floor(rng() * roles.length)];
        const spot = free.splice(Math.floor(rng() * Math.max(1, free.length)), 1)[0];
        if (!spot) break;
        const [x, y] = spot.split(',').map(Number);
        taken.add(spot);
        const mid = `${id}-${slot.groupRole[0]}${ids.length + 1}`;
        const kit = slot.groupRole === 'standard' && firstStandard && r === 2 && variety % 3 === 1 ? { leaderHeal: true }
          : slot.groupRole === 'elite' && variety % 5 === 4 ? { bloodiedNuke: true, minorJab: true } : {};
        if (slot.groupRole === 'standard') firstStandard = false;
        const m = quickMonsterSetup(level, role, slot.groupRole, { id: mid, pos: { x, y, elev: 0 }, roomId: id, alerted: false }, kit);
        monsters.push(m);
        ids.push(mid);
        xp += m.xp ?? 0;
      }
    }
    // A hazard after the monsters land (never under one).
    if (rng() < 0.6) blob(roomCells[id].filter(k => !taken.has(k) && interior([k]).length > 0), rng() < 0.4 ? 2 : 1, hazard);
    out.push({ id, xp, monsters: ids });
  }

  const spawn: Position[] = [];
  for (let i = 0; i < o.partySize; i++) spawn.push({ x: entranceX0 + 1 + (i % 3), y: entranceY0 + 1 + Math.floor(i / 3) * 2, elev: 0 });
  const party = o.party(spawn);
  const battlefield: Battlefield = {
    width, height, blocked, difficult, hazard, cover, superiorCover: [],
    hazardDamage: Object.fromEntries(hazard.map(k => [k, { amount: 5, type: 'fire' }])),
    doors, rooms,
  };
  const setup: EncounterSetup = {
    seed: o.seed, battlefield, combatants: [...party, ...monsters], objects: [],
    options: { ...DELVE_DEFAULT_OPTIONS, ...(o.options ?? {}) },
  };
  return {
    setup,
    policy: { tier: o.tier, rooms: out.map(r => r.id), restsRemaining: cfg.shortRests, potionRooms: [...cfg.potionRooms] },
    rooms: out,
  };
}

/** Run a delve (synthetic or converted) with its policy. */
export function runDelve(delve: { setup: EncounterSetup; policy: DelvePolicy }, opts: Omit<SimOptions, 'delve'>): SimResult {
  return runEncounter(delve.setup, { ...opts, delve: delve.policy });
}
