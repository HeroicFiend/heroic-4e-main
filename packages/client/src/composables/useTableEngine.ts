/**
 * useTableEngine — "Run with the engine" at a campaign table (F-TABLE, 0.8.348; ENCOUNTER-ENGINE-PLAN Phase 5).
 *
 * The delve already runs the 4e Encounter Engine inside a campaign: `useEncounterHost` (the lease holder owns one
 * EncounterState and publishes `engine/*`), `useEncounterClient` (every seat reads the party view and sends intents),
 * `useEngineMirrors` (engine → tokens, the tracker's encounter doc, live docs, the combat log). A plain campaign
 * table reuses all of it; this composable only owns what is different about a table:
 *
 *   Who hosts   Any DM's tab (0.8.351, V-TABLE-B, decision 21 — the owner or a 'dm'/'co-dm' member; firestore.rules lets
 *               a DM write `tableEngine` alone); the lease rides `tableEngine.hostLease` the way a delve's rides
 *               `proving.hostLease`, so exactly one DM tab runs it and another DM's tab takes over a dead lease.
 *   The run     `campaigns/{id}.tableEngine = { state: 'active' | 'ended', runId, hostUid, hostLease, … }`. While it is
 *               active VttPage reads it as the run block (`tableProvingBlock`), so every delve seat surface — the
 *               Powers bar on the engine, the hero card, the Targets panel, reaction windows, the tracker — runs
 *               unchanged for the players. Nothing about rooms, rests, rewards or boards applies.
 *   Setup       `tableEncounterSetup` (proving/tableSetup.ts): the map's walls/doors/terrain through the delve's own
 *               converter, the placed monsters from their stat blocks at the tokens' current HP, each PC token's
 *               LIVE character compiled by the delve's `loadHeroSetup` with its live doc laid over it.
 *   Monsters    Controller 'host': the DM plays them from the DM panel (`TableEnginePanel.vue`) and drags their
 *               tokens (an engine Move); "Let the engine play it" sets one to the brain (`SetController`, 0.8.351).
 *               0.8.351: a DM-run monster's reactions and opportunity attacks are the DM's windows on the delve
 *               banner (`dmDecisions`); one left to time out is the brain's (`timeoutAnswer`).
 *   End         The DM presses End: EndEncounter, then each hero's live doc and every token get the engine's final
 *               numbers (`tableWriteBack`), the tracker is cleared, the run block reads 'ended', the engine docs and
 *               intents are deleted, and the table is free-form again.
 *
 * Firestore: no new paths and no rule changes — `engine/*` and `intents/*` are the delve's (DM writes; members read
 * the view and the feed; members create intents as themselves), the campaign doc is the owner's, and a DM of a linked
 * campaign may write a character's live doc. The record is kept only for the log: a table run is never submitted.
 */

import { computed, ref, watch } from 'vue';
import {
  collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, updateDoc, writeBatch,
} from 'firebase/firestore';
import { getDb, loadCharacter } from '../firebase.js';
import type { Command, Controller, Decision, EncounterEvent, EncounterState, MonsterSetup, PcSetup } from '@heroic4e/shared/combat/types.js';
import type { ProvingBlock } from '@heroic4e/shared/proving/runTypes.js';
import { answerDecision, monsterPlaybook, nextCommand } from '@heroic4e/shared/proving/brain.js';
import { heroPlaybookFor } from '@heroic4e/shared/proving/heroBot.js';
import { mulberry32, seedFrom } from '@heroic4e/shared/proving/rng.js';
import { monsterSetupFrom } from '@heroic4e/shared/combat/compileMonster.js';
import type { Monster } from '@heroic4e/shared';
import { loadHeroSetup, sheetSummaryLines, type HeroSeat } from '../proving/heroSetup.js';
import {
  allyControllerFor, liveToPcSetup, tableControllerFor, tableEncounterSetup, tableTokenWriteBack, tableWriteBack,
  type MonstersBy, type TableLiveDoc, type TableMapSnapshot, type TableTokenLike,
} from '../proving/tableSetup.js';
import {
  basicActionOptions, describeCommand, dmTurnActor, dmViewRow, isDmRun, tableCreatureRows, targetOptions, untargetedCommand,
} from '../proving/tableMonsters.js';
import { updateCharacterLiveState, updateEncounter } from '../firebaseCampaigns.js';
import { tableCarryCommands } from '../proving/tableConditions.js';
import { savedVitals, withSavedVitals, type SavedStamp } from '../proving/savedVitals.js';
import { displayStampFor } from '../utils/viewerStamp.js';
import type { EncounterHost } from './useEncounterHost.js';
import type { EncounterClient } from './useEncounterClient.js';
import { brainMiscCommand, isAttackUse, miscCommandOptions, type BrainMisc } from '../components/proving/miscUi.js';
import { dmEngineMove } from '../utils/dmCreatureMove.js';
import { chargeRefusal, chargeTargetsBeside, offeredCharges } from '../components/proving/engineUi.js';
import { chooseChargeAttack, chooseChargeTarget, type ChargeChoose } from '../proving/chargePick.js';

/** `campaigns/{id}.tableEngine` — the table's run marker (owner-written). */
export interface TableEngineBlock {
  state: 'active' | 'ended';
  runId: string;
  hostUid: string;
  hostLease?: { clientId: string; ts: unknown } | null;
  startedAt?: unknown;
  endedAt?: unknown;
  seed?: number;
  partySize?: number;
}

/** While a table run is active, the run block the delve's machinery reads (state 'active', the lease). Everything
 *  delve-only on it (rooms, rests, challenge, ward) is empty, and VttPage gates those surfaces on `isDelve`. */
export function tableProvingBlock(te: TableEngineBlock | null | undefined): ProvingBlock | null {
  if (!te || te.state !== 'active') return null;
  return {
    mode: 'table', tier: 'table', level: 1, partySize: te.partySize ?? 1, seed: te.seed ?? 0, weekId: null,
    delveGenVersion: 0, state: 'active', currentRoom: 0, side: null, secret: null, challenge: null,
    engineRooms: [], engineSide: null, ward: null, companion: null, twist: null, restsRemaining: 0, rooms: [],
    hostLease: te.hostLease ?? null,
  } as unknown as ProvingBlock;
}

/** The lease heartbeat for a table run (the delve's `writeHostLease`, on the table's block). */
export async function writeTableLease(campaignId: string, clientId: string): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    'tableEngine.hostLease': { clientId, ts: serverTimestamp() },
    updatedAt: serverTimestamp(),
  });
}

/** Delete a table's engine record and its intents (the next run starts clean; feed cursors restart at 0). */
export async function clearTableEngineDocs(campaignId: string): Promise<void> {
  const db = getDb();
  const refs = [] as Array<ReturnType<typeof doc>>;
  for (const sub of ['feed', 'events'] as const) {
    const snap = await getDocs(collection(db, 'campaigns', campaignId, 'engine', sub, 'batches'));
    for (const d of snap.docs) refs.push(d.ref);
  }
  const intents = await getDocs(collection(db, 'campaigns', campaignId, 'intents'));
  for (const d of intents.docs) refs.push(d.ref);
  // 0.8.351 (V-TABLE-B): each player's explored squares of the run (useSeatExplored) — the next run starts unexplored.
  try {
    const seats = await getDocs(collection(db, 'campaigns', campaignId, 'seatFog'));
    for (const d of seats.docs) refs.push(d.ref);
  } catch (e) { console.warn('[table-engine] seat fog', e); }
  // 0.8.367 (lane X): the run's Discord questions (useDiscordAsks) — an open one's message then says the fight ended.
  try {
    const asks = await getDocs(collection(db, 'campaigns', campaignId, 'discordAsks'));
    for (const d of asks.docs) refs.push(d.ref);
  } catch (e) { console.warn('[table-engine] discord asks', e); }
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    for (const r of refs.slice(i, i + 400)) batch.delete(r);
    await batch.commit();
  }
  await Promise.allSettled(['state', 'setup', 'view'].map(id => deleteDoc(doc(db, 'campaigns', campaignId, 'engine', id))));
}

export interface TableTokenFull extends TableTokenLike {
  floor?: number;
}

export interface TableEngineDeps {
  campaignId: string;
  uid: () => string;
  clientId: () => string;
  /** This tab's user owns the campaign (the only one who may host a table run). */
  isOwner: () => boolean;
  /** 0.8.351 (V-TABLE-B, plan decision 21): this tab's user may host a table run — any DM of the campaign (the owner,
   *  or a member whose row reads 'dm' / 'co-dm'; firestore.rules `writesTableEngineOnly`). Absent = the owner alone. */
  canHost?: () => boolean;
  block: () => TableEngineBlock | null;
  hasLease: () => boolean;
  host: EncounterHost;
  client: EncounterClient;
  mirrors: { reset: () => void; flushHeld: () => void; quiesce?: () => Promise<void> };
  map: () => TableMapSnapshot;
  /** Tokens on the active floor. */
  tokens: () => TableTokenFull[];
  /** 0.8.351 (V-TABLE-B, plan decision 26): every token of the map, on every floor (absent = the active floor's). The
   *  creatures of the other floors are seated away at Start; End writes back to all of them. */
  allTokens?: () => TableTokenFull[];
  /** 0.8.351 (V-TABLE-B): the floor the table shows (the DM's floor switch). Absent = 0. */
  activeFloor?: () => number;
  /** The uid that plays this PC token (its controller grant, else the character's owner). */
  controllerUidOf: (token: TableTokenFull) => string | null;
  pushTokenUpdate: (id: string, patch: Record<string, unknown>) => Promise<void>;
  /** A token for a companion the hero's own sheet seats (the delve's `ownedCompanionToken`). Idempotent. */
  spawnOwnedCompanionToken: (companion: MonsterSetup, ownerUid: string, floor?: number) => void;
  reactionWindowMs: () => number;
  log: (text: string) => void;
  toast: { info: (t: string) => void; error: (t: string) => void; success: (t: string) => void; warn?: (t: string) => void };
  track?: (event: string, data?: Record<string, unknown>) => void;
  /** 0.8.366 (fix lane F1): asks the DM a yes / no (a move that would spend a creature's standard action). Absent = no. */
  confirm?: (title: string, sub: string) => Promise<boolean>;
  /** 0.8.367 (lane C): the table's chooser (VttPage `provingConfirm`) — "Charge which enemy?", "Charge with which attack?".
   *  Absent = the first legal one (no question). */
  choose?: ChargeChoose;
}

const LIVE_BEFORE_KEY = (campaignId: string, runId: string) => `h4e-table-live-before-${campaignId}-${runId}`;

export function useTableEngine(deps: TableEngineDeps) {
  const starting = ref(false);
  const ending = ref(false);
  const lastError = ref<string | null>(null);
  /** The creature the DM's panel is looking at (a token press picks it). */
  const pickedId = ref<string | null>(null);
  /** 0.8.366 (4YRbloIv): the hero the DM acts as in this fight (its token's "Act as"): the panel shows its cards
   *  and the engine's targets for them, and its windows come to the DM's banner too. */
  const actAsId = ref<string | null>(null);
  let brainRng = mulberry32(seedFrom(Date.now(), 'table-dm'));

  const active = computed(() => deps.block()?.state === 'active');
  const runId = computed(() => (active.value ? deps.block()?.runId ?? null : null));
  /** The DM's tab that hosts this run (owner + lease + engine state). */
  /** 0.8.351 (V-TABLE-B): any DM of the campaign hosts (decision 21); the lease still lets exactly one tab run it. */
  const canHost = (): boolean => deps.canHost?.() ?? deps.isOwner();
  const hosting = computed(() => active.value && canHost() && deps.hasLease() && !!deps.host.state.value);

  // ── Readiness (before Start) ───────────────────────────────────────

  const readiness = computed(() => {
    const toks = deps.tokens();
    const monsters = toks.filter(t => !!t.monsterData && !t.characterId && !t.isPlayerControlled && t.alignment !== 'ally' && !t.trapData && !(typeof t.currentHp === 'number' && t.currentHp <= 0));
    const allies = toks.filter(t => !!t.monsterData && !t.characterId && (t.isPlayerControlled || t.alignment === 'ally'));
    const heroes = toks.filter(t => !!t.characterId);
    const reasons: string[] = [];
    if (!canHost()) reasons.push('Only a DM of this campaign can start a fight the table runs.');
    if (monsters.length === 0) reasons.push('Place at least one monster with a stat block on the map.');
    if (heroes.length === 0) reasons.push('Put at least one character token on the map.');
    if (active.value) reasons.push('The table is already running a fight.');
    return { monsters: monsters.length, allies: allies.length, heroes: heroes.length, reasons };
  });

  // ── Start ──────────────────────────────────────────────────────────

  async function readLive(characterId: string): Promise<TableLiveDoc | null> {
    try {
      const snap = await getDoc(doc(getDb(), 'characters', characterId, 'live', 'current'));
      return snap.exists() ? (snap.data() as TableLiveDoc) : null;
    } catch (e) {
      console.warn('[table-engine] live doc', characterId, e);
      return null;
    }
  }

  async function waitFor(pred: () => boolean, ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    while (!pred()) {
      if (Date.now() > until) return false;
      await new Promise(r => setTimeout(r, 100));
    }
    return true;
  }

  async function start(how: { monstersBy?: MonstersBy } = {}): Promise<boolean> {
    if (starting.value || active.value) return false;
    const monstersBy: MonstersBy = how.monstersBy === 'table' ? 'table' : 'dm';
    const ready = readiness.value;
    if (ready.reasons.length) { deps.toast.info(ready.reasons[0]); return false; }
    starting.value = true;
    lastError.value = null;
    const uid = deps.uid();
    try {
      const tokens = deps.tokens();
      // 0.8.351 (V-TABLE-B, plan decision 26): every floor's creatures are in the roster; those not on the active floor
      // are seated away until they reach it (or the DM's floor switch brings the fight to them).
      const floor = deps.activeFloor?.() ?? 0;
      const everywhere = deps.allTokens?.() ?? tokens;
      const onFloor = new Set(tokens.map(t => t.id));
      const awayTokens = everywhere.filter(t => !onFloor.has(t.id) && (t.floor ?? 0) !== floor);
      const heroTokens = [...tokens, ...awayTokens].filter(t => !!t.characterId);
      const heroes: PcSetup[] = [];
      const notes: string[] = [];
      const liveBefore: Record<string, TableLiveDoc | null> = {};
      const conditionCmds: Command[] = [];
      const heroConditions: Array<{ id: string; token: TableTokenFull; live: TableLiveDoc | null }> = [];
      const owned: Array<{ setup: PcSetup; ownerUid: string }> = [];
      for (const t of heroTokens) {
        const controllerUid = deps.controllerUidOf(t) ?? uid;
        const seat: HeroSeat = {
          id: t.id, characterId: t.characterId as string, ownerUid: controllerUid,
          pos: { x: t.x, y: t.y, elev: t.elevation ?? 0 },
          controller: tableControllerFor(controllerUid, uid),
        };
        let built;
        try {
          built = await loadHeroSetup(seat);
        } catch (e) {
          throw new Error(`${t.name}: ${(e as Error).message || 'the character could not be compiled'}`);
        }
        const live = await readLive(seat.characterId);
        liveBefore[seat.characterId] = live;
        // 0.8.351 (V-TABLE-B): the table plays the character's SAVED maxima (cachedStats, else the live doc's) — the
        // numbers the player's strip shows — over the seat's fresh derivation (savedVitals.ts).
        const savedChar = await loadCharacter(seat.characterId).catch(() => null);
        // 0.8.353 (B-RULES4): a stamp an older version derived is read as re-derived (utils/viewerStamp — in memory, the
        // same derivation the DM's token warm-up started, so usually already cached; bounded 8 s, else the saved one).
        const shownStamp = savedChar
          ? await displayStampFor(savedChar as unknown as { id: string; payload?: unknown; cachedStats?: unknown; updatedAt?: unknown }, { timeoutMs: 8000 }).catch(() => null)
          : null;
        const saved = withSavedVitals(built.setup, savedVitals((shownStamp as SavedStamp | null) ?? (savedChar as { cachedStats?: SavedStamp } | null)?.cachedStats, live));
        built = { ...built, setup: saved.setup };
        if (saved.note) notes.push(`${built.setup.name || t.name}: ${saved.note}`);
        const awayOn = onFloor.has(t.id) ? null : (t.floor ?? 0);
        const pc: PcSetup = { ...liveToPcSetup({ ...built.setup, name: built.setup.name || t.name }, live), ...(awayOn != null ? { away: awayOn } : {}) };
        heroes.push(pc);
        owned.push({ setup: pc, ownerUid: controllerUid });
        heroConditions.push({ id: pc.id, token: t, live });
        for (const w of built.warnings) notes.push(`${pc.name}: ${w}`);
        for (const line of sheetSummaryLines(pc.name, built)) notes.push(line);
      }
      const seed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
      const result = tableEncounterSetup({ map: deps.map(), tokens, heroes, seed, reactionWindowMs: deps.reactionWindowMs(), hostUid: uid, floor, awayTokens, monstersBy });
      if (!result.enemyIds.length) throw new Error('no monster on the map has a stat block the table can read');
      // 0.8.351 (V-TABLE-B): every table condition rides in — the engine's own where it has one, a NOTED chip otherwise.
      const carried = tableCarryCommands(result.setup.combatants, heroConditions, everywhere);
      conditionCmds.push(...carried.commands);
      // A clean slate: the last run's feed would otherwise hold every seat's cursor past this run's first events.
      await clearTableEngineDocs(deps.campaignId);
      deps.mirrors.reset();
      const id = crypto.randomUUID();
      try { sessionStorage.setItem(LIVE_BEFORE_KEY(deps.campaignId, id), JSON.stringify(liveBefore)); } catch { /* the write-back reads the doc then */ }
      // The engine first, the run block second: a tab that sees 'active' with the lease and no engine RESUMES from
      // the published state, and there is none yet.
      // 0.8.351 (V-TABLE-B): the sheets as they were before the fight ride in the setup's meta too — a co-DM's tab (or
      // any tab that is not the one that started) that ends the run reads them there.
      await deps.host.start(result.setup, { table: true, runId: id, heroes: result.heroIds.length, monsters: result.enemyIds.length, floor, liveBefore: JSON.stringify(liveBefore) });
      // The DM drags the monsters it runs (the table's drag gate reads the token's owner): a token placed with no
      // owner (the Add Token dialog, a map-editor token) becomes the DM's for the fight.
      for (const t of everywhere) {
        if (result.enemyIds.includes(t.id) && !t.ownerId) void deps.pushTokenUpdate(t.id, { ownerId: uid }).catch(() => { /* drag stays free-form */ });
      }
      // 0.8.351 (V-TABLE-B): a hero seated away has its creatures with it, on its floor.
      for (const o of owned) for (const comp of o.setup.companions ?? []) deps.spawnOwnedCompanionToken(comp, o.ownerUid, o.setup.away ?? floor);
      await updateDoc(doc(getDb(), 'campaigns', deps.campaignId), {
        tableEngine: {
          state: 'active', runId: id, hostUid: uid, seed, partySize: heroes.length,
          hostLease: { clientId: deps.clientId(), ts: serverTimestamp() }, startedAt: serverTimestamp(),
        },
        updatedAt: serverTimestamp(),
      });
      if (!(await waitFor(() => deps.hasLease(), 6000))) deps.toast.info('The fight is seated; waiting for the table to answer…');
      deps.host.leaseChanged();
      for (const cmd of conditionCmds) {
        const res = await deps.host.dispatch(cmd);
        if (!res.legality.legal) notes.push(`could not carry a condition from the sheet: ${res.legality.reasons[0] ?? 'refused'}`);
      }
      await deps.host.flush();
      const allyBy = (pred: (c: Controller) => boolean): number => result.setup.combatants.filter(c => result.allyIds.includes(c.id) && pred(c.controller)).length;
      const allyBrain = allyBy(c => c === 'brain');
      const allySeat = allyBy(c => c.startsWith('player:'));
      const allyWords = [
        allySeat ? `${allySeat} ally creature${allySeat === 1 ? '' : 's'} played by ${allySeat === 1 ? 'its player' : 'their players'}` : '',
        allyBrain ? `${allyBrain} ally creature${allyBrain === 1 ? '' : 's'} (the engine plays ${allyBrain === 1 ? 'it' : 'them'})` : '',
      ].filter(Boolean);
      deps.log(`The table runs this fight: ${result.heroIds.length} hero${result.heroIds.length === 1 ? '' : 'es'}, ${result.enemyIds.length} monster${result.enemyIds.length === 1 ? '' : 's'}${allyWords.length ? `, ${allyWords.join(', ')}` : ''}. ${monstersBy === 'table' ? 'The table plays the monsters (the DM can take any one back in the panel).' : 'The DM runs the monsters by hand.'}`);
      for (const s of result.skipped) deps.log(`Left out of the fight: ${s.name} — ${s.why}.`);
      // 0.8.351 (V-TABLE-A): a monster token the DM handed to a player but left on the enemy side stays the DM's.
      for (const t of tokens) {
        if (result.enemyIds.includes(t.id) && t.ownerId && t.ownerId !== uid) deps.log(`${t.name}: its token is a player's, but it is on the enemy side — the DM runs it. "Add to Party" before Start hands it to that player's seat.`);
      }
      for (const w of result.warnings.slice(0, 8)) deps.log(`Map note — ${w}`);
      for (const n of notes) deps.log(`Sheet note — ${n}`);
      for (const n of carried.noted) deps.log(`Condition note — ${n}`);
      const awayCount = result.setup.combatants.filter(c => c.away != null).length;
      if (awayCount) deps.log(`${awayCount} creature${awayCount === 1 ? ' is' : 's are'} on another floor: seated away until ${awayCount === 1 ? 'it reaches' : 'they reach'} this floor, or the DM switches the fight to theirs.`);
      deps.track?.('table_engine_start', { heroes: result.heroIds.length, monsters: result.enemyIds.length, allies: result.allyIds.length, skipped: result.skipped.length, warnings: result.warnings.length, monsters_by: monstersBy });
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      lastError.value = msg;
      console.error('[table-engine] start failed', e);
      deps.toast.error(`The fight could not be started: ${msg}`);
      deps.track?.('table_engine_start_failed', { message: msg.slice(0, 200) });
      if (deps.host.running.value && !active.value) deps.host.stop();
      return false;
    } finally {
      starting.value = false;
    }
  }

  // ── End ────────────────────────────────────────────────────────────

  async function readLiveBefore(id: string | null): Promise<Record<string, TableLiveDoc | null>> {
    if (!id) return {};
    try {
      const raw = sessionStorage.getItem(LIVE_BEFORE_KEY(deps.campaignId, id));
      if (raw) return JSON.parse(raw) as Record<string, TableLiveDoc | null>;
    } catch { /* the setup's meta below */ }
    // 0.8.351 (V-TABLE-B): another DM's tab started this run (co-hosts), or this tab's session storage is gone — the
    // engine's setup doc carries the same snapshot in its meta.
    try {
      const snap = await getDoc(doc(getDb(), 'campaigns', deps.campaignId, 'engine', 'setup'));
      const meta = (snap.data() as { meta?: { runId?: string; liveBefore?: string } } | undefined)?.meta;
      if (meta?.liveBefore && (!meta.runId || meta.runId === id)) return JSON.parse(meta.liveBefore) as Record<string, TableLiveDoc | null>;
    } catch (e) { console.warn('[table-engine] live-before from the setup', e); }
    return {};
  }

  /** 0.8.353 (V-CTABLE2): a creature's name in the run (the grabber a held grab names when it goes back to the table). */
  function nameOfIn(s: EncounterState): (id: string) => string | null {
    return (id: string) => s.combatants[id]?.name ?? null;
  }

  /** The final numbers: each hero's live doc and every token the engine seated. */
  async function writeBack(s: EncounterState, before: Record<string, TableLiveDoc | null>): Promise<string[]> {
    const failed: string[] = [];
    const uid = deps.uid();
    // 0.8.351 (V-TABLE-B): every floor's tokens — a creature seated away keeps its numbers too.
    const tokenIds = new Set((deps.allTokens?.() ?? deps.tokens()).map(t => t.id));
    const jobs: Array<Promise<unknown>> = [];
    for (const c of Object.values(s.combatants)) {
      if (c.kind === 'object') continue;
      if (c.kind === 'pc' && c.characterId) {
        const charId = c.characterId;
        jobs.push(updateCharacterLiveState(charId, tableWriteBack(c, before[charId] ?? null, nameOfIn(s)), uid).catch((e) => {
          console.warn('[table-engine] live write-back', charId, e);
          failed.push(c.name);
        }));
      }
      if (tokenIds.has(c.id)) jobs.push(deps.pushTokenUpdate(c.id, tableTokenWriteBack(c, nameOfIn(s))).catch(() => { failed.push(`${c.name} (token)`); }));
    }
    await Promise.allSettled(jobs);
    return failed;
  }

  async function end(): Promise<boolean> {
    if (ending.value || !active.value || !canHost()) return false;
    ending.value = true;
    try {
      const id = runId.value;
      let s = deps.host.state.value;
      if (s && s.phase !== 'ended') {
        await deps.host.dispatch({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
        s = deps.host.state.value;
      }
      // 0.8.366 (fix lane F1): the log's held lines first, then no mirror write may land after the write-back.
      deps.mirrors.flushHeld();
      await deps.mirrors.quiesce?.();
      const failed = s ? await writeBack(s, await readLiveBefore(id)) : [];
      try { await deps.host.flush(); } catch { /* the record is the log's; the numbers are already written */ }
      await updateEncounter(deps.campaignId, deps.uid(), {
        active: false, round: 0, turnIndex: 0, combatants: [], surpriseRound: false, interruptingCombatantId: null,
      }).catch((e) => console.warn('[table-engine] tracker reset', e));
      await updateDoc(doc(getDb(), 'campaigns', deps.campaignId), {
        'tableEngine.state': 'ended', 'tableEngine.endedAt': serverTimestamp(), 'tableEngine.hostLease': null,
        updatedAt: serverTimestamp(),
      });
      deps.host.stop();
      deps.mirrors.reset();
      pickedId.value = null;
      actAsId.value = null;
      try { if (id) sessionStorage.removeItem(LIVE_BEFORE_KEY(deps.campaignId, id)); } catch { /* fine */ }
      void clearTableEngineDocs(deps.campaignId).catch((e) => console.warn('[table-engine] cleanup', e));
      deps.log(failed.length
        ? `The engine hands the table back. Could not write back: ${failed.join(', ')} — check those by hand.`
        : 'The engine hands the table back: hit points, surges and lasting conditions are on the sheets and tokens.');
      deps.track?.('table_engine_end', { failed: failed.length, round: s?.round ?? null });
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      deps.toast.error(`The fight did not end cleanly: ${msg}`);
      return false;
    } finally {
      ending.value = false;
    }
  }

  // ── The DM's hand ──────────────────────────────────────────────────

  async function dmSend(cmd: Command): Promise<boolean> {
    if (!hosting.value) { deps.toast.info('This tab is not the one running the fight.'); return false; }
    const res = await deps.host.dispatch(cmd);
    if (!res.legality.legal) deps.toast.error(res.legality.reasons[0] ?? 'The rules do not allow that.');
    return res.legality.legal;
  }

  /** Hand a creature to the brain (on) or take it back by hand (off). 0.8.351 (V-TABLE-A): an engine command
   *  (`SetController`, host-only), so the run's record replays the hand-off; before, it edited the host's state
   *  outside a command. The host loop picks the change up on the dispatch's own pump (a brain turn, or the brain
   *  answering a window the creature still has open). */
  async function setBrain(id: string, on: boolean): Promise<boolean> {
    const s = deps.host.state.value;
    const c = s?.combatants[id];
    if (!s || !c || c.kind === 'pc') return false;
    const want = on ? 'brain' : 'host';
    if (c.controller === want) return true;
    const ok = await dmSend({ type: 'SetController', actorId: 'host', targetId: id, controller: want });
    // The campaign log is the whole table's: a monster the party has not seen is not named there.
    if (ok && (c.side === 'party' || c.status.seenBy.includes('party'))) {
      deps.log(on ? `${c.name}: the table plays it from here.` : `${c.name}: the DM plays it by hand from here.`);
    }
    return ok;
  }

  /**
   * Update 2 (C1): every living monster to the table (on) or back to the DM's hand (off), in one press — each one its
   * own `SetController` in the record, one line in the log. The party's own creatures are not touched (a companion is
   * its player's; an ally the table plays stays the table's).
   */
  async function setAllBrains(on: boolean): Promise<number> {
    const s = deps.host.state.value;
    if (!s) return 0;
    const want: Controller = on ? 'brain' : 'host';
    const ids = Object.values(s.combatants)
      .filter(c => c.kind !== 'pc' && c.kind !== 'object' && c.side !== 'party' && !c.status.dead && !c.status.removed
        && (c.controller === 'host' || c.controller === 'brain') && c.controller !== want)
      .map(c => c.id);
    let changed = 0;
    for (const id of ids) {
      if (await dmSend({ type: 'SetController', actorId: 'host', targetId: id, controller: want })) changed += 1;
    }
    if (changed) deps.log(on ? `The table plays the monsters from here (${changed}).` : `The DM plays the monsters by hand from here (${changed}).`);
    return changed;
  }

  /** Set a creature's hit points by hand (an engine `SetHp`, logged). */
  async function setHp(id: string, hp: number): Promise<boolean> {
    if (!Number.isFinite(hp)) return false;
    return dmSend({ type: 'SetHp', actorId: 'host', targetId: id, hp: Math.floor(hp) });
  }

  /** Let the engine take ONE action for a by-hand creature (its next brain step). */
  async function engineStep(id: string): Promise<boolean> {
    const s = deps.host.state.value;
    const c = s?.combatants[id];
    if (!s || !c) return false;
    const step = nextCommand(s, id, brainRng, { playbook: c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role) });
    if (!step) { deps.toast.info(`${c.name}: the table sees nothing useful to do — end its turn.`); return false; }
    deps.log(`${c.name} (the table's pick): ${describeCommand(s, step.command)}.`);
    const out = brainCommand(step.command, s);
    const ok = await dmSend(out.command);
    out.settle?.(ok);
    return ok;
  }

  // ── 0.8.353 (F-SCHED2, F-MISC's gap): the DM's misc numbers on an engine-played creature's attack ──
  // Held on this (the host's) tab — not engine state, no schema change. The brain's command carries them as
  // `miscAttack` / `miscDamage` (miscUi.brainMiscCommand), so the record replays the same totals.
  const brainMisc = ref<Record<string, BrainMisc>>({});
  /** Set (or, with both numbers 0, clear) the numbers for a creature's next attack — or every attack while `keep`. */
  function setBrainMisc(id: string, attack: number, damage: number, keep: boolean): void {
    const m = miscCommandOptions(attack, damage);
    const next = { ...brainMisc.value };
    if (!m.miscAttack && !m.miscDamage) delete next[id];
    else next[id] = { attack: m.miscAttack ?? 0, damage: m.miscDamage ?? 0, keep };
    brainMisc.value = next;
  }
  /** The brain's command for a creature as it goes out (useEncounterHost's `brainCommand` hook, and "Engine: one
   *  action"): with the DM's numbers when it is an attack use. A one-shot set is used up when the engine accepts it. */
  function brainCommand(cmd: Command, s: EncounterState): { command: Command; settle?: (legal: boolean) => void } {
    const id = 'actorId' in cmd && typeof cmd.actorId === 'string' ? cmd.actorId : null;
    const misc = id ? brainMisc.value[id] : undefined;
    if (!id || !misc || !isAttackUse(cmd, s)) return { command: cmd };
    return {
      command: brainMiscCommand(cmd, s, misc),
      settle: (legal) => { if (legal && !misc.keep && brainMisc.value[id] === misc) setBrainMisc(id, 0, 0, false); },
    };
  }

  /** A DM-run creature's drag: the measured path → an engine Move (a double move when one move is not enough). */
  /** 0.8.366 (5fqCFbAg): `mode` is the DM's pick for this drag (utils/dmCreatureMove) — the move went out as a
   *  walk whatever the DM wanted, so a monster could not shift, run, fly or teleport in a fight the table runs. */
  async function moveCreature(id: string, from: { x: number; y: number }, path: Array<{ x: number; y: number }>, mode: string = 'walk'): Promise<boolean> {
    const s = deps.host.state.value;
    const c = s?.combatants[id];
    if (!s || !c) return false;
    const steps = path.filter(p => !(p.x === from.x && p.y === from.y));
    if (!steps.length) return true;
    // A charge (RC p.240) is the engine's Charge at an enemy the drag ends beside — each one is proposed and the first the
    // engine allows is sent (the engine rules on the path, the +1 and the melee basic attack).
    // 0.8.367 (lane C): it charged "the first enemy the drag ends beside" with no question. Now the delve's own chooser
    // (proving/chargePick.ts — the same `chargeTargetsBeside` / `offeredCharges` / `chargeRefusal` a hero's drag uses):
    // every enemy the end square could attack is proposed, the DM names one when more than one takes it, then the attack
    // when the engine offers more than one card for it (the melee basic attack first). The map lights the squares a
    // charge can end on while Charge is armed (VttPage `chargeLit`).
    if (mode === 'charge') {
      const end = steps[steps.length - 1];
      const enemies = Object.values(s.combatants)
        .filter(t => t.side !== c.side && t.kind !== 'object' && !t.status.dead && !t.status.removed)
        .map(t => ({ id: t.id, name: t.name, pos: { x: t.pos.x, y: t.pos.y }, sizeCells: t.sizeCells }));
      const foes = chargeTargetsBeside(end, enemies, 2);
      if (foes.length === 0) {
        deps.toast.info(`${c.name} cannot charge there — a charge must end next to an enemy (the lit squares are where one can end).`);
        return false;
      }
      const tried = foes.map(f => ({ foe: f, leg: deps.host.propose({ type: 'Charge', actorId: id, targetId: f.id, path: steps }) }));
      const adjacent = new Set(chargeTargetsBeside(end, foes, 1).map(f => f.id));
      const viable = offeredCharges(tried, adjacent);
      if (viable.length === 0) {
        deps.toast.info(`${c.name} cannot charge there — ${chargeRefusal(tried.find(t => t.leg)?.leg?.reasons)}. The lit squares are where a charge can end.`);
        return false;
      }
      const aimed = deps.choose ? await chooseChargeTarget(viable, c.pos, deps.choose) : viable[0];
      if (!aimed) return false;
      const charge: Extract<Command, { type: 'Charge' }> = { type: 'Charge', actorId: id, targetId: aimed.foe.id, path: steps };
      const att = deps.choose ? await chooseChargeAttack(aimed.leg?.preview?.chargeOptions ?? [], deps.choose) : {};
      if (!att) return false;
      if (att.powerId) charge.powerId = att.powerId;
      if (att.note) deps.toast.info(`${c.name}: ${att.note}`);
      return dmSend(charge);
    }
    const move = dmEngineMove(mode, steps);
    if (move.mode !== 'teleport' && Math.max(Math.abs(steps[0].x - c.pos.x), Math.abs(steps[0].y - c.pos.y)) !== 1) {
      deps.toast.info(`${c.name} is not where it was dragged from — drag it from its square.`);
      return false;
    }
    const cmd: Command = { type: 'Move', actorId: id, path: move.path, mode: move.mode };
    const leg = deps.host.propose(cmd);
    // 0.8.366 (fix lane F1 — the verifier's shot 20: a drag spent the monster's STANDARD action without a word): a move
    // that spends the standard action (a double move, or a move paid with the standard because the move action is gone)
    // is the DM's to agree to, as it is a player's (VttPage's "Double move?"). Refused here, nothing is spent.
    const askStandard = async (squares: number | null | undefined, double: boolean): Promise<boolean> => {
      const sub = double
        ? `${c.name}: ${squares ?? 'that many'} squares is more than its speed — a double move spends its standard action too (no attack this turn).`
        : `${c.name} has no move action left — this move spends its standard action (no attack this turn).`;
      return (await deps.confirm?.('Spend its standard action?', sub)) === true;
    };
    if (leg && !leg.legal) {
      const dbl: Command = { ...cmd, allowDoubleMove: true } as Command;
      const leg2 = deps.host.propose(dbl);
      if (leg2?.legal) {
        if (!(await askStandard(leg2.cost.squares, true))) return false;
        return dmSend(dbl);
      }
    } else if (leg?.legal && leg.cost.action === 'standard' && !(await askStandard(leg.cost.squares, false))) return false;
    return dmSend(cmd);
  }

  /** 0.8.366 (lane A — "being the DM, I should have the ability to do whatever I want with whatever tokens
   *  at any time"): the DM puts a creature the fight seats on a square by hand — `Place` (engine/handPlace.ts): any
   *  creature, any time, no action, no provoke. A DM tab that does not run the fight is told where it runs. */
  async function placeCreature(id: string, to: { x: number; y: number }): Promise<boolean> {
    if (!hosting.value) { deps.toast.info('Another tab of yours or a co-DM\'s is running this fight — move it there, or take the fight over.'); return false; }
    const c = deps.host.state.value?.combatants[id];
    if (!c) return false;
    return dmSend({ type: 'Place', actorId: 'host', targetId: id, pos: { x: to.x, y: to.y, elev: 0 } });
  }

  /** Does this tab run this token's creature by hand right now (the DM drags it as an engine move)? */
  function dmRunsToken(tokenId: string): boolean {
    if (!hosting.value) return false;
    return isDmRun(deps.host.state.value?.combatants[tokenId]);
  }

  // ── Reinforcements (Phase B) ───────────────────────────────────────

  /** Tokens with a stat block on the map that the engine does not seat (placed after Start). */
  const outsiders = computed(() => {
    const s = deps.host.state.value;
    if (!s || !hosting.value) return [] as TableTokenFull[];
    return deps.tokens().filter(t => !!t.monsterData && !t.characterId && !t.trapData && !s.combatants[t.id]
      && !(typeof t.currentHp === 'number' && t.currentHp <= 0));
  });

  async function addToFight(tokenId: string): Promise<boolean> {
    const t = deps.tokens().find(x => x.id === tokenId);
    if (!t?.monsterData) return false;
    let setup: MonsterSetup;
    try {
      const parsed = JSON.parse(t.monsterData) as Monster;
      const ally = t.isPlayerControlled === true || t.alignment === 'ally';
      setup = monsterSetupFrom(parsed, {
        id: t.id, name: t.name, pos: { x: t.x, y: t.y, elev: t.elevation ?? 0 },
        side: ally ? 'party' : 'enemy', controller: ally ? allyControllerFor(t, deps.uid()) : 'host', roomId: null, alerted: true, hidden: false,
      });
      if (typeof t.currentHp === 'number') setup = { ...setup, hp: Math.max(0, Math.min(setup.maxHp, Math.floor(t.currentHp))) };
    } catch (e) {
      deps.toast.error(`${t.name}: its stat block did not compile (${(e as Error).message}).`);
      return false;
    }
    const ok = await dmSend({ type: 'AddCombatant', actorId: 'host', setup });
    if (ok) deps.log(`${t.name} joins the fight and rolls initiative.`);
    return ok;
  }

  // ── DM-run creatures' windows: the DM answers (0.8.351, V-TABLE-A) ──
  //
  // 0.8.348 answered every window of a DM-run monster with the brain at once (the DM had no window UI). Now the
  // window waits for the DM like a seat's: `dmDecisions` hands them to the client's `decisionsForMe` (the delve
  // banner — use / decline / pick), the host loop arms the DM's reaction-window deadline (`seatDecision`), and a
  // window left to run out is the brain's (`timeoutAnswer`) rather than its bare default. A creature on the engine's
  // autopilot ('brain') is the host loop's `brainDecision`, as in a delve.

  /** The pending windows of the creatures this tab's DM runs by hand (empty when this tab does not host the run). */
  function dmDecisions(): Decision[] {
    const s = deps.host.state.value;
    if (!s || !hosting.value) return [];
    return s.pendingDecisions.filter(d => isDmRun(s.combatants[d.forId]) || (!!actAsId.value && d.forId === actAsId.value));
  }

  /**
   * 0.8.366 (fix lane F1): the windows open for creatures their PLAYERS answer (a hero's opportunity attack, an interrupt,
   * a reroll offer) that the DM is not already answering as that hero. At a campaign table with no Turn Timer nothing
   * answers them on a clock, so the panel names each one with "Answer for <name>" — the DM acts as that creature and the
   * window comes to the DM's banner (`dmDecisions`), for a player who has stepped away.
   */
  function seatWindows(): Array<{ forId: string; name: string; kind: Decision['kind'] }> {
    const s = deps.host.state.value;
    if (!s || !hosting.value) return [];
    const out: Array<{ forId: string; name: string; kind: Decision['kind'] }> = [];
    for (const d of s.pendingDecisions) {
      const c = s.combatants[d.forId];
      if (!c || d.forId === actAsId.value || !c.controller.startsWith('player:') || out.some(x => x.forId === d.forId)) continue;
      out.push({ forId: d.forId, name: c.name, kind: d.kind });
    }
    return out;
  }

  /** A DM-run creature's window ran out: the brain's answer for it (null = not a DM-run creature, the default). */
  function timeoutAnswer(d: Decision, s: EncounterState): Command | null {
    if (!isDmRun(s.combatants[d.forId])) return null;
    try { return answerDecision(s, d, brainRng); } catch (e) { console.warn('[table-engine] brain answer', e); return null; }
  }

  // ── Host hooks (wired into useEncounterHost by VttPage when the run is a table's) ──

  function onApplied(events: EncounterEvent[], state: EncounterState): void {
    if (!hosting.value) return;
    for (const e of events) {
      if (e.body.type === 'EncounterEnded' && e.body.outcome !== 'manual') {
        deps.toast.info(e.body.outcome === 'victory'
          ? 'Every foe is down. Press End on the engine panel to hand the table back.'
          : 'The fight is over. Press End on the engine panel to hand the table back.');
      }
    }
    void state;
  }

  function viewExtras(): Record<string, unknown> {
    return { table: true, runId: runId.value };
  }

  // ── Seats: a new run restarts the feed cursor ──────────────────────

  let seenRun: string | null = null;
  watch(runId, (id) => {
    if (!id || id === seenRun) return;
    const first = seenRun === null;
    seenRun = id;
    if (first && canHost()) return;
    // A seat that watched the last run holds a feed cursor past this run's first events.
    deps.client.stop();
    deps.client.resetFeed();
    deps.client.start();
  });

  // ── The DM panel's model ───────────────────────────────────────────

  const creatures = computed(() => (hosting.value && deps.host.state.value ? tableCreatureRows(deps.host.state.value) : []));
  const turnActor = computed(() => (hosting.value ? dmTurnActor(deps.host.state.value) : null));
  /** The creature the panel shows: the one whose turn it is, else the one picked. */
  const focusId = computed(() => actAsId.value ?? turnActor.value?.id ?? pickedId.value);
  /** 0.8.366 (fix lane F1 — the verifier's 26a: "Act as <hero>" took the monster's turn controls away until Stop): while
   *  the DM acts as a hero, the DM-run creature whose turn it is keeps its row (its actions left, End its turn). */
  const turnRow = computed(() => {
    const s = deps.host.state.value;
    const t = turnActor.value;
    return s && t && actAsId.value && actAsId.value !== t.id ? dmViewRow(s, t.id) : null;
  });
  const focusRow = computed(() => {
    const s = deps.host.state.value;
    const id = focusId.value;
    return s && id ? dmViewRow(s, id) : null;
  });
  const round = computed(() => deps.client.view.value?.round ?? 0);
  const turnName = computed(() => {
    const v = deps.client.view.value;
    return v?.turnId ? v.combatants.find(c => c.id === v.turnId)?.name ?? null : null;
  });
  /** 0.8.351 (V-SIGHT-SEAT): whose turn it is, by id (the status pill names it only where the seat sees it). */
  const turnId = computed(() => deps.client.view.value?.turnId ?? null);

  /** 0.8.366 (LbzLhnpu): the basic actions the panel lists for a creature (tableMonsters `basicActionOptions`). */
  function basicActionsFor(actorId: string) {
    const s = deps.host.state.value;
    return s ? basicActionOptions(s, actorId) : [];
  }
  function targetsFor(actorId: string, powerId: string) {
    const s = deps.host.state.value;
    return s ? targetOptions(s, actorId, powerId) : [];
  }
  function selfUse(actorId: string, powerId: string) {
    const s = deps.host.state.value;
    return s ? untargetedCommand(s, actorId, powerId) : null;
  }
  function reseedBrain(): void { brainRng = mulberry32(seedFrom(Date.now(), 'table-dm')); }
  /** 0.8.367 (lane C): a monster's printed attack pressed on its panel or stat block — the Monsters panel opens that card
   *  (`pick` = engine power id, or `basic:<Kind>`) for the creature it shows (proving/tableMonsterAttack.ts). */
  const powerAsk = ref<{ creatureId: string; pick: string } | null>(null);

  return {
    active, runId, hosting, starting, ending, lastError, readiness, pickedId, actAsId,
    start, end, dmSend, setBrain, setAllBrains, setHp, engineStep, moveCreature, placeCreature, dmRunsToken, outsiders, addToFight,
    dmDecisions, seatWindows, turnRow, timeoutAnswer, onApplied, viewExtras, brainMisc, setBrainMisc, brainCommand, creatures, turnActor, focusId, focusRow, round, turnName, turnId, targetsFor, selfUse, basicActionsFor, reseedBrain, powerAsk,
  };
}

export type TableEngine = ReturnType<typeof useTableEngine>;
