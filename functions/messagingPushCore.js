/**
 * Campaign messaging, 0.8.349 additions: web push for new messages and the orphaned-attachment sweep.
 * Pure planners only (NO firebase imports), in the style of messagingCore.js: given the documents, return what to
 * send / stamp / delete. functions/messagingJobs.js does the reads and writes; tests/unit/messaging-push.test.ts
 * drives these with plain objects.
 *
 * Push (plans/proving-grounds/lanes/m-msg-1103.md):
 *   - a device opts in from the Messages view; its FCM registration token is stored at
 *     users/{uid}/pushTokens/{token} ({ token, createdAt, updatedAt, userAgent })
 *   - a new message pushes to every participant who is still a campaign member, is not the sender, and has not
 *     muted the conversation (a mention still gets through, as with the bell). System lines and migrated legacy
 *     messages never push.
 *   - the push is a DATA message (webpush.data): public/sw.js shows it, so the FCM service-worker SDK is not needed
 *
 * Sweep: an attachment is uploaded before its message is sent. When the send fails and the draft is discarded (or
 * the tab closes first) the object is never referenced. Objects older than SWEEP_MIN_AGE_MS that carry no
 * `messageId` stamp are checked once against the conversation's messages: referenced → stamped (never checked
 * again), unreferenced → deleted.
 */
import { site } from './site.js';
import {
  DM_TEAM_TITLE, MESSAGES_STORAGE_ROOT,
  uniq, clip, previewOf, conversationLink, isQuietMessage, isCurrentMember, isSafeDocId, attachmentPrefix,
  safeAttachmentPaths, toMillis, trustedSenderName,
} from './messagingCore.js';

// ── Push ───────────────────────────────────────────────────────────────────────────────

export const PUSH_BODY_MAX = 100;
const PUSH_CAMPAIGN_MAX = 40;
const PUSH_WHERE_MAX = 40;
/** How long a push waits for an offline device (FCM TTL), in seconds: a day-old "new message" is noise. */
export const PUSH_TTL_SECONDS = 24 * 60 * 60;
/** sendEach() takes at most 500 messages per call. */
export const PUSH_BATCH_MAX = 500;
/** Send errors that mean the token is dead for good: its doc is deleted. Anything else keeps it. */
export const DEAD_TOKEN_CODES = Object.freeze([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export const pushTokensCollection = (uid) => `users/${uid}/pushTokens`;
export const pushTokenPath = (uid, tokenId) => `${pushTokensCollection(uid)}/${tokenId}`;
/** Written once a message's pushes are claimed, so an at-least-once redelivery of the trigger sends nothing. */
export const pushMarkerPath = (cid, tid, mid) => `campaigns/${cid}/threads/${tid}/pushed/${mid}`;

export function isDeadTokenError(code) {
  return DEAD_TOKEN_CODES.includes(String(code ?? ''));
}

/**
 * Who a message could push to, before tokens and mutes: the conversation's participants who are still campaign
 * members, minus the sender. Quiet messages (system lines, migrated legacy) push to nobody.
 */
export function pushCandidates({ thread, message, campaign }) {
  if (!thread || !campaign || !message || isQuietMessage(message)) return [];
  const sender = message.senderUid;
  return uniq(thread.participantUids).filter(uid => uid !== sender && isCurrentMember(uid, campaign));
}

/** What the notification calls the conversation: the group's title, "DM team", or the sender of a direct. */
export function pushThreadLabel(thread, senderName) {
  if (thread?.kind === 'dmteam') return DM_TEAM_TITLE;
  if (thread?.kind === 'group') return thread.title ? clip(thread.title, PUSH_WHERE_MAX) : 'Group conversation';
  return senderName || 'Direct message';
}

/**
 * Title = campaign + conversation; body = the first PUSH_BODY_MAX characters of the message (the sender's name
 * first in a group or the DM team, where the title doesn't say who wrote); the link opens the conversation; the tag
 * collapses a conversation's alerts into one.
 */
export function pushContent({ cid, tid, thread, message, campaign, members = {} }) {
  const senderName = trustedSenderName(message.senderUid, message.senderName, campaign, members);
  const campaignName = clip(campaign?.name || 'Your campaign', PUSH_CAMPAIGN_MAX);
  const title = `${campaignName} · ${pushThreadLabel(thread, senderName)}`;
  const preview = previewOf(message) || 'New message';
  const lead = thread?.kind === 'direct' || !senderName ? '' : `${senderName}: `;
  return {
    title,
    body: clip(`${lead}${preview}`, PUSH_BODY_MAX),
    link: conversationLink(cid, tid),
    tag: `h4e-msg-${cid}-${tid}`.slice(0, 200),
  };
}

/** The admin SDK message for one token (webpush data only: sw.js renders it). Every data value is a string. */
export function fcmMessageFor(token, content, ids) {
  return {
    token,
    webpush: {
      headers: { Urgency: 'high', TTL: String(PUSH_TTL_SECONDS) },
      data: {
        kind: 'h4e-message',
        title: content.title,
        body: content.body,
        link: content.link,
        tag: content.tag,
        campaignId: ids.cid,
        threadId: ids.tid,
        messageId: ids.mid,
      },
    },
  };
}

/** What an alert says when its recipient hides message text (0.8.351). */
export const PUSH_HIDDEN_BODY = 'New message';
/** The users/{uid} field that hides message text in that account's alerts (the owner writes it; rules allow). */
export const PUSH_HIDE_TEXT_FIELD = 'pushHideText';

/** Whether a users/{uid} document asks for alerts without the message text. */
export function hidesPushText(userDoc) {
  return userDoc?.[PUSH_HIDE_TEXT_FIELD] === true;
}

/**
 * The alert for a recipient who hides message text: only who wrote and "New message" — no campaign or
 * conversation name, no preview. The link and the tag are unchanged (the click still opens the conversation).
 */
export function pushContentHidden({ cid, tid, message, campaign, members = {} }) {
  const senderName = trustedSenderName(message.senderUid, message.senderName, campaign, members);
  return {
    title: senderName ? clip(senderName, PUSH_WHERE_MAX) : site().name,
    body: PUSH_HIDDEN_BODY,
    link: conversationLink(cid, tid),
    tag: `h4e-msg-${cid}-${tid}`.slice(0, 200),
  };
}

/**
 * The pushes for one new message.
 * `tokensByUid`: uid → [{ id, token }] (the pushTokens docs); `inboxRows`: uid → row data or null (`muted`, and
 * 0.8.351's `pushMuted`: no device alerts for that conversation at all, even for a mention — the bell is unchanged);
 * `prefsByUid`: uid → { hideText } (0.8.351: the alert says only the sender and "New message");
 * `members`: uid → member row (the sender's is enough: it names them).
 * Returns { skip, sends: [{ uid, tokenPath, message }] }.
 */
export function planMessagePush({ cid, tid, mid, thread, message, campaign, members = {}, inboxRows = {}, tokensByUid = {}, prefsByUid = {} }) {
  if (!message) return { skip: 'no-message', sends: [] };
  if (isQuietMessage(message)) return { skip: 'quiet', sends: [] };
  if (!thread) return { skip: 'thread-missing', sends: [] };
  if (!campaign) return { skip: 'campaign-missing', sends: [] };
  if (message.deleted === true) return { skip: 'deleted', sends: [] };
  const mentions = new Set(uniq(message.mentions));
  let full = null;
  let hidden = null;
  const contentFor = (uid) => (prefsByUid[uid]?.hideText === true
    ? (hidden ??= pushContentHidden({ cid, tid, message, campaign, members }))
    : (full ??= pushContent({ cid, tid, thread, message, campaign, members })));
  const sends = [];
  const seen = new Set();
  let pushMuted = 0;
  for (const uid of pushCandidates({ thread, message, campaign })) {
    if (inboxRows[uid]?.pushMuted === true) { pushMuted++; continue; }
    if (inboxRows[uid]?.muted === true && !mentions.has(uid)) continue;
    for (const t of Array.isArray(tokensByUid[uid]) ? tokensByUid[uid] : []) {
      const token = typeof t?.token === 'string' ? t.token : '';
      const id = typeof t?.id === 'string' ? t.id : '';
      // one device, one alert: a token somehow listed twice (or under two of the recipients) sends once
      if (!token || !isSafeDocId(id) || seen.has(token)) continue;
      seen.add(token);
      sends.push({ uid, tokenPath: pushTokenPath(uid, id), message: fcmMessageFor(token, contentFor(uid), { cid, tid, mid }) });
    }
  }
  return { skip: sends.length ? null : (pushMuted ? 'push-muted' : 'no-recipients'), sends };
}

// ── Old push markers (0.8.351) ─────────────────────────────────────────────────────────

/** A pushed/{mid} marker only has to outlive the trigger's redelivery window; the daily sweep removes older ones. */
export const PUSH_MARKER_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** campaigns/{cid}/threads/{tid}/pushed/{mid} — the only shape the marker sweep ever deletes. */
export function isPushMarkerPath(path) {
  if (typeof path !== 'string' || path.includes('\\')) return false;
  const parts = path.split('/');
  return parts.length === 6 && parts[0] === 'campaigns' && parts[2] === 'threads' && parts[4] === 'pushed'
    && [parts[1], parts[3], parts[5]].every(isSafeDocId);
}

/** The markers to delete: `docs` = [{ path, at }]; a marker older than `maxAgeMs` (or with no readable time) goes. */
export function planPushMarkerSweep(docs, now, maxAgeMs = PUSH_MARKER_MAX_AGE_MS) {
  const nowMs = toMillis(now) ?? Date.now();
  const out = [];
  for (const d of Array.isArray(docs) ? docs : []) {
    if (!isPushMarkerPath(d?.path)) continue;
    const at = toMillis(d.at);
    if (at != null && nowMs - at < maxAgeMs) continue;
    out.push(d.path);
  }
  return out;
}

/**
 * After sendEach(): the token docs to delete (dead tokens only). `responses` is BatchResponse.responses, in the
 * order of `sends`.
 */
export function deadTokenPaths(sends, responses) {
  const out = [];
  (Array.isArray(responses) ? responses : []).forEach((r, i) => {
    if (r && r.success === false && isDeadTokenError(r.error?.code ?? r.error?.errorInfo?.code) && sends[i]) {
      if (!out.includes(sends[i].tokenPath)) out.push(sends[i].tokenPath);
    }
  });
  return out;
}

// ── Sweep of orphaned attachments ──────────────────────────────────────────────────────

/** Unsent uploads older than this are checked (and deleted when no message names them). */
export const SWEEP_MIN_AGE_MS = 24 * 60 * 60 * 1000;
/** A message is searched from this long before the upload (the Storage and Firestore clocks differ a little). */
export const SWEEP_CLOCK_SKEW_MS = 10 * 60 * 1000;
/** The custom-metadata key the sweep stamps on an object a message references. */
export const SWEEP_STAMP_KEY = 'messageId';

/**
 * campaign-messages/{cid}/{tid}/{uploadId}/{fileName} → its parts; anything else (another shape, a path with an
 * empty / . / .. segment or a backslash) → null, and the sweep never touches it.
 */
export function parseAttachmentObjectPath(name) {
  if (typeof name !== 'string' || name.includes('\\')) return null;
  const parts = name.split('/');
  if (parts.length !== 5 || parts[0] !== MESSAGES_STORAGE_ROOT) return null;
  if (parts.some(p => p === '' || p === '.' || p === '..')) return null;
  const [, cid, tid, uploadId, fileName] = parts;
  if (![cid, tid].every(isSafeDocId)) return null;
  return { cid, tid, uploadId, fileName };
}

/**
 * The objects the sweep has to look at, grouped by conversation: well-formed attachment paths, older than
 * `minAgeMs`, with no stamp yet. `objects`: [{ name, timeCreated, metadata }] where `metadata` is the object's
 * custom metadata. Returns [{ cid, tid, since, objects: [{ path, createdMs }] }], oldest conversation first.
 */
export function sweepCandidates(objects, now, minAgeMs = SWEEP_MIN_AGE_MS) {
  const nowMs = toMillis(now) ?? Date.now();
  const groups = new Map();
  for (const o of Array.isArray(objects) ? objects : []) {
    const parsed = parseAttachmentObjectPath(o?.name);
    if (!parsed) continue;
    const stamp = o?.metadata?.[SWEEP_STAMP_KEY];
    if (typeof stamp === 'string' && stamp) continue;
    const createdMs = toMillis(o?.timeCreated);
    if (createdMs == null || nowMs - createdMs < minAgeMs) continue;
    const key = `${parsed.cid}/${parsed.tid}`;
    let g = groups.get(key);
    if (!g) { g = { cid: parsed.cid, tid: parsed.tid, since: createdMs, objects: [] }; groups.set(key, g); }
    g.since = Math.min(g.since, createdMs);
    g.objects.push({ path: o.name, createdMs });
  }
  return [...groups.values()].sort((a, b) => a.since - b.since);
}

/**
 * One conversation's verdicts. `messages`: [{ id, data }] — every message created since the oldest candidate (less
 * the clock skew). A path named by a message that isn't soft-deleted is stamped with that message's id; any other
 * candidate is deleted. A conversation that no longer exists references nothing.
 */
export function planAttachmentSweep({ cid, tid, candidates, threadExists, messages = [] }) {
  const out = { stamp: [], delete: [] };
  const referenced = new Map();
  if (threadExists) {
    for (const m of Array.isArray(messages) ? messages : []) {
      if (!m?.data || m.data.deleted === true) continue;
      for (const p of safeAttachmentPaths(cid, tid, m.data.attachments)) if (!referenced.has(p)) referenced.set(p, m.id);
    }
  }
  const prefix = attachmentPrefix(cid, tid);
  for (const c of Array.isArray(candidates) ? candidates : []) {
    if (typeof c?.path !== 'string' || !c.path.startsWith(prefix)) continue;
    const mid = referenced.get(c.path);
    if (mid) out.stamp.push({ path: c.path, messageId: String(mid) });
    else out.delete.push(c.path);
  }
  return out;
}
