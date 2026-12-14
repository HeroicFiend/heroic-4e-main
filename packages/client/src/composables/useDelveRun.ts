/**
 * useDelveRun — the delve on the engine (§3.15/§3.18 + Phase 2).
 *
 * Room flow, rewards, rests, milestones, the skill challenge, finish and
 * submit — everything the old VttPage proving runtime did by watching
 * tokens, now driven by engine EVENTS on the host and rendered from the
 * party view + the campaign's `proving` block on every client.
 *
 * Start = population at Start (§3.18): count the seated clones, rebuild
 * the delve deterministically for that party (same seed, the population
 * the party earns), re-save the shared map, seat everyone, compile every
 * hero from its clone, convert the fresh map with the sim's converter and
 * hand the setup to the host.
 */

import { computed, ref, getCurrentScope, onScopeDispose, type Ref } from 'vue';
import type { EncounterEvent, EncounterObject, EncounterSetup, EncounterState, MonsterSetup, PcSetup, PlayerView, Position } from '@heroic4e/shared/combat/types.js';
import { view as engineView } from '@heroic4e/shared/combat/view.js';
import { mapToEncounterSetup, unreachableRooms, wardRoomDoors, type ForgeMapInput } from '@heroic4e/shared/proving/mapToEncounter.js';
import { brainFollowerIds, delveComplete, delveWon, exploreRefusal, followerExploreCommand, followGapOf, partyHpFraction, roomClearedCommands, type DelvePolicy } from '@heroic4e/shared/proving/hostLoop.js';
import { companionSetup } from '@heroic4e/shared/proving/companions.js';
import { tierConfig, type ProvingTier } from '@heroic4e/shared/proving/budget.js';
import { DELVE_OBJECTIVE_ID, OBJECTIVE_POINTS, runLegality, type ProvingBlock, type ProvingResultSummary } from '@heroic4e/shared/proving/runTypes.js';
import { objectiveUsedOf } from '@heroic4e/shared/combat/engine/objectives.js';
import { buildDelve, delveGenVersionForRun, DELVE_SETTING_LINES, type BuiltDelve } from '../proving/delve.js';
import { provingRunSignature } from '../proving/runSignature.js';
import { loadCharacter } from '../firebase.js';
import { loadHeroSetup, sheetSummaryLines, type HeroBuildResult, type HeroSeat } from '../proving/heroSetup.js';
import { boundedStep } from '../proving/startGuards.js';
import { familyOf } from '@heroic4e/shared/combat/families.js';
import {
  markDelveStartFailed, markDelveStarted, markDelveStarting, markObjectiveReached, markObjectiveUsed, markRoomCleared, markRunEnded, markSecretEntered, markSideCleared, markWardDestroyed,
  patchProvingRun, rebuildDelveForParty, submitGauntletRun,
} from './useProvingRun.js';
import type { EncounterHost } from './useEncounterHost.js';
import type { EncounterClient } from './useEncounterClient.js';
import { restBreaksLeft, partialClearLine, unfoughtMainRooms, type RunHudModel } from '../components/proving/engineUi.js';
import { breakHint, breakLogLine } from '../components/proving/delveFlowUi.js';
import { lootFindsFrom, pendingLootSources, type CompendiumItemRow } from '../proving/delveLoot.js';
import { midRunPathHealNote } from '../proving/midRunHeal.js';
import { onPathCopyHealed } from '../utils/homebrewResolve.js';
import { difficultyLines, joinedFightLine, joinKeyOf, joinLogLine, ledgerFromState, newFightLedger, noteFightEvent, patrolStartLine } from '../components/proving/fightJoins1106.js';
import type { ProvingJoin } from '@heroic4e/shared/proving/runTypes.js';

declare const __APP_VERSION__: string | undefined;
/** The build hosting the run, stamped in the engine setup's meta (the board entry's provenance). */
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
/** S10 (D1) warded the finale's doors until every main room is cleared (option (a) on 71huIGQT). The maintainer chose
 *  option (b) on Nov 3 — a finale cleared with a main room standing is a victory, scored by its rooms — and the
 *  scoring, the result and the server verifier now take a partial clear. Whether the ward STAYS is a play
 *  decision on top of that: with it on, a partial clear only happens where the ward could not be placed; with it
 *  off, a party may walk past a room to the finale. Kept on pending that call (O-OPS report, decision 1). */
export const WARD_THE_FINALE = false; // 0.8.348 (the maintainer, Nov 3): partial clears are allowed and scored honestly (O-OPS); the finale no longer waits on the other rooms

export interface DelveSeatCharacter {
  id: string; ownerUid: string; name: string; portraitUrl?: string | null;
  /** S12: what the boards read off the clone — its stamped pack list and the homebrew ids on its sheet — so
   *  the lobby can say which board the run lands on before Start. */
  usedHomebrewPacks?: Array<{ id: string; name: string }> | null;
  homebrewIds?: string[];
}

export interface DelveRunDeps {
  campaignId: string;
  uid: () => string;
  /** S10 (D5): this tab's client id, written into the `starting` marker. */
  clientId?: () => string;
  /** S10 (D6): this tab has not received the host's lease heartbeat for the freshness window — its table is stale. */
  linkStale?: () => boolean;
  proving: Ref<ProvingBlock | null>;
  campaign: () => { name?: string; memberUids?: string[]; inviteCode?: string | null } | null;
  isHost: () => boolean;
  hasLease: () => boolean;
  host: EncounterHost;
  client: EncounterClient;
  partyCharacters: () => DelveSeatCharacter[];
  /** Re-read the party from Firestore (members + clones). Start awaits it so a
   *  friend who joined a beat ago is counted even if the cached list lags. */
  refreshParty?: (options?: { requireComplete?: boolean }) => Promise<void>;
  /** Existing token id for a hero (clone) on the map, if seated already. */
  heroTokenId: (characterId: string) => string | null;
  /** Seat a hero: create + sync its token at `cell`, return the token id. */
  spawnHeroToken: (c: DelveSeatCharacter, cell: { x: number; y: number }, reservedId?: string) => string;
  /** Seat the companion: create + sync its token, return the token id. */
  spawnCompanionToken: (name: string, cell: { x: number; y: number }, hp: number) => string;
  /** 0.8.322: a companion the HERO'S OWN sheet seats (`PcSetup.companions` — a fey beast, an animal minion, a ranger's
   *  beast): create + sync a board token whose id is the engine combatant's, owned by the hero's seat. Idempotent. */
  spawnOwnedCompanionToken: (companion: MonsterSetup, ownerUid: string) => string;
  /** After the rebuild: load the fresh map + replace the session's monster tokens. */
  applyRebuiltMap: (delve: BuiltDelve) => Promise<void>;
  /** Entrance bearings, camera, session lifecycle. */
  afterStart: (spawn: { x: number; y: number }) => Promise<void>;
  log: (text: string) => void;
  toast: { info: (t: string) => void; error: (t: string) => void; success: (t: string) => void };
  track: (event: string, data?: Record<string, unknown>) => void;
  /** My hero's skill modifier (challenge buttons). */
  skillMod: (skill: string) => number;
  /** The host's pace-scaled reaction window (the engine's default deadline). */
  reactionWindowMs: () => number;
  submitting: Ref<boolean>;
  submitState: Ref<'idle' | 'accepted' | 'failed'>;
}

export function useDelveRun(deps: DelveRunDeps) {
  const starting = ref(false);
  // 0.8.353 (B-RULES4): a homebrew path copy that heals while this delve runs is NOT rebuilt into the running fight
  // (proving/midRunHeal.ts says why); the log says the next Start reads it.
  const offPathHeal = onPathCopyHealed((rootId) => {
    const note = midRunPathHealNote(rootId, deps.proving.value?.state === 'active', deps.partyCharacters().map(c => ({ name: c.name, homebrewIds: c.homebrewIds })));
    if (note) deps.log(note);
  });
  if (getCurrentScope()) onScopeDispose(offPathHeal);
  const restUsedThisBreak = ref(false);
  /** The engine's 'cleared' phase is one batch long (it moves straight on
   *  to exploration); the table wants the clear to LINGER until the party
   *  walks on. Host-local, published with the view extras for the seats. */
  const lastClear = ref<{ roomNo: number; ticks: number } | null>(null);
  /** Rounds per delve room as stamped by THIS host (the campaign doc lags a
   *  round trip; the server verifies the result against these stamps). */
  const roomRounds = new Map<number, number>();
  /** The warded way is live the instant the host arms it (the campaign-doc
   *  flag lands a round trip later; the gate must not have a gap). */
  const challengeLocal = ref<boolean | null>(null);
  const roomStartRound = new Map<string, number>();
  const handledRooms = new Set<string>();
  /** 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG): the fight the host follows (its own room, the rooms that joined it),
   *  and the joins THIS host wrote (the campaign doc lags a round trip). A host that resumed mid-fight seeds the ledger
   *  from the engine state on its first batch (`ledgerFromState`). */
  let fightLedger = newFightLedger();
  let fightLedgerSeeded = false;
  const joinsLocal = new Map<string, ProvingJoin[]>();
  let finished = false;
  /** 0.8.348 (G-GEN): the objective's one write, guarded against the campaign doc lagging behind the events. */
  let objectiveMarked = false;
  /** Everything the engine could not automate this run (text → count),
   *  reported once at the end so the curation list comes from real play. */
  const notAutomated = new Map<string, number>();
  /** The class behind each not-automated line (the telemetry's `class`). */
  const notAutomatedClass = new Map<string, string>();
  /** Every seat's sheet verdicts from the last Start (the HUD's sheet line;
   *  the class matrix reads it through the dev hook). */
  const sheetSummary = ref<Array<{ name: string; className: string | null; tally: HeroBuildResult['tally']; lines: HeroBuildResult['lines'] }>>([]);
  /** The hidden door's spot as an engine object (SecretFound on approach). */
  const SECRET_SPOT_ID = 'proving-secret-spot';

  // ── Policy (host) ────────────────────────────────────────────────────

  function policy(): DelvePolicy | null {
    const pb = deps.proving.value;
    if (!pb?.engineRooms?.length) return null;
    const cfg = tierConfig(pb.tier);
    return { tier: pb.tier as ProvingTier, rooms: pb.engineRooms, restsRemaining: pb.restsRemaining, potionRooms: [...cfg.potionRooms] };
  }

  const engineRooms = computed(() => deps.proving.value?.engineRooms ?? []);
  const roomsCleared = computed(() => {
    const v = deps.client.view.value;
    if (!v) return 0;
    const cleared = new Set(v.history.roomsCleared);
    return engineRooms.value.filter(r => cleared.has(r)).length;
  });
  const challengeActive = computed(() => {
    const ch = deps.proving.value?.challenge;
    if (challengeLocal.value !== null) return challengeLocal.value && !ch?.done;
    return !!ch?.active && !ch.done;
  });

  // ── Start: population at Start ───────────────────────────────────────

  const seatedCharacters = computed(() => {
    const members = new Set(deps.campaign()?.memberUids ?? []);
    return deps.partyCharacters().filter(c => members.has(c.ownerUid));
  });

  const startReady = computed(() => {
    const pb = deps.proving.value;
    if (!pb || pb.state !== 'lobby') return false;
    return seatedCharacters.value.some(c => c.ownerUid === deps.uid());
  });

  // Detect edits during async preparation; this is a precommit comparison, not a lock.
  // The run block goes through provingRunSignature, which drops `hostLease` and nothing
  // else: the preparing tab IS the lease holder, and its own 20s heartbeat
  // (PROVING_LEASE_BEAT_MS, VttPage.vue provingLeaseBeat → writeHostLease →
  // patchProving({ hostLease: { clientId, ts: serverTimestamp() } })) rewrites that field
  // inside the very window this compare watches — twice per beat on a latency-compensated
  // client. A two-seat preparation (sequential loadHeroSetup per seat) outlives a beat, so
  // the host was failing its own check on its own heartbeat and throwing before any write:
  // no `starting` marker, no `startError`, a lobby that never starts. The lease is still
  // guarded live by the !deps.isHost() / !deps.hasLease() clauses below, so a genuine
  // handover to another clientId is still caught; only the self-renewal stops lying.
  async function sourceVersions(seats: DelveSeatCharacter[]): Promise<string> {
    return JSON.stringify(await Promise.all([...seats].sort((a, b) => a.id.localeCompare(b.id) || a.ownerUid.localeCompare(b.ownerUid)).map(async c => {
      const source = await loadCharacter(c.id);
      if (!source?.payload) throw new Error('A character could not be loaded. Please retry.');
      return [c.id, source.ownerUid, source.payload, source.name, source.level, source.className, source.portraitUrl, source.updatedAt];
    })));
  }
  const latePreparing = new Set<string>();

  async function start(): Promise<void> {
    const pb = deps.proving.value;
    if (!pb || !deps.isHost() || pb.state !== 'lobby' || starting.value) return;
    if (!startReady.value) { deps.toast.info('Still setting the table — one moment.'); return; }
    starting.value = true;
    let writesStarted = false;
    try {
      // Refresh and prepare every source before touching the run, map or tokens.
      // 0.8.365: every step of the preparation is time-limited (proving/startGuards.ts boundedStep): a read that never
      // came back left the live site at "Starting…" for 150 s with no error. Nothing is written until the preparation ends.
      await boundedStep(deps.refreshParty?.({ requireComplete: true }), 'reading the party');
      const seats = seatedCharacters.value.map(c => ({ ...c }));
      const rosterSignature = (chars: DelveSeatCharacter[]) => JSON.stringify(chars.map(c => [c.id, c.ownerUid]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])));
      const roster = rosterSignature(seats);
      const runVersion = provingRunSignature(pb);
      const uid = deps.uid();
      const versions = await boundedStep(sourceVersions(seats), 'reading the characters');
      const partySize = Math.max(1, seats.length);
      const name = deps.campaign()?.name ?? 'Proving Grounds';
      // 0.8.317: the run's own generator version (its week's, for the Gauntlet) — never re-laid by a newer one.
      const delve = await boundedStep(buildDelve({ seed: pb.seed, level: pb.level, partySize, tier: pb.tier as ProvingTier, hostUid: uid, name, twist: pb.twist?.key, genVersion: delveGenVersionForRun(pb) }), 'building the dungeon');
      const spawnCells = delve.spawnCells.length ? delve.spawnCells : [{ x: 2, y: 2 }];
      const priorTokens = seats.map(c => deps.heroTokenId(c.id));
      const heroSeats: HeroSeat[] = seats.map((c, index) => {
        const cell = spawnCells[index % spawnCells.length];
        return { id: priorTokens[index] ?? crypto.randomUUID(), characterId: c.id, ownerUid: c.ownerUid,
          pos: { x: cell.x, y: cell.y, elev: 0 }, controller: c.ownerUid === uid ? 'host' : `player:${c.ownerUid}` };
      });
      let seat = heroSeats.length;
      const party: Array<PcSetup | MonsterSetup> = [];
      const notes: string[] = [];
      const summaries: typeof sheetSummary.value = [];
      const preparedTelemetry: Array<() => void> = [];
      /** 0.8.322: each hero's setup beside its seat, for the owned-companion tokens made once the map is in place. */
      const heroBuilt: Array<{ seat: HeroSeat; setup: PcSetup }> = [];
      for (const hs of heroSeats) {
        const built = await boundedStep(loadHeroSetup(hs), 'preparing a hero sheet');
        party.push(built.setup);
        heroBuilt.push({ seat: hs, setup: built.setup });
        for (const w of built.warnings) notes.push(`${built.setup.name}: ${w}`);
        summaries.push({ name: built.setup.name, className: built.setup.className ?? null, tally: built.tally, lines: built.lines });
        // The verdict surface (Phase 0, row 0.9): every seat's lines by
        // verdict in the log, and the families + class in the telemetry so a
        // week of real sheets ranks the same way the coverage audit does.
        for (const line of sheetSummaryLines(built.setup.name, built)) notes.push(line);
        const families = new Map<string, number>();
        for (const l of built.notAutomated) families.set(l.family, (families.get(l.family) ?? 0) + 1);
        preparedTelemetry.push(() => deps.track('hero_not_automated', {
          hero: built.setup.name, class: built.setup.className ?? null, level: built.setup.level,
          count: built.notAutomated.length, ...built.tally,
          families: [...families.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} ×${n}`).join(' | '),
          sample: built.notAutomated.slice(0, 5).map(n => `${n.power}: ${n.text}`).join(' | ').slice(0, 600),
        }));
      }
      await boundedStep(deps.refreshParty?.({ requireComplete: true }), 'reading the party again');
      const latestVersions = await boundedStep(sourceVersions(seats), 'reading the characters again');
      // Each clause names itself: one blanket "changed while preparing" hid a
      // lease read as lapsed by a fast client clock for a whole evening.
      const drift = rosterSignature(seatedCharacters.value) !== roster ? 'the party changed while preparing'
        : provingRunSignature(deps.proving.value) !== runVersion ? 'the run changed while preparing'
        : !deps.isHost() ? 'you are no longer the host'
        : !deps.hasLease() ? 'this tab does not hold the table (another tab of this run may; close it and retry)'
        : deps.uid() !== uid ? 'your sign-in changed'
        : !startReady.value ? 'the table is no longer ready'
        : priorTokens.some((id, index) => deps.heroTokenId(seats[index].id) !== id) ? 'a hero token changed while preparing'
        : latestVersions !== versions ? 'a character was edited while preparing'
        : null;
      if (drift) throw new Error(drift);
      writesStarted = true;
      await markDelveStarting(deps.campaignId, deps.clientId?.() ?? 'host');
      deps.log(`The delve takes shape for a party of ${partySize}…`);
      if (delve.setting) deps.log(DELVE_SETTING_LINES[delve.setting]);
      // 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG, decision 17): how many patrols, and that they can join a fight.
      { const line = patrolStartLine(delve.patrols ?? (delve.patrol ? [delve.patrol] : []), delve.rooms, delve.patrolBudget?.share ?? null); if (line) deps.log(line); }
      // Generation notes (v8): a door the seal pass could not make honest is
      // dropped and its arch left open. Say so, so a missing door on the map
      // reads as a decision rather than a bug.
      for (const note of delve.genNotes) deps.log(`The dungeon: ${note}`);
      await rebuildDelveForParty(deps.campaignId, pb, uid, partySize, name, delve);
      await deps.applyRebuiltMap(delve);
      seats.forEach((c, index) => {
        if (!priorTokens[index]) deps.spawnHeroToken(c, heroSeats[index].pos, heroSeats[index].id);
      });
      // 0.8.322 (a user's displacer beast, a user's raven): the companions a hero's own sheet seats reached the
      // engine but never the board — the map layer draws tokens, and nothing made one for them. One token per owned
      // companion, after the rebuilt map (which clears every non-hero token), keyed by the engine combatant's id so
      // the position mirror moves it with the creature.
      for (const { seat: hs, setup } of heroBuilt) {
        for (const comp of setup.companions ?? []) deps.spawnOwnedCompanionToken(comp, hs.ownerUid);
      }
      for (const emit of preparedTelemetry) emit();
      sheetSummary.value = summaries;
      if (pb.companion?.key) {
        const cell = spawnCells[seat % spawnCells.length];
        const probe = companionSetup(pb.companion.key, pb.level, { id: 'probe', pos: { x: cell.x, y: cell.y, elev: 0 } });
        if (probe) {
          const tokenId = deps.spawnCompanionToken(probe.name, cell, probe.maxHp);
          // S7: the hired companion belongs to the seat that brought it — the first hero seated. It
          // still rolls its own initiative and takes its own turn (companion.acts 'ownTurn'); the
          // ownership is what the seat's surfaces and the companion predicates read.
          const ownerId = heroSeats[0]?.id ?? null;
          const comp = companionSetup(pb.companion.key, pb.level, { id: tokenId, pos: { x: cell.x, y: cell.y, elev: 0 }, ownerId });
          if (comp) party.push(comp);
        }
      }

      // The fresh map → the engine, through the sim's converter.
      const md = delve.mapData;
      const doors = [...md.doors];
      // The held-out secret door is solid on the MAP until found, but the
      // engine knows it (closed): nobody can click a door they cannot see.
      if (delve.secret) doors.push(delve.secret.door as unknown as (typeof md.doors)[number]);
      const input = {
        width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
        tiles: md.tiles, walls: md.walls, doors, terrainMarkers: md.terrainMarkers, traps: md.traps ?? [],
        tokens: md.tokens, rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
        elevations: md.elevations ?? {},
        // 0.8.353 (v15, lane O-FLOW-UX2): the ledge room's fog bank (blocks sight at the ground level only).
        ...(md.fogBanks?.length ? { fogBanks: md.fogBanks } : {}),
      };
      // The secret door's spot is an engine object: hidden until a hero's
      // passive Perception finds it within three squares (SecretFound).
      const extraObjects: EncounterObject[] = delve.secret
        ? [{ id: SECRET_SPOT_ID, kind: 'custom', label: 'Hidden door', cells: [{ x: delve.secret.at.x, y: delve.secret.at.y }], hidden: true, perceptionDc: delve.secret.dc, data: { doorId: delve.secret.doorId } }]
        : [];
      // 0.8.351 (generator v13, lane O-GEN): the objective is an engine object the party USES while exploring
      // (`UseObject` → `ObjectUsed`), so the use is in the record the server replays for the board's points.
      if (delve.objective?.usable) {
        const o = delve.objective;
        extraObjects.push({ id: DELVE_OBJECTIVE_ID, kind: o.kind === 'chest' ? 'chest' : o.kind === 'lever' ? 'lever' : 'custom', label: o.name, cells: [{ x: o.at.x, y: o.at.y }], hidden: false, data: { objective: o.kind } });
      }
      const setup: EncounterSetup = mapToEncounterSetup(input as unknown as ForgeMapInput, {
        seed: pb.seed, party, wardBuff: 1, extraObjects,
        // Session E doctrine: only Legend's monsters finish a downed hero.
        // 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER): the last room's clear does not end the run — the host's "Finish the
        // delve" does (`finishDelve`), so the party can look round and hand out the loot first.
        options: { reactionWindowMs: deps.reactionWindowMs(), autoPlayerReactions: false, stalemateRounds: 6, maxRounds: 300, monstersCoupDeGrace: pb.tier === 'legend', holdOpenAfterFinale: true },
      });
      const rooms = delve.rooms.map(r => `room-${r.roomId}`);
      const sideRoom = delve.side ? `room-${delve.side.roomId}` : null;
      const spawn = spawnCells[0];
      const stuck = unreachableRooms(setup.battlefield, spawn).filter(r => rooms.includes(r));
      if (stuck.length) {
        deps.track('start_unreachable_rooms', { rooms: stuck.join(',') });
        deps.log('Warning: a fight room may be walled off — report it with ⚑ if the party cannot reach it.');
      }
      // S10 (D1, decision 1a; wsLcj0LuopttBtAfFUMz, 71huIGQTTPdPRCtnWkIi): the finale's doors are WARDED until
      // every main room is cleared, so the finale cannot be entered — and the delve cannot end — with a room
      // untouched; the engine and the board's verifier agree by construction. Skipped, with the reason, only
      // when sealing the finale would bar the way to a main room (the generator keeps that from happening).
      if (WARD_THE_FINALE && rooms.length > 1) {
        const ward = wardRoomDoors(setup.battlefield, rooms[rooms.length - 1], rooms, spawn);
        deps.track('finale_warded', { doors: ward.warded.length, reason: ward.reason });
        if (ward.warded.length) deps.log('The far door is warded — it opens only once every other room of the delve is cleared.');
        else deps.log(`Note: the finale could not be warded (${ward.reason}); clearing it with a room still standing ends the delve as a partial clear.`);
      }
      await patchProvingRun(deps.campaignId, { engineRooms: rooms, engineSide: sideRoom, 'challenge.active': false, 'challenge.successes': 0, 'challenge.failures': 0, 'challenge.done': null });
      roomStartRound.clear();
      handledRooms.clear();
      fightLedger = newFightLedger();
      fightLedgerSeeded = true;
      joinsLocal.clear();
      roomRounds.clear();
      notAutomated.clear();
      notAutomatedClass.clear();
      challengeLocal.value = null;
      finished = false;
      objectiveMarked = false;
      restUsedThisBreak.value = false;
      // appVersion: the board entry's provenance (seed, generator, engine schema, app version — Session H on the server).
      await deps.host.start(setup, { seed: pb.seed, partySize, delveGenVersion: delve.delveGenVersion, tier: pb.tier, level: pb.level, rooms, sideRoom, mode: pb.mode, weekId: pb.weekId, appVersion: APP_VERSION });
      await markDelveStarted(deps.campaignId, partySize);
      for (const n of notes) deps.log(`Sheet note — ${n}`);
      // A log-only fallback is a fallback nobody sees: say it out loud once.
      const notedTotal = summaries.reduce((s, x) => s + x.tally.noted, 0);
      if (notedTotal > 0) deps.toast.info(`${notedTotal} line${notedTotal === 1 ? '' : 's'} of your sheet${summaries.length > 1 ? 's' : ''} the delve leaves to you — open the Log for the list by verdict.`);
      await deps.afterStart(spawn);
      deps.log('The delve begins. Find the first room.');
      deps.track('run_start', { partySize, rooms: rooms.length, companion: pb.companion?.key ?? null });
    } catch (e) {
      console.error('[delve] start failed', e);
      // The reason rides in the toast and in telemetry either way: a failure
      // before the first write used to be a bare "could not prepare" with no
      // record anywhere, which is how a clock-skew stall went unseen.
      const raw = e instanceof Error ? e.message : String(e);
      const reason = raw.replace(' Please retry.', '').trim().replace(/[.]$/, '');
      deps.toast.error(writesStarted ? (e instanceof Error ? e.message : 'Could not start the delve.')
        : `Could not prepare the party: ${reason}. No run changes were saved. Please retry.`);
      deps.track(writesStarted ? 'start_failed' : 'start_prepare_failed', { message: raw.slice(0, 200) });
      if (writesStarted) try { await markDelveStartFailed(deps.campaignId, e instanceof Error ? e.message : String(e)); } catch { /* the toast said it */ }
    } finally {
      starting.value = false;
    }
  }

  // ── Host: reacting to engine events ──────────────────────────────────

  function passivePerception(state: EncounterState, id: string): number {
    const c = state.combatants[id];
    return c ? 10 + c.perception : 10;
  }

  async function onRoomCleared(state: EncounterState, roomId: string, xp: number): Promise<void> {
    const pb = deps.proving.value;
    const pol = policy();
    if (!pb || !pol) return;
    if (handledRooms.has(roomId)) return;
    handledRooms.add(roomId);
    // aghgnNITqPLIfxtZXDOt: a fight ended, so the
    // break is fresh — whichever room it was. This reset used to live only in the
    // main-room arm below, so a party that rested after a main room and then cleared the
    // SIDE chamber kept `restUsedThisBreak` true for the rest of the delve: the Short
    // rest button never came back, while the HUD went on saying "1 rest left". The
    // budget is `restsRemaining`, not this flag; this flag only stops two rests in one
    // break. (The reporter guessed the corridor was to blame — it was not: the engine
    // credited the clear from a corridor square just as it does from inside a room.)
    restUsedThisBreak.value = false;
    const idx = pol.rooms.indexOf(roomId);
    if (idx >= 0) {
      const roomNo = idx + 1;
      // The engine stamps each room's alerted/cleared rounds (Session D), so
      // a host tab that resumed mid-run derives the same number the server's
      // replay-verify will.
      const room = state.battlefield.rooms.find(r => r.id === roomId);
      const start = room?.alertedRound ?? roomStartRound.get(roomId) ?? state.round;
      const end = room?.clearedRound ?? state.round;
      const rounds = Math.max(1, end - start + 1);
      const rec = pb.rooms.find(r => r.order === roomNo);
      lastClear.value = { roomNo, ticks: state.explorationTicks };
      if (!roomRounds.has(roomNo)) roomRounds.set(roomNo, rec?.rounds ?? rounds);
      if (roomNo === 2 && pb.challenge) {
        challengeLocal.value = true;
        // 0.8.345 (Rv60zgzaphTJirWxr8gP — "skill challenge blocked progression but the panel never appeared"):
        // the local flag barred the way to room 3 at once, while the run doc's `challenge.active` — what every HUD,
        // the host's included, read the panel from — was written only after the room's bookkeeping below (the clear
        // stamp, the clear commands, the room and milestone patches). Anything slow or failing there left a barred
        // door with no panel. The challenge is now written and announced FIRST, and the HUD also reads the local flag.
        await patchProvingRun(deps.campaignId, { 'challenge.active': true, 'challenge.successes': 0, 'challenge.failures': 0, 'challenge.done': null });
        deps.log(`${pb.challenge.name} — ${pb.challenge.flavor} The way to Room 3 is barred until the challenge is overcome: roll the skills on the room card.`);
      }
      if (rec && rec.rounds == null) await markRoomCleared(deps.campaignId, roomNo, rounds, pb.rooms);
      deps.log(`Room ${roomNo} cleared! (+${rec?.xp ?? xp} XP)`);
      // 0.8.330 (GgBlDr76eyOysT8CuW8B — "did i miss a chance to take a short rest after the second room?
      // didn't see one pop up"): the break is said in the log at every clear, rest or no rest.
      logBreak(pb, delveWon(state, pol));
      deps.track('room_cleared', { roomNo, rounds, partyHp: Math.round(partyHpFraction(state) * 100), surges: state.history.thisEncounter.surgesSpent, knockouts: state.history.thisEncounter.knockouts });
      for (const cmd of roomClearedCommands(state, pol, roomNo)) await deps.host.dispatch(cmd);
      // Companions rest on the party's judgement: a bot drinks its share.
      await patchProvingRun(deps.campaignId, { currentRoom: Math.min(3, roomNo + 1) });
      if (roomNo === 2) await patchProvingRun(deps.campaignId, { milestoneAwarded: true });
      // The maintainer's decision (Nov 3; 71huIGQTTPdPRCtnWkIi): the delve is WON when the finale falls — every room
      // cleared, or a partial clear with a main room standing. The result counts the rooms the engine actually
      // cleared (computeResult), the server verifies exactly that, and the board shows "2/3 rooms" (rooms rank
      // first, so a full clear always outranks it). SB1 had made the finale alone a non-event; the ward below
      // (WARD_THE_FINALE) is what still keeps the two the same in play.
      if (delveWon(state, pol)) {
        if (!delveComplete(state, pol)) {
          const left = pol.rooms.filter(r => !state.history.thisEncounter.roomsCleared.includes(r)).length;
          deps.log(`The finale falls with ${left} room${left === 1 ? '' : 's'} of the delve still standing — a partial clear: the board scores the rooms you cleared.`);
        }
        // 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER — "I would like a chance to finish the 3rd room"): the
        // last room's clear WINS the delve but no longer ends the run on the spot. The party explores on — the room, its
        // chest and the loot list — and the host ends it with "Finish the delve" (`finishDelve`, the same victory the
        // board scored before). A run whose engine ended itself (a record without `holdOpenAfterFinale`) ends there.
        if (state.phase === 'ended') return;
        deps.log(`Final room cleared — the delve is won. Look round, hand out the loot, then ${deps.isHost() ? 'press' : 'the host presses'} Finish the delve on the room card.`);
        deps.track('finale_cleared', { roomsCleared: state.history.thisEncounter.roomsCleared.length });
      }
      return;
    }
    if (pb.engineSide && roomId === pb.engineSide && pb.side && !pb.side.cleared) {
      await markSideCleared(deps.campaignId);
      for (const c of Object.values(state.combatants)) {
        if (c.side !== 'party' || c.kind !== 'pc' || c.status.dead) continue;
        await deps.host.dispatch({ type: 'GrantItem', actorId: 'host', targetId: c.id, consumable: { id: 'potion-side', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1 } });
      }
      deps.log(`The side chamber falls — +${pb.side.xp} XP and a potion for every belt!`);
      logBreak(pb, delveWon(state, pol));
    }
  }

  /** The proving block with the joins this host wrote laid over it (the campaign doc lags a round trip). */
  function provingWithJoins(): ProvingBlock | null {
    const pb = deps.proving.value;
    if (!pb || !joinsLocal.size) return pb ?? null;
    return { ...pb, joins: { ...(pb.joins ?? {}), ...Object.fromEntries(joinsLocal) } };
  }

  /** 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG — "Are monsters from the 2nd room wandering in?"): a room joined
   *  a fight already going — the log says who came and what the fight is worth now; the proving block keeps it for the
   *  room card and the run summary's difficulty line. */
  async function onRoomJoined(join: ProvingJoin & { ownRoomId: string }): Promise<void> {
    const pb = provingWithJoins();
    const { ownRoomId, ...entry } = join;
    const key = joinKeyOf(pb, ownRoomId);
    if (key) {
      const list = [...(pb?.joins?.[key] ?? []).filter(j => j.roomId !== entry.roomId), entry];
      joinsLocal.set(key, list);
      await patchProvingRun(deps.campaignId, { [`joins.${key}`]: list });
    }
    deps.log(joinLogLine(pb, join));
    deps.track('room_joined', { into: key ?? ownRoomId, joined: entry.label, patrol: entry.patrol.length, xp: entry.xp, round: entry.round });
  }

  /** 0.8.330 (GgBlDr76eyOysT8CuW8B): the break a clear opens, said in the log — or that no rest is left to take in it. */
  function logBreak(pb: ProvingBlock, delveOver: boolean): void {
    const cfg = tierConfig(pb.tier);
    const line = breakLogLine({
      restsRemaining: pb.restsRemaining,
      // The budget the run started with (useProvingRun's create: the tier's rests, one fewer on Lean Rations).
      restsAllowed: Math.max(0, cfg.shortRests - (pb.twist?.key === 'lean-rations' ? 1 : 0)),
      tierLabel: cfg.label,
      delveOver,
    });
    if (line) deps.log(line);
  }

  function computeResult(state: EncounterState, complete: boolean, retreat: boolean): ProvingResultSummary {
    const pb = deps.proving.value;
    const pol = policy();
    const clearedSet = new Set(state.history.thisEncounter.roomsCleared);
    // The rooms the engine actually cleared, win or lose (71huIGQT: a victory had reported every room — "3 rooms"
    // on the card for a run that never fought room 2 — and the server, which counts the record, refused it).
    const clearedIds = pol?.rooms.filter(r => clearedSet.has(r)) ?? [];
    const roomsClearedN = clearedIds.length;
    // Room records are in delve order (order 1..n ↔ pol.rooms[0..n-1]): XP for the ones that fell.
    const clearedOrders = new Set(pol?.rooms.map((r, i) => (clearedSet.has(r) ? i + 1 : 0)).filter(Boolean));
    // Stamps this host wrote win over the campaign doc (which may lag).
    const stamped = (pb?.rooms ?? []).reduce((s, r) => s + (roomRounds.get(r.order) ?? r.rounds ?? 0), 0);
    const rounds = stamped || state.round || 1;
    const totalXp = (pb?.rooms ?? []).filter(r => (pol ? clearedOrders.has(r.order) : r.order <= roomsClearedN)).reduce((s, r) => s + r.xp, 0)
      + (pb?.side?.cleared ? pb.side.xp : 0)
      + (pb?.secret?.entered ? pb.secret.xp : 0)
      + (pb?.challenge?.done === 'success' ? pb.challenge.xp : 0)
      + (pb?.ward?.destroyed ? pb.ward.xp : 0)
      // 0.8.353 (lane O-GEN2): the objective's minor-quest XP, once used.
      + (pb?.objective?.used ? (pb.objective.xp ?? 0) : 0);
    return {
      roomsCleared: roomsClearedN,
      rounds,
      surgesSpent: state.history.thisEncounter.surgesSpent,
      knockouts: state.history.thisEncounter.knockouts,
      totalXp,
      ...(retreat ? { retreat: true } : {}),
      // 0.8.351 (lane O-GEN): the engine's word, the same the server reads off the replayed record.
      ...(objectiveUsedOf(state) ? { objectiveUsed: true } : {}),
    };
  }

  async function finish(state: EncounterState, outcome: 'victory' | 'wipe' | 'retreat' | 'manual'): Promise<void> {
    const pb = deps.proving.value;
    if (!pb || pb.state !== 'active' || finished) return;
    finished = true;
    const complete = outcome === 'victory';
    const pol = policy();
    // A run the engine ended on its own (round cap, stall) with no hero
    // standing is a wipe; with heroes standing it records as a retreat.
    const heroesStanding = Object.values(state.combatants).some(c => c.side === 'party' && c.kind === 'pc' && !c.status.dead && !(c.status.dying && !c.status.dyingConscious) && !c.status.removed);
    const retreat = outcome === 'retreat' || (outcome === 'manual' && heroesStanding);
    const result = computeResult(state, complete, retreat);
    deps.track('run_end', { state: complete ? 'complete' : 'wiped', retreat, rooms: result.roomsCleared, rounds: result.rounds, surges: result.surgesSpent, knockouts: result.knockouts });
    if (notAutomated.size) {
      const top = [...notAutomated.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
      const families = new Map<string, number>();
      for (const [k, n] of notAutomated) { const fam = familyOf(k.replace(/^[a-z]+: /, '')); families.set(fam, (families.get(fam) ?? 0) + n); }
      const classes = [...new Set(notAutomatedClass.values())];
      deps.track('not_automated', {
        total: [...notAutomated.values()].reduce((s, n) => s + n, 0), distinct: notAutomated.size,
        top: top.map(([k, n]) => `${k} ×${n}`).join(' | ').slice(0, 600),
        families: [...families.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} ×${n}`).join(' | '),
        class: classes.length === 1 ? classes[0] : classes.join(','),
      });
    }
    await markRunEnded(deps.campaignId, complete ? 'complete' : 'wiped', result);
    deps.log(complete
      ? (result.roomsCleared < (pol?.rooms.length ?? 3)
        // 0.8.353 (07AClHb0syD0X1sHfv6l): name the main room never fought; the side chamber is a fight of its own.
        ? `The finale falls — ${result.roomsCleared}/${pol?.rooms.length ?? 3} rooms cleared, ${result.rounds} rounds, ${result.surgesSpent} surges spent. ${partialClearLine(unfoughtMainRooms(pol?.rooms ?? [], new Set(state.history.thisEncounter.roomsCleared)), !!pb?.side?.cleared) ?? ''}`.trim()
        : `The delve is CLEARED — ${result.rounds} rounds, ${result.surgesSpent} surges spent.`)
      : retreat
        ? `The party retreats — ${result.roomsCleared} room${result.roomsCleared === 1 ? '' : 's'} cleared. The delve stands.`
        : 'The party falls. The delve keeps its secrets.');
  }

  async function onChallengeCheck(state: EncounterState, byId: string, skill: string, total: number, success: boolean): Promise<void> {
    const pb = deps.proving.value;
    const ch = pb?.challenge;
    if (!ch || !ch.active || ch.done) return;
    const successes = (ch.successes ?? 0) + (success ? 1 : 0);
    const failures = (ch.failures ?? 0) + (success ? 0 : 1);
    const who = state.combatants[byId]?.name ?? 'Someone';
    deps.log(`${ch.name}: ${who} rolls ${skill} — ${total} vs DC ${ch.dc}, ${success ? 'SUCCESS' : 'failure'} (${successes}/4 successes, ${failures}/3 failures).`);
    deps.track('challenge_roll', { skill, success, total, dc: ch.dc, successes, failures });
    const patch: Record<string, unknown> = { 'challenge.successes': successes, 'challenge.failures': failures };
    if (successes >= 4) {
      challengeLocal.value = false;
      patch['challenge.done'] = 'success';
      deps.log(`${ch.name} is overcome! The way to Room 3 opens (+${ch.xp} XP).`);
      deps.track('challenge_done', { outcome: 'success', key: ch.key });
    } else if (failures >= 3) {
      challengeLocal.value = false;
      patch['challenge.done'] = 'failed';
      deps.log(`${ch.name} defeats the party's craft — the way opens roughly, and everyone pays a surge.`);
      deps.track('challenge_done', { outcome: 'failed', key: ch.key });
      // The toll: a surge each, hit points unchanged — a real engine effect,
      // so it counts on the board like any surge and the log says so.
      for (const c of Object.values(state.combatants)) {
        if (c.side !== 'party' || c.kind !== 'pc' || c.status.dead || c.surges <= 0) continue;
        await deps.host.dispatch({ type: 'ApplyEffect', actorId: 'host', targetId: c.id, effect: { kind: 'loseSurge' }, label: 'the toll' });
      }
    }
    await patchProvingRun(deps.campaignId, patch);
  }

  /** The engine found the hidden door's spot (passive Perception on approach). */
  async function onSecretFound(state: EncounterState, objectId: string, byId: string | null): Promise<void> {
    const pb = deps.proving.value;
    const secret = pb?.secret;
    if (objectId !== SECRET_SPOT_ID || !secret || secret.found) return;
    const c = byId ? state.combatants[byId] : null;
    await patchProvingRun(deps.campaignId, { 'secret.found': true });
    deps.log(`${c?.name ?? 'Someone'} finds a HIDDEN DOOR in the wall! (passive Perception ${c ? passivePerception(state, c.id) : '?'} vs DC ${secret.dc})`);
    deps.track('secret_found', { by: c?.name ?? null, dc: secret.dc });
  }

  /** 0.8.348 (G-GEN): the first party member to stand in the objective room reaches the run's optional objective. */
  async function checkObjective(state: EncounterState, moverId: string): Promise<void> {
    const pb = deps.proving.value;
    const obj = pb?.objective;
    if (!obj || obj.reached || objectiveMarked) return;
    const c = state.combatants[moverId];
    if (!c || c.side !== 'party' || c.kind === 'object') return;
    if (!obj.cells.includes(`${c.pos.x},${c.pos.y}`)) return;
    objectiveMarked = true;
    await markObjectiveReached(deps.campaignId, c.name);
    deps.log(`Objective reached: ${c.name} finds ${obj.name}.`);
    deps.track('objective_reached', { kind: obj.kind, by: c.name, roomsCleared: state.history.thisEncounter.roomsCleared.length });
  }

  /** 0.8.351 (lane O-GEN; Nov 5 decision 10): the engine recorded the objective's use — the treasure is the party's,
   *  the board's points are the run's (`OBJECTIVE_POINTS`, credited by the server off the replayed record), and the log
   *  and the run card say so. */
  async function onObjectiveUsed(state: EncounterState, byId: string): Promise<void> {
    const pb = deps.proving.value;
    const obj = pb?.objective;
    if (!obj || obj.used) return;
    const who = state.combatants[byId]?.name ?? 'Someone';
    await markObjectiveUsed(deps.campaignId, who);
    const treasure = (obj.treasure ?? []).map(t => (t.note ? `${t.name} (${t.note})` : t.name));
    const verb = obj.kind === 'altar' ? 'cleanses' : obj.kind === 'prisoner' ? 'frees' : obj.kind === 'lever' ? 'pulls' : 'opens';
    deps.log(`Objective done: ${who} ${verb} ${obj.name}.${treasure.length ? ` The treasure: ${treasure.join(', ')} — on the run's loot list (the room card): give it to a hero.` : ''}${obj.xp ? ` +${obj.xp} XP.` : ''} (+${OBJECTIVE_POINTS.toLocaleString('en-US')} board points — worth five rounds.)`);
    deps.track('objective_used', { kind: obj.kind, by: who, roomsCleared: state.history.thisEncounter.roomsCleared.length });
  }

  /** First entry into the found secret room pays its cache. */
  async function checkSecret(state: EncounterState, moverId: string): Promise<void> {
    const pb = deps.proving.value;
    const secret = pb?.secret;
    if (!secret) return;
    const c = state.combatants[moverId];
    if (!c || c.side !== 'party') return;
    if (secret.found && !secret.entered && secret.cells.includes(`${c.pos.x},${c.pos.y}`)) {
      await markSecretEntered(deps.campaignId);
      for (const h of Object.values(state.combatants)) {
        if (h.side !== 'party' || h.kind !== 'pc' || h.status.dead) continue;
        await deps.host.dispatch({ type: 'GrantItem', actorId: 'host', targetId: h.id, consumable: { id: 'potion-secret', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1 } });
      }
      deps.log(`A hidden cache! +${secret.xp} XP and a potion for every belt.`);
    }
  }

  /** S10 (D2, w4XWsCKOQ0cOTgyROBEm): a SEAT's exploration step drags the brain-controlled party along — the hired
   *  companion (and a bot hero) walks with the hero on the exploration clock, nearest first, each planned from
   *  the state after the previous one moved, and stops short of a closed door (the seat opens it). A brain's own
   *  Explore never fans out again. */
  /** 0.8.354 (riuKjlpJEecMynGdq2rK #2): how far back the tag-along companions keep while exploring (0 = right
   *  behind, the 0.8.348 default; up to 3). The host's own setting, remembered on this device. */
  const FOLLOW_GAP_KEY = 'h4e:delve-follow-gap';
  const followGap = ref<number>((() => { try { return followGapOf(localStorage.getItem(FOLLOW_GAP_KEY)); } catch { return 0; } })());
  function setFollowGap(n: number): void {
    followGap.value = followGapOf(n);
    try { localStorage.setItem(FOLLOW_GAP_KEY, String(followGap.value)); } catch { /* private mode: this session only */ }
  }
  async function followSeatExplore(moverId: string, trail: Array<{ x: number; y: number }> = [], only?: ReadonlySet<string>): Promise<void> {
    const s0 = deps.host.state.value;
    if (!s0 || s0.phase !== 'exploration') return;
    const mover = s0.combatants[moverId];
    if (!mover || mover.side !== 'party' || mover.controller === 'brain') return;
    for (const id of brainFollowerIds(s0, moverId)) {
      if (only && !only.has(id)) continue;
      // 0.8.351 (lane O-GEN): up to two doors on the way — a follower at a closed door opens it (`followerExploreCommand`
      // answers OpenDoor) and is planned again from the fresh state, so it walks through on the same step of the clock.
      for (let leg = 0; leg < 3; leg++) {
        const s = deps.host.state.value;
        if (!s || s.phase !== 'exploration' || !deps.hasLease()) return;
        // 0.8.348 (w4XWsCKOQ0cOTgyROBEm): one step behind, on the hero's own road (the path the seat just walked).
        const f = followerExploreCommand(s, moverId, id, undefined, { trail, gap: followGap.value });
        if (!f) break;
        let res = await deps.host.dispatch(f.command, { rationale: f.rationale });
        if (!res.legality.legal && f.command.type === 'Explore') {
          // S10 (D12): something unseen stands on the way — the follower stops short of it.
          const shorter = exploreRefusal(f.command.path, res.legality.reasons);
          if (shorter) res = await deps.host.dispatch({ ...f.command, path: shorter }, { rationale: `${f.rationale} (stops short)` });
        }
        if (!res.legality.legal) { deps.track('follower_refused', { who: s.combatants[id]?.name ?? id, reasons: res.legality.reasons.slice(0, 2).join(' | ') }); break; }
        // 0.8.353 (lane O-GEN2): a lock it tried to pick is planned again too (a failed try is another try).
        if (f.command.type !== 'OpenDoor' && f.command.type !== 'PickLock') break;
      }
    }
  }

  /** 0.8.353 (lane O-GEN2): after a fight, each brain follower makes for its hero — its owner when a seat runs the owner,
   *  else the nearest hero a seat runs. One leg per follower (`followSeatExplore` restricted to it). */
  async function followAfterFight(): Promise<void> {
    const s = deps.host.state.value;
    if (!s || s.phase !== 'exploration') return;
    const seats = Object.values(s.combatants).filter(c => c.side === 'party' && c.kind === 'pc' && c.controller !== 'brain' && !c.status.dead && !c.status.removed)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (!seats.length) return;
    const byLeader = new Map<string, Set<string>>();
    for (const id of brainFollowerIds(s, seats[0].id)) {
      const f = s.combatants[id];
      const owner = f?.ownerId ? seats.find(h => h.id === f.ownerId) : undefined;
      const lead = owner ?? [...seats].sort((a, b) => Math.max(Math.abs(a.pos.x - f.pos.x), Math.abs(a.pos.y - f.pos.y)) - Math.max(Math.abs(b.pos.x - f.pos.x), Math.abs(b.pos.y - f.pos.y)))[0];
      if (!byLeader.has(lead.id)) byLeader.set(lead.id, new Set());
      byLeader.get(lead.id)!.add(id);
    }
    for (const [leaderId, ids] of byLeader) await followSeatExplore(leaderId, [], ids);
  }

  /** 0.8.353 (T-LOOT; Nov 6 decision 2): the compendium item a find's name is (the builder's own exact-name lookup). */
  async function lookupLootItem(name: string): Promise<CompendiumItemRow | null> {
    const base = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    for (const candidate of [name, `${name} (heroic tier)`]) {
      const res = await fetch(`${base}/api/builder/equipment?nameExact=${encodeURIComponent(candidate)}&limit=1&level=30`);
      if (!res.ok) continue;
      const row = (await res.json() as { items?: CompendiumItemRow[] }).items?.[0];
      if (row) return row;
    }
    return null;
  }

  /** 0.8.353 (T-LOOT): what the party found and the engine's loot list does not hold yet goes on it — the objective's
   *  treasure once used, each cleared room's chest (a run recorded before 0.8.353 gets its finds listed the first time
   *  the host applies anything). Once per source; the list is the engine's, so it replays with the run. */
  let lootReconciling = false;
  async function reconcileLoot(): Promise<void> {
    if (lootReconciling || !deps.isHost() || !deps.hasLease()) return;
    const pending = pendingLootSources(deps.proving.value, deps.host.state.value, DELVE_OBJECTIVE_ID);
    if (!pending.length) return;
    lootReconciling = true;
    try {
      for (const p of pending) {
        const items = await lootFindsFrom(p.items, lookupLootItem);
        const res = await deps.host.dispatch({ type: 'AddLoot', actorId: 'host', source: p.source, items });
        if (res.legality.legal) deps.track('loot_found', { source: p.source.key, items: items.length, resolved: items.filter(i => i.entryId).length });
      }
    } finally {
      lootReconciling = false;
    }
  }

  /** The host hands every applied result here (after the mirrors). */
  function onApplied(events: EncounterEvent[], state: EncounterState): void {
    if (!deps.isHost() || !deps.hasLease()) return;
    if (!fightLedgerSeeded) { fightLedger = ledgerFromState(state, deps.proving.value); fightLedgerSeeded = true; }
    void (async () => {
      for (const e of events) {
        const b = e.body;
        try {
          // 0.8.353 (lane O-GEN3): a room woken into a fight already going is said out loud and written down.
          const join = noteFightEvent(fightLedger, e, state, deps.proving.value);
          if (join) await onRoomJoined(join);
          switch (b.type) {
            case 'Alerted':
              if (b.roomId && !roomStartRound.has(b.roomId)) roomStartRound.set(b.roomId, Math.max(1, e.round));
              break;
            case 'RoomCleared':
              if (b.roomId) await onRoomCleared(state, b.roomId, b.xp);
              break;
            case 'EncounterEnded':
              await finish(state, b.outcome);
              break;
            case 'ObjectDamaged': {
              const o = state.objects[b.objectId];
              if (b.destroyed && o?.kind === 'ward' && deps.proving.value?.ward && !deps.proving.value.ward.destroyed) {
                await markWardDestroyed(deps.campaignId);
                deps.log(`The Ward-stone SHATTERS — the ward fails and the foes fight unaided! (+${deps.proving.value.ward.xp} XP)`);
                deps.track('ward_destroyed', {});
              }
              break;
            }
            case 'SkillChecked':
              if (b.purpose === 'challenge' && b.success != null) await onChallengeCheck(state, b.combatantId, b.skill, b.total, b.success);
              break;
            case 'SecretFound':
              await onSecretFound(state, b.objectId, b.byId);
              break;
            case 'ObjectUsed':
              if (b.objectId === DELVE_OBJECTIVE_ID) await onObjectiveUsed(state, b.byId);
              break;
            case 'NotAutomated': {
              const key = `${b.where}: ${b.text}`.slice(0, 96);
              notAutomated.set(key, (notAutomated.get(key) ?? 0) + 1);
              const cls = b.combatantId ? state.combatants[b.combatantId]?.className : null;
              if (cls) notAutomatedClass.set(key, cls);
              break;
            }
            case 'TrapSprung':
              deps.track('trap_sprung', { trap: state.objects[b.objectId]?.label ?? b.objectId, targets: b.targetIds.length });
              break;
            case 'TrapDisarmed':
              deps.track('trap_disarmed', { trap: state.objects[b.objectId]?.label ?? b.objectId, success: b.success, total: b.total, dc: b.dc });
              break;
            case 'Surprise':
              deps.track('surprise', { surprised: b.surprisingSide === 'party' ? 'monsters' : 'party', count: b.surprisedIds.length });
              break;
            case 'StalemateEscalation':
              deps.track('stalemate', { count: b.count });
              break;
            case 'Dying': {
              const down = state.combatants[b.combatantId];
              if (down?.side === 'party' && down.kind === 'pc') deps.track('hero_down', { hero: down.name, roomsCleared: state.history.thisEncounter.roomsCleared.length });
              break;
            }
            case 'Moved':
              await checkSecret(state, b.combatantId);
              await checkObjective(state, b.combatantId);
              break;
            // 0.8.351 (lane O-GEN; w4XWsCKOQ0cOTgyROBEm — "doesn't follow a hero moved by a power"): a hero teleported or
            // pushed/pulled/slid while exploring (a power, an ally's shove) is followed like one that walked — without
            // the trail, so the follower makes for the hero's side by the shortest way it has.
            case 'Teleported':
              if (state.phase === 'exploration') await followSeatExplore(b.combatantId);
              break;
            case 'ForcedMoved':
              if (state.phase === 'exploration') await followSeatExplore(b.targetId);
              break;
            // 0.8.353 (lane O-GEN2 — OWED "a hero moved during a fight is followed only on the companion's own turns"):
            // in a fight the companion still moves on its own turns (RC: a creature moves on its turn), but the moment
            // the fight ends and the party explores again it makes for its hero — wherever a power put the hero.
            case 'PhaseChanged':
              if (b.to === 'exploration' && (b.from === 'cleared' || b.from === 'combat')) await followAfterFight();
              break;
            case 'CommandExecuted':
              if (b.command.type === 'Explore') {
                await checkSecret(state, b.command.actorId);
                await checkObjective(state, b.command.actorId);
                await followSeatExplore(b.command.actorId, b.command.path);
              }
              break;
            default: break;
          }
        } catch (err) {
          console.warn('[delve] event handler', b.type, err);
          deps.track('guard_error', { where: `delve:${b.type}`, message: String(err).slice(0, 200) });
        }
      }
      // 0.8.353 (T-LOOT): a find the list does not hold yet (the objective just used, a room just cleared, or a run
      // resumed from before the loot list) goes on it.
      if (events.some(e => e.body.type !== 'LootFound')) {
        try { await reconcileLoot(); } catch (err) { console.warn('[delve] loot', err); deps.track('guard_error', { where: 'delve:loot', message: String(err).slice(0, 200) }); }
      }
    })();
  }

  // ── Host actions ────────────────────────────────────────────────────

  async function rest(): Promise<void> {
    const pb = deps.proving.value;
    const s = deps.host.state.value;
    if (!pb || !s || !deps.isHost() || pb.restsRemaining <= 0 || restUsedThisBreak.value) return;
    if (s.phase === 'combat' || s.phase === 'surprise') { deps.toast.info('No resting mid-fight.'); return; }
    restUsedThisBreak.value = true;
    const res = await deps.host.dispatch({ type: 'ShortRest', actorId: 'host' });
    if (!res.legality.legal) { restUsedThisBreak.value = false; deps.toast.info(res.legality.reasons[0] ?? 'Cannot rest now.'); return; }
    await patchProvingRun(deps.campaignId, { restsRemaining: Math.max(0, pb.restsRemaining - 1) });
    // pass69 (the party's short rest): the surges are the engine's to spend now. `ShortRest` raises a
    // `restSurges` window on every player-controlled seat and parks the rest until they answer, which also
    // refuses the loop that used to run here; the same command spends the standing 80% policy for the
    // brain-run heroes, and a seat that never answers gets that policy from its own window's clock.
    deps.log('The party catches its breath — each hero says how many healing surges to spend; encounter powers return.');
  }

  /** 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER): the host ends a WON delve — the last room cleared, the party done
   *  looking round. The engine's `EndEncounter` with outcome victory: the same result, board score and server replay the
   *  instant end gave (rooms, rounds, surges are counted from the record, not from when the button is pressed). Open
   *  windows lapse first, as a retreat's do. */
  async function finishDelve(): Promise<void> {
    if (!deps.isHost() || deps.proving.value?.state !== 'active' || finished) return;
    const s0 = deps.host.state.value;
    const pol = policy();
    if (!s0 || !pol || !delveWon(s0, pol)) { deps.toast.info('The final room still stands — clear it to finish the delve.'); return; }
    for (let i = 0; i < 12; i++) {
      const s = deps.host.state.value;
      const open = s?.suspended ? s.pendingDecisions[0] : null;
      if (!open) break;
      const lapsed = await deps.host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: open.id, choice: 'default' });
      if (!lapsed.legality.legal) break;
    }
    if (finished) return;
    const res = await deps.host.dispatch({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    if (!res.legality.legal) deps.toast.info(`Can't finish yet: ${res.legality.reasons[0] ?? 'the engine refused'}. Try again in a moment.`);
  }

  /** 0.8.353 (lane O-GEN2): the room card's Retreat — a won delve is not retreated from; leaving it is finishing it (the
   *  victory stands). Otherwise the retreat below. */
  async function leaveDelve(): Promise<void> {
    const s = deps.host.state.value, pol = policy();
    if (deps.isHost() && s && pol && s.phase !== 'ended' && delveWon(s, pol)) { await finishDelve(); return; }
    await retreat();
  }

  async function retreat(): Promise<void> {
    if (!deps.isHost() || deps.proving.value?.state !== 'active') return;
    if (!deps.host.state.value) {
      // The engine never (re)started here — a resume that found no state
      // doc. dispatch would throw "engine not running" and the party stayed
      // stuck in a dead run with no way out (Wonk1vet). Let
      // them out: record a retreat from what the campaign doc knows.
      if (finished) return;
      finished = true;
      const rooms = deps.proving.value?.rooms ?? [];
      const cleared = rooms.filter(r => r.rounds != null);
      const result: ProvingResultSummary = {
        roomsCleared: cleared.length,
        rounds: cleared.reduce((sum, r) => sum + (r.rounds ?? 0), 0),
        surgesSpent: 0,
        knockouts: 0,
        totalXp: cleared.reduce((sum, r) => sum + r.xp, 0),
        retreat: true,
      };
      deps.track('run_end', { state: 'wiped', retreat: true, rooms: result.roomsCleared, rounds: result.rounds, surges: 0, knockouts: 0, noState: true });
      await markRunEnded(deps.campaignId, 'wiped', result);
      deps.log('The party retreats — the delve state could not be recovered here. The delve stands.');
      return;
    }
    // 0.8.317 (review): a window still open — a reroll, an interrupt, a slide — made the engine refuse the
    // Retreat ("a decision is pending"), and the run was then ended PAST that refusal: no engine batch closed
    // the paused attack, so the log never heard the rest of it. The open windows now lapse first, through the
    // engine, exactly as their own clocks would let them (each takes its default), and only then does the party
    // retreat. A bounded number of rounds: a lapse can open the next window (the paused attack's next swing).
    let lapsedAny = false;
    for (let i = 0; i < 12; i++) {
      const s = deps.host.state.value;
      const open = s?.suspended ? s.pendingDecisions[0] : null;
      if (!open) break;
      const lapsed = await deps.host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: open.id, choice: 'default' });
      if (!lapsed.legality.legal) break;
      lapsedAny = true;
    }
    if (lapsedAny) deps.log('The open window lapses as the party pulls back.');
    const before = deps.host.state.value;
    // The lapsed windows finished the fight themselves (the last swing felled the last foe): the run ended on its own.
    if (finished) return;
    if (before?.phase === 'ended') {
      // An engine that ended with the run still open (a host lost between the two): close it on the engine's word.
      await finish(before, before.outcome ?? 'retreat');
      return;
    }
    const res = await deps.host.dispatch({ type: 'Retreat', actorId: 'host' });
    if (!res.legality.legal) {
      if (before?.phase === 'setup') {
        // Nothing to retreat from (setup): end it as a retreat directly.
        await finish(before, 'retreat');
        return;
      }
      // Never end the run past the engine's refusal — say why instead.
      deps.toast.info(`Can't retreat yet: ${res.legality.reasons[0] ?? 'the engine refused'}. Try again in a moment.`);
    }
  }

  async function submit(): Promise<void> {
    if (deps.submitting.value) return;
    deps.submitting.value = true;
    try {
      // The server replays the published record: make sure the last batch
      // (the wipe or the finale) has landed before asking.
      if (deps.hasLease()) { try { await deps.host.flush(); } catch { /* the flush retries on its own */ } }
      const res = await submitGauntletRun(deps.campaignId);
      deps.submitState.value = res.accepted ? 'accepted' : 'failed';
      if (res.accepted) deps.toast.success(`On the board — attempt #${res.attemptNumber ?? 1}.`);
      else {
        deps.track('submit_reject', { reason: (res.reason ?? 'unknown').slice(0, 200) });
        deps.toast.error(res.reason ?? 'Submission rejected.');
      }
    } catch (e) {
      deps.submitState.value = 'failed';
      deps.toast.error(e instanceof Error ? e.message : 'Submission failed.');
    } finally {
      deps.submitting.value = false;
    }
  }

  /** A seat rolls for the warded way: a SkillCheck command tagged 'challenge'. */
  async function challengeRoll(skill: string): Promise<void> {
    const pb = deps.proving.value;
    const ch = pb?.challenge;
    const me = deps.client.me.value;
    if (!ch || !challengeActive.value || !me) return;
    const res = await deps.client.send({ type: 'SkillCheck', actorId: me.id, skill, dc: ch.dc, purpose: 'challenge' });
    if (!res.accepted) deps.toast.info(res.reasons[0] ?? 'That check did not land.');
  }

  /** The delve-level gate the host applies to seat commands. */
  function blockCommand(cmd: { type: string }): string | null {
    if (cmd.type === 'Explore' && challengeActive.value) return 'The warded way bars the party — overcome the challenge first.';
    return null;
  }

  /** Per-room foe counts, published with the view (never spoils: counts only). */
  function viewExtras(state: EncounterState): Record<string, unknown> {
    const pb = deps.proving.value;
    const rooms = pb?.engineRooms ?? [];
    const out: Array<{ id: string; left: number; unseen: number }> = [];
    for (const id of rooms) {
      const room = state.battlefield.rooms.find(r => r.id === id);
      if (!room) { out.push({ id, left: 0, unseen: 0 }); continue; }
      let left = 0, unseen = 0;
      for (const mid of room.members) {
        const c = state.combatants[mid];
        if (!c || c.side !== 'enemy' || c.status.dead || c.status.removed) continue;
        left++;
        if (!c.status.seenBy.includes('party')) unseen++;
      }
      out.push({ id, left, unseen });
    }
    return { rooms: out, lastClear: lastClear.value };
  }

  // ── HUD model (every client) ─────────────────────────────────────────

  const hud = computed<RunHudModel>(() => {
    const pb = deps.proving.value;
    const v: PlayerView | null = deps.client.view.value;
    const cfg = tierConfig(pb?.tier);
    const cleared = roomsCleared.value;
    const currentRoom = Math.min(engineRooms.value.length || 3, cleared + 1);
    const extras = deps.client.local.value && deps.host.state.value
      ? viewExtras(deps.host.state.value)
      : deps.client.remoteExtras.value;
    const roomCounts = (extras.rooms as Array<{ id: string; left: number; unseen: number }> | undefined) ?? [];
    // Progress order is not contact order: players can enter a later room first.
    const fighting = v?.phase === 'combat' || v?.phase === 'surprise';
    const activeRooms = new Set(v?.battlefield.rooms.filter(r => r.status === 'alerted').map(r => r.id) ?? []);
    const nextRoomId = engineRooms.value.find(id => v?.battlefield.rooms.find(r => r.id === id)?.status !== 'cleared');
    const counts = fighting
      ? roomCounts.filter(r => activeRooms.has(r.id)).reduce((sum, r) => ({ left: sum.left + r.left, unseen: sum.unseen + r.unseen }), { left: 0, unseen: 0 })
      : roomCounts.find(r => r.id === nextRoomId);
    const clear = (extras.lastClear as { roomNo: number; ticks: number } | null | undefined) ?? null;
    const lingering = !!clear && v?.phase === 'exploration' && v.explorationTicks === clear.ticks;
    const phase = lingering ? 'cleared' : (v?.phase ?? null);
    const inCombat = phase === 'combat' || phase === 'surprise';
    const ch = pb?.challenge;
    const companions = (v?.combatants ?? []).filter(c => c.side === 'party' && c.kind !== 'pc' && c.controller === 'brain').map(c => ({ name: c.name, wound: c.wound }));
    const rec = pb?.rooms.find(r => r.order === (clear?.roomNo ?? cleared));
    // S10 (D5): a lobby whose last Start never finished says so (the marker landed, the state doc never did).
    const startingTs = (pb?.starting as { ts?: { toMillis?: () => number } } | null | undefined)?.ts;
    const startingAge = startingTs?.toMillis ? Date.now() - startingTs.toMillis() : null;
    const startStale = pb?.state === 'lobby' && !!pb?.starting && !starting.value && (pb?.startError != null || (startingAge != null && startingAge > 90_000));
    // aghgnNITqPLIfxtZXDOt: a rest is taken BETWEEN rooms, and the delve
    // ends the moment the last room is credited (`delveWon` → EndEncounter above;
    // `shouldRest` in hostLoop.ts refuses with `roomsLeft <= 0` for the same reason).
    // So the breaks are after rooms 1..n-1 and no further: an unspent rest carried into
    // the last room can never be taken, and the HUD's "1 rest left" read as a promise.
    // Count the breaks that are actually still coming — the one the party is standing
    // in right now, plus one after each room before the last.
    const roomTotal = engineRooms.value.length || 3;
    // The break the party is in now (any clear opens one, and it stays open until the
    // next fight), plus one after each room that still has a room behind it, plus one for
    // a side chamber that has not fallen yet — its clear opens a break like any other, and
    // this count left it out, so a delve with a side chamber was told it had two breaks
    // when it had three and an Adventurer's third rest read as unspendable. Nothing once
    // the last room is credited: that clear ends the delve.
    const sideChamber = pb?.side ? { exists: true, cleared: !!pb.side.cleared } : null;
    const breaksLeft = restBreaksLeft(cleared, roomTotal, sideChamber);
    const restsRemaining = pb?.restsRemaining ?? 0;
    const restsUsable = Math.min(restsRemaining, breaksLeft);
    const hint = pb?.state === 'lobby'
      ? (startStale ? `The last Start did not finish${pb?.startError ? ` (${pb.startError})` : ''} — press Start again.` : null)
      : pb?.state !== 'active' ? null
      : phase === 'exploration' && cleared === 0 ? 'Drag your hero to move · tap a monster to target it · walk up to doors · an illegal move snaps back and says why · tap ? for the rundown.'
      // "the last break" is a count, not a room number: a side chamber still to fall has
      // a break of its own behind it, so clearing room 2 is not necessarily the end of them.
      // 0.8.330 (GgBlDr76eyOysT8CuW8B): it said "Rest here or press on" with no rest left (the Legend
      // delve's one rest was taken after room 1) and no button to press — the line now says what is left.
      : phase === 'cleared' ? breakHint({ phase, breaksLeft, restsRemaining, restsUsable, isHost: deps.isHost(), restedThisBreak: restUsedThisBreak.value })
      : null;
    // S10 (D6, iQ5o8OcYRDm51ssnXawp): the table's connection, for the banner — a seat whose listeners are down
    // (or serving cache), or a host whose publishes fail, is told the table is paused rather than shown a stale
    // fight as if it were live.
    const connection: RunHudModel['connection'] = deps.client.local.value
      ? (deps.host.publishing.value === 'failing' ? 'publishFailing' : 'live')
      : deps.linkStale?.() && deps.client.connection.value === 'live' ? 'offline'
      : deps.client.connection.value;
    return {
      state: pb?.state ?? 'lobby',
      phase,
      round: v?.round ?? 0,
      tierLabel: cfg.label,
      level: pb?.level ?? 1,
      mode: pb?.mode ?? 'practice',
      weekId: pb?.weekId ?? null,
      isHost: deps.isHost(),
      inviteCode: deps.campaign()?.inviteCode ?? null,
      memberCount: deps.campaign()?.memberUids?.length ?? 1,
      seatedCount: seatedCharacters.value.length,
      startReady: startReady.value,
      starting: starting.value,
      roomsCleared: cleared,
      currentRoom,
      // 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER): how many rooms, which one is the boss room, and whether it fell —
      // read off the view's own rooms (every seat sees the same), so the card names the boss room before it is entered
      // and offers the host "Finish the delve" once it is cleared.
      roomTotal,
      finaleWon: pb?.state === 'active' && !!engineRooms.value.length
        && v?.battlefield.rooms.find(r => r.id === engineRooms.value[engineRooms.value.length - 1])?.status === 'cleared',
      // 0.8.353 (lane O-GEN3): a room that joined the fight on now, and the run summary's XP planned vs fought.
      joinedLine: joinedFightLine(provingWithJoins(), id => v?.battlefield.rooms.find(r => r.id === id)?.status),
      // 0.8.353 (07AClHb0syD0X1sHfv6l): a won run with a main room standing says which, and that the side chamber counts apart.
      partialLine: pb?.state === 'complete' && v
        ? partialClearLine(unfoughtMainRooms(engineRooms.value, new Set(v.history.roomsCleared)), !!pb?.side?.cleared)
        : null,
      difficulty: difficultyLines(provingWithJoins(), id => v?.battlefield.rooms.find(r => r.id === id)?.status),
      restsRemaining,
      restsUsable,
      // A rest wants a fight behind it, and the side chamber is a fight: a party that
      // took the bonus room before its first main room had cleared one and was still
      // refused (aghgnNITqPLIfxtZXDOt, the same asymmetry as the break-flag reset).
      canRest: deps.isHost() && pb?.state === 'active' && !inCombat && (cleared > 0 || !!pb?.side?.cleared) && restsRemaining > 0 && !restUsedThisBreak.value && phase !== null,
      foesLeft: counts?.left ?? 0,
      foesUnseen: counts?.unseen ?? 0,
      actingName: deps.client.actingName.value,
      myTurn: deps.client.isMyTurn.value,
      // 0.8.345: the host's own flag counts too (challengeActive), so the panel is up the moment the way is barred.
      challenge: ch && (ch.active || challengeActive.value) ? {
        name: ch.name, flavor: ch.flavor, skills: ch.skills, dc: ch.dc, xp: ch.xp,
        successes: ch.successes ?? 0, failures: ch.failures ?? 0,
        mods: Object.fromEntries(ch.skills.map(s => [s, deps.skillMod(s)])),
        done: ch.done ?? null,
      } : null,
      wardAlive: !!(pb?.ward && !pb.ward.destroyed && cleared >= 2 && (v?.objects ?? []).some(o => o.id === pb.ward!.tokenId && !o.destroyed)),
      objective: pb?.objective ? {
        line: pb.objective.line, name: pb.objective.name, reached: !!pb.objective.reached, reachedBy: pb.objective.reachedBy ?? null,
        // 0.8.351 (v13): used, not just reached — what was inside and the board's points.
        ...(pb.objective.usable ? { usable: true, used: !!pb.objective.used, usedBy: pb.objective.usedBy ?? null, treasure: (pb.objective.treasure ?? []).map(t => t.name), points: OBJECTIVE_POINTS, ...(pb.objective.xp ? { xp: pb.objective.xp } : {}) } : {}),
      } : null,
      loot: phase === 'cleared' && rec ? rec.loot.map(l => l.note ? `${l.name} — ${l.note}` : l.name) : [],
      result: pb?.result ?? null,
      submitting: deps.submitting.value,
      submitState: deps.submitState.value,
      hint,
      connection,
      companions,
      // 0.8.354 (riuKjlpJ #2): the host's follow-distance setting, offered while a companion tags along.
      ...(deps.isHost() && companions.length ? { followGap: followGap.value } : {}),
      sheet: sheetSummary.value.length
        ? sheetSummary.value.reduce((acc, s) => ({ automated: acc.automated + s.tally.automated, manual: acc.manual + s.tally.manual, noPlayEffect: acc.noPlayEffect + s.tally.noPlayEffect, noted: acc.noted + s.tally.noted }), { automated: 0, manual: 0, noPlayEffect: 0, noted: 0 })
        : null,
      // S12: the board a gauntlet run lands on, from the seated clones — the same derivation the server runs at
      // submit (runLegality), so what the card says before Start is what the board does after.
      board: pb?.mode === 'gauntlet'
        ? runLegality(seatedCharacters.value.map(c => ({
          name: c.name,
          usedHomebrewPacks: c.usedHomebrewPacks ?? null,
          payload: c.homebrewIds?.length ? { selectedFeats: c.homebrewIds.map(id => ({ id })) } : undefined,
        })))
        : null,
    };
  });

  return {
    start, rest, retreat: leaveDelve, finishDelve, submit, challengeRoll,
    onApplied, blockCommand, viewExtras,
    hud, starting, startReady, challengeActive, roomsCleared, engineRooms,
    restUsedThisBreak, sheetSummary, followGap, setFollowGap,
    /** For the host's own late joiners: seat + add to the engine. */
    async seatLateJoiner(c: DelveSeatCharacter): Promise<void> {
      c = { ...c };
      if (latePreparing.has(c.id)) return;
      latePreparing.add(c.id);
      try {
        const pb = deps.proving.value;
        const s = deps.host.state.value;
        if (!pb || !s || !deps.isHost() || !deps.hasLease() || pb.state !== 'active') return;
        if (Object.values(s.combatants).some(x => x.characterId === c.id)) return;
        const cells = pb.spawnCells.length ? pb.spawnCells : [{ x: 2, y: 2 }];
        const taken = new Set(Object.values(s.combatants).map(x => `${x.pos.x},${x.pos.y}`));
        const cell = cells.find(x => !taken.has(`${x.x},${x.y}`)) ?? cells[0];
        const priorToken = deps.heroTokenId(c.id);
        const tokenId = priorToken ?? crypto.randomUUID();
        // Same shape, same reason as start()'s compare: the host's own lease heartbeat
        // must not read as "the party changed" while this seat is being prepared.
        // Unlike the lobby, an ACTIVE run writes other proving.* fields (rooms cleared,
        // challenge, rests, secret found ...). Every one of those writes follows an engine
        // dispatch, so the `now !== s` / `!now` engine-state check below is what protects
        // this path against them; the signature only excludes the heartbeat. Keep both.
        const runVersion = provingRunSignature(pb);
        const uid = deps.uid();
        const versions = await sourceVersions([c]);
        const built = await loadHeroSetup({ id: tokenId, characterId: c.id, ownerUid: c.ownerUid, pos: { x: cell.x, y: cell.y, elev: 0 }, controller: c.ownerUid === deps.uid() ? 'host' : `player:${c.ownerUid}` });
        await deps.refreshParty?.({ requireComplete: true });
        const latestVersion = await sourceVersions([c]);
        const now = deps.host.state.value;
        if (provingRunSignature(deps.proving.value) !== runVersion || !now || !deps.isHost() || !deps.hasLease() || deps.uid() !== uid
          || !seatedCharacters.value.some(x => x.id === c.id && x.ownerUid === c.ownerUid)
          || deps.heroTokenId(c.id) !== priorToken || latestVersion !== versions) throw new Error('The party changed. Please retry.');
        if (Object.values(now.combatants).some(x => x.characterId === c.id)) return;
        if (now !== s) throw new Error('The table changed while preparing. Please retry.');
        if (!priorToken) deps.spawnHeroToken(c, cell, tokenId);
        const result = await deps.host.dispatch({ type: 'AddCombatant', actorId: 'host', setup: built.setup });
        if (!result.legality.legal) throw new Error('The character could not be seated. Please retry.');
        deps.log(`${c.name} joins the delve at the entrance!`);
        // The late seat's sheet gets the same verdict surface as a Start seat.
        sheetSummary.value = [...sheetSummary.value.filter(s => s.name !== built.setup.name), { name: built.setup.name, className: built.setup.className ?? null, tally: built.tally, lines: built.lines }];
        for (const w of built.warnings) deps.log(`Sheet note — ${built.setup.name}: ${w}`);
        for (const line of sheetSummaryLines(built.setup.name, built)) deps.log(`Sheet note — ${line}`);
        const families = new Map<string, number>();
        for (const l of built.notAutomated) families.set(l.family, (families.get(l.family) ?? 0) + 1);
        deps.track('hero_not_automated', {
          hero: built.setup.name, class: built.setup.className ?? null, level: built.setup.level, lateJoiner: true,
          count: built.notAutomated.length, ...built.tally,
          families: [...families.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} ×${n}`).join(' | '),
          sample: built.notAutomated.slice(0, 5).map(n => `${n.power}: ${n.text}`).join(' | ').slice(0, 600),
        });
      } catch (e) {
        console.error('[delve] late seat failed', e);
        deps.toast.error('Could not prepare this character to join. Please retry.');
      } finally { latePreparing.delete(c.id); }
    },
    /** Party view helper for callers. */
    partyView: (state: EncounterState) => engineView(state, 'party'),
  };
}

export type DelveRun = ReturnType<typeof useDelveRun>;
