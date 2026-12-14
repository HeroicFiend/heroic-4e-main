/**
 * Proving Grounds routes.
 *
 * GET  /api/proving/gauntlet — this week's Gauntlet: ISO week id, the HMAC
 *   seed (server secret, so next week's dungeon can't be pre-scouted), the
 *   level band, and when the week rolls. Pure function of the clock —
 *   zero cron, zero stored state.
 *
 * POST /api/proving/submit — host submits a finished gauntlet run to the
 *   board. The server is the ONLY writer of gauntletBoards/provingResults
 *   (rules give clients no write path): it re-derives the week seed and
 *   rejects runs whose seed doesn't match, snapshots the roster from the
 *   member/clone docs, stamps attemptNumber, and precomputes rankScore.
 *
 *   Verification (ENCOUNTER-ENGINE-PLAN §3.16, Session D): an engine-era
 *   run is REPLAYED — the recorded EncounterSetup, every command in the
 *   event record (executed and rejected alike) and the recorded dice are
 *   run through the same engine the table played on, and the result must
 *   land bit-for-bit on the state the host published. The board tuple
 *   (rooms, rounds, surges, knockouts) is then re-derived from that
 *   replayed state, never trusted from the client. A record that does not
 *   replay is rejected; a record the server cannot read (missing docs, an
 *   older engine schema) falls back to the pre-engine cross-check and
 *   lands unverified rather than losing an honest run to infrastructure.
 */

import type { FastifyInstance } from 'fastify';
import admin from 'firebase-admin';
import { requireAuth } from '../middleware/auth.js';
import { isFirebaseEnabled } from '../firebase.js';
import { makeWeekSeedFor, resolveWeekSecretConfig } from '../util/provingWeekSeed.js';
import {
  gauntletGenVersionFor, gauntletLevelFor, gauntletWeekFor, isoWeekEndsAt, isoWeekId, rankScoreOf, replayTupleProblems,
  runLegality, runProvenanceOf, setupMetaProblems, stampTupleProblems,
  type CloneLegalityInput, type DerivedRunTuple, type RunProvenance,
} from '@heroic4e/shared/proving/runTypes.js';
import { ENGINE_SCHEMA } from '@heroic4e/shared/combat/engine.js';
import { replayEvents } from '@heroic4e/shared/combat/replay.js';
import { populationProvenance } from '@heroic4e/shared/proving/provenance.js';
import { objectiveUsedOf } from '@heroic4e/shared/combat/engine/objectives.js';
import { bestRunPerHero, entryMillis, heroKeyFor } from '@heroic4e/shared/proving/boardBest1105.js';
import type { GauntletBoardEntry } from '@heroic4e/shared/proving/runTypes.js';
import type { EncounterEvent, EncounterSetup, EncounterState } from '@heroic4e/shared/combat/types.js';

// 0.8.368: the week secret (util/provingWeekSeed.ts) — PROVING_WEEK_SECRET from the week PROVING_WEEK_SECRET_FROM on,
// the legacy public constant before it. Read once at startup; a malformed FROM throws here, so the server refuses to
// start rather than quietly keep the public constant.
const weekSeedOf = makeWeekSeedFor(resolveWeekSecretConfig(process.env, (m) => console.warn(`[proving] ${m}`)));

export function weekSeedFor(weekId: string): number {
  return weekSeedOf(weekId);
}

interface ProvingBlockLite {
  mode: string;
  tier: string;
  level: number;
  partySize: number;
  seed: number;
  weekId: string | null;
  delveGenVersion: number;
  state: string;
  rooms?: Array<{ order: number; rounds?: number; tokenIds?: string[] }>;
  result: {
    roomsCleared: number; rounds: number; surgesSpent: number;
    knockouts: number; totalXp: number;
    /** 0.8.351 (lane O-GEN): the run used its objective (checked against the replayed record). */
    objectiveUsed?: boolean;
  } | null;
  /** Companion key when one rode along (badged on the board). */
  companion?: { key: string } | null;
  /** Engine-era runs (Session C+): rooms are credited by the engine. */
  engineRooms?: string[];
  /** The week's twist, when one was on (its key changes the seed's slot plan). */
  twist?: { key: string } | null;
}

/** Weekly twists (wave 4, META-6) — hand-authored, seeded per week, and
 *  GATED behind PROVING_WEEK_TWISTS=1 (the maintainer's taste call flips it).
 *  Each twist maps to a real generator/tier knob client-side. */
const WEEK_TWISTS = [
  { key: 'teeming', name: 'Teeming Week', note: 'The dungeon crawls — every room fields two extra minions.' },
  { key: 'lean-rations', name: 'Lean Rations', note: 'One fewer short rest. Make the surges last.' },
  { key: 'hardened', name: 'Hardened Foes', note: 'Everything down there has thicker hide — monsters carry extra hit points.' },
] as const;

export function weekTwistFor(weekId: string): { key: string; name: string; note: string } | null {
  if (process.env.PROVING_WEEK_TWISTS !== '1') return null;
  return WEEK_TWISTS[weekSeedFor(weekId) % WEEK_TWISTS.length] ?? null;
}

// ── Replay-verify ─────────────────────────────────────────────────────────

/** JSON with sorted keys and no `undefined` — the same state serialized on
 *  two machines compares equal whatever the insertion order. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const o = val as Record<string, unknown>;
      return Object.keys(o).sort().reduce<Record<string, unknown>>((acc, k) => { if (o[k] !== undefined) acc[k] = o[k]; return acc; }, {});
    }
    return val;
  });
}

export interface ReplayVerdict {
  status: 'verified' | 'unavailable' | 'incompatible' | 'mismatch';
  problems: string[];
  /** Why replay is unavailable or schema-incompatible. */
  note?: string;
  derived?: DerivedRunTuple;
  /** Seed, generator, engine schema and app version, once the setup was read (Session H on the server). */
  provenance?: RunProvenance;
  /** Mismatch forensics (logged, never sent to the client). */
  details?: { rejected: Array<{ index: number; type: string; actor: string; reasons: string[] }>; firstDiff: string | null; events: number; commands: number };
}

/** First JSON path where two canonical values differ (forensics). */
export function firstDiff(a: unknown, b: unknown, path = '$'): string | null {
  if (a === b) return null;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return `${path}: ${JSON.stringify(a)?.slice(0, 80)} vs ${JSON.stringify(b)?.slice(0, 80)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array vs object`;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}.length: ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i++) { const d = firstDiff(a[i], b[i], `${path}[${i}]`); if (d) return d; }
    return null;
  }
  const oa = a as Record<string, unknown>, ob = b as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(oa), ...Object.keys(ob)])].sort();
  for (const k of keys) {
    if (oa[k] === undefined && ob[k] === undefined) continue;
    const d = firstDiff(oa[k], ob[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

/** Rounds per cleared delve room from the engine's own stamps (RoomDef
 *  alertedRound/clearedRound) — the same arithmetic the host uses. */
export function roundsFromRooms(state: EncounterState, engineRooms: string[]): { cleared: string[]; rounds: number; finaleCleared: boolean } {
  const cleared = engineRooms.filter(r => state.history.thisEncounter.roomsCleared.includes(r));
  let rounds = 0;
  for (const id of cleared) {
    const room = state.battlefield.rooms.find(r => r.id === id);
    const start = room?.alertedRound ?? 1;
    const end = room?.clearedRound ?? start;
    rounds += Math.max(1, end - start + 1);
  }
  // The finale is the last main room in delve order (useDelveRun stamps engineRooms that way at Start).
  const finale = engineRooms[engineRooms.length - 1];
  return { cleared, rounds, finaleCleared: !!finale && cleared.includes(finale) };
}

export async function replayVerify(
  db: admin.firestore.Firestore, campaignId: string, pb: ProvingBlockLite, cloneIds: string[],
): Promise<ReplayVerdict> {
  const engine = db.collection('campaigns').doc(campaignId).collection('engine');
  const [setupSnap, stateSnap] = await Promise.all([engine.doc('setup').get(), engine.doc('state').get()]);
  if (!setupSnap.exists || !stateSnap.exists) return { status: 'unavailable', problems: [], note: 'no engine record' };
  const setupDoc = setupSnap.data() as { json?: string; meta?: Record<string, unknown> } | undefined;
  const stateDoc = stateSnap.data() as { json?: string } | undefined;
  if (!setupDoc?.json || !stateDoc?.json) return { status: 'unavailable', problems: [], note: 'engine record incomplete' };
  let setup: EncounterSetup;
  let published: EncounterState;
  try {
    setup = JSON.parse(setupDoc.json) as EncounterSetup;
    published = JSON.parse(stateDoc.json) as EncounterState;
  } catch {
    return { status: 'unavailable', problems: [], note: 'engine record unreadable' };
  }
  const meta = setupDoc.meta ?? {};
  const setupSchema = typeof meta.engineSchema === 'number' ? meta.engineSchema : null;
  const stateSchema = typeof published.schema === 'number' ? published.schema : null;
  // Session H on the server: which seed, generator, engine schema and app version made this record — kept on the
  // board entry whatever the verdict.
  const provenance = runProvenanceOf(pb, meta, stateSchema);
  const incompatibleSchema = [setupSchema, stateSchema]
    .find((schema): schema is number => schema !== null && schema !== ENGINE_SCHEMA);
  if (incompatibleSchema !== undefined) {
    return {
      status: 'incompatible',
      problems: [],
      note: `engine schema ${incompatibleSchema} (server runs ${ENGINE_SCHEMA})`,
      provenance,
    };
  }
  if (setupSchema === null && stateSchema === null) {
    return { status: 'unavailable', problems: [], note: 'engine schema missing', provenance };
  }

  // Provenance: the setup must be THIS run's — its seed, its seated party, and a meta that names the same seed,
  // generator version and party size as the run.
  const problems: string[] = [];
  if (setup.seed !== pb.seed) problems.push("the engine setup was not built from this run's seed");
  const heroIds = new Set(
    setup.combatants.filter(c => c.kind === 'pc').map(c => (c as { characterId?: string | null }).characterId).filter((x): x is string => !!x),
  );
  if (heroIds.size !== cloneIds.length || cloneIds.some(id => !heroIds.has(id))) problems.push('the engine party does not match the seated clones');
  problems.push(...setupMetaProblems(pb, meta));
  // S10 (D8, Session H): the setup's ROOMS and GARRISONS must be the seed's — the layout regenerated from the
  // seed, the slot plan recomputed, every monster inside its slot's level band and on the MM3 curve. A record
  // that replays perfectly with swapped-in weak monsters is refused here.
  const prov = populationProvenance(setup, {
    seed: pb.seed, level: pb.level, partySize: pb.partySize, tier: pb.tier, delveGenVersion: pb.delveGenVersion,
    rooms: pb.engineRooms ?? [], twist: pb.twist?.key ?? null,
  });
  if (prov.problems.length) problems.push(`the population is not the seed's: ${prov.problems[0]}`);
  if (problems.length) return { status: 'mismatch', problems, provenance };

  const batches = await engine.doc('events').collection('batches').orderBy(admin.firestore.FieldPath.documentId()).get();
  const bySeq = new Map<number, EncounterEvent>();
  for (const d of batches.docs) {
    const json = (d.data() as { json?: string }).json;
    if (!json) continue;
    try {
      for (const e of JSON.parse(json) as EncounterEvent[]) if (!bySeq.has(e.seq)) bySeq.set(e.seq, e);
    } catch {
      return { status: 'unavailable', problems: [], note: `event batch ${d.id} unreadable`, provenance };
    }
  }
  if (bySeq.size === 0) return { status: 'unavailable', problems: [], note: 'no events recorded', provenance };
  if (bySeq.size < published.lastSeq) {
    // A batch never landed (the host lost its connection mid-run): nothing
    // to judge — the admin tool can re-run this once the record is whole.
    return { status: 'unavailable', problems: [], note: `record incomplete: ${published.lastSeq - bySeq.size} of ${published.lastSeq} events missing`, provenance };
  }
  const events = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  // Which commands the LIVE engine rejected (they are part of the record and
  // must be rejected again — a replay that accepts one, or rejects an
  // accepted one, diverged).
  const expectedRejected = new Set<number>();
  let cmdIndex = 0;
  for (const e of events) {
    if (e.body.type === 'CommandExecuted') cmdIndex += 1;
    else if (e.body.type === 'CommandRejected') { expectedRejected.add(cmdIndex); cmdIndex += 1; }
  }

  let result: ReturnType<typeof replayEvents>;
  try {
    result = replayEvents(setup, events, published.rngLog ?? []);
  } catch (e) {
    return { status: 'mismatch', problems: [`the record does not replay (${(e as Error).message})`], provenance };
  }
  const replayRejected = new Set(result.rejected.map(r => r.index));
  const divergent = [...replayRejected].filter(i => !expectedRejected.has(i)).length + [...expectedRejected].filter(i => !replayRejected.has(i)).length;
  if (divergent) problems.push(`${divergent} recorded command(s) replay differently from the record`);
  if (result.rolls.used !== result.rolls.recorded) problems.push(`the dice do not replay (${result.rolls.used} used of ${result.rolls.recorded} recorded)`);
  const replayedJson = canonical(result.state);
  const publishedJson = canonical(published);
  if (replayedJson !== publishedJson) problems.push('the replayed state differs from the published state');
  if (problems.length) {
    return {
      status: 'mismatch', problems, provenance,
      details: {
        rejected: result.rejected.filter(r => !expectedRejected.has(r.index)).slice(0, 12).map(r => ({ index: r.index, type: r.command.type, actor: String(r.command.actorId), reasons: r.reasons.slice(0, 3) })),
        firstDiff: replayedJson !== publishedJson ? firstDiff(JSON.parse(replayedJson), JSON.parse(publishedJson)) : null,
        events: events.length, commands: result.rejected.length + result.events.filter(e => e.body.type === 'CommandExecuted').length,
      },
    };
  }

  const st = result.state;
  const { cleared, rounds, finaleCleared } = roundsFromRooms(st, pb.engineRooms ?? []);
  return {
    status: 'verified', problems: [], provenance,
    derived: {
      roomsCleared: cleared.length, finaleCleared, rounds,
      surgesSpent: st.history.thisEncounter.surgesSpent,
      knockouts: st.history.thisEncounter.knockouts,
      outcome: st.outcome,
      // 0.8.351 (lane O-GEN): the objective's use is an engine command — read off the replayed state.
      objectiveUsed: objectiveUsedOf(st),
    },
  };
}

// ── Routes ────────────────────────────────────────────────────────────────

export async function provingRoutes(app: FastifyInstance): Promise<void> {

  // 0.8.351 (lane O-ROUTE-UX): the week's board, read server-side — `view=best` (the default) keeps each hero's best run per
  // board (tier × Parties/Solo × Official/Homebrew) with its attempt count; `view=all` lists every attempt. Public, like
  // the board's Firestore read; the page falls back to that read (and groups the same way) when this route is missing.
  app.get<{ Params: { weekId: string }; Querystring: { view?: string } }>('/api/proving/board/:weekId', async (request, reply) => {
    const weekId = String(request.params.weekId ?? '');
    if (!/^\d{4}-W\d{2}$/.test(weekId)) return reply.code(400).send({ error: 'Bad week id' });
    if (!isFirebaseEnabled()) return reply.code(503).send({ error: 'Board unavailable' });
    const db = admin.firestore();
    const snap = await db.collection('gauntletBoards').doc(weekId).collection('entries').orderBy('rankScore', 'desc').limit(1000).get();
    const all = snap.docs.map(d => {
      const e = d.data() as GauntletBoardEntry;
      return { ...e, createdAt: entryMillis(e.createdAt) };
    });
    const view = request.query.view === 'all' ? 'all' : 'best';
    const entries = view === 'all' ? all : bestRunPerHero(all);
    return reply.send({ weekId, view, entries, total: all.length });
  });

  app.get('/api/proving/gauntlet', async (_request, reply) => {
    const now = new Date();
    const weekId = isoWeekId(now);
    // Never cache: a cached response straddling the Monday-00:00-UTC
    // rollover served last week's seed and level (caught in the week-1
    // playtest — the lobby showed W35 · level 7 · "0d left" after W36
    // had already begun).
    reply.header('Cache-Control', 'no-store');
    // S12: the week's band (heroic weeks stay the default; one paragon and one epic week in every four) and
    // next week's, so the lobby can say what to build before the Monday rollover.
    const week = gauntletWeekFor(weekId);
    const nextId = isoWeekId(isoWeekEndsAt(now));
    const next = gauntletWeekFor(nextId);
    return reply.send({
      weekId,
      seed: weekSeedFor(weekId),
      level: week.level,
      band: week.band,
      endsAt: isoWeekEndsAt(now).toISOString(),
      twist: weekTwistFor(weekId),
      // 0.8.317: the one generator version the week's dungeon is laid out with (null = not pinned).
      genVersion: gauntletGenVersionFor(weekId),
      // 0.8.361 (1V2yIWbZeNYi5g83JBuW): the engine this server replays a run with. The site's deploy reads
      // it (scripts/check-api-engine-schema.mjs) — seven releases shipped the site alone with a newer engine and every
      // gauntlet run from Nov 11 to Nov 19 was refused at submit as "a different game version".
      engineSchema: ENGINE_SCHEMA,
      nextWeek: { weekId: nextId, level: next.level, band: next.band, genVersion: gauntletGenVersionFor(nextId) },
    });
  });

  app.post<{ Body: { campaignId: string } }>(
    '/api/proving/submit',
    async (request, reply) => {
      await requireAuth(request, reply);
      if (!request.user) return;
      if (!isFirebaseEnabled()) {
        return reply.code(503).send({ error: 'Firebase not configured on this server' });
      }
      const { campaignId } = request.body ?? {};
      if (!campaignId || typeof campaignId !== 'string') {
        return reply.code(400).send({ error: 'campaignId is required' });
      }

      const db = admin.firestore();
      const uid = request.user.firebaseUid;
      const campSnap = await db.collection('campaigns').doc(campaignId).get();
      if (!campSnap.exists) return reply.code(404).send({ error: 'Run not found' });
      const camp = campSnap.data() as {
        kind?: string; dmUid?: string; memberUids?: string[]; proving?: ProvingBlockLite;
      };

      const pb = camp.proving;
      if (camp.kind !== 'proving' || !pb) {
        return reply.code(400).send({ accepted: false, reason: 'Not a Proving Grounds run.' });
      }
      if (camp.dmUid !== uid) {
        return reply.code(403).send({ accepted: false, reason: 'Only the run host can submit.' });
      }
      if (pb.mode !== 'gauntlet' || !pb.weekId) {
        return reply.code(400).send({ accepted: false, reason: 'Practice runs stay off the board.' });
      }
      if (pb.state !== 'complete' && pb.state !== 'wiped') {
        return reply.code(400).send({ accepted: false, reason: 'Finish the run first.' });
      }
      if (!pb.result) {
        return reply.code(400).send({ accepted: false, reason: 'No result recorded.' });
      }
      // The run must have been forged from the REAL week seed.
      if (pb.seed !== weekSeedFor(pb.weekId)) {
        return reply.code(400).send({ accepted: false, reason: 'Seed mismatch — this dungeon is not that week\'s Gauntlet.' });
      }
      if (pb.level !== gauntletLevelFor(pb.weekId)) {
        return reply.code(400).send({ accepted: false, reason: 'Level band mismatch.' });
      }
      // 0.8.317: one dungeon per week — a run laid out by another generator version is not this week's dungeon.
      const weekGen = gauntletGenVersionFor(pb.weekId);
      if (weekGen != null && pb.delveGenVersion !== weekGen) {
        return reply.code(409).send({
          accepted: false,
          reason: `This run was laid out by dungeon generator v${pb.delveGenVersion}; the ${pb.weekId} Gauntlet is v${weekGen}, so it cannot go on that board. Your saved run has not been changed.`,
        });
      }

      const entryRef = db.collection('gauntletBoards').doc(pb.weekId)
        .collection('entries').doc(campaignId);
      if ((await entryRef.get()).exists) {
        return reply.send({ accepted: false, reason: 'This run is already on the board.' });
      }

      // Roster snapshot from member docs → clone character docs.
      const membersSnap = await db.collection('campaigns').doc(campaignId)
        .collection('members').get();
      const cloneIds = membersSnap.docs
        .map(d => ((d.data() as { characterIds?: string[] }).characterIds ?? [])[0])
        .filter((x): x is string => !!x);
      const members: Array<{ name: string; className: string | null; level: number }> = [];
      // S12: the boards' legality is read off the clone docs here — the server is the only writer, and a clone is
      // the sheet as it was seated (its stamped pack list and its payload's element ids).
      const cloneInputs: CloneLegalityInput[] = [];
      // 0.8.351 (O-ROUTE-UX): the saved characters the clones were copied from — the board's "hero" (best run per hero).
      const sourceCharIds: Array<string | null> = [];
      for (const cloneId of cloneIds) {
        try {
          const c = (await db.collection('characters').doc(cloneId).get()).data() as
            { name?: string; className?: string | null; level?: number; usedHomebrewPacks?: Array<{ id?: string; name?: string }> | null; payload?: unknown; sourceCharId?: string | null } | undefined;
          if (c?.name) {
            members.push({ name: c.name, className: c.className ?? null, level: c.level ?? pb.level });
            sourceCharIds.push(typeof c.sourceCharId === 'string' && c.sourceCharId ? c.sourceCharId : null);
            cloneInputs.push({ name: c.name, usedHomebrewPacks: c.usedHomebrewPacks ?? null, payload: c.payload });
          }
        } catch { /* clone gone — roster row skipped */ }
      }
      const legalityVerdict = runLegality(cloneInputs);
      const legality = legalityVerdict.legality;
      const homebrewPacks = [...new Set(cloneInputs.flatMap(c => (c.usedHomebrewPacks ?? []).map(p => p.name || p.id || '').filter(Boolean)))];
      if (members.length === 0) {
        return reply.code(400).send({ accepted: false, reason: 'No party roster found for this run.' });
      }
      // Every clone must be in the week's band — a clone doc is a snapshot,
      // so this also catches level drift.
      if (members.some(m => m.level !== pb.level)) {
        return reply.code(400).send({ accepted: false, reason: 'A party member is outside the level band.' });
      }

      const priorAttempts = await db.collection('gauntletBoards').doc(pb.weekId)
        .collection('entries').where('hostUid', '==', uid).where('tier', '==', pb.tier).get();
      const attemptNumber = priorAttempts.size + 1;

      const r = pb.result;

      let verifiedAtSubmit = false;
      let verification: 'replay' | 'tuple' | 'none' = 'none';
      const problems: string[] = [];
      // Session H on the server: the seed and generator from the run block; the engine schema and app version from
      // the engine setup once replay-verify has read it.
      let provenance: RunProvenance = runProvenanceOf(pb);

      // 1. Replay-verify (engine-era runs): the record is re-run through the
      //    engine and the tuple re-derived from the replayed state.
      if (pb.engineRooms?.length) {
        let verdict: ReplayVerdict;
        try {
          verdict = await replayVerify(db, campaignId, pb, cloneIds);
        } catch (err) {
          verdict = { status: 'unavailable', problems: [], note: `replay errored: ${(err as Error).message}` };
          request.log.warn({ err, campaignId }, 'proving submit: replay-verify errored');
        }
        if (verdict.provenance) provenance = verdict.provenance;
        if (verdict.status === 'incompatible') {
          request.log.warn({ campaignId, note: verdict.note }, 'proving submit: incompatible engine schema');
          return reply.code(409).send({
            accepted: false,
            reason: 'This run was saved with a different game version and cannot be submitted here. Your saved run has not been changed. Start a new delve with the current version.',
          });
        } else if (verdict.status === 'mismatch') {
          request.log.warn({ campaignId, problems: verdict.problems, details: verdict.details }, 'proving submit: replay-verify mismatch');
          problems.push(...verdict.problems);
        } else if (verdict.status === 'verified' && verdict.derived) {
          // Nov 3 (the maintainer): a complete run is the finale cleared — a partial clear ("2/3 rooms") is accepted and
          // scored by the rooms the record actually cleared (replayTupleProblems, shared/proving/runTypes.ts).
          problems.push(...replayTupleProblems(pb.state, r, verdict.derived));
          if (problems.length === 0) { verifiedAtSubmit = true; verification = 'replay'; }
        } else {
          request.log.warn({ campaignId, note: verdict.note ?? 'unavailable' }, 'proving submit: replay-verify unavailable — falling back to the record cross-check');
        }
      }

      // 2. The record cross-check (pre-engine runs, or an engine record the
      //    server could not replay): the tuple must re-derive from the
      //    primary records NOW, while they're all still alive. FAIL-OPEN on
      //    INFRA: if these reads throw, the entry lands verified:false (the
      //    admin script can vet it) — genuine mismatches still reject.
      if (verification !== 'replay' && problems.length === 0) {
        try {
          // Partial clears (Nov 3) included: the stamped rooms are the cleared ones, the finale among them.
          problems.push(...stampTupleProblems(pb.state, r, pb.rooms ?? []));
          let liveSurges = 0;
          let clonesFound = 0;
          for (const cloneId of cloneIds) {
            const live = (await db.doc(`characters/${cloneId}/live/current`).get()).data() as
              { surgesUsed?: number } | undefined;
            if (!live) continue;
            clonesFound++;
            liveSurges += live.surgesUsed ?? 0;
          }
          if (clonesFound === cloneIds.length && liveSurges !== r.surgesSpent) {
            problems.push(`surges spent (${r.surgesSpent}) do not match the party's sheets (${liveSurges})`);
          }
          const tokensSnap = await db.collection(`campaigns/${campaignId}/session/current/tokens`).get();
          const hpById = new Map(tokensSnap.docs.map(d =>
            [d.id, (d.data() as { currentHp?: number }).currentHp ?? 1]));
          // The rooms scored as cleared are the stamped ones (a partial clear skips one in the middle).
          for (const room of (pb.rooms ?? []).filter(room => room.rounds != null)) {
            const alive = (room.tokenIds ?? []).filter(id => (hpById.get(id) ?? 0) > 0);
            if (alive.length > 0) {
              problems.push(`room ${room.order} scored as cleared with ${alive.length} foes standing`);
            }
          }
          if (problems.length === 0) { verifiedAtSubmit = true; verification = 'tuple'; }
        } catch (err) {
          verifiedAtSubmit = false;
          verification = 'none';
          problems.length = 0; // infra failure voids partial conclusions
          request.log.warn({ err }, 'proving submit cross-check errored — accepting unverified');
        }
      }
      if (problems.length > 0) {
        return reply.code(400).send({ accepted: false, reason: `Verification failed: ${problems[0]}` });
      }
      // 0.8.351 (lane O-GEN): the objective's points only with a replay that agrees the objective was used.
      const objectiveUsed = verification === 'replay' && !!r.objectiveUsed;
      const rankScore = rankScoreOf(r.roomsCleared, r.rounds, r.surgesSpent, objectiveUsed);
      const partySize = Math.max(1, pb.partySize || members.length);
      const now = admin.firestore.FieldValue.serverTimestamp();

      await entryRef.set({
        runId: campaignId,
        weekId: pb.weekId,
        tier: pb.tier,
        solo: partySize === 1,
        partySize,
        companion: pb.companion?.key ?? null,
        members,
        roomsCleared: r.roomsCleared,
        rounds: r.rounds,
        surgesSpent: r.surgesSpent,
        attemptNumber,
        rankScore,
        // Verified at submit: by replaying the run through the engine
        // (engine-era runs), or against the primary records (older runs);
        // false only when the verification itself could not run.
        verified: verifiedAtSubmit,
        verification,
        // S12: the board this entry sits on (official = every seated sheet official and no pack stamped).
        legality,
        homebrewPacks,
        // 0.8.317: the layout the run was played on (one per week from 2026-W39).
        delveGenVersion: pb.delveGenVersion ?? null,
        // 0.8.349: a complete run is a victory — the finale cleared, possibly with a main room standing (Nov 3).
        victory: pb.state === 'complete',
        provenance,
        objectiveUsed,
        // 0.8.351 (O-ROUTE-UX): the hero (or party) this run belongs to, for the board's best run per hero.
        heroKey: heroKeyFor({ hostUid: uid, members, sourceCharIds }),
        hostUid: uid,
        createdAt: now,
      });
      // Durable summary that outlives the run campaign's TTL sweep.
      await db.collection('provingResults').doc(campaignId).set({
        runId: campaignId,
        hostUid: uid,
        memberUids: camp.memberUids ?? [uid],
        mode: pb.mode, weekId: pb.weekId, tier: pb.tier, level: pb.level,
        partySize, members, companion: pb.companion?.key ?? null,
        seed: pb.seed, delveGenVersion: pb.delveGenVersion,
        provenance,
        result: r,
        verified: verifiedAtSubmit,
        verification,
        legality,
        homebrewPacks,
        createdAt: now,
      });

      return reply.send({ accepted: true, attemptNumber, rankScore, verification, legality, legalityReasons: legalityVerdict.reasons });
    },
  );
}
