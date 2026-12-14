/**
 * Campaign messaging, 0.8.349: the I/O around messagingPushCore.js — the push for a new message, a push token's
 * single owner, and the orphaned-attachment sweep.
 *
 * Every handle is passed in ({ db, bucket, send }), so the triggers in messaging.js run these with the admin SDK
 * and scripts/check-messaging-functions.mjs runs them against the emulators with a fake FCM transport (there is no
 * FCM emulator). Nothing here logs message text.
 */
import {
  campaignPath, threadPath, inboxPath, isQuietMessage, toMillis, MESSAGES_STORAGE_ROOT,
} from './messagingCore.js';
import {
  PUSH_BATCH_MAX, SWEEP_CLOCK_SKEW_MS, SWEEP_MIN_AGE_MS, SWEEP_STAMP_KEY,
  pushCandidates, planMessagePush, deadTokenPaths, pushMarkerPath, pushTokensCollection,
  sweepCandidates, planAttachmentSweep, hidesPushText, planPushMarkerSweep, PUSH_MARKER_MAX_AGE_MS,
} from './messagingPushCore.js';

/** gRPC ALREADY_EXISTS from DocumentReference.create(). */
const ALREADY_EXISTS = 6;

/**
 * Push a new message to its recipients' devices.
 * `send(messages)` is getMessaging().sendEach (resolves to a BatchResponse). Returns counts for the log.
 * Reads: campaign + thread (one getAll), each candidate's pushTokens (one query each), and — only when someone has
 * a token — their inbox rows, their users/{uid} docs (0.8.351: `pushHideText`) and the sender's member row.
 * Writes: the pushed/{mid} marker, dead-token deletes.
 */
export async function deliverMessagePush({ db, send, cid, tid, mid, message, now = new Date() }) {
  const out = { skip: null, sent: 0, failed: 0, removed: 0 };
  if (!message || isQuietMessage(message)) return { ...out, skip: 'quiet' };
  const [campaignSnap, threadSnap] = await db.getAll(db.doc(campaignPath(cid)), db.doc(threadPath(cid, tid)));
  const campaign = campaignSnap.exists ? campaignSnap.data() : null;
  const thread = threadSnap.exists ? threadSnap.data() : null;
  if (!campaign || campaign.kind === 'proving' || !thread) return { ...out, skip: 'no-conversation' };

  const candidates = pushCandidates({ thread, message, campaign });
  if (candidates.length === 0) return { ...out, skip: 'no-recipients' };
  const tokenSnaps = await Promise.all(candidates.map(uid => db.collection(pushTokensCollection(uid)).get()));
  const tokensByUid = {};
  candidates.forEach((uid, i) => {
    const docs = tokenSnaps[i].docs.map(d => ({ id: d.id, token: d.get('token') }));
    if (docs.length) tokensByUid[uid] = docs;
  });
  const withTokens = Object.keys(tokensByUid);
  if (withTokens.length === 0) return { ...out, skip: 'no-tokens' };

  const sender = typeof message.senderUid === 'string' && message.senderUid && !message.senderUid.includes('/') ? message.senderUid : null;
  const n = withTokens.length;
  const refs = withTokens.map(uid => db.doc(inboxPath(uid, cid, tid)));
  refs.push(...withTokens.map(uid => db.doc(`users/${uid}`)));
  if (sender) refs.push(db.doc(`${campaignPath(cid)}/members/${sender}`));
  const snaps = await db.getAll(...refs);
  const inboxRows = {};
  const prefsByUid = {};
  withTokens.forEach((uid, i) => {
    inboxRows[uid] = snaps[i].exists ? snaps[i].data() : null;
    prefsByUid[uid] = { hideText: snaps[n + i].exists && hidesPushText(snaps[n + i].data()) };
  });
  const members = {};
  if (sender && snaps[2 * n]?.exists) members[sender] = snaps[2 * n].data();

  const plan = planMessagePush({ cid, tid, mid, thread, message, campaign, members, inboxRows, tokensByUid, prefsByUid });
  if (plan.sends.length === 0) return { ...out, skip: plan.skip };

  // at-least-once delivery: whoever creates the marker sends; a redelivered event finds it and sends nothing
  try {
    await db.doc(pushMarkerPath(cid, tid, mid)).create({ at: now, devices: plan.sends.length });
  } catch (e) {
    if (e?.code === ALREADY_EXISTS || /already exists/i.test(String(e?.message ?? ''))) return { ...out, skip: 'already-pushed' };
    throw e;
  }

  const dead = [];
  for (let i = 0; i < plan.sends.length; i += PUSH_BATCH_MAX) {
    const chunk = plan.sends.slice(i, i + PUSH_BATCH_MAX);
    const res = await send(chunk.map(s => s.message));
    out.sent += Number(res?.successCount ?? 0);
    out.failed += Number(res?.failureCount ?? 0);
    dead.push(...deadTokenPaths(chunk, res?.responses));
  }
  for (const path of new Set(dead)) {
    await db.doc(path).delete();
    out.removed++;
  }
  return out;
}

/**
 * A device registered a token for `uid`: the same token under any OTHER account registered earlier is deleted, so a
 * shared browser alerts only the account that opted in last (signing out also deletes the token, but only when it
 * can). Triggers can run out of order, so "last" is decided by updatedAt (ties: the larger uid keeps it) and every
 * trigger reaches the same answer. Needs the collection-group index on pushTokens.token (firestore.indexes.json).
 */
export async function claimPushToken({ db, uid, token, updatedAt }) {
  if (typeof token !== 'string' || !token) return 0;
  const mine = toMillis(updatedAt) ?? 0;
  const snap = await db.collectionGroup('pushTokens').where('token', '==', token).get();
  let removed = 0;
  for (const d of snap.docs) {
    const owner = d.ref.parent?.parent?.id;
    if (!owner || owner === uid) continue;
    const theirs = toMillis(d.get('updatedAt')) ?? 0;
    if (theirs < mine || (theirs === mine && owner < uid)) { await d.ref.delete(); removed++; }
  }
  return removed;
}

/**
 * The sweep: list every object under campaign-messages/, take the unstamped ones older than a day, and per
 * conversation (oldest first, at most `maxThreads` per run — the rest wait for the next run) read the messages sent
 * since the oldest of them. Referenced → stamped with the message id (never checked again); unreferenced → deleted.
 * Objects this doesn't recognise (another path shape) are left alone. `prefix` (under campaign-messages/) narrows
 * the listing to one campaign or conversation.
 */
export async function runAttachmentSweep({ db, bucket, now = new Date(), maxThreads = 300, minAgeMs = SWEEP_MIN_AGE_MS, prefix = null }) {
  const root = `${MESSAGES_STORAGE_ROOT}/`;
  // `prefix` narrows the listing (one campaign or conversation); it can never leave the attachments root
  const listPrefix = typeof prefix === 'string' && prefix.startsWith(root) && !prefix.includes('..') ? prefix : root;
  const objects = [];
  let query = { prefix: listPrefix, autoPaginate: false, maxResults: 1000 };
  while (query) {
    const [files, next] = await bucket.getFiles(query);
    for (const f of files) {
      objects.push({ name: f.name, timeCreated: f.metadata?.timeCreated ?? null, metadata: f.metadata?.metadata ?? {} });
    }
    query = next && next.pageToken ? { ...query, pageToken: next.pageToken } : null;
  }
  const groups = sweepCandidates(objects, now, minAgeMs);
  const out = { listed: objects.length, threads: 0, stamped: 0, deleted: 0, deferred: Math.max(0, groups.length - maxThreads) };
  for (const g of groups.slice(0, maxThreads)) {
    const threadRef = db.doc(threadPath(g.cid, g.tid));
    const threadSnap = await threadRef.get();
    let messages = [];
    if (threadSnap.exists) {
      const since = new Date(g.since - SWEEP_CLOCK_SKEW_MS);
      const snap = await threadRef.collection('messages').where('createdAt', '>=', since).get();
      messages = snap.docs.map(d => ({ id: d.id, data: d.data() }));
    }
    const plan = planAttachmentSweep({ cid: g.cid, tid: g.tid, candidates: g.objects, threadExists: threadSnap.exists, messages });
    for (const s of plan.stamp) {
      try {
        await bucket.file(s.path).setMetadata({ metadata: { [SWEEP_STAMP_KEY]: s.messageId } });
        out.stamped++;
      } catch (e) {
        if (e?.code !== 404) console.warn('messaging: sweep stamp failed', e?.code ?? e?.message);
      }
    }
    for (const path of plan.delete) {
      try {
        await bucket.file(path).delete({ ignoreNotFound: true });
        out.deleted++;
      } catch (e) {
        if (e?.code !== 404) console.warn('messaging: sweep delete failed', e?.code ?? e?.message);
      }
    }
    out.threads++;
  }
  return out;
}

/**
 * 0.8.351: the pushed/{mid} markers only guard against a redelivered trigger (minutes, not days). The daily sweep
 * deletes the ones older than seven days: a collection-group query on `at` (firestore.indexes.json carries the
 * single-field collection-group index), page by page, deleting only paths of the marker shape. Returns counts.
 */
export async function runPushMarkerSweep({ db, now = new Date(), maxAgeMs = PUSH_MARKER_MAX_AGE_MS, pageSize = 400, maxDeletes = 20000 }) {
  const cutoff = new Date((toMillis(now) ?? Date.now()) - maxAgeMs);
  const out = { scanned: 0, deleted: 0 };
  let last = null;
  while (out.deleted < maxDeletes) {
    let q = db.collectionGroup('pushed').where('at', '<', cutoff).orderBy('at').limit(pageSize);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    out.scanned += snap.size;
    last = snap.docs[snap.docs.length - 1];
    const paths = new Set(planPushMarkerSweep(snap.docs.map(d => ({ path: d.ref.path, at: d.get('at') })), now, maxAgeMs));
    const batch = db.batch();
    let n = 0;
    for (const d of snap.docs) if (paths.has(d.ref.path)) { batch.delete(d.ref); n++; }
    if (n) await batch.commit();
    out.deleted += n;
    if (snap.size < pageSize) break;
  }
  return out;
}
