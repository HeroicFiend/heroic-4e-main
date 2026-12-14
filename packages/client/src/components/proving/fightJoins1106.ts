/**
 * 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG — "This seemed like an unusually difficult first room. Are monsters
 * from the 2nd room wandering in?"; Nov 6 decision 17): a room that JOINS a fight already going is said out loud.
 *
 * How a room joins (engine rules, unchanged here): a patrol that sees a hero, or is seen, wakes its whole home room
 * (`alertRoomOf` — the walker is a member of its home garrison), and a room woken while a fight is going joins that fight
 * (`alertCombatants` → initiative, into the order). The host follows the engine's `Alerted` events: the first room woken
 * opens a fight, every other room woken before the party is exploring again joined it. Each join is written to the
 * proving block (`joins`, keyed by the fight's own room) so every seat's room card and the run summary read the same.
 *
 * Pure helpers; useDelveRun calls them from its event loop and its HUD model.
 */
import type { EncounterEvent, EncounterState } from '@heroic4e/shared/combat/types.js';
import type { ProvingBlock, ProvingJoin } from '@heroic4e/shared/proving/runTypes.js';

type Pb = Pick<ProvingBlock, 'rooms' | 'engineRooms' | 'engineSide' | 'side' | 'joins'>;

/** The fight the host is following: its own room (the first woken) and the rooms that joined it. */
export interface FightLedger { own: string | null; joined: Set<string> }

export function newFightLedger(): FightLedger {
  return { own: null, joined: new Set() };
}

/** The `joins` key for an engine room: 'r1'..'r3' (delve order), 'side', or null for any other room. */
export function joinKeyOf(pb: Pb | null | undefined, roomId: string): string | null {
  const i = pb?.engineRooms?.indexOf(roomId) ?? -1;
  if (i >= 0) return `r${i + 1}`;
  if (pb?.engineSide && pb.engineSide === roomId) return 'side';
  return null;
}

/** "Room 2", "the side chamber", or "a garrison" (a room the delve does not number). */
export function roomLabelOf(pb: Pb | null | undefined, roomId: string): string {
  const key = joinKeyOf(pb, roomId);
  if (key === 'side') return 'the side chamber';
  if (key) return pb?.rooms.find(r => r.order === Number(key.slice(1)))?.label ?? `Room ${key.slice(1)}`;
  return 'a garrison';
}

/** A room's planned XP: its room record's (or the side chamber's). */
export function roomPlannedXp(pb: Pb | null | undefined, roomId: string): number {
  const key = joinKeyOf(pb, roomId);
  if (key === 'side') return pb?.side?.xp ?? 0;
  if (key) return pb?.rooms.find(r => r.order === Number(key.slice(1)))?.xp ?? 0;
  return 0;
}

/**
 * Feed one engine event to the ledger. Returns the join to announce when a room was woken into a fight already going
 * (with the fight's own room id), else null. A fight ends when the party explores again or the encounter ends.
 */
export function noteFightEvent(
  ledger: FightLedger, e: Pick<EncounterEvent, 'body' | 'round'>, state: EncounterState, pb: Pb | null | undefined,
): (ProvingJoin & { ownRoomId: string }) | null {
  const b = e.body;
  if (b.type === 'PhaseChanged') {
    if (b.to === 'exploration' || b.to === 'ended') { ledger.own = null; ledger.joined.clear(); }
    return null;
  }
  if (b.type === 'EncounterEnded') { ledger.own = null; ledger.joined.clear(); return null; }
  if (b.type !== 'Alerted' || !b.roomId) return null;
  if (!ledger.own) { ledger.own = b.roomId; return null; }
  if (b.roomId === ledger.own || ledger.joined.has(b.roomId)) return null;
  ledger.joined.add(b.roomId);
  const room = state.battlefield.rooms.find(r => r.id === b.roomId);
  const ids = room?.members ?? b.combatantIds;
  const patrol: string[] = [], others: string[] = [];
  for (const id of ids) {
    const c = state.combatants[id];
    if (!c || c.side !== 'enemy' || c.kind === 'object' || c.status.removed) continue;
    (c.patrol ? patrol : others).push(c.name);
  }
  return {
    ownRoomId: ledger.own, roomId: b.roomId, label: roomLabelOf(pb, b.roomId), xp: roomPlannedXp(pb, b.roomId),
    patrol, others, round: Math.max(1, e.round),
  };
}

/** A host that comes back mid-fight: the rooms awake now are the fight — the earliest in delve order its own. */
export function ledgerFromState(state: EncounterState | null | undefined, pb: Pb | null | undefined): FightLedger {
  const ledger = newFightLedger();
  if (!state || (state.phase !== 'combat' && state.phase !== 'surprise')) return ledger;
  const order = [...(pb?.engineRooms ?? []), ...(pb?.engineSide ? [pb.engineSide] : [])];
  const awake = state.battlefield.rooms.filter(r => r.status === 'alerted' && r.members.length)
    .map(r => r.id).sort((a, b) => (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b)) || (a < b ? -1 : a > b ? 1 : 0));
  if (awake.length) { ledger.own = awake[0]; for (const id of awake.slice(1)) ledger.joined.add(id); }
  return ledger;
}

/** The planned XP of a fight's own room and the XP that fought in it (its own plus every room that joined). */
export function foughtXp(pb: Pb | null | undefined, ownRoomId: string, extra: ProvingJoin[] = []): { planned: number; fought: number; joins: ProvingJoin[] } {
  const key = joinKeyOf(pb, ownRoomId);
  const joins = [...((key ? pb?.joins?.[key] : null) ?? [])];
  for (const j of extra) if (!joins.some(x => x.roomId === j.roomId)) joins.push(j);
  const planned = roomPlannedXp(pb, ownRoomId);
  return { planned, fought: planned + joins.reduce((s, j) => s + j.xp, 0), joins };
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const names = (list: string[]): string => list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/** What one join adds, in a phrase: "Room 2's patrol, Bloodmonger Wolf, joined and the rest of Room 2 came with it". */
export function joinPhrase(j: ProvingJoin): string {
  if (j.patrol.length) {
    return `${j.label}'s patrol, ${names(j.patrol)}, joined${j.others.length ? ` and the rest of ${j.label} came with it` : ''}`;
  }
  return `${j.label}'s garrison joined`;
}

/** The log line when a room joins: who came, and what the fight is worth now against what was planned. */
export function joinLogLine(pb: Pb | null | undefined, join: ProvingJoin & { ownRoomId: string }): string {
  const { planned, fought } = foughtXp(pb, join.ownRoomId, [join]);
  const own = roomLabelOf(pb, join.ownRoomId);
  const who = join.patrol.length
    ? `A patrol from the hall has joined the fight — ${names(join.patrol)}, from ${join.label}${join.others.length ? `, and the rest of ${join.label} came with it (${names(join.others)})` : ''}.`
    : `${cap(join.label)}'s garrison has joined the fight (${names(join.others)}).`;
  const sum = planned > 0 ? ` ${cap(own)}'s fight is now ${fought.toLocaleString('en-US')} XP of monsters against the ${planned.toLocaleString('en-US')} XP planned for it.` : '';
  return `${who}${sum}`;
}

/**
 * The room card's line while a fight that a room joined is still going: null when no room joined the fight on now.
 * `statusOf` reads a room's status off the view (every seat sees the same).
 */
export function joinedFightLine(pb: Pb | null | undefined, statusOf: (roomId: string) => string | undefined): string | null {
  const ids = [...(pb?.engineRooms ?? []), ...(pb?.engineSide ? [pb.engineSide] : [])];
  for (const own of ids) {
    const key = joinKeyOf(pb, own);
    const joins = key ? pb?.joins?.[key] : null;
    if (!joins?.length) continue;
    if (statusOf(own) !== 'alerted' && !joins.some(j => statusOf(j.roomId) === 'alerted')) continue;
    const { planned, fought } = foughtXp(pb, own);
    const what = joins.map(j => j.patrol.length ? `a patrol from the hall has joined the fight (${names(j.patrol)})${j.others.length ? `, and ${j.label} came with it` : ''}` : `${j.label} has joined the fight`).join('; ');
    return `${cap(what)} — ${fought.toLocaleString('en-US')} XP of monsters against ${roomLabelOf(pb, own)}'s ${planned.toLocaleString('en-US')} planned.`;
  }
  return null;
}

/**
 * The run summary's difficulty lines: per main room fought, the XP planned against the XP that fought ("Room 1: 450 XP
 * planned, 875 XP fought (a patrol from the hall joined …)"); a room that joined another's fight says so; a room never
 * reached is left out. The side chamber is listed only when a room joined its fight.
 */
export function difficultyLines(pb: Pb | null | undefined, statusOf: (roomId: string) => string | undefined): string[] {
  const out: string[] = [];
  const rooms = pb?.engineRooms ?? [];
  const joinedInto = new Map<string, string>();
  for (const own of [...rooms, ...(pb?.engineSide ? [pb.engineSide] : [])]) {
    const key = joinKeyOf(pb, own);
    for (const j of (key ? pb?.joins?.[key] : null) ?? []) if (!joinedInto.has(j.roomId)) joinedInto.set(j.roomId, own);
  }
  const line = (own: string): string | null => {
    const label = cap(roomLabelOf(pb, own));
    const into = joinedInto.get(own);
    const key = joinKeyOf(pb, own);
    const joins = (key ? pb?.joins?.[key] : null) ?? [];
    if (into && !joins.length) return `${label}: fought inside ${roomLabelOf(pb, into)}'s fight (its ${roomPlannedXp(pb, own).toLocaleString('en-US')} XP is counted there).`;
    const s = statusOf(own);
    if (!joins.length && s !== 'alerted' && s !== 'cleared') return null;
    const { planned, fought } = foughtXp(pb, own);
    return `${label}: ${planned.toLocaleString('en-US')} XP planned, ${fought.toLocaleString('en-US')} XP fought${joins.length ? ` (${joins.map(joinPhrase).join('; ')})` : ''}.`;
  };
  for (const id of rooms) { const l = line(id); if (l) out.push(l); }
  if (pb?.engineSide && pb.joins?.side?.length) { const l = line(pb.engineSide); if (l) out.push(l); }
  return out;
}

/**
 * The Start log's patrol line: how many patrols the dungeon has, where they come from, and that they can join a fight.
 * `budgetShare` (generator v15+, `patrolBudget.share`): the share of the first room's XP a patrol in earshot of its fight
 * may bring — a patrol's whole room counts, so in practice none walks where that fight can be heard.
 */
export function patrolStartLine(patrols: ReadonlyArray<{ roomId: number; tokenIds: string[] }> | null | undefined, rooms: ReadonlyArray<{ roomId: number; label: string }>, budgetShare: number | null): string | null {
  const list = (patrols ?? []).filter(p => p.tokenIds.length);
  if (!list.length) return budgetShare != null ? "No patrols walk this dungeon's halls — every garrison keeps to its room." : null;
  const from = list.map(p => rooms.find(r => r.roomId === p.roomId)?.label ?? 'a garrison');
  const walkers = list.reduce((s, p) => s + p.tokenIds.length, 0);
  return `This dungeon has ${list.length === 1 ? 'one patrol' : `${list.length} patrols`} (${walkers} guard${walkers === 1 ? '' : 's'} walking the halls, from ${names(from)}). `
    + 'A patrol that sees you, or that you see, wakes its whole room, and that room joins any fight already going.'
    + (budgetShare != null ? ` A patrol whose room is worth more than ${Math.round(budgetShare * 100)}% of the first room's monsters never walks where the first room's fight can be heard.` : '');
}
