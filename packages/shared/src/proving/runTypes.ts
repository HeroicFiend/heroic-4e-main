/**
 * Proving Grounds — run lifecycle types, shared by the client composable
 * and the server submit/verify path.
 *
 * A run IS a campaign (`kind: 'proving'`): the whole VTT stack (session,
 * tokens, encounter, combat log, invite codes, member docs) is inherited
 * unchanged. This block rides on the campaign doc and is written by the
 * HOST only (host = dmUid, and campaign updates are DM-gated by rules).
 * Clones are discovered through member docs (characterIds[0]), never
 * through a host-written map — players can't write the campaign doc.
 */

export type ProvingMode = 'practice' | 'gauntlet';
export type ProvingRunState = 'lobby' | 'active' | 'complete' | 'wiped';

export interface ProvingRoomRecord {
  order: 1 | 2 | 3;
  label: string;
  difficulty: 'easy' | 'standard' | 'hard';
  /** Token ids spawned for this room (all hidden until the room starts). */
  tokenIds: string[];
  xp: number;
  loot: Array<{ name: string; note?: string }>;
  /** Rounds the room took, stamped by the host at room clear. */
  rounds?: number;
}

/** 0.8.353 (lane O-GEN3): one room that joined a fight already going. */
export interface ProvingJoin {
  /** The joining room's label ("Room 2", "the side chamber", "a garrison") and its engine room id. */
  label: string;
  roomId: string;
  /** Its planned XP (the room record's), and the names of its patrol walkers and of the rest of its garrison. */
  xp: number;
  patrol: string[];
  others: string[];
  /** The round it joined in. */
  round: number;
}

export interface ProvingResultSummary {
  roomsCleared: number;
  rounds: number;
  surgesSpent: number;
  /** Clones that hit 0 HP at least once during the delve. */
  knockouts: number;
  totalXp: number;
  /** The party chose to walk away (recorded as a loss with progress —
   *  keeps boards honest versus rage-quit ambiguity). */
  retreat?: boolean;
  /** 0.8.351 (lane O-GEN): the run's objective was USED (engine `ObjectUsed`; the server reads it off the replayed
   *  record). Worth `OBJECTIVE_POINTS` on the board. Absent = not used (and on every older run). */
  objectiveUsed?: boolean;
}

/** Optional side chamber (wave 2, DLV-3): a small bonus fight off the
 *  main path. Never required for progress — rooms-cleared scores the
 *  three main rooms only; the side pays XP and spoils. */
export interface ProvingSideRoom {
  roomId: number;
  tokenIds: string[];
  xp: number;
  cleared?: boolean;
}

/** Optional secret treasure room (wave 2): its door does not EXIST until
 *  found — the wall is solid to sight, light, and movement. A passive
 *  Perception success near the spot materializes the door (id below);
 *  found = that door is present on the map. */
export interface ProvingSecretRoom {
  roomId: number;
  /** Cells of the room, for the entry-reward sweep. */
  cells: string[];
  /** The door object to add to the map when found (serialized as built). */
  door: Record<string, unknown>;
  doorId: string;
  /** Approximate cell in front of the hidden door, for the sweep. */
  at: { x: number; y: number };
  dc: number;
  xp: number;
  entered?: boolean;
  /** Found (host-written on the engine): every client materializes the door. */
  found?: boolean;
}

/** 0.8.348 (lane G-GEN, Session G roadmap): the run's OPTIONAL objective — a spare room holding an altar, a prisoner
 *  or a chest. Reaching it (any party member standing in the room) is shown on the run card; it scores nothing on the
 *  board and bars nothing. Laid from generator v12 (practice delves, v12+ Gauntlet weeks). */
export interface ProvingObjective {
  roomId: number;
  /** 'lever' from generator v13 (0.8.351). */
  kind: 'altar' | 'prisoner' | 'chest' | 'lever';
  name: string;
  /** The run card's line ("Reach the defiled altar."). */
  line: string;
  cells: string[];
  at: { x: number; y: number };
  /** Host-written once, by the lease holder, when a party member first stands in the room. */
  reached?: boolean;
  reachedBy?: string | null;
  /** 0.8.351 (generator v13, lane O-GEN): the objective is an engine object (`DELVE_OBJECTIVE_ID`) the party USES while
   *  exploring (`UseObject`) — the treasure inside, rolled from the seed with the delve's chest model, and the board
   *  points (`OBJECTIVE_POINTS`). Absent on v12 objectives, which are only reached. */
  usable?: boolean;
  treasure?: Array<{ name: string; note?: string; entryId?: string | null; internalId?: string | null; level?: number | null; magicItemType?: string | null; itemSlot?: string | null }>;
  /** 0.8.353 (lane O-GEN2; Nov 5 decision 10's reward): the XP the objective pays when it is used — a minor quest, worth
   *  one standard monster of the party's level (DMG p.121). Absent on objectives built before 0.8.353 (they pay none). */
  xp?: number;
  /** Host-written once, when the engine records the use. */
  used?: boolean;
  usedBy?: string | null;
}

/** 0.8.351: the objective's engine object id (one per delve). */
export const DELVE_OBJECTIVE_ID = 'proving-objective';

export interface ProvingBlock {
  mode: ProvingMode;
  tier: string;
  level: number;
  /** Locked when the host starts the delve (memberUids.length). */
  partySize: number;
  seed: number;
  weekId: string | null;
  delveGenVersion: number;
  state: ProvingRunState;
  /** 0 = lobby; 1..3 = active room. */
  currentRoom: number;
  side?: ProvingSideRoom | null;
  secret?: ProvingSecretRoom | null;
  objective?: ProvingObjective | null;
  /** Skill challenge (complexity 1) barring the way to room 3. Progress
   *  lives in the MAP RUNTIME's runFlags (member-writable, synced);
   *  this block is the authored scenario. */
  challenge?: {
    key: string; name: string; flavor: string;
    skills: string[]; dc: number; xp: number;
    /** Engine-era progress (host-written): live after room 2 clears. */
    active?: boolean;
    successes?: number;
    failures?: number;
    done?: 'success' | 'failed' | null;
  } | null;
  /** Engine room ids of the three combat rooms (delve order) and the side
   *  chamber, stamped at Start so every client maps view.history to rooms. */
  engineRooms?: string[];
  engineSide?: string | null;
  /** 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG): rooms that JOINED a fight already going (a patrol that saw
   *  the party, or was seen, wakes its whole home room into it), keyed by the fight's own room — 'r1'..'r3' for the
   *  main rooms in delve order, 'side' for the side chamber. Host-written as each joins; the room card, the log and the
   *  run summary's difficulty line read it. Absent on runs before 0.8.353. */
  joins?: Record<string, ProvingJoin[]>;
  /** Finale objective (veteran/legend, sometimes): a Ward-stone that
   *  gives room 3's monsters +1 to attacks while it stands. Destroying
   *  it drops the buff and pays bonus XP. Never required to win. */
  ward?: { tokenId: string; xp: number; destroyed?: boolean } | null;
  /** DMG2-style companion on the party's side (engine-driven). Allowed in
   *  the Gauntlet too — the board badges it and ranks by real players. */
  companion?: { key: string } | null;
  /** Weekly twist (gauntlet; server-gated behind PROVING_WEEK_TWISTS).
   *  Hand-authored; each key maps to a real generator/tier knob. */
  twist?: { key: string; name: string; note: string } | null;
  restsRemaining: number;
  milestoneAwarded: boolean;
  rooms: ProvingRoomRecord[];
  spawnCells: Array<{ x: number; y: number }>;
  mapId: string | null;
  result: ProvingResultSummary | null;
  /** Gauntlet only: set true once the server accepted the submission. */
  submitted?: boolean;
  /** Host-executor lease: exactly ONE host client runs the autopilot and
   *  relays — a host with two tabs open double-executed monster turns
   *  (week-1 playtest). Freshness-based; stale leases are claimable. */
  hostLease?: { clientId: string; ts: unknown } | null;
  /** S10 (D5): the `starting` marker lands BEFORE anything else at Start (which client, when); `startedAt`
   *  lands only after the engine's state doc has — a lobby that carries `starting` and no `startedAt` is a
   *  Start that never finished (the dead-on-arrival run), and the HUD says so instead of showing a run that
   *  cannot be played. `startError` is the reason when Start threw. */
  starting?: { clientId: string; ts: unknown } | null;
  startError?: string | null;
  startedAt: unknown;
  endedAt: unknown;
}

/** Leaderboard entry — written ONLY by the server (admin SDK). */
export interface GauntletBoardEntry {
  runId: string;
  weekId: string;
  tier: string;
  solo: boolean;
  partySize: number;
  /** Companion key when one rode along — a badge, never a rank factor. */
  companion?: string | null;
  members: Array<{ name: string; className: string | null; level: number }>;
  roomsCleared: number;
  rounds: number;
  surgesSpent: number;
  attemptNumber: number;
  /** rooms*1e6 - rounds*1e3 - surges — one desc sort ranks the board. */
  rankScore: number;
  verified: boolean;
  /** How: 'replay' = the whole run re-run through the engine from its
   *  recorded setup, commands and dice; 'tuple' = the record cross-check
   *  (pre-engine runs); 'none' = accepted unverified (infra). */
  verification?: 'replay' | 'tuple' | 'none' | null;
  /** S12: which board the run sits on — derived by the server at submit from the clone docs (every pack list
   *  empty and every sheet element official → 'official'; anything else → 'homebrew'). Entries from before the
   *  split carry no flag and are read as official (`boardOf`). */
  legality?: RunLegality | null;
  /** The homebrew packs the party used (names), for the badge on the homebrew board. */
  homebrewPacks?: string[] | null;
  /** 0.8.317: the generator version the run was laid out with (one per week from 2026-W39). Absent before. */
  delveGenVersion?: number | null;
  /** 0.8.349: the run ended in a victory — the finale cleared, with `roomsCleared` < 3 for a partial clear
   *  (Nov 3 decision). Absent on older entries (read: victory when roomsCleared is 3). */
  victory?: boolean | null;
  /** 0.8.349 (Session H on the server): seed, generator, engine schema and app version of the record. */
  provenance?: RunProvenance | null;
  /** 0.8.351 (lane O-GEN): the run used its objective — verified off the replayed record; worth `OBJECTIVE_POINTS` in
   *  `rankScore`. Absent on older entries. */
  objectiveUsed?: boolean | null;
  /** 0.8.351 (lane O-ROUTE-UX): who ran it — the source characters of the run's clones (`boardBest1105.ts` heroKeyFor),
   *  so the board can keep each hero's best run. Absent on older entries (keyed by host + roster then). */
  heroKey?: string | null;
  hostUid: string;
  createdAt: unknown;
}

/** The board an entry is listed on: its flag, or official for an entry that predates the split. */
export function boardOf(entry: { legality?: RunLegality | null }): RunLegality {
  return entry.legality === 'homebrew' ? 'homebrew' : 'official';
}

/**
 * 0.8.351 (lane O-GEN; Nov 5 decision 10): the objective's board points — the worth of five rounds. A used objective
 * lifts a run above an otherwise equal run that took up to five rounds less, and never above a run that cleared one
 * more room (a room is 1,000,000), so the 0.8.349 order — rooms, then rounds, then surges — still decides first.
 */
export const OBJECTIVE_POINTS = 5_000;

export function rankScoreOf(roomsCleared: number, rounds: number, surgesSpent: number, objectiveUsed = false): number {
  return roomsCleared * 1_000_000 - rounds * 1_000 - surgesSpent + (objectiveUsed ? OBJECTIVE_POINTS : 0);
}

// ── Partial clears (the maintainer, Nov 3 2026) ───────────────────────────────────
//
// A Gauntlet run that reaches and clears the FINALE is a victory even with a main room untouched (a user's
// 71huIGQT: room 1, the side chamber and the finale; room 2's garrison never alerted). The board scores the rooms
// actually cleared — "2/3 rooms" — and ranks rooms → rounds → surges (`rankScoreOf`), so a full clear always
// outranks a partial one.

/** What the server re-derives from a replayed engine record. */
export interface DerivedRunTuple {
  /** Main combat rooms the engine credited (side chamber excluded). */
  roomsCleared: number;
  /** The last main room — the finale — is among them. */
  finaleCleared: boolean;
  rounds: number;
  surgesSpent: number;
  knockouts: number;
  outcome: string | null;
  /** 0.8.351: the record used the delve's objective (`objectiveUsedOf` on the replayed state). */
  objectiveUsed?: boolean;
}

/** The submitted result the verifier holds against the record. */
export interface SubmittedRunTuple {
  roomsCleared: number;
  rounds: number;
  surgesSpent: number;
  knockouts: number;
  objectiveUsed?: boolean;
}

/** A complete run that left a main room standing (the finale fell, a room did not). */
export function isPartialClear(state: string, roomsCleared: number, roomTotal = 3): boolean {
  return state === 'complete' && roomsCleared < roomTotal;
}

/** The run card's / board's rooms cell: "3/3", or "2/3" for a partial clear or a fall in room 3. */
export function roomsLabel(roomsCleared: number, roomTotal = 3): string {
  return `${Math.max(0, roomsCleared)}/${roomTotal}`;
}

/**
 * Replay-verify, the tuple half: the problems (empty = agrees) between what the host submitted and what the
 * replayed engine record says. `state` is the run doc's ('complete' | 'wiped').
 *
 * complete: the record ends in a victory, the finale is among the cleared rooms, and the submitted rooms and
 *   rounds are the record's (a partial clear is accepted — Nov 3; before, a complete run had to clear every room).
 * wiped: the record is not a victory, the rooms are the record's, and the recorded rounds are not below it.
 * Both: surges and knockouts are the record's.
 */
export function replayTupleProblems(state: string, r: SubmittedRunTuple, d: DerivedRunTuple): string[] {
  const problems: string[] = [];
  if (state === 'complete') {
    if (d.outcome !== 'victory') problems.push('the engine record does not end in a victory');
    else if (!d.finaleCleared) problems.push('the engine record does not clear the finale');
    if (r.roomsCleared !== d.roomsCleared) problems.push(`rooms cleared (${r.roomsCleared}) do not match the engine record (${d.roomsCleared})`);
    if (d.rounds !== r.rounds) problems.push(`rounds (${r.rounds}) do not match the engine record (${d.rounds})`);
  } else {
    if (d.outcome === 'victory') problems.push('a run recorded as a loss whose engine record is a victory');
    if (r.roomsCleared !== d.roomsCleared) problems.push(`rooms cleared (${r.roomsCleared}) do not match the engine record (${d.roomsCleared})`);
    if (r.rounds < d.rounds) problems.push('recorded rounds fall below the engine record');
  }
  if (d.surgesSpent !== r.surgesSpent) problems.push(`surges spent (${r.surgesSpent}) do not match the engine record (${d.surgesSpent})`);
  if (d.knockouts !== r.knockouts) problems.push(`knockouts (${r.knockouts}) do not match the engine record (${d.knockouts})`);
  // 0.8.351: the objective's points are claimed only when the record used it (and a used one must be claimed).
  if (!!r.objectiveUsed !== !!d.objectiveUsed) problems.push(r.objectiveUsed ? 'the objective was not used in the engine record' : 'the engine record used the objective but the result does not say so');
  return problems;
}

/**
 * The record cross-check's tuple half (runs the server could not replay): the per-room clear stamps (`rounds`,
 * written by the host when a room clears) must re-derive the submitted rooms and rounds. complete: the stamped
 * rooms are exactly the cleared count, the finale (order 3) among them, and their rounds sum to the result's
 * (a partial clear is accepted — Nov 3; before, all three had to be stamped). wiped: the stamps do not exceed the
 * recorded rounds.
 */
export function stampTupleProblems(
  state: string,
  r: { roomsCleared: number; rounds: number; objectiveUsed?: boolean },
  rooms: ReadonlyArray<{ order: number; rounds?: number | null }>,
  roomTotal = 3,
): string[] {
  const stamped = rooms.filter(room => room.rounds != null);
  const stampedRounds = stamped.reduce((s, room) => s + (room.rounds ?? 0), 0);
  const problems: string[] = [];
  if (state === 'complete') {
    if (stamped.length !== r.roomsCleared || stampedRounds !== r.rounds) problems.push('rounds do not re-derive from the per-room stamps');
    if (!stamped.some(room => room.order === roomTotal)) problems.push('a complete run must clear the finale');
  } else if (stampedRounds > r.rounds) {
    problems.push('recorded rounds fall below the per-room stamps');
  }
  // 0.8.351: an objective's points need the engine record (the use is an engine command) — never on the stamps alone.
  if (r.objectiveUsed) problems.push('an objective can only be credited from the engine record');
  return problems;
}

// ── Run provenance (Session H on the server, Nov 2026) ─────────────────────

/** Which build produced a board entry: the week's seed, the generator that laid the dungeon out, the engine schema
 *  the record was written under, and the app version that hosted it (stamped in the engine setup's meta from
 *  0.8.349; null for older records). */
export interface RunProvenance {
  seed: number;
  delveGenVersion: number | null;
  engineSchema: number | null;
  appVersion: string | null;
}

const APP_VERSION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,24})?$/;

/** Provenance from the run block and, when the server read it, the engine setup's meta and the published state's
 *  schema. Only well-formed values are kept (the meta is host-written). */
export function runProvenanceOf(
  pb: { seed: number; delveGenVersion?: number | null },
  meta?: Record<string, unknown> | null,
  stateSchema?: number | null,
): RunProvenance {
  const metaSchema = meta && typeof meta.engineSchema === 'number' && Number.isInteger(meta.engineSchema) ? meta.engineSchema : null;
  const schema = metaSchema ?? (typeof stateSchema === 'number' && Number.isInteger(stateSchema) ? stateSchema : null);
  const app = meta && typeof meta.appVersion === 'string' && APP_VERSION_RE.test(meta.appVersion) ? meta.appVersion : null;
  return {
    seed: pb.seed,
    delveGenVersion: typeof pb.delveGenVersion === 'number' ? pb.delveGenVersion : null,
    engineSchema: schema,
    appVersion: app,
  };
}

/** The setup meta must agree with the run it claims to be: a meta that names another seed, generator version or
 *  party size is not this run's record (the setup's own seed and party are checked separately). */
export function setupMetaProblems(
  pb: { seed: number; delveGenVersion?: number | null; partySize: number },
  meta?: Record<string, unknown> | null,
): string[] {
  if (!meta) return [];
  const problems: string[] = [];
  if (typeof meta.seed === 'number' && meta.seed !== pb.seed) problems.push("the engine setup's meta names another seed");
  if (typeof meta.delveGenVersion === 'number' && typeof pb.delveGenVersion === 'number' && meta.delveGenVersion !== pb.delveGenVersion) {
    problems.push(`the engine setup was laid out by generator v${meta.delveGenVersion}, the run by v${pb.delveGenVersion}`);
  }
  if (typeof meta.partySize === 'number' && meta.partySize !== pb.partySize) problems.push('party size differs between the run and its engine setup');
  return problems;
}

/** The board's provenance line: "seed 123 · generator v11 · engine 97 · app 0.8.349" (unknown parts left out). */
export function provenanceLine(p: Partial<RunProvenance> | null | undefined): string {
  if (!p) return '';
  const parts: string[] = [];
  if (typeof p.seed === 'number') parts.push(`seed ${p.seed}`);
  if (typeof p.delveGenVersion === 'number') parts.push(`generator v${p.delveGenVersion}`);
  if (typeof p.engineSchema === 'number') parts.push(`engine ${p.engineSchema}`);
  if (p.appVersion) parts.push(`app ${p.appVersion}`);
  return parts.join(' · ');
}

/** ISO week id (UTC) — "2026-W36". Deterministic, zero-cron week rollover. */
export function isoWeekId(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** End of an ISO week (next Monday 00:00 UTC) for countdown displays. */
export function isoWeekEndsAt(date: Date): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + (8 - day));
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/**
 * The gauntlet's week (Update 1, S12 — Phase 12, the maintainer's cadence call): heroic weeks stay the default and keep
 * the 3 → 5 → 7 rotation they always had; in every four weeks the second is a PARAGON week at level 15 and the
 * fourth an EPIC week at level 25 — one of each per month. Read off the ISO week number alone, so it is the same
 * pure function of the clock the seed is (no cron, no stored schedule), and 2026-W36 — the launch week, live
 * when this landed — still reads level 3.
 */
export type GauntletBand = 'heroic' | 'paragon' | 'epic';

export const GAUNTLET_PARAGON_LEVEL = 15;
export const GAUNTLET_EPIC_LEVEL = 25;

export function gauntletWeekFor(weekId: string): { level: number; band: GauntletBand } {
  const n = parseInt(weekId.slice(-2), 10) || 0;
  if (n % 4 === 1) return { level: GAUNTLET_PARAGON_LEVEL, band: 'paragon' };
  if (n % 4 === 3) return { level: GAUNTLET_EPIC_LEVEL, band: 'epic' };
  return { level: [3, 5, 7][n % 3], band: 'heroic' };
}

/** The week's level (the band's level for a paragon or epic week, the heroic rotation otherwise). */
export function gauntletLevelFor(weekId: string): number {
  return gauntletWeekFor(weekId).level;
}

/**
 * 0.8.317: ONE dungeon per Gauntlet week. The week's seed was always fixed; its generator version was not — a run
 * was laid out by whichever generator the host's client carried, so a release in mid-week put two layouts of the
 * same seed on one board (2026-W37 holds v6, v7 and v9 runs; the 0.8.314 notes expected W39 to hold v9 and v10).
 * From 2026-W39 every week is pinned to one version: the client lays every run of the week with it, and the server
 * refuses a record laid by another. A new generator joins at a week boundary, never in the middle of a week, and
 * never re-lays a run recorded under an older one.
 *
 * Rows are in week order. The v11 row names the first week that STARTS after 0.8.317 ships: if the release lands
 * on or after Monday 2026-09-28 00:00 UTC, move it to the week after.
 */
export const GAUNTLET_GEN_VERSIONS: ReadonlyArray<{ fromWeek: string; genVersion: number }> = [
  // 0.8.314 (v10) went live on the Monday of W39; the week's board so far holds one run, and it is v10.
  { fromWeek: '2026-W39', genVersion: 10 },
  { fromWeek: '2026-W40', genVersion: 11 },
  // 0.8.348 (v12, doors across their passages): the first week that starts after the release. If 0.8.348 lands on or
  // after Monday 2026-11-09 00:00 UTC, move this row to the week after — a week never changes generator mid-week.
  { fromWeek: '2026-W46', genVersion: 12 },
  // 0.8.351 (v13, lane O-GEN: shared-mouth doors, patrols in any room, the objective's Use): the week after W46, so
  // W46 stays the v12 week it was announced as. Move it a week later if 0.8.351 lands on or after Mon 2026-11-16 00:00 UTC.
  { fromWeek: '2026-W47', genVersion: 13 },
  // 0.8.353 (v14, lane O-GEN2: a small building's hallways keep rock between them and the rooms they pass; a Large
  // patrol may squeeze down a one-wide hall). 0.8.353 is built on Fri 2026-11-06 (W45); W46 is v12's announced week and
  // W47 v13's, so v14 takes the first week after those: W48 (Mon 2026-11-23). Move it a week later if 0.8.353 lands on
  // or after Mon 2026-11-23 00:00 UTC.
  { fromWeek: '2026-W48', genVersion: 14 },
  // 0.8.353 (v15, lane O-FLOW-UX2: one combat room with a ledge two squares up and a fog bank across it that blocks sight
  // at the ground level only). Laid after everything else, so a v15 seed is its v14 layout plus the ledge room — but that
  // room's heights and fog are new on the seeds that get one, so v15 is a row of its own, the week after v14's: W49
  // (Mon 2026-11-30). Move it a week later with the v14 row if 0.8.353 lands on or after Mon 2026-11-23 00:00 UTC.
  { fromWeek: '2026-W49', genVersion: 15 },
];

/** The generator version a Gauntlet week is laid out with, or null for the weeks before the pin (any version). */
export function gauntletGenVersionFor(weekId: string): number | null {
  let v: number | null = null;
  for (const row of GAUNTLET_GEN_VERSIONS) if (weekId >= row.fromWeek) v = row.genVersion;
  return v;
}

// ── Legality (Update 1, S12 — the leaderboards split) ─────────────────────

/** A run is 4e-LEGAL ('official') when every seated clone stamps no homebrew pack and carries no homebrew
 *  element on its sheet; otherwise it is a 'homebrew' run. The server derives it at submit from the clone docs
 *  (the only writer of the boards); the seat derives the same answer before Start so the run card can say
 *  which board the run will land on. */
export type RunLegality = 'official' | 'homebrew';

export interface RunLegalityVerdict {
  legality: RunLegality;
  /** One line per clone that made the run homebrew: who, and what (the packs or the ids). */
  reasons: string[];
}

/** What the boards read off a clone character doc. */
export interface CloneLegalityInput {
  name?: string | null;
  usedHomebrewPacks?: Array<{ id?: string; name?: string }> | null;
  payload?: unknown;
}

const HOMEBREW_PREFIX = 'homebrew:';
const isHomebrewId = (v: unknown): v is string => typeof v === 'string' && v.startsWith(HOMEBREW_PREFIX);

/** Every homebrew element id a builder payload references: the race, class, paragon path and epic destiny,
 *  each selected power, feat and item (and an item's enchantment), and every resolved choice. Mirrors the
 *  builder's `collectHomebrewIds` (packages/client/src/stores/builder-v3.ts) without importing client code. */
export function sheetHomebrewIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as Record<string, unknown>;
  const ids: unknown[] = [p.raceInternalId, p.classInternalId, p.paragonPathInternalId, p.epicDestinyInternalId];
  const idOf = (x: unknown): unknown => {
    if (!x || typeof x !== 'object') return x;
    const o = x as { internalId?: unknown; id?: unknown };
    return o.internalId || o.id;
  };
  const powers = p.selectedPowers;
  if (powers && typeof powers === 'object') for (const v of Object.values(powers as Record<string, unknown>)) ids.push(idOf(v));
  if (Array.isArray(p.selectedFeats)) for (const f of p.selectedFeats) ids.push(idOf(f));
  if (Array.isArray(p.selectedEquipment)) {
    for (const e of p.selectedEquipment) {
      ids.push(idOf(e));
      const ench = (e as { enchantment?: unknown } | null)?.enchantment;
      if (ench) ids.push(idOf(ench));
    }
  }
  const choices = p.resolvedChoices;
  if (choices && typeof choices === 'object') for (const v of Object.values(choices as Record<string, unknown>)) ids.push(v);
  return [...new Set(ids.filter(isHomebrewId))];
}

export function runLegality(clones: CloneLegalityInput[]): RunLegalityVerdict {
  const reasons: string[] = [];
  for (const c of clones) {
    const who = c.name || 'a seated character';
    const packs = (c.usedHomebrewPacks ?? []).map(p => p.name || p.id || 'a pack').filter(Boolean);
    const snapshot = (c.payload as { homebrewSnapshot?: { packs?: Array<{ id?: string; name?: string }> } } | null | undefined)?.homebrewSnapshot;
    for (const p of snapshot?.packs ?? []) { const n = p.name || p.id; if (n && !packs.includes(n)) packs.push(n); }
    const ids = sheetHomebrewIds(c.payload);
    if (packs.length) reasons.push(`${who} uses homebrew: ${packs.join(', ')}`);
    else if (ids.length) reasons.push(`${who} carries homebrew elements (${ids.slice(0, 3).join(', ')}${ids.length > 3 ? ', …' : ''})`);
  }
  return { legality: reasons.length ? 'homebrew' : 'official', reasons };
}
