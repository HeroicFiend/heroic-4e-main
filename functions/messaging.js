/**
 * Campaign messaging triggers (plans/messaging/MESSAGING-PLAN.md, "Cloud Functions").
 *
 * Firestore triggers keep the conversation list rows (users/{uid}/inbox), the grouped bell notifications,
 * the system lines, the DM team conversation, the message reports' verified snapshots and every cleanup in step
 * with what clients write under campaigns/{cid}/threads. The logic lives in messagingCore.js as pure planners
 * (given the docs, return the writes); these wrappers read the documents, call the planner and apply its writes.
 *
 * Private by design: nothing here posts anywhere outside Firestore/Storage (no Discord), and nothing logs
 * message text (only counts).
 *
 * The admin app is initialised by index.js. ES imports are evaluated before index.js's body runs, so this
 * module must not touch getFirestore()/getStorage() at load time: every handle is taken inside a handler.
 */
import { readFileSync } from 'node:fs';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten, onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getMessaging } from 'firebase-admin/messaging';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { deliverMessagePush, claimPushToken, runAttachmentSweep, runPushMarkerSweep } from './messagingJobs.js';
import {
  DM_TEAM_THREAD_ID, REPORT_BAD_TARGET,
  campaignPath, threadPath, messagePath, inboxPath, bellPath, fanoutPath, reportSnapshotPath,
  uniq, isQuietMessage, messageUpdateMatters, threadChangeMatters, replyTargetId, mayDeleteAttachment,
  planMessageCreated, planMessageUpdated, planReplyRefresh, planThreadWritten, planMemberDeleted, planThreadRemoval,
  memberUidsRemoved, planDmTeamSync, planMemberThreads, campaignCleanupUids, resolveBucketName,
  parseReportTarget, planReportSnapshot,
} from './messagingCore.js';

const TX_OPTIONS = { maxAttempts: 10 };
const BATCH_MAX = 400;
const REPLY_CHUNK = 200;

const db = () => getFirestore();
const bucket = () => getStorage().bucket(resolveBucketName(process.env, (p) => readFileSync(p, 'utf8')));

/** Turn the planners' sentinels into FieldValue transforms (top-level fields only). */
function toFirestore(data) {
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      if ('__increment' in v) { out[k] = FieldValue.increment(v.__increment); continue; }
      if ('__arrayRemove' in v) { out[k] = FieldValue.arrayRemove(...v.__arrayRemove); continue; }
      if ('__arrayUnion' in v) { out[k] = FieldValue.arrayUnion(...v.__arrayUnion); continue; }
      if ('__delete' in v) { out[k] = FieldValue.delete(); continue; }
    }
    out[k] = v;
  }
  return out;
}

/** Apply { set | update | delete } ops in batches of BATCH_MAX. */
async function commitOps(ops) {
  for (let i = 0; i < ops.length; i += BATCH_MAX) {
    const batch = db().batch();
    for (const op of ops.slice(i, i + BATCH_MAX)) {
      const ref = db().doc(op.path);
      if (op.type === 'delete') batch.delete(ref);
      else if (op.type === 'update') batch.update(ref, toFirestore(op.data));
      else batch.set(ref, toFirestore(op.data));
    }
    await batch.commit();
  }
}

/** Member rows of a campaign as uid → data. */
async function readMembers(cid, reader = null) {
  const q = db().collection(`${campaignPath(cid)}/members`);
  const snap = reader ? await reader.get(q) : await q.get();
  const out = {};
  for (const d of snap.docs) out[d.id] = d.data();
  return out;
}

async function readCampaign(cid) {
  const snap = await db().doc(campaignPath(cid)).get();
  return snap.exists ? snap.data() : null;
}

/** Delete every object under a Storage prefix. A missing bucket or prefix is not an error. */
async function deleteStoragePrefix(prefix) {
  try {
    await bucket().deleteFiles({ prefix, force: true });
  } catch (e) {
    if (e?.code !== 404) console.warn('messaging: storage prefix delete failed', e?.code ?? e?.message);
  }
}

/**
 * A soft delete's attachment: deleted only when the object's own metadata names the message's sender as its
 * uploader (a participant can copy someone else's path into their own message; that must delete nothing).
 */
async function deleteOwnedAttachment(path, senderUid) {
  try {
    const file = bucket().file(path);
    const [metadata] = await file.getMetadata();
    if (!mayDeleteAttachment(metadata, senderUid)) return false;
    await file.delete({ ignoreNotFound: true });
    return true;
  } catch (e) {
    if (e?.code !== 404) console.warn('messaging: attachment delete failed', e?.code ?? e?.message);
    return false;
  }
}

/** A thread's inbox rows and bell docs for the given uids, read inside a transaction. */
async function readRowsAndBells(tx, cid, tid, uids, { bells = true } = {}) {
  const inboxRows = {};
  const bellDocs = {};
  if (uids.length === 0) return { inboxRows, bellDocs };
  const refs = uids.map(uid => db().doc(inboxPath(uid, cid, tid)));
  if (bells) refs.push(...uids.map(uid => db().doc(bellPath(uid, cid, tid))));
  const snaps = await tx.getAll(...refs);
  uids.forEach((uid, i) => {
    inboxRows[uid] = snaps[i].exists ? snaps[i].data() : null;
    if (bells) bellDocs[uid] = snaps[uids.length + i].exists ? snaps[uids.length + i].data() : null;
  });
  return { inboxRows, bellDocs };
}

function applyRowWrites(tx, writes) {
  for (const w of writes) {
    const ref = db().doc(w.path);
    if (w.exists) tx.update(ref, toFirestore(w.data));
    else tx.set(ref, toFirestore(w.data));
  }
}

// ── 1. A message landed ────────────────────────────────────────────────────────────────

export const onThreadMessageCreated = onDocumentCreated(
  'campaigns/{campaignId}/threads/{threadId}/messages/{messageId}',
  async (event) => {
    const message = event.data?.data();
    if (!message) return;
    const { campaignId: cid, threadId: tid, messageId: mid } = event.params;
    const [campaign, members] = await Promise.all([readCampaign(cid), readMembers(cid)]);
    if (!campaign) return;
    const now = new Date();
    const quiet = isQuietMessage(message);
    const replyId = replyTargetId(message.replyTo, mid);
    let summary = null;
    await db().runTransaction(async (tx) => {
      const threadRef = db().doc(threadPath(cid, tid));
      const fanoutRef = db().doc(fanoutPath(cid, tid, mid));
      const messageRef = db().doc(messagePath(cid, tid, mid));
      const refs = [threadRef, fanoutRef, messageRef];
      if (replyId) refs.push(db().doc(messagePath(cid, tid, replyId)));
      const [threadSnap, fanoutSnap, messageSnap, originalSnap] = await tx.getAll(...refs);
      summary = null;
      // at-least-once delivery: the marker written with the first fan-out makes a redelivery a no-op
      if (fanoutSnap.exists || !threadSnap.exists) return;
      const thread = threadSnap.data();
      const { inboxRows, bellDocs } = await readRowsAndBells(tx, cid, tid, uniq(thread.participantUids), { bells: !quiet });
      const plan = planMessageCreated({
        cid, tid, mid, thread, message, campaign, members, inboxRows, bellDocs, now,
        fanoutDone: false,
        replyOriginal: replyId ? (originalSnap?.exists ? originalSnap.data() : null) : null,
      });
      if (plan.skip) return;
      tx.set(fanoutRef, plan.fanoutWrite.data);
      if (plan.threadUpdate) tx.update(threadRef, toFirestore(plan.threadUpdate));
      applyRowWrites(tx, plan.inboxWrites);
      for (const w of plan.bellWrites) tx.set(db().doc(w.path), toFirestore(w.data));
      if (plan.typingDelete) tx.delete(db().doc(plan.typingDelete));
      // the reply quote, rebuilt from the real original (only while the message still quotes it)
      let replyFixed = false;
      if (plan.replyToUpdate && messageSnap.exists) {
        const current = messageSnap.data();
        if (current.deleted !== true && current.replyTo && current.replyTo.id === plan.replyToUpdate.id) {
          tx.update(messageRef, { replyTo: plan.replyToUpdate });
          replyFixed = true;
        }
      }
      summary = { rows: plan.inboxWrites.length, bells: plan.bellWrites.length, replyFixed };
    }, TX_OPTIONS);
    if (summary) console.log('messaging: message fan-out', { rows: summary.rows, bells: summary.bells, quiet, replyFixed: summary.replyFixed });
  },
);

// ── 2. An edit, a soft delete or a reaction ────────────────────────────────────────────

/** Every reply quoting this message gets its new preview ('Message deleted' after a delete). */
async function refreshReplies(cid, tid, mid, after) {
  const snap = await db().collection(`${threadPath(cid, tid)}/messages`).where('replyTo.id', '==', mid).get();
  if (snap.empty) return 0;
  let written = 0;
  for (let i = 0; i < snap.docs.length; i += REPLY_CHUNK) {
    const refs = snap.docs.slice(i, i + REPLY_CHUNK).map(d => d.ref);
    written += await db().runTransaction(async (tx) => {
      const fresh = await tx.getAll(...refs);
      const writes = planReplyRefresh({
        cid, tid, mid, after,
        replies: fresh.filter(s => s.exists).map(s => ({ id: s.id, data: s.data() })),
      });
      for (const w of writes) tx.update(db().doc(w.path), w.data);
      return writes.length;
    }, TX_OPTIONS);
  }
  return written;
}

export const onThreadMessageUpdated = onDocumentUpdated(
  'campaigns/{campaignId}/threads/{threadId}/messages/{messageId}',
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    // reactions alone, and our own reply-quote writes, change nothing we keep (no loops)
    if (!messageUpdateMatters(before, after)) return;
    const { campaignId: cid, threadId: tid, messageId: mid } = event.params;
    const campaign = await readCampaign(cid);
    let storageDeletes = [];
    let storageOwnerUid = null;
    await db().runTransaction(async (tx) => {
      const threadRef = db().doc(threadPath(cid, tid));
      const threadSnap = await tx.get(threadRef);
      const thread = threadSnap.exists ? threadSnap.data() : null;
      const isLast = thread?.lastMessage?.id === mid;
      const { inboxRows, bellDocs } = isLast
        ? await readRowsAndBells(tx, cid, tid, uniq(thread.participantUids))
        : { inboxRows: {}, bellDocs: {} };
      const plan = planMessageUpdated({ cid, tid, mid, before, after, thread, campaign, inboxRows, bellDocs });
      storageDeletes = plan.storageDeletes;
      storageOwnerUid = plan.storageOwnerUid;
      if (plan.threadUpdate) tx.update(threadRef, toFirestore(plan.threadUpdate));
      applyRowWrites(tx, plan.inboxWrites);
      for (const w of plan.bellWrites) tx.update(db().doc(w.path), toFirestore(w.data));
    }, TX_OPTIONS);
    let removed = 0;
    for (const path of storageDeletes) if (await deleteOwnedAttachment(path, storageOwnerUid)) removed++;
    const replies = await refreshReplies(cid, tid, mid, after);
    if (storageDeletes.length || replies) {
      console.log('messaging: message updated', { attachmentsRemoved: removed, attachmentsKept: storageDeletes.length - removed, repliesRefreshed: replies });
    }
  },
);

// ── 3. A conversation was created, changed or deleted ──────────────────────────────────

export const onThreadWritten = onDocumentWritten(
  'campaigns/{campaignId}/threads/{threadId}',
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    // The functions' own writes (lastMessage, messageCount, needsPlayerMessaging, departedNames, clearing
    // changedBy) land here too: only a participant or title change does anything, so nothing loops.
    if (before && after && !threadChangeMatters(before, after)) return;
    const { campaignId: cid, threadId: tid } = event.params;

    if (before && !after) {
      const plan = planThreadWritten({ cid, tid, before, after, eventId: event.id, eventTime: event.time });
      await db().recursiveDelete(db().doc(threadPath(cid, tid)));
      await deleteStoragePrefix(plan.storagePrefix);
      await commitOps(plan.deletes.map(path => ({ type: 'delete', path })));
      console.log('messaging: conversation deleted', { rows: plan.deletes.length / 2 });
      return;
    }

    const [campaign, members] = await Promise.all([readCampaign(cid), readMembers(cid)]);
    if (!campaign) return;   // the campaign is going; onCampaignDeleted sweeps
    await db().runTransaction(async (tx) => {
      const threadRef = db().doc(threadPath(cid, tid));
      const threadSnap = await tx.get(threadRef);
      if (!threadSnap.exists) return;   // deleted meanwhile; the delete event cleans up
      const fresh = threadSnap.data();
      const { inboxRows } = await readRowsAndBells(tx, cid, tid, uniq(fresh.participantUids), { bells: false });
      const plan = planThreadWritten({ cid, tid, before, after, fresh, campaign, members, inboxRows, eventId: event.id, eventTime: event.time });
      if (plan.skip) return;
      for (const l of plan.lines) tx.set(db().doc(l.path), l.data);
      applyRowWrites(tx, plan.inboxWrites);
      for (const path of plan.deletes) tx.delete(db().doc(path));
      if (plan.threadUpdate) tx.update(threadRef, toFirestore(plan.threadUpdate));
    }, TX_OPTIONS);
  },
);

// ── 4. A member left or was kicked ─────────────────────────────────────────────────────

/**
 * Take a departed member out of every conversation of the campaign ("Tor left the campaign", departedNames),
 * then delete their inbox rows and message bells for it. Run by BOTH the member-row delete and the memberUids
 * change (a kick or a leave fires both; a uid with no member row fires only the second). Each conversation is
 * its own transaction over the fresh thread, which does nothing when the uid is already out: exactly one line
 * per conversation, whichever trigger (or retry) comes first.
 */
async function removeFromConversations({ cid, uid, row, campaign, eventId, eventTime }) {
  const [threadSnap, inboxSnap, bellSnap] = await Promise.all([
    campaign
      ? db().collection(`${campaignPath(cid)}/threads`).where('participantUids', 'array-contains', uid).get()
      : Promise.resolve({ docs: [] }),
    db().collection(`users/${uid}/inbox`).where('campaignId', '==', cid).get(),
    db().collection(`users/${uid}/notifications`).where('campaignId', '==', cid).get(),
  ]);
  const input = {
    cid, uid, row, campaign,
    threads: threadSnap.docs.map(d => ({ id: d.id, data: d.data() })),
    inboxRows: inboxSnap.docs.map(d => ({ id: d.id, data: d.data() })),
    bells: bellSnap.docs.map(d => ({ id: d.id, data: d.data() })),
  };
  let plan = planMemberDeleted(input);
  if (plan.skip) return null;
  if (plan.name == null && plan.threadIds.length) {
    // no member row and no inbox row that knew them: their account's username
    const profile = await db().doc(`users/${uid}`).get();
    plan = planMemberDeleted({ ...input, profile: { username: profile.exists ? profile.get('username') ?? null : null } });
  }
  let removed = 0;
  for (const tid of plan.threadIds) {
    const done = await db().runTransaction(async (tx) => {
      const ref = db().doc(threadPath(cid, tid));
      const snap = await tx.get(ref);
      const r = planThreadRemoval({ cid, tid, uid, name: plan.name, thread: snap.exists ? snap.data() : null, eventId, eventTime });
      if (!r) return false;
      // the removal and its line in one commit, so the line's own trigger already sees the thread without them
      tx.update(ref, toFirestore(r.threadUpdate));
      tx.set(db().doc(r.line.path), r.line.data);
      return true;
    }, TX_OPTIONS);
    if (done) removed++;
  }
  await commitOps(plan.deletes.map(path => ({ type: 'delete', path })));
  return { threads: removed, deletes: plan.deletes.length };
}

export const onCampaignMemberDeleted = onDocumentDeleted(
  'campaigns/{campaignId}/members/{uid}',
  async (event) => {
    const { campaignId: cid, uid } = event.params;
    const row = event.data?.data() ?? null;
    const campaign = await readCampaign(cid);
    if (campaign?.kind === 'proving') return;
    const r = await removeFromConversations({ cid, uid, row, campaign, eventId: event.id, eventTime: event.time });
    if (r) console.log('messaging: member removed from conversations', { via: 'row', ...r });
  },
);

/**
 * memberUids lost a uid (a kick, a leave, or an owner edit). A uid with NO member row is taken out here only:
 * kickMember's row delete is a no-op for them, so onCampaignMemberDeleted never fires.
 */
export const onCampaignMembersChanged = onDocumentUpdated(
  'campaigns/{campaignId}',
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after || after.kind === 'proving') return;   // D6
    const gone = memberUidsRemoved(before, after);
    if (gone.length === 0) return;
    const cid = event.params.campaignId;
    for (const uid of gone) {
      const rowSnap = await db().doc(`${campaignPath(cid)}/members/${uid}`).get();
      const r = await removeFromConversations({
        cid, uid, row: rowSnap.exists ? rowSnap.data() : null, campaign: after, eventId: event.id, eventTime: event.time,
      });
      if (r) console.log('messaging: member removed from conversations', { via: 'memberUids', ...r });
    }
  },
);

// ── 5. A member joined or their role changed ───────────────────────────────────────────

export const onCampaignMemberWritten = onDocumentWritten(
  'campaigns/{campaignId}/members/{uid}',
  async (event) => {
    if (!event.data?.after?.exists) return;   // a delete: onCampaignMemberDeleted
    const before = event.data.before?.exists ? event.data.before.data() : null;
    const after = event.data.after.data();
    const { campaignId: cid, uid } = event.params;
    const campaign = await readCampaign(cid);
    if (!campaign || campaign.kind === 'proving') return;   // D6: no messaging in Proving Grounds runs
    const isCreate = !before;
    const roleChanged = isCreate || (before.role ?? null) !== (after.role ?? null);
    const dmteamRef = db().doc(threadPath(cid, DM_TEAM_THREAD_ID));
    if (!roleChanged) {
      // characterIds / permission churn: only make sure the DM team conversation exists
      const dm = await dmteamRef.get();
      if (dm.exists) return;
    }

    await db().runTransaction(async (tx) => {
      const dmSnap = await tx.get(dmteamRef);
      const members = await readMembers(cid, tx);
      const plan = planDmTeamSync({ cid, campaign, members, dmteam: dmSnap.exists ? dmSnap.data() : null, now: new Date() });
      if (plan.create) tx.create(dmteamRef, plan.create);
      else if (plan.update) tx.update(dmteamRef, plan.update);
    }, TX_OPTIONS);
    if (!roleChanged) return;

    const threads = db().collection(`${campaignPath(cid)}/threads`);
    const [members, inSnap, bySnap, directSnap] = await Promise.all([
      readMembers(cid),
      threads.where('participantUids', 'array-contains', uid).get(),
      threads.where('createdBy', '==', uid).get(),
      isCreate ? threads.where('kind', '==', 'direct').get() : Promise.resolve({ docs: [] }),
    ]);
    const seen = new Map();
    for (const d of [...inSnap.docs, ...bySnap.docs]) seen.set(d.id, { id: d.id, data: d.data() });
    const updates = planMemberThreads({
      cid, uid, campaign, members, isCreate,
      memberThreads: [...seen.values()],
      directThreads: directSnap.docs.map(d => ({ id: d.id, data: d.data() })),
    });
    await commitOps(updates.map(u => ({ type: 'update', path: u.path, data: u.data })));
    if (updates.length) console.log('messaging: member conversations updated', { threads: updates.length });
  },
);

// ── 6. A campaign was deleted ──────────────────────────────────────────────────────────

export const onCampaignDeleted = onDocumentDeleted(
  { document: 'campaigns/{campaignId}', timeoutSeconds: 300, memory: '512MiB' },
  async (event) => {
    const campaign = event.data?.data();
    if (!campaign || campaign.kind === 'proving') return;
    const cid = event.params.campaignId;
    const threadsRef = db().collection(`${campaignPath(cid)}/threads`);
    const threads = (await threadsRef.get()).docs.map(d => ({ id: d.id, data: d.data() }));
    const uids = campaignCleanupUids(campaign, threads);
    // The thread deletes below fire onThreadWritten per conversation; each finds the campaign gone and
    // repeats a subset of this sweep, which is harmless (deleting what's already gone). The recursive delete
    // also takes each conversation's messages, receipts, typing docs and fan-out markers.
    await db().recursiveDelete(threadsRef);
    await deleteStoragePrefix(`campaign-messages/${cid}/`);
    const ops = [];
    for (const uid of uids) {
      const [inboxSnap, bellSnap] = await Promise.all([
        db().collection(`users/${uid}/inbox`).where('campaignId', '==', cid).get(),
        db().collection(`users/${uid}/notifications`).where('campaignId', '==', cid).get(),
      ]);
      for (const d of inboxSnap.docs) ops.push({ type: 'delete', path: d.ref.path });
      for (const d of bellSnap.docs) if (d.id.startsWith(`msg__${cid}__`)) ops.push({ type: 'delete', path: d.ref.path });
    }
    await commitOps(ops);
    console.log('messaging: campaign messaging deleted', { threads: threads.length, users: uids.length, docs: ops.length });
  },
);

// ── 7. A message was reported ──────────────────────────────────────────────────────────

/**
 * C3: a client files reports/{id} with targetType 'message' and NO snapshot (the rules refuse one: a client
 * could type anything into it). This copies what the message really says into reports/{id}/private/snapshot
 * (site owner only), but only when the reporter is a current campaign member in that conversation; otherwise
 * it records why not. Never logs the text.
 */
export const onMessageReportCreated = onDocumentCreated(
  'reports/{reportId}',
  async (event) => {
    const report = event.data?.data();
    if (!report || report.targetType !== 'message') return;
    const now = new Date();
    const target = parseReportTarget(report);
    let snapshot;
    if (!target) {
      snapshot = { error: REPORT_BAD_TARGET, verifiedAt: now };
    } else {
      const { cid, tid, mid } = target;
      const [campaignSnap, threadSnap] = await db().getAll(db().doc(campaignPath(cid)), db().doc(threadPath(cid, tid)));
      const campaign = campaignSnap.exists ? campaignSnap.data() : null;
      const thread = threadSnap.exists ? threadSnap.data() : null;
      const reporterUid = typeof report.reporterUid === 'string' ? report.reporterUid : '';
      const allowed = campaign && thread && uniq(campaign.memberUids).includes(reporterUid) && uniq(thread.participantUids).includes(reporterUid);
      let message = null;
      const members = {};
      if (allowed) {
        const msgSnap = await db().doc(messagePath(cid, tid, mid)).get();
        message = msgSnap.exists ? msgSnap.data() : null;
        const sender = typeof message?.senderUid === 'string' ? message.senderUid : '';
        if (sender && !sender.includes('/')) {
          const rowSnap = await db().doc(`${campaignPath(cid)}/members/${sender}`).get();
          if (rowSnap.exists) members[sender] = rowSnap.data();
        }
      }
      snapshot = planReportSnapshot({ reporterUid, campaign, thread, message, members, now });
    }
    await db().doc(reportSnapshotPath(event.params.reportId)).set(snapshot);
    console.log('messaging: message report verified', { ok: !snapshot.error });
  },
);

// ── 8. Web push for a new message (0.8.349) ────────────────────────────────────────────

/**
 * Its own trigger, apart from the fan-out above: a push failure (FCM down, a bad token) never retries or rolls back
 * the conversation rows. Recipients: participants still in the campaign, not the sender, not muted (a mention gets
 * through), with at least one users/{uid}/pushTokens doc. Dead tokens are deleted. Never logs the text.
 */
export const onThreadMessagePush = onDocumentCreated(
  'campaigns/{campaignId}/threads/{threadId}/messages/{messageId}',
  async (event) => {
    const message = event.data?.data();
    if (!message) return;
    const { campaignId: cid, threadId: tid, messageId: mid } = event.params;
    let r;
    try {
      r = await deliverMessagePush({ db: db(), send: (msgs) => getMessaging().sendEach(msgs), cid, tid, mid, message });
    } catch (e) {
      console.warn('messaging: push failed', e?.code ?? e?.message);
      return;
    }
    // 0.8.351: one line per message, the skip reason included (never the text), so the logs answer "was a send
    // attempted?" — `gcloud functions logs read onThreadMessagePush`.
    console.log('messaging: push', { skip: r.skip ?? null, sent: r.sent, failed: r.failed, tokensRemoved: r.removed });
  },
);

/** A device registered a push token: it alerts only the account that registered it last (the same token under another is deleted). */
export const onPushTokenCreated = onDocumentCreated(
  'users/{uid}/pushTokens/{tokenId}',
  async (event) => {
    const token = event.data?.get('token');
    const removed = await claimPushToken({ db: db(), uid: event.params.uid, token, updatedAt: event.data?.get('updatedAt') });
    if (removed) console.log('messaging: push token moved to its new account', { removed });
  },
);

// ── 9. Attachments nobody sent (0.8.349) ───────────────────────────────────────────────

/**
 * Once a day: uploads older than a day that no message names are deleted (a failed send that was discarded, a tab
 * closed with files staged). Each object is checked once; a referenced one is stamped and skipped from then on.
 * 0.8.351: the same run deletes push markers (threads/{tid}/pushed/{mid}) older than seven days. Each half runs
 * even when the other fails.
 */
export const sweepMessageAttachments = onSchedule(
  { schedule: 'every day 04:30', timeZone: 'America/New_York', timeoutSeconds: 540, memory: '512MiB' },
  async () => {
    const now = new Date();
    try {
      const r = await runAttachmentSweep({ db: db(), bucket: bucket(), now });
      console.log('messaging: attachment sweep', r);
    } catch (e) {
      console.error('messaging: attachment sweep failed', e?.code ?? e?.message);
    }
    try {
      const m = await runPushMarkerSweep({ db: db(), now });
      console.log('messaging: push marker sweep', m);
    } catch (e) {
      console.error('messaging: push marker sweep failed', e?.code ?? e?.message);
    }
  },
);
