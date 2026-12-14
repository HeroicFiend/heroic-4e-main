/**
 * 0.8.351 (F-SCHED): Firestore plumbing for the campaign session scheduler — several sessions per campaign,
 * each with its own proposed times and per-member votes. The rules live in utils/sessionSchedule.ts (pure, tested);
 * the security rules in firestore.rules `campaigns/{c}/sessions/{s}` (+ `/votes/{uid}`), checked on the emulator by
 * scripts/check-session-rules.mjs.
 *
 * 0.8.353 (F-SCHED2): per-time resets (an edited time is stored under a new id), `lockAt` on every write (votes on a
 * past session are refused), `rev` (+1 per write; a stale tab's write is refused), the voter's zone on the vote, and
 * the old `campaign.nextSession` field kept as the mirror of the nearest confirmed session (syncNextSessionMirror).
 */
import {
  doc, setDoc, updateDoc, collection, query, orderBy, limit, getDocs,
  serverTimestamp, onSnapshot, writeBatch, Timestamp, type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from './firebase.js';
import { setRsvp, setNextSession } from './firebaseCampaigns.js';
import {
  LEGACY_OPTION_ID, LEGACY_SESSION_ID, planSessionSave, sessionLockMs, planNextSessionMirror, viewerTimeZone,
  type CampaignSession, type SessionDraft, type SessionPick, type SessionVote, type SessionSavePlan,
  type LegacyNextSession,
} from './utils/sessionSchedule.js';

/** Past sessions are kept; a campaign that has played years of weekly games still loads the newest this many. */
const SESSION_LIMIT = 80;

function msOf(v: unknown): number | undefined {
  const t = v as { toMillis?: () => number } | null | undefined;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : undefined;
}
const intOr = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) ? v : undefined);
const lockAtOf = (ms: number | null) => (ms === null ? null : Timestamp.fromMillis(ms));

function sessionsCol(campaignId: string) {
  return collection(getDb(), 'campaigns', campaignId, 'sessions');
}

/** The sessions, newest first. `meta.fromCache` is true for a snapshot the server has not confirmed yet (the
 *  write-through waits for a server one, so a partial cached list never clears the old field). */
export function watchSessions(
  campaignId: string, cb: (sessions: CampaignSession[], meta: { fromCache: boolean }) => void,
): Unsubscribe {
  return onSnapshot(query(sessionsCol(campaignId), orderBy('createdAt', 'desc'), limit(SESSION_LIMIT)), { includeMetadataChanges: true }, (snap) => {
    cb(snap.docs.map((d) => {
      const x = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        title: typeof x.title === 'string' ? x.title : '',
        note: typeof x.note === 'string' && x.note ? x.note : undefined,
        options: (x.options && typeof x.options === 'object' ? x.options : {}) as CampaignSession['options'],
        optionsVersion: typeof x.optionsVersion === 'number' ? x.optionsVersion : 1,
        chosenOptionId: typeof x.chosenOptionId === 'string' ? x.chosenOptionId : null,
        createdBy: typeof x.createdBy === 'string' ? x.createdBy : undefined,
        createdAtMs: msOf(x.createdAt) ?? Date.now(),
        timesChangedAtMs: msOf(x.timesChangedAt),
        keepVotesFrom: intOr(x.keepVotesFrom),
        rev: intOr(x.rev),
        lockAtMs: msOf(x.lockAt),
      } satisfies CampaignSession;
    }), { fromCache: snap.metadata.fromCache || snap.metadata.hasPendingWrites });
  }, () => cb([], { fromCache: true }));
}

export function watchSessionVotes(campaignId: string, sessionId: string, cb: (votes: SessionVote[]) => void): Unsubscribe {
  return onSnapshot(collection(getDb(), 'campaigns', campaignId, 'sessions', sessionId, 'votes'), (snap) => {
    cb(snap.docs.map((d) => {
      const x = d.data() as Record<string, unknown>;
      return {
        uid: d.id,
        picks: (x.picks && typeof x.picks === 'object' ? x.picks : {}) as SessionVote['picks'],
        optionsVersion: typeof x.optionsVersion === 'number' ? x.optionsVersion : 0,
        ...(typeof x.tz === 'string' && x.tz ? { tz: x.tz } : {}),
      };
    }));
  }, () => cb([]));
}

function cleanDraft(d: SessionDraft): SessionDraft {
  const options: SessionDraft['options'] = {};
  for (const [id, o] of Object.entries(d.options)) if (o?.at) options[id] = { at: o.at };
  return { title: d.title.trim().slice(0, 80) || 'Session', note: d.note.trim().slice(0, 280), options };
}

/** DM: a new session (version 1, nothing confirmed, every time `since: 1`). */
export async function createSession(campaignId: string, uid: string, draft: SessionDraft): Promise<string> {
  const d = cleanDraft(draft);
  const plan = planSessionSave(null, d);
  const ref = doc(sessionsCol(campaignId));
  await setDoc(ref, {
    title: d.title, note: d.note, options: plan.options,
    optionsVersion: 1, chosenOptionId: null, keepVotesFrom: 1, rev: 1, lockAt: lockAtOf(plan.lockAtMs),
    createdBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/**
 * DM: save an existing session (planSessionSave): an edited time goes under a new id (its votes stop counting, the
 * other times keep theirs), an added time starts empty, a removed one takes its votes; any of those bumps
 * optionsVersion. A title/note edit keeps everything. The old single-session field is written as sessions/legacy on
 * its first save; the old field then becomes the mirror (the card's syncNextSessionMirror).
 */
export async function saveSession(
  campaignId: string, before: CampaignSession, draft: SessionDraft,
  opts: { uid: string; isOwner: boolean; chosenOptionId?: string | null },
): Promise<SessionSavePlan> {
  const d = cleanDraft(draft);
  const plan = planSessionSave(before, d);
  const chosen = opts.chosenOptionId !== undefined ? opts.chosenOptionId : plan.chosenOptionId;
  const lockAt = lockAtOf(sessionLockMs({ options: plan.options, chosenOptionId: chosen }));
  const ref = doc(sessionsCol(campaignId), before.id);
  const body = {
    title: d.title, note: d.note, options: plan.options,
    optionsVersion: plan.optionsVersion, chosenOptionId: chosen,
    keepVotesFrom: plan.keepVotesFrom, rev: plan.rev, lockAt,
    updatedAt: serverTimestamp(),
    ...(plan.timesChanged ? { timesChangedAt: serverTimestamp() } : {}),
  };
  if (before.legacy) {
    await setDoc(ref, { ...body, createdBy: opts.uid, createdAt: serverTimestamp() });
    return { ...plan, chosenOptionId: chosen };
  }
  await updateDoc(ref, body);
  return { ...plan, chosenOptionId: chosen };
}

/** DM: confirm one of the session's times (or un-confirm with null). Votes are kept; the lock follows the confirmed
 *  time. */
export async function confirmSessionTime(
  campaignId: string, s: CampaignSession, optionId: string | null,
  opts: { uid: string; isOwner: boolean },
): Promise<void> {
  if (s.legacy) {
    await saveSession(campaignId, s, { title: s.title, note: s.note ?? '', options: s.options }, { ...opts, chosenOptionId: optionId });
    return;
  }
  await updateDoc(doc(sessionsCol(campaignId), s.id), {
    chosenOptionId: optionId,
    lockAt: lockAtOf(sessionLockMs({ options: s.options, chosenOptionId: optionId })),
    rev: (Number.isInteger(s.rev) && (s.rev as number) > 0 ? (s.rev as number) : 0) + 1,
    updatedAt: serverTimestamp(),
  });
}

/** DM: delete a session and its votes. The old field (legacy, not yet written as a document) is the owner's to clear. */
export async function deleteSession(
  campaignId: string, s: CampaignSession, opts: { isOwner: boolean; legacyFieldSet: boolean },
): Promise<void> {
  if (s.legacy) {
    if (!opts.isOwner) throw new Error('Only the campaign owner can remove this older session.');
    await updateDoc(doc(getDb(), 'campaigns', campaignId), { nextSession: null });
    return;
  }
  if (s.id === LEGACY_SESSION_ID && opts.legacyFieldSet && !opts.isOwner) {
    // Deleting sessions/legacy would bring the old field back for everyone; only the owner can clear that field.
    throw new Error('Only the campaign owner can remove this older session.');
  }
  const votes = await getDocs(collection(getDb(), 'campaigns', campaignId, 'sessions', s.id, 'votes'));
  const batch = writeBatch(getDb());
  for (const v of votes.docs) batch.delete(v.ref);
  batch.delete(doc(sessionsCol(campaignId), s.id));
  if (s.id === LEGACY_SESSION_ID && opts.legacyFieldSet) batch.update(doc(getDb(), 'campaigns', campaignId), { nextSession: null });
  await batch.commit();
}

/** A member's own vote on one session, stamped with the session's current version and the voter's zone. On the old
 *  single session (not yet a document) the vote is the old RSVP. */
export async function setSessionVote(
  campaignId: string, s: CampaignSession, uid: string, picks: Record<string, SessionPick>,
): Promise<void> {
  if (s.legacy) {
    const p = picks[LEGACY_OPTION_ID];
    if (p) await setRsvp(campaignId, uid, p);
    return;
  }
  const tz = viewerTimeZone().slice(0, 64);
  await setDoc(doc(getDb(), 'campaigns', campaignId, 'sessions', s.id, 'votes', uid), {
    picks, optionsVersion: s.optionsVersion, ...(tz ? { tz } : {}), updatedAt: serverTimestamp(),
  });
}

/**
 * 0.8.353 (item 3): keep `campaign.nextSession` the mirror of the nearest confirmed session document, so a tab still
 * on the 0.8.350 card shows the right date. The DM team's card calls it whenever the sessions or the field change
 * (only from a server-confirmed snapshot). Returns what it wrote, or undefined when nothing needed writing.
 */
export async function syncNextSessionMirror(
  campaignId: string, docs: CampaignSession[], field: LegacyNextSession | null | undefined, nowMs: number,
): Promise<LegacyNextSession | null | undefined> {
  const plan = planNextSessionMirror(docs, field, nowMs);
  if (!plan.write) return undefined;
  await setNextSession(campaignId, plan.value);
  return plan.value;
}
