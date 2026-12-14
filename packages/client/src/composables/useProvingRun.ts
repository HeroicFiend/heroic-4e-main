/**
 * useProvingRun — Proving Grounds run lifecycle (data layer).
 *
 * A run is an ephemeral campaign (`kind: 'proving'`); this composable owns
 * creating/joining runs and the host-written `proving` block on the
 * campaign doc. It deliberately knows NOTHING about tokens, initiative, or
 * the map surface — the engine host (useEncounterHost) and the delve
 * orchestrator (useDelveRun) own play and call back into here for the
 * campaign-doc transitions.
 *
 * Clone doctrine (the 0.8.203-era landmine): live combat state is GLOBAL
 * per character at characters/{id}/live/current, so every member plays a
 * CLONE of their character (kind 'proving-clone', campaignIds=[runCid]).
 * Real characters are never touched by a run. Clones are found through
 * member docs (characterIds[0]) — players can write their own member doc,
 * never the campaign doc.
 */

import { ref, type Ref } from 'vue';
import { deriveCharacterSnapshot } from '../utils/deriveCharacterSnapshot.js';
import {
  Timestamp, collection, doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { loadCharacter, type FirestoreCharacter } from '../firebase.js';
import {
  generateInviteCode, storeFirstInviteCode,
  shareMap, updateMemberCharacters,
} from '../firebaseCampaigns.js';
import { campaignApi } from '../api/campaigns.js';
import { normalizeInviteCode } from '../utils/inviteCode.js';
import { createEditorMap, updateEditorMap } from '../api/editorMaps.js';
import type { Campaign, CampaignMember } from '@heroic4e/shared';
import {
  gauntletLevelFor, rankScoreOf,
  type ProvingBlock, type ProvingResultSummary, type ProvingRoomRecord,
} from '@heroic4e/shared/proving/runTypes.js';
import { buildDelve, delveGenVersionForRun, type BuiltDelve } from '../proving/delve.js';
import { tierConfig, type ProvingTier } from '../proving/tiers.js';
import { provingApi } from '../api/proving.js';
import { runSeatProblem, type SeatCloneRead, type SeatRowRead } from '../proving/startGuards.js';

/** 14 days of afterlife, then the TTL policy sweeps run + clones away. */
const RUN_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export interface GauntletWeek {
  weekId: string;
  seed: number;
  level: number;
  /** S12: the week's tier of play — heroic weeks are the default, one paragon (15) and one epic (25) week in
   *  every four. Older servers omit it; the client reads it as the level's band. */
  band?: 'heroic' | 'paragon' | 'epic';
  endsAt: string;
  twist?: { key: string; name: string; note: string } | null;
  /** S12: what next week will ask for, so a player can build ahead of the Monday rollover. */
  nextWeek?: { weekId: string; level: number; band: 'heroic' | 'paragon' | 'epic'; genVersion?: number | null } | null;
  /** 0.8.317: the one dungeon-generator version the week is laid out with (null/absent: not pinned). */
  genVersion?: number | null;
}

/** JAM6xcDQc3UFK9WYWYG0: how many heroes one player may seat (the delve is built for parties of up to five).
 *  0.8.354 (YWpUcIhKlGQwMlQpjaIy — "Delve w/ party size 5"): five, the size the delve is built for and the game's own
 *  standard party (it was four: one player could not field the party five players at a table can). */
export const MAX_HEROES_PER_PLAYER = 5;

export interface CreateRunOptions {
  mode: 'practice' | 'gauntlet';
  tier: ProvingTier;
  /** Practice: the chosen level. Gauntlet: ignored (week decides). */
  level: number;
  charId: string;
  /** JAM6xcDQc3UFK9WYWYG0: more of the host's own characters seated in the same run — a duo,
   *  or a whole party run by one player. Each is cloned like the first; the Start sizes the delve to every seat. */
  extraCharIds?: string[];
  hostUid: string;
  hostUsername: string;
  /** Companion key. Allowed in the Gauntlet too (the maintainer, 2026-09-01):
   *  the board badges the entry and ranks by real player count. */
  companion?: string;
  /** Practice only: lay THIS seed's dungeon instead of a random one (probes and repro of a reported delve —
   *  a practice run never reaches a board). Ignored for the Gauntlet, whose week decides the seed. */
  practiceSeed?: number;
}

// ── Clones ──────────────────────────────────────────────────

/** Read-only derivation before any new run/join writes. Never saves the source character. */
async function freshCloneSource(source: FirestoreCharacter): Promise<FirestoreCharacter & { cachedStats: Extract<Awaited<ReturnType<typeof deriveCharacterSnapshot>>, { status: 'resolved' }>['stamp'] }> {
  if (!source.payload) throw new Error('Character has no build');
  const result = await deriveCharacterSnapshot(source.payload as Record<string, unknown>);
  if (result.status === 'unresolved') throw new Error(`Could not refresh ${source.name || 'character'} snapshot: ${result.reasons.map(r => `${r.stage}: ${r.message}`).join('; ')}`);
  return { ...source, payload: result.payload, cachedStats: result.stamp, level: Number(result.payload.level) || source.level };
}

/** Copy a character into an ephemeral run clone the OWNER creates (rules:
 *  owner-uid create). The clone carries the newly derived payload + cachedStats —
 *  the "ONE snapshot contract", including the 0.8.203 stamp family
 *  (initiative, trainedSkills, grantedPowers). */
async function cloneCharacterForRun(
  source: FirestoreCharacter,
  runCampaignId: string,
  uid: string,
): Promise<string> {
  const cloneRef = doc(collection(getDb(), 'characters'));
  const src = source as FirestoreCharacter & { cachedStats?: unknown };
  await setDoc(cloneRef, {
    ownerUid: uid,
    name: source.name,
    level: source.level,
    raceName: source.raceName ?? null,
    className: source.className ?? null,
    visibility: 'private',
    campaignIds: [runCampaignId],
    payload: source.payload,
    ...(src.cachedStats ? { cachedStats: src.cachedStats } : {}),
    ...(source.portraitUrl ? { portraitUrl: source.portraitUrl } : {}),
    ...(source.portraitShape ? { portraitShape: source.portraitShape } : {}),
    // 0.8.353 (B-HYB3): the poisons prepared at the last extended rest ride into the run (the seat reads the clone).
    ...(Array.isArray(source.preparedPoisons) ? { preparedPoisons: source.preparedPoisons } : {}),
    // S11 (E10): ALWAYS stamped (possibly []) so the boards (Phase 12) can read
    // a run's legality off the clone alone; an older save without the field
    // reads its embedded homebrew snapshot's pack list instead.
    usedHomebrewPacks: source.usedHomebrewPacks
      ?? ((source.payload as { homebrewSnapshot?: { packs?: Array<{ id: string; name: string }> } } | undefined)?.homebrewSnapshot?.packs ?? []),
    kind: 'proving-clone',
    sourceCharId: source.id,
    expiresAt: Timestamp.fromMillis(Date.now() + RUN_TTL_MS),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return cloneRef.id;
}

/** 0.8.365: the host's member row lists every clone, and every clone exists with its build and stamp — else throw. */
async function confirmRunSeated(campaignId: string, uid: string, cloneIds: string[]): Promise<void> {
  const read = async () => {
    const row = await getDoc(doc(getDb(), 'campaigns', campaignId, 'members', uid));
    const clones = await Promise.all(cloneIds.map(async id => {
      const snap = await getDoc(doc(getDb(), 'characters', id));
      return snap.exists() ? { id, ...(snap.data() as Omit<SeatCloneRead, 'id'>) } : null;
    }));
    return runSeatProblem(row.exists() ? row.data() as SeatRowRead : null, cloneIds, clones);
  };
  let problem = await read();
  if (problem === 'your hero was not linked to the run') {
    await updateMemberCharacters(campaignId, uid, cloneIds);
    problem = await read();
  }
  if (problem) throw new Error(`The run could not seat your hero (${problem}). Please try again.`);
}

// ── Run creation / joining ──────────────────────────────────

export async function fetchGauntletWeek(): Promise<GauntletWeek> {
  return provingApi.get<GauntletWeek>('/api/proving/gauntlet');
}

/** Host path: campaign shell → own clone → seeded delve → shared map. */
export async function createProvingRun(opts: CreateRunOptions): Promise<{ campaignId: string }> {
  let source = await loadCharacter(opts.charId);
  if (!source) throw new Error('Character not found');
  if (source.ownerUid !== opts.hostUid) throw new Error('Not your character');
  source = await freshCloneSource(source);
  const extraIds = [...new Set((opts.extraCharIds ?? []).filter(id => id && id !== opts.charId))].slice(0, MAX_HEROES_PER_PLAYER - 1);
  const extraSources: NonNullable<Awaited<ReturnType<typeof loadCharacter>>>[] = [];
  for (const id of extraIds) {
    let extra = await loadCharacter(id);
    if (!extra) throw new Error('Character not found');
    if (extra.ownerUid !== opts.hostUid) throw new Error('Not your character');
    extra = await freshCloneSource(extra);
    if (extra.level !== source.level) throw new Error(`${extra.name ?? 'That character'} is level ${extra.level}; every hero in a run must be level ${source.level}.`);
    extraSources.push(extra);
  }

  let weekId: string | null = null;
  let seed: number;
  let level = opts.level;
  let twist: GauntletWeek['twist'] = null;
  if (opts.mode === 'gauntlet') {
    const week = await fetchGauntletWeek();
    weekId = week.weekId;
    seed = week.seed;
    level = week.level || gauntletLevelFor(week.weekId);
    twist = week.twist ?? null;
    if (source.level !== level) {
      const band = week.band && week.band !== 'heroic' ? ` (a ${week.band} week)` : '';
      throw new Error(`This week's Gauntlet is level ${level}${band} — bring a level ${level} character.`);
    }
    // 0.8.317: the server names the week's one dungeon layout; a page that would lay another is out of date, and
    // its run would be refused at the end — say so before it starts.
    if (week.genVersion != null && week.genVersion !== delveGenVersionForRun({ mode: 'gauntlet', weekId, delveGenVersion: 0 })) {
      throw new Error('This week\'s Gauntlet dungeon comes from a newer version of the site — reload the page and try again.');
    }
  } else {
    seed = opts.practiceSeed != null ? opts.practiceSeed >>> 0 : Math.floor(Math.random() * 0xffffffff) >>> 0; // practice: any dungeon
  }

  // Campaign shell first (clones stamp campaignIds at create time).
  // The rules accept the run only with the host as dmUid and as its sole member (the shape below).
  const code = generateInviteCode();
  const campRef = doc(collection(getDb(), 'campaigns'));
  const cfg = tierConfig(opts.tier);
  const runName = opts.mode === 'gauntlet'
    ? `Gauntlet ${weekId} — ${cfg.label}`
    : `Proving Grounds — ${cfg.label} L${level}`;

  const provingSeed: ProvingBlock = {
    mode: opts.mode,
    tier: opts.tier,
    level,
    partySize: 1,
    seed,
    weekId,
    delveGenVersion: 0, // stamped for real once the delve is built below
    state: 'lobby',
    currentRoom: 0,
    restsRemaining: Math.max(0, cfg.shortRests - (twist?.key === 'lean-rations' ? 1 : 0)),
    milestoneAwarded: false,
    rooms: [],
    spawnCells: [],
    mapId: null,
    result: null,
    startedAt: null,
    endedAt: null,
    companion: opts.companion ? { key: opts.companion } : null,
    twist,
  };

  const campaign: Campaign & { kind: string; proving: ProvingBlock; expiresAt: Timestamp } = {
    name: runName,
    description: 'Proving Grounds run — the site runs the monsters.',
    dmUid: opts.hostUid,
    dmUsername: opts.hostUsername,
    inviteCode: code,
    memberUids: [opts.hostUid],
    sharedMonsterPackIds: [],
    sharedMapIds: [],
    settings: {
      showOtherCharacters: true,
      showOtherCharacterHP: true,
      showMonsterHP: false,
      showMonsterNames: true,
      allowPlayerHpEdit: false,
      allowPlayerConditions: false,
      allowPlayerDiceRolls: true,
      restrictedChat: false,
      turnTimerSeconds: null,
      autoRollInitiative: false, // rooms roll their own monsters at reveal
      xpTracking: false,
      diagonalsCost15: false,
      lockToTurn: true,
      homebrewAllowed: true,
      allowedPackIds: [],
      allowSpectators: false,
    },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    kind: 'proving',
    proving: provingSeed,
    expiresAt: Timestamp.fromMillis(Date.now() + RUN_TTL_MS),
  } as never;
  await setDoc(campRef, campaign);
  await setDoc(doc(getDb(), 'campaigns', campRef.id, 'members', opts.hostUid), {
    role: 'dm',
    username: opts.hostUsername,
    characterIds: [],
    joinedAt: serverTimestamp(),
  } satisfies CampaignMember);
  await storeFirstInviteCode(code, campRef.id, opts.hostUid);

  // Host's clones, linked through the member doc like any campaign character.
  const cloneId = await cloneCharacterForRun(source, campRef.id, opts.hostUid);
  const extraCloneIds: string[] = [];
  for (const extra of extraSources) extraCloneIds.push(await cloneCharacterForRun(extra, campRef.id, opts.hostUid));
  await updateMemberCharacters(campRef.id, opts.hostUid, [cloneId, ...extraCloneIds]);
  // 0.8.365: the run is read back before the table gets it — a run whose seat does not hold its hero is refused here,
  // in the lobby, with the reason (proving/startGuards.ts runSeatProblem). One re-link first: the link is the one
  // step a slow write can leave behind.
  await confirmRunSeated(campRef.id, opts.hostUid, [cloneId, ...extraCloneIds]);

  // The delve: seeded build → saved as the host's editor map → shared in.
  // Built for a party of ONE (the solo default); Start rebuilds it
  // deterministically for the seated party (§3.18 population at Start).
  // 0.8.317: a Gauntlet run is laid out with its week's one generator version; practice with the newest.
  const delve = await buildDelve({
    seed, level, partySize: 1,
    tier: opts.tier, hostUid: opts.hostUid, name: runName,
    twist: twist?.key,
    genVersion: delveGenVersionForRun({ mode: opts.mode, weekId, delveGenVersion: 0 }),
  });
  const mapId = await createEditorMap(delve.mapData);
  await shareMap(campRef.id, mapId);
  await updateDoc(campRef, {
    'proving.mapId': mapId,
    ...delvePatch(delve),
    updatedAt: serverTimestamp(),
  });

  return { campaignId: campRef.id };
}

/** The campaign-doc fields a built delve stamps (creation and Start). */
export function delvePatch(delve: BuiltDelve): Record<string, unknown> {
  return {
    'proving.delveGenVersion': delve.delveGenVersion,
    'proving.rooms': delve.rooms.map((r): ProvingRoomRecord => ({
      order: r.order, label: r.label, difficulty: r.difficulty,
      tokenIds: r.tokenIds, xp: r.xp, loot: r.loot,
    })),
    'proving.spawnCells': delve.spawnCells,
    'proving.side': delve.side ?? null,
    'proving.secret': delve.secret ?? null,
    // 0.8.348 (G-GEN): the optional objective room (v12+; null before).
    'proving.objective': delve.objective ?? null,
    'proving.challenge': delve.challenge ?? null,
    'proving.ward': delve.ward ?? null,
  };
}

/** Rebuild the delve for the seated party (same seed → same layout, the
 *  population the party earns), re-save the shared map, re-stamp the
 *  campaign doc. Returns the fresh build for the engine conversion. */
export async function rebuildDelveForParty(
  campaignId: string, pb: ProvingBlock, hostUid: string, partySize: number, name: string, alreadyBuilt?: BuiltDelve,
): Promise<BuiltDelve> {
  const delve = alreadyBuilt ?? await buildDelve({
    seed: pb.seed, level: pb.level, partySize, tier: pb.tier as ProvingTier,
    hostUid, name, twist: pb.twist?.key, genVersion: delveGenVersionForRun(pb),
  });
  if (pb.mapId) await updateEditorMap(pb.mapId, delve.mapData);
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    ...delvePatch(delve),
    'proving.partySize': partySize,
    updatedAt: serverTimestamp(),
  });
  return delve;
}

/** Player path: normal invite-code join, then clone + member link. */
export async function joinProvingRun(
  inviteCode: string, charId: string, uid: string,
): Promise<{ campaignId: string }> {
  const saved = await loadCharacter(charId);
  if (!saved || saved.ownerUid !== uid) throw new Error('Character not found');
  const source = await freshCloneSource(saved);
  const res = await campaignApi.joinCampaign(normalizeInviteCode(inviteCode));
  const campaignId = (res as { campaignId?: string }).campaignId;
  if (!campaignId) throw new Error('Join failed');
  const campSnap = await getDoc(doc(getDb(), 'campaigns', campaignId));
  const camp = campSnap.data() as (Campaign & { kind?: string; proving?: ProvingBlock }) | undefined;
  if (camp?.kind !== 'proving') throw new Error('That code is a regular campaign, not a Proving Grounds run.');
  if (camp.proving && camp.proving.state !== 'lobby') {
    throw new Error('That run has already started.');
  }
  if (camp.proving && source.level !== camp.proving.level) {
    throw new Error(`This run is level ${camp.proving.level} — bring a matching character.`);
  }
  const cloneId = await cloneCharacterForRun(source, campaignId, uid);
  await updateMemberCharacters(campaignId, uid, [cloneId]);
  return { campaignId };
}

// ── Host-side state transitions (campaign doc writes) ───────

async function patchProving(campaignId: string, patch: Record<string, unknown>): Promise<void> {
  await updateDoc(doc(getDb(), 'campaigns', campaignId), {
    ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [`proving.${k}`, v])),
    updatedAt: serverTimestamp(),
  });
}

/** S10 (D5): the first write of a Start — before the rebuild, the seats, the engine. A reload that finds this
 *  marker without `startedAt` knows the Start never finished. */
export async function markDelveStarting(campaignId: string, clientId: string): Promise<void> {
  await patchProving(campaignId, { starting: { clientId, ts: serverTimestamp() }, startError: null });
}

export async function markDelveStartFailed(campaignId: string, message: string): Promise<void> {
  await patchProving(campaignId, { startError: message.slice(0, 200) });
}

export async function markDelveStarted(campaignId: string, partySize: number): Promise<void> {
  await patchProving(campaignId, {
    state: 'active', currentRoom: 1, partySize, startedAt: serverTimestamp(), startError: null,
  });
}

/** Engine bookkeeping the HUD reads on every client (host-written). */
export async function patchProvingRun(campaignId: string, patch: Record<string, unknown>): Promise<void> {
  await patchProving(campaignId, patch);
}

export async function markRoomCleared(campaignId: string, order: number, rounds: number, rooms: ProvingRoomRecord[]): Promise<void> {
  const updated = rooms.map(r => r.order === order ? { ...r, rounds } : r);
  await patchProving(campaignId, { rooms: updated });
}

export async function markRoomAdvanced(campaignId: string, nextRoom: number, spentRest: boolean, restsRemaining: number, milestoneAwarded: boolean): Promise<void> {
  await patchProving(campaignId, {
    currentRoom: nextRoom,
    restsRemaining: spentRest ? Math.max(0, restsRemaining - 1) : restsRemaining,
    milestoneAwarded,
  });
}

/** Claim/refresh the host-executor lease (see ProvingBlock.hostLease). */
export async function writeHostLease(campaignId: string, clientId: string): Promise<void> {
  await patchProving(campaignId, { hostLease: { clientId, ts: serverTimestamp() } });
}

/** Side chamber cleared (bonus XP + spoils; lease holder stamps once). */
export async function markSideCleared(campaignId: string): Promise<void> {
  await patchProving(campaignId, { 'side.cleared': true });
}

/** Secret room entered (bonus XP + spoils; lease holder stamps once). */
export async function markSecretEntered(campaignId: string): Promise<void> {
  await patchProving(campaignId, { 'secret.entered': true });
}

/** 0.8.348 (G-GEN): the optional objective room reached (lease holder stamps once). */
export async function markObjectiveReached(campaignId: string, byName: string | null): Promise<void> {
  await patchProving(campaignId, { 'objective.reached': true, 'objective.reachedBy': byName });
}

/** 0.8.351 (lane O-GEN): the objective USED (the engine recorded it; lease holder stamps once). */
export async function markObjectiveUsed(campaignId: string, byName: string | null): Promise<void> {
  await patchProving(campaignId, { 'objective.used': true, 'objective.usedBy': byName, 'objective.reached': true });
}

/** Ward-stone shattered (finale objective; lease holder stamps once). */
export async function markWardDestroyed(campaignId: string): Promise<void> {
  await patchProving(campaignId, { 'ward.destroyed': true });
}

export async function markRunEnded(
  campaignId: string,
  state: 'complete' | 'wiped',
  result: ProvingResultSummary,
): Promise<void> {
  await patchProving(campaignId, { state, result, endedAt: serverTimestamp() });
}

// ── Gauntlet submission ─────────────────────────────────────

export interface SubmitResult {
  accepted: boolean; attemptNumber?: number; rankScore?: number; reason?: string;
  /** S12: the board the server filed the run on, and why (one line per clone that made it homebrew). */
  legality?: 'official' | 'homebrew'; legalityReasons?: string[];
}

export async function submitGauntletRun(campaignId: string): Promise<SubmitResult> {
  const res = await provingApi.post<SubmitResult>('/api/proving/submit', { campaignId });
  if (res.accepted) await patchProving(campaignId, { submitted: true });
  return res;
}

export function expectedRankScore(result: ProvingResultSummary): number {
  return rankScoreOf(result.roomsCleared, result.rounds, result.surgesSpent);
}

// ── Watcher ─────────────────────────────────────────────────

export function useProvingWatch(campaignId: string): {
  proving: Ref<ProvingBlock | null>;
  start: () => void;
  stop: () => void;
} {
  const proving = ref<ProvingBlock | null>(null);
  let unsub: (() => void) | null = null;
  function start(): void {
    unsub?.();
    unsub = onSnapshot(doc(getDb(), 'campaigns', campaignId), (snap) => {
      proving.value = (snap.data() as { proving?: ProvingBlock } | undefined)?.proving ?? null;
    });
  }
  function stop(): void { unsub?.(); unsub = null; }
  return { proving, start, stop };
}
