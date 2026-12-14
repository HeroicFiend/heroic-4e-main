/**
 * Campaign messaging: the pure logic behind functions/messaging.js (plans/messaging/MESSAGING-PLAN.md).
 *
 * NO firebase imports here. Every planner takes the documents a trigger read and returns the writes it should
 * make ("given the docs, return the writes"); the trigger wrappers in messaging.js read, call, and apply. The
 * unit tests (tests/unit/messaging-functions.test.ts) drive these with plain objects, and
 * scripts/migrate-legacy-private-chat.mjs imports the migration planner from here too.
 *
 * functions/ has no build step and can't import packages/shared (TypeScript), so the few shared helpers it
 * needs are copied below. They must stay behaviour-identical to packages/shared/src/messaging.ts: the unit
 * test runs both on the same inputs and asserts equal output.
 *
 * Write values may carry four sentinels the wrapper turns into FieldValue transforms:
 *   { __increment: n }   { __arrayRemove: [..] }   { __arrayUnion: [..] }   { __delete: true }
 */

// ── Constants (mirrors of packages/shared/src/messaging.ts) ────────────────────────────

export const PREVIEW_MAX = 140;
export const MESSAGE_MAX_CHARS = 4000;
export const GROUP_TITLE_MAX = 80;
export const SENDER_NAME_MAX = 80;
export const DM_TEAM_THREAD_ID = 'dmteam';
export const MESSAGES_STORAGE_ROOT = 'campaign-messages';
export const SYSTEM_SENDER_UID = 'system';

/** Inbox title of the DM team conversation (its thread title is null). */
export const DM_TEAM_TITLE = 'DM team';
/** participantNames entry for a uid that has no member row any more. */
export const FORMER_MEMBER_NAME = 'Former member';
/** How many distinct sender names a grouped bell doc remembers. */
export const BELL_SENDERS_MAX = 10;
/** The "left the campaign" name when nothing better is known (no member row, no inbox row, no profile). */
export const UNKNOWN_MEMBER_NAME = 'A member';
/** reports/{id}/private/snapshot `error` values (onMessageReportCreated). */
export const REPORT_NOT_IN_CONVERSATION = 'The reporter is not in this conversation.';
export const REPORT_BAD_TARGET = 'The report does not name a message.';
export const REPORT_MESSAGE_MISSING = 'The message was not found.';

// ── Write sentinels ────────────────────────────────────────────────────────────────────

export const increment = (n) => ({ __increment: n });
export const arrayRemove = (...values) => ({ __arrayRemove: values });
export const arrayUnion = (...values) => ({ __arrayUnion: values });
export const deleteField = () => ({ __delete: true });

// ── Copies of the shared helpers (keep identical; the parity test pins them) ──────────

/** The one direct conversation per pair: uids sorted, so both sides compute the same id. */
export function directThreadId(a, b) {
  const [x, y] = a < b ? [a, b] : [b, a];
  return `direct__${x}__${y}`;
}

/** The two uids of a direct thread id, or null for any other id. */
export function directThreadUids(threadId) {
  const parts = threadId.split('__');
  return parts.length === 3 && parts[0] === 'direct' && parts[1] && parts[2] ? [parts[1], parts[2]] : null;
}

export function inboxRowId(campaignId, threadId) {
  return `${campaignId}__${threadId}`;
}

export function messageBellId(campaignId, threadId) {
  return `msg__${campaignId}__${threadId}`;
}

export function attachmentPrefix(campaignId, threadId) {
  return `${MESSAGES_STORAGE_ROOT}/${campaignId}/${threadId}/`;
}

/** Deep link to a conversation (the dashboard's Messages tab). */
export function conversationLink(campaignId, threadId) {
  return `/campaign/${campaignId}?tab=messages&thread=${encodeURIComponent(threadId)}`;
}

export function isDmTeamRole(role) {
  return role === 'dm' || role === 'co-dm';
}

/** The owner is always 'dm'; a uid without a member row reads as 'player' (the rules make the same choices). */
export function messagingRole(uid, dmUid, rowRole) {
  if (uid === dmUid) return 'dm';
  return rowRole ?? 'player';
}

/** true = a player-only conversation. direct: neither participant runs the table; group: the creator doesn't. */
export function needsPlayerMessaging(kind, opts) {
  if (kind === 'dmteam') return false;
  if (kind === 'group') return !isDmTeamRole(opts.creatorRole);
  return !opts.participantRoles.some(isDmTeamRole);
}

/** Collapse whitespace and cut to `max` characters with an ellipsis. */
export function clip(text, max = PREVIEW_MAX) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** The one-line preview of a message (thread list, inbox, bell). */
export function previewOf(message) {
  if (message.deleted) return 'Message deleted';
  if (message.kind === 'roll' && message.roll) {
    const r = message.roll;
    return clip(`🎲 ${r.label ? `${r.label}: ` : ''}${r.expression} = ${r.total}`);
  }
  const text = clip(message.text ?? '');
  if (message.kind === 'share' && message.share) {
    const what = message.share.type === 'material' ? 'a handout' : message.share.type === 'character' ? 'a character' : 'an entry';
    return clip(`${text ? `${text} · ` : ''}Shared ${what}: ${message.share.title}`);
  }
  if (text) return text;
  const atts = message.attachments ?? [];
  if (atts.length === 1) return atts[0].contentType === 'application/pdf' ? `📄 ${clip(atts[0].name, 120)}` : '📷 Photo';
  if (atts.length > 1) return `📎 ${atts.length} attachments`;
  return '';
}

/** A VTT whisper from the shared log: `[Whisper to NAME] text`. */
export function parseLegacyWhisper(entry) {
  const message = typeof entry.message === 'string' ? entry.message : '';
  if (!message.startsWith('[Whisper to ')) return null;
  const target = typeof entry.targetName === 'string' ? entry.targetName : '';
  if (target) {
    const prefix = `[Whisper to ${target}]`;
    if (message.startsWith(prefix)) return { recipientName: target, text: message.slice(prefix.length).replace(/^ /, '') };
  }
  const m = /^\[Whisper to ([^\]]+)\] ?([\s\S]*)$/.exec(message);
  return m ? { recipientName: m[1], text: m[2] } : null;
}

/**
 * A legacy DM /note line: type 'note' written as actorName 'DM', with no `tone` key. The old /note writer never
 * wrote `tone`; logDoorEvent always does (null when there is none), so a door or monster line from a user whose
 * name is literally "DM" is not a note. firestore.rules' log guard makes the same three checks.
 * (Deliberately stricter than the shared copy, which the client doesn't use; the parity test pins the
 * tone-less cases.)
 */
export function isLegacyDmNote(entry) {
  return entry.type === 'note' && entry.actorName === 'DM' && !Object.prototype.hasOwnProperty.call(entry, 'tone');
}

/**
 * Resolve a /w name. Exact usernames and exact character full names count the same: one member = them,
 * several = ambiguous. Only when neither matches does a character's first name count (one = them, several =
 * ambiguous). Never silently prefers a username over an equally exact character name.
 */
export function resolveWhisperTarget(name, members) {
  const want = String(name ?? '').trim().toLowerCase();
  if (!want) return null;
  const pick = (uids) => {
    const unique = [...new Set(uids)];
    if (unique.length === 1) return { uid: unique[0] };
    if (unique.length > 1) return { ambiguous: unique };
    return null;
  };
  const exact = pick(members
    .filter(m => m.username.trim().toLowerCase() === want || m.characterNames.some(c => c.trim().toLowerCase() === want))
    .map(m => m.uid));
  if (exact) return exact;
  return pick(members.filter(m => m.characterNames.some(c => c.trim().split(/\s+/)[0]?.toLowerCase() === want)).map(m => m.uid));
}

// ── Paths ──────────────────────────────────────────────────────────────────────────────

export const campaignPath = (cid) => `campaigns/${cid}`;
export const threadPath = (cid, tid) => `campaigns/${cid}/threads/${tid}`;
export const messagePath = (cid, tid, mid) => `${threadPath(cid, tid)}/messages/${mid}`;
export const typingPath = (cid, tid, uid) => `${threadPath(cid, tid)}/typing/${uid}`;
export const readPath = (cid, tid, uid) => `${threadPath(cid, tid)}/reads/${uid}`;
export const inboxPath = (uid, cid, tid) => `users/${uid}/inbox/${inboxRowId(cid, tid)}`;
export const bellPath = (uid, cid, tid) => `users/${uid}/notifications/${messageBellId(cid, tid)}`;
/** The fan-out marker: written in the same transaction as a message's fan-out, so a redelivery skips. */
export const fanoutPath = (cid, tid, mid) => `${threadPath(cid, tid)}/fanout/${mid}`;
export const reportSnapshotPath = (reportId) => `reports/${reportId}/private/snapshot`;

/** A Firestore document id that is safe to put into a path (no slash, not . or .., not __reserved__). */
export function isSafeDocId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 1500 && !id.includes('/')
    && id !== '.' && id !== '..' && !/^__.*__$/.test(id);
}

// ── Small helpers ──────────────────────────────────────────────────────────────────────

export const uniq = (list) => [...new Set((Array.isArray(list) ? list : []).filter(v => typeof v === 'string' && v))];

/** Milliseconds of a Firestore Timestamp, a Date, an ISO string, {seconds,nanoseconds} or a number; else null. */
export function toMillis(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? null : t; }
  if (typeof v.toMillis === 'function') return v.toMillis();
  const s = v.seconds ?? v._seconds;
  const n = v.nanoseconds ?? v._nanoseconds ?? 0;
  return typeof s === 'number' ? s * 1000 + Math.floor(n / 1e6) : null;
}

/** "Kael" · "Kael and Mira" · "Kael, Mira and Tor". */
export function joinNames(names) {
  const list = names.filter(Boolean);
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** A Firestore-safe fragment of a trigger's event id (deterministic system-line ids). */
export function safeIdPart(s) {
  return String(s ?? '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'noevent';
}

/** Deterministic id of a function-written system line: a retried trigger rewrites the same doc. */
export function systemLineId(eventId, what) {
  return `sys-${safeIdPart(eventId)}-${what}`;
}

/** FNV-1a (32-bit, hex): stable short ids for the migration's legacy whisper groups. */
export function shortHash(s) {
  let h = 0x811c9dc5;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function isCurrentMember(uid, campaign) {
  return Array.isArray(campaign?.memberUids) && campaign.memberUids.includes(uid);
}

export function roleIn(uid, campaign, members) {
  return messagingRole(uid, campaign?.dmUid, members?.[uid]?.role ?? null);
}

/** The display name the functions use for a member: the owner's dmUsername, else the member row's username. */
export function memberName(uid, campaign, members) {
  if (uid === SYSTEM_SENDER_UID) return '';
  const row = members?.[uid];
  if (campaign && uid === campaign.dmUid) return campaign.dmUsername || row?.username || 'DM';
  return row?.username || FORMER_MEMBER_NAME;
}

export function participantNamesFor(uids, campaign, members) {
  return uids.map(uid => memberName(uid, campaign, members));
}

/** The name on a uid's member row (the owner: dmUsername first), or '' when there is none. */
export function rowName(uid, campaign, members) {
  const row = members?.[uid];
  const n = campaign && uid === campaign.dmUid ? (campaign.dmUsername || row?.username) : row?.username;
  return typeof n === 'string' ? n.trim() : '';
}

/**
 * The sender name the functions show (bell titles, inbox lastSenderName, the thread's last message, reply
 * quotes): the member-row name. The name a client stored on the message is a claim anyone can forge; it's used
 * only when there is no row name (a non-member, a row-less uid).
 */
export function trustedSenderName(uid, storedName, campaign, members) {
  if (uid === SYSTEM_SENDER_UID) return '';
  return clip(rowName(uid, campaign, members) || String(storedName ?? ''), SENDER_NAME_MAX);
}

/** A plain { key: string } map from a Firestore map field (anything else reads as empty). */
function stringMap(v) {
  const out = {};
  if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
    for (const [k, s] of Object.entries(v)) if (typeof s === 'string') out[k] = s;
  }
  return out;
}

/** The inbox row's title: a group's title; "DM team"; null for a direct conversation. */
export function inboxTitle(thread) {
  if (thread.kind === 'dmteam') return DM_TEAM_TITLE;
  if (thread.kind === 'group') return thread.title ?? null;
  return null;
}

/** System lines and migrated legacy messages never raise unread, mentions or bells, and never un-hide. */
export function isQuietMessage(message) {
  return message?.kind === 'system' || message?.senderUid === SYSTEM_SENDER_UID || message?.legacy === true;
}

/**
 * When a system line happened: the event's time, but never before the thread's current last message (the
 * emulator truncates event times to whole seconds; a line must still sort after what it follows).
 */
export function lineTime(eventTime, thread) {
  const at = toMillis(eventTime) ?? Date.now();
  const last = toMillis(thread?.lastMessageAt);
  return last != null && last >= at ? last + 1 : at;
}

/** A function-written system line ("Kael joined the conversation"). */
export function systemLine(text, createdAt) {
  return {
    senderUid: SYSTEM_SENDER_UID, senderName: '', createdAt, kind: 'system', text: String(text).slice(0, MESSAGE_MAX_CHARS),
    attachments: [], share: null, roll: null, replyTo: null, mentions: [], reactions: {}, editedAt: null, deleted: false,
  };
}

/** The descriptive fields every inbox row of a conversation shares. */
function rowBase(cid, tid, thread, campaign, members) {
  const participantUids = uniq(thread.participantUids);
  return {
    campaignId: cid,
    campaignName: String(campaign?.name ?? ''),
    threadId: tid,
    kind: thread.kind,
    title: inboxTitle(thread),
    participantUids,
    participantNames: participantNamesFor(participantUids, campaign, members),
    // C2 on the row too: the /messages list and the header dropdown read rows, not threads, and a direct whose
    // other member left is titled from this ("Mira (left)") instead of "A former member".
    departedNames: stringMap(thread.departedNames),
  };
}

/** A brand-new inbox row (unread 0 unless told otherwise; never muted, never hidden). */
function newRow(base, thread, extra = {}) {
  return {
    ...base,
    lastMessageAt: thread.lastMessageAt ?? null,
    preview: thread.lastMessage?.preview ?? '',
    lastSenderName: thread.lastMessage?.senderName ?? '',
    unread: 0,
    mentioned: false,
    muted: false,
    hidden: false,
    ...extra,
  };
}

// ── Bell titles ────────────────────────────────────────────────────────────────────────

const BELL_CAMPAIGN_MAX = 40;
const BELL_NAME_MAX = 40;
const BELL_WHERE_MAX = 40;

/**
 * "New message from Kael in Curse of Strahd" · "3 new messages from Kael in Curse of Strahd" ·
 * "3 new messages in Party (Curse of Strahd)" (several senders) · "Kael mentioned you in Curse of Strahd"
 * (muted but mentioned). Stays under ~120 characters.
 */
export function bellTitle({ count, senderNames, thread, campaignName, mention = false }) {
  const campaign = clip(campaignName || 'your campaign', BELL_CAMPAIGN_MAX);
  const names = uniq(senderNames);
  const last = clip(names[names.length - 1] || 'Someone', BELL_NAME_MAX);
  if (mention) return `${last} mentioned you in ${campaign}`;
  if (names.length <= 1) {
    return count <= 1 ? `New message from ${last} in ${campaign}` : `${count} new messages from ${last} in ${campaign}`;
  }
  const where = thread?.kind === 'group' && thread.title
    ? clip(thread.title, BELL_WHERE_MAX)
    : thread?.kind === 'dmteam' ? 'the DM team' : 'your conversation';
  return `${count} new messages in ${where} (${campaign})`;
}

// ── 1. onThreadMessageCreated ──────────────────────────────────────────────────────────

/** The id a reply points at, when it is safe to read (else null: the quote is normalized to blank). */
export function replyTargetId(replyTo, mid) {
  const id = replyTo && typeof replyTo === 'object' ? replyTo.id : null;
  return isSafeDocId(id) && id !== mid ? id : null;
}

/**
 * The quote a reply shows, rebuilt from the real original in the same conversation: its member-row sender name
 * and its preview. A missing (or unreadable) original quotes nothing: { id, senderName: '', preview: '' }.
 */
export function normalizeReplyTo(replyTo, original, campaign, members) {
  const id = String(replyTo?.id ?? '').slice(0, 100);
  if (!original) return { id, senderName: '', preview: '' };
  return {
    id,
    senderName: trustedSenderName(original.senderUid, original.senderName, campaign, members),
    preview: previewOf(original),
  };
}

/**
 * A message landed. Returns the thread update (last message, count), one inbox write per participant who is
 * still a campaign member (exists → update, else a full create), the grouped bell docs, the sender's typing
 * doc to clear, the fan-out marker, and the normalized reply quote when the stored one differs.
 * `inboxRows` / `bellDocs` map uid → the current doc data or null (read in the same transaction).
 * `fanoutDone`: the marker already exists (an at-least-once redelivery) → skip everything.
 * `replyOriginal`: the replied-to message's data (null = missing; undefined = not a reply / not read).
 */
export function planMessageCreated({ cid, tid, mid, thread, message, campaign, members = {}, inboxRows = {}, bellDocs = {}, fanoutDone = false, replyOriginal, now }) {
  const out = { skip: null, threadUpdate: null, inboxWrites: [], bellWrites: [], typingDelete: null, fanoutWrite: null, replyToUpdate: null };
  if (!message) return { ...out, skip: 'no-message' };
  if (fanoutDone) return { ...out, skip: 'already-delivered' };
  if (!thread) return { ...out, skip: 'thread-missing' };
  if (!campaign) return { ...out, skip: 'campaign-missing' };
  out.fanoutWrite = { path: fanoutPath(cid, tid, mid), data: { at: now ?? null } };

  const quiet = isQuietMessage(message);
  const system = message.kind === 'system' || message.senderUid === SYSTEM_SENDER_UID;
  const senderUid = message.senderUid;
  // the member-row name, never the claim on the message (anyone can type "The DM" there)
  const senderName = system ? '' : trustedSenderName(senderUid, message.senderName, campaign, members);

  if (message.replyTo && typeof message.replyTo === 'object') {
    const fixed = normalizeReplyTo(message.replyTo, replyTargetId(message.replyTo, mid) ? (replyOriginal ?? null) : null, campaign, members);
    const r = message.replyTo;
    if (r.id !== fixed.id || r.senderName !== fixed.senderName || r.preview !== fixed.preview) out.replyToUpdate = fixed;
  }
  const preview = previewOf(message);
  const at = message.createdAt ?? now;
  const atMs = toMillis(at);
  const lastMs = toMillis(thread.lastMessageAt);
  // The later of the thread's and this message's time wins (a legacy message keeps its old timestamp; an
  // out-of-order delivery never rolls the preview back).
  const isLatest = lastMs == null || atMs == null || atMs >= lastMs;
  const lastMessage = { id: mid, senderUid, senderName, preview, kind: message.kind };

  out.threadUpdate = { messageCount: increment(1) };
  if (isLatest) Object.assign(out.threadUpdate, { lastMessage, lastMessageAt: at });

  const mentions = new Set(quiet ? [] : uniq(message.mentions));
  const base = rowBase(cid, tid, thread, campaign, members);
  const latestFields = isLatest ? { lastMessageAt: at, preview, lastSenderName: senderName } : {};
  const recipients = base.participantUids.filter(uid => isCurrentMember(uid, campaign));

  for (const uid of recipients) {
    const existing = inboxRows[uid] ?? null;
    const isSender = uid === senderUid;
    const raise = !quiet && !isSender;
    const mentioned = raise && mentions.has(uid);
    const path = inboxPath(uid, cid, tid);
    if (existing) {
      const data = { ...base, ...latestFields };
      if (raise) data.unread = increment(1);
      if (mentioned) data.mentioned = true;
      if (!quiet) data.hidden = false;       // a real new message brings a hidden conversation back
      out.inboxWrites.push({ uid, path, exists: true, data });   // `muted` is never written on an existing row
    } else {
      const threadNow = isLatest ? { ...thread, lastMessageAt: at, lastMessage } : thread;
      out.inboxWrites.push({ uid, path, exists: false, data: newRow(base, threadNow, { unread: raise ? 1 : 0, mentioned }) });
    }
  }

  if (!quiet) {
    const link = conversationLink(cid, tid);
    for (const uid of recipients) {
      if (uid === senderUid) continue;
      const muted = inboxRows[uid]?.muted === true;
      const mentioned = mentions.has(uid);
      if (muted && !mentioned) continue;
      const prev = bellDocs[uid] ?? null;
      const stillUnread = prev != null && prev.read === false;
      const count = stillUnread ? Math.max(1, Number(prev.count) || 1) + 1 : 1;
      const senderNames = stillUnread
        ? uniq([...(Array.isArray(prev.senderNames) ? prev.senderNames : []).filter(n => n !== senderName), senderName]).slice(-BELL_SENDERS_MAX)
        : uniq([senderName]);
      const title = bellTitle({ count, senderNames, thread, campaignName: campaign.name, mention: muted && mentioned });
      out.bellWrites.push({
        uid,
        path: bellPath(uid, cid, tid),
        data: {
          type: 'message', title, body: preview, link, read: false, createdAt: now,
          campaignId: cid, threadId: tid, count, senderNames,
        },
      });
    }
  }

  if (!system && !quiet && senderUid) out.typingDelete = typingPath(cid, tid, senderUid);
  return out;
}

// ── 2. onThreadMessageUpdated ──────────────────────────────────────────────────────────

/**
 * The storage objects a soft delete may remove: ONLY paths under this conversation's own prefix, with no
 * empty, `.` or `..` segment and no backslash (a forged path must never delete someone else's file).
 */
export function safeAttachmentPaths(cid, tid, attachments) {
  const prefix = attachmentPrefix(cid, tid);
  const out = [];
  for (const a of Array.isArray(attachments) ? attachments : []) {
    const p = a && typeof a.path === 'string' ? a.path : null;
    if (!p || !p.startsWith(prefix) || p.length <= prefix.length) continue;
    if (p.includes('\\') || p.split('/').some(seg => seg === '' || seg === '.' || seg === '..')) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/**
 * May a soft delete remove this Storage object? Only when the object's own metadata says the message's sender
 * uploaded it (customMetadata.uploaderUid, which storage.rules pins to the uploader at create). A participant who
 * copies another participant's path into their own message and deletes it removes nothing.
 * `objectMetadata` is what the admin SDK's file.getMetadata() returns (custom metadata under `.metadata`).
 */
export function mayDeleteAttachment(objectMetadata, senderUid) {
  const uploader = objectMetadata?.metadata?.uploaderUid;
  return typeof senderUid === 'string' && senderUid !== '' && uploader === senderUid;
}

/**
 * Cheap pre-check (no reads): does this update need anything at all? Reactions alone don't, and neither does
 * the functions' own reply-quote write (a replyTo-only change leaves the preview and the deleted flag alone).
 */
export function messageUpdateMatters(before, after) {
  if (!before || !after) return false;
  if (after.deleted === true && before.deleted !== true) return true;
  return previewOf(before) !== previewOf(after);
}

/**
 * An edit, soft delete or reaction. On a soft delete: the before-attachments to delete (own prefix only; the
 * wrapper also checks each object's uploader against `storageOwnerUid`). When the message is the thread's last:
 * refresh the preview on the thread, the existing inbox row of every participant who is still a campaign member
 * (no unread change) and those recipients' bell docs that were showing it. Nobody outside the campaign gets the
 * edited text, even if a stale row of theirs survived.
 */
export function planMessageUpdated({ cid, tid, mid, before, after, thread, campaign, inboxRows = {}, bellDocs = {} }) {
  const out = { threadUpdate: null, inboxWrites: [], bellWrites: [], storageDeletes: [], storageOwnerUid: null };
  if (!before || !after) return out;
  if (after.deleted === true && before.deleted !== true) {
    out.storageDeletes = safeAttachmentPaths(cid, tid, before.attachments);
    out.storageOwnerUid = typeof before.senderUid === 'string' ? before.senderUid : null;
  }
  const pBefore = previewOf(before);
  const pAfter = previewOf(after);
  if (!thread || thread.lastMessage?.id !== mid || thread.lastMessage.preview === pAfter) return out;
  out.threadUpdate = { lastMessage: { ...thread.lastMessage, preview: pAfter } };
  for (const uid of uniq(thread.participantUids).filter(u => isCurrentMember(u, campaign))) {
    if (inboxRows[uid]) out.inboxWrites.push({ uid, path: inboxPath(uid, cid, tid), exists: true, data: { preview: pAfter } });
    const bell = bellDocs[uid];
    if (uid !== after.senderUid && bell && bell.body === pBefore) {
      out.bellWrites.push({ uid, path: bellPath(uid, cid, tid), data: { body: pAfter } });
    }
  }
  return out;
}

/**
 * An edit or soft delete of a message that replies quote: every reply in the same conversation whose
 * replyTo.id is this message gets the new preview ('Message deleted' after a delete), so the old text doesn't
 * live on in the quotes. `replies` = [{ id, data }] (from `where('replyTo.id', '==', mid)`). Deleted replies are
 * refreshed too: a soft delete may keep its replyTo.
 */
export function planReplyRefresh({ cid, tid, mid, after, replies = [] }) {
  if (!after) return [];
  const preview = previewOf(after);
  const out = [];
  for (const r of replies) {
    const q = r?.data?.replyTo;
    if (!q || typeof q !== 'object' || q.id !== mid || r.id === mid) continue;
    if (q.preview === preview) continue;
    out.push({ path: messagePath(cid, tid, r.id), data: { replyTo: { id: q.id, senderName: String(q.senderName ?? ''), preview } } });
  }
  return out;
}

// ── 3. onThreadWritten ─────────────────────────────────────────────────────────────────

const sameSet = (a, b) => {
  const x = uniq(a); const y = uniq(b);
  return x.length === y.length && x.every(v => y.includes(v));
};

/** Only a participant or title change is ours to act on (the functions' own lastMessage writes re-trigger). */
export function threadChangeMatters(before, after) {
  if (!before || !after) return true;
  return !sameSet(before.participantUids, after.participantUids) || (before.title ?? null) !== (after.title ?? null);
}

/**
 * Who made this change (C1): the thread's `changedBy`, which the rules pin to the writer whenever a client
 * write leaves it set, and which this trigger clears after every change it acts on. Only a uid that was in the
 * conversation before the change counts (a manager edits from inside; a leaver leaves from inside).
 */
export function changeActor(before, after) {
  const a = after?.changedBy;
  return typeof a === 'string' && a !== '' && uniq(before?.participantUids).includes(a) ? a : null;
}

/**
 * A conversation was created, changed or deleted.
 *  created → inbox rows (unread 0) for every participant of a group/dmteam; for a direct only its creator.
 *  updated → system lines, rows for the added, the removed's row, bell doc, receipt and typing doc deleted, and
 *            the remaining rows' names/title refreshed. The lines name the actor (C1 `changedBy`):
 *              "Dana added Kael" (else "Kael joined the conversation"), "Dana removed Tor" / "Tor left the
 *              conversation", "Mira renamed the conversation to “X”" (else 'Renamed to "X"').
 *            A removed uid with no member row (left or kicked from the campaign) gets no line here: the member
 *            removal writes "left the campaign".
 *            The thread update (C2): departedNames gains the name of every uid taken out that still has a member
 *            row (a group leave or removal, a demoted co-DM leaving the DM team), loses every uid that is back
 *            in; and `changedBy` is cleared, so it never outlives the change it describes.
 *  deleted → recursive delete of the subcollections, the attachment prefix, every before-participant's row and
 *            bell doc.
 * `inboxRows` maps uid → existing row data or null for the fresh participants. `fresh` is the thread as read
 * now (defaults to `after`): the lines describe THIS event's change, the rows follow the thread as it is, so a
 * late or retried event never re-creates a row for someone a later change already removed.
 */
export function planThreadWritten({ cid, tid, before, after, fresh = after, campaign, members = {}, inboxRows = {}, eventId, eventTime }) {
  const out = {
    skip: null, lines: [], inboxWrites: [], deletes: [], recursiveDelete: false, storagePrefix: null, threadUpdate: null,
  };
  if (!before && !after) return { ...out, skip: 'nothing' };

  if (before && !after) {
    out.recursiveDelete = true;
    out.storagePrefix = attachmentPrefix(cid, tid);
    for (const uid of uniq(before.participantUids)) out.deletes.push(inboxPath(uid, cid, tid), bellPath(uid, cid, tid));
    return out;
  }
  if (!campaign) return { ...out, skip: 'campaign-missing' };
  if (campaign.kind === 'proving') return { ...out, skip: 'proving' };
  if (!fresh) return { ...out, skip: 'thread-missing' };

  const base = rowBase(cid, tid, fresh, campaign, members);
  const current = base.participantUids.filter(uid => isCurrentMember(uid, campaign));

  if (!before) {
    const targets = fresh.kind === 'direct' ? uniq([fresh.createdBy]) : base.participantUids;
    for (const uid of targets) {
      if (!current.includes(uid)) continue;
      const path = inboxPath(uid, cid, tid);
      if (inboxRows[uid]) out.inboxWrites.push({ uid, path, exists: true, data: { ...base } });
      else out.inboxWrites.push({ uid, path, exists: false, data: newRow(base, fresh) });
    }
    return out;
  }

  if (!threadChangeMatters(before, after)) return { ...out, skip: 'no-change' };
  const b = uniq(before.participantUids);
  const a = uniq(after.participantUids);
  const added = a.filter(uid => !b.includes(uid));
  const removed = b.filter(uid => !a.includes(uid));
  const renamed = (before.title ?? null) !== (after.title ?? null) && typeof after.title === 'string' && after.title !== '';

  const t0 = lineTime(eventTime, fresh);
  let offset = 0;
  const line = (what, text) => {
    out.lines.push({ id: systemLineId(eventId, what), path: messagePath(cid, tid, systemLineId(eventId, what)), data: systemLine(text, new Date(t0 + offset++)) });
  };
  const nameOf = (uid) => memberName(uid, campaign, members);
  const actor = changeActor(before, after);
  const leftWithRow = removed.filter(uid => members[uid] != null);
  const selfLeft = actor ? leftWithRow.filter(uid => uid === actor) : leftWithRow;
  const removedByActor = actor ? leftWithRow.filter(uid => uid !== actor) : [];
  if (selfLeft.length) line('left', `${joinNames(selfLeft.map(nameOf))} left the conversation`);
  if (removedByActor.length) line('removed', `${nameOf(actor)} removed ${joinNames(removedByActor.map(nameOf))}`);
  const joined = actor ? added.filter(uid => uid === actor) : added;
  const addedByActor = actor ? added.filter(uid => uid !== actor) : [];
  if (joined.length) line('joined', `${joinNames(joined.map(nameOf))} joined the conversation`);
  if (addedByActor.length) line('added', `${nameOf(actor)} added ${joinNames(addedByActor.map(nameOf))}`);
  if (renamed) line('renamed', actor ? `${nameOf(actor)} renamed the conversation to “${after.title}”` : `Renamed to "${after.title}"`);

  for (const uid of removed) {
    if (base.participantUids.includes(uid)) continue;   // already back in by a later change
    out.deletes.push(inboxPath(uid, cid, tid), bellPath(uid, cid, tid), readPath(cid, tid, uid), typingPath(cid, tid, uid));
  }

  // C2: name the people taken out (while their member row still says who they were); forget the ones back in
  const departed = stringMap(fresh.departedNames);
  let departedChanged = false;
  for (const uid of removed) {
    if (base.participantUids.includes(uid)) continue;
    const n = rowName(uid, campaign, members);
    if (n && departed[uid] !== n) { departed[uid] = n; departedChanged = true; }
  }
  for (const uid of base.participantUids) {
    if (Object.prototype.hasOwnProperty.call(departed, uid)) { delete departed[uid]; departedChanged = true; }
  }
  const threadUpdate = {};
  if (departedChanged) threadUpdate.departedNames = departed;
  if (fresh.changedBy != null) threadUpdate.changedBy = deleteField();
  if (Object.keys(threadUpdate).length) out.threadUpdate = threadUpdate;
  // The rows carry the map as it will be after this change: the thread update above changes only departedNames
  // and changedBy, which threadChangeMatters ignores, so no later event would refresh the rows with it.
  base.departedNames = departed;
  for (const uid of current) {
    const path = inboxPath(uid, cid, tid);
    if (inboxRows[uid]) out.inboxWrites.push({ uid, path, exists: true, data: { ...base } });
    else if (added.includes(uid) || fresh.kind !== 'direct') out.inboxWrites.push({ uid, path, exists: false, data: newRow(base, fresh) });
  }
  return out;
}

// ── 4. onCampaignMemberDeleted ─────────────────────────────────────────────────────────

/**
 * The name a departing member is remembered by (the "left the campaign" line and C2 departedNames): their
 * member row (the owner: dmUsername), else the name their own inbox rows carried for them (computed from the
 * member row while they had one), else their profile's username, else "A member".
 * `inboxRows` = [{ id, data }] (their rows for this campaign); `profile` = users/{uid} data or null.
 */
export function departedNameFor({ uid, row, campaign, inboxRows = [], profile = null }) {
  const fromRow = row?.username || (campaign && uid === campaign.dmUid ? campaign.dmUsername : '');
  if (typeof fromRow === 'string' && fromRow.trim()) return clip(fromRow, SENDER_NAME_MAX);
  for (const r of inboxRows) {
    const uids = r?.data?.participantUids;
    const names = r?.data?.participantNames;
    if (!Array.isArray(uids) || !Array.isArray(names)) continue;
    const n = names[uids.indexOf(uid)];
    if (typeof n === 'string' && n.trim() && n !== FORMER_MEMBER_NAME) return clip(n, SENDER_NAME_MAX);
  }
  const p = profile?.username;
  if (typeof p === 'string' && p.trim()) return clip(p, SENDER_NAME_MAX);
  return UNKNOWN_MEMBER_NAME;
}

/** The uids a campaign update took out of memberUids. */
export function memberUidsRemoved(before, after) {
  const now = uniq(after?.memberUids);
  return uniq(before?.memberUids).filter(uid => !now.includes(uid));
}

/**
 * A member left or was kicked (their member row was deleted, or their uid left memberUids: both triggers run
 * this, often for the same departure). Which conversations to take them out of (each removal is then a
 * transaction over the fresh thread: planThreadRemoval), the name to remember them by, and their inbox rows and
 * message bell docs for the campaign to delete (idempotent).
 * `threads` = [{ id, data }] from `participantUids array-contains uid`; `inboxRows` / `bells` = [{ id, data }]
 * from the owner's `campaignId == cid` queries. `name` is null when the caller should look further (a profile).
 */
export function planMemberDeleted({ cid, uid, row, campaign, threads = [], inboxRows = [], bells = [], profile = null }) {
  const out = { skip: null, name: null, threadIds: [], deletes: [] };
  if (campaign?.kind === 'proving') return { ...out, skip: 'proving' };
  const name = departedNameFor({ uid, row, campaign, inboxRows, profile });
  out.name = name === UNKNOWN_MEMBER_NAME && !profile ? null : name;
  if (campaign) {
    for (const t of threads) if (uniq(t.data?.participantUids).includes(uid)) out.threadIds.push(t.id);
  }
  for (const r of inboxRows) {
    if (r.data?.campaignId === cid || r.id.startsWith(`${cid}__`)) out.deletes.push(`users/${uid}/inbox/${r.id}`);
  }
  for (const n of bells) {
    if (n.id.startsWith(`msg__${cid}__`)) out.deletes.push(`users/${uid}/notifications/${n.id}`);
  }
  return out;
}

/**
 * Take one departed member out of one conversation, given the thread as read INSIDE the transaction: the
 * participant list without them, departedNames with their name (C2), and the "Tor left the campaign" line in
 * the same commit. Null when they're already out (the other trigger, or a retry, got there first), so exactly
 * one line is ever written per conversation.
 */
export function planThreadRemoval({ cid, tid, uid, name, thread, eventId, eventTime }) {
  if (!thread || !Array.isArray(thread.participantUids) || !thread.participantUids.includes(uid)) return null;
  const who = name || UNKNOWN_MEMBER_NAME;
  const departedNames = { ...stringMap(thread.departedNames), [uid]: who };
  const id = systemLineId(eventId, `left-campaign-${safeIdPart(uid)}`);
  return {
    threadUpdate: { participantUids: thread.participantUids.filter(u => u !== uid), departedNames },
    line: { id, path: messagePath(cid, tid, id), data: systemLine(`${who} left the campaign`, new Date(lineTime(eventTime, thread))) },
  };
}

// ── 5. onCampaignMemberWritten ─────────────────────────────────────────────────────────

/** The DM team: the owner first, then every member row with role dm/co-dm (sorted), current members only. */
export function dmTeamUids(campaign, members = {}) {
  const inCampaign = (uid) => !Array.isArray(campaign?.memberUids) || campaign.memberUids.includes(uid);
  const team = Object.entries(members)
    .filter(([uid, row]) => uid !== campaign?.dmUid && isDmTeamRole(row?.role) && inCampaign(uid))
    .map(([uid]) => uid)
    .sort();
  return campaign?.dmUid ? [campaign.dmUid, ...team] : team;
}

/** A new DM team conversation (the same shape the migration backfills). */
export function newDmTeamThread(cid, participantUids, now) {
  return {
    campaignId: cid, kind: 'dmteam', participantUids, needsPlayerMessaging: false, title: null,
    createdBy: SYSTEM_SENDER_UID, createdAt: now, lastMessageAt: null, lastMessage: null, messageCount: 0,
  };
}

/** Keep 'dmteam' participants equal to the owner + co-DMs: { create } when missing, { update } when it drifted. */
export function planDmTeamSync({ cid, campaign, members = {}, dmteam, now }) {
  if (!campaign || campaign.kind === 'proving') return { create: null, update: null };
  const want = dmTeamUids(campaign, members);
  if (!dmteam) return { create: newDmTeamThread(cid, want, now), update: null };
  if (!sameSet(dmteam.participantUids, want)) return { create: null, update: { participantUids: want } };
  return { create: null, update: null };
}

/**
 * A member row was created or its role changed. On a create (a rejoin) put the uid back into the direct
 * conversations named for them whose other uid is still a member; then recompute needsPlayerMessaging on the
 * member's conversations (direct: no participant runs the table; group: its creator doesn't).
 * `memberThreads` = [{ id, data }] (participantUids contains uid, or createdBy uid); `directThreads` = every
 * kind 'direct' thread of the campaign (only read on a create).
 */
export function planMemberThreads({ cid, uid, campaign, members = {}, isCreate, memberThreads = [], directThreads = [] }) {
  const updates = new Map();
  const threads = new Map(memberThreads.map(t => [t.id, t.data]));
  if (!campaign || campaign.kind === 'proving') return [];
  if (isCreate && isCurrentMember(uid, campaign)) {
    for (const t of directThreads) {
      const pair = directThreadUids(t.id);
      if (!pair || !pair.includes(uid) || pair[0] === pair[1]) continue;
      const other = pair[0] === uid ? pair[1] : pair[0];
      if (!isCurrentMember(other, campaign)) continue;
      const parts = uniq(t.data?.participantUids);
      if (parts.includes(uid)) continue;
      const next = [...pair].sort();
      updates.set(t.id, { participantUids: next });
      threads.set(t.id, { ...t.data, participantUids: next });
    }
  }
  for (const [tid, t] of threads) {
    if (!t || (t.kind !== 'direct' && t.kind !== 'group')) continue;
    const want = needsPlayerMessaging(t.kind, {
      participantRoles: uniq(t.participantUids).map(p => roleIn(p, campaign, members)),
      creatorRole: roleIn(t.createdBy, campaign, members),
    });
    if (t.needsPlayerMessaging !== want) updates.set(tid, { ...(updates.get(tid) ?? {}), needsPlayerMessaging: want });
  }
  return [...updates].map(([tid, data]) => ({ path: threadPath(cid, tid), data }));
}

// ── 6. onCampaignDeleted ───────────────────────────────────────────────────────────────

/** Whose inbox rows and bell docs to sweep: every former member plus every conversation participant. */
export function campaignCleanupUids(campaign, threads = []) {
  return uniq([
    ...(Array.isArray(campaign?.memberUids) ? campaign.memberUids : []),
    ...threads.flatMap(t => (Array.isArray(t.data?.participantUids) ? t.data.participantUids : [])),
  ]).filter(uid => uid !== SYSTEM_SENDER_UID);
}

// ── 7. onMessageReportCreated ──────────────────────────────────────────────────────────

/**
 * Where a message report points (C3): parentId `<cid>/<tid>`, targetId the message id. Null when any part is
 * missing or unsafe to put into a path.
 */
export function parseReportTarget(report) {
  if (!report || report.targetType !== 'message') return null;
  const parts = typeof report.parentId === 'string' ? report.parentId.split('/') : [];
  if (parts.length !== 2) return null;
  const [cid, tid] = parts;
  const mid = report.targetId;
  return isSafeDocId(cid) && isSafeDocId(tid) && isSafeDocId(mid) ? { cid, tid, mid } : null;
}

/**
 * The server-verified copy of a reported message (reports/{id}/private/snapshot, site owner only). Written only
 * when the reporter is a CURRENT member of the campaign AND in the conversation; otherwise an error doc (a report
 * never copies a conversation its reporter can't read). The sender's name is the member-row name.
 * `members` needs only the sender's row.
 */
export function planReportSnapshot({ reporterUid, campaign, thread, message, members = {}, now }) {
  const verifiedAt = now ?? null;
  if (!campaign || !isCurrentMember(reporterUid, campaign) || !thread || !uniq(thread.participantUids).includes(reporterUid)) {
    return { error: REPORT_NOT_IN_CONVERSATION, verifiedAt };
  }
  if (!message) return { error: REPORT_MESSAGE_MISSING, verifiedAt };
  const r = message.roll;
  return {
    text: String(message.text ?? ''),
    senderUid: String(message.senderUid ?? ''),
    senderName: trustedSenderName(message.senderUid, message.senderName, campaign, members),
    attachmentNames: (Array.isArray(message.attachments) ? message.attachments : [])
      .map(a => (a && typeof a.name === 'string' ? a.name : '')).filter(Boolean),
    sentAt: message.createdAt ?? null,
    deleted: message.deleted === true,
    editedAt: message.editedAt ?? null,
    verifiedAt,
    // context for a message with no text (a roll or a share)
    kind: String(message.kind ?? 'text'),
    shareTitle: message.share && typeof message.share.title === 'string' ? message.share.title : null,
    roll: r && typeof r === 'object' ? clip(`${r.label ? `${r.label}: ` : ''}${r.expression} = ${r.total}`) : null,
  };
}

// ── Storage bucket ─────────────────────────────────────────────────────────────────────

/** The default bucket: FIREBASE_CONFIG.storageBucket (a JSON string), else `${projectId}.firebasestorage.app`. */
export function resolveBucketName(env = {}, readFile = null) {
  let cfg = {};
  const raw = env.FIREBASE_CONFIG;
  if (raw) {
    try {
      cfg = raw.trim().startsWith('{') ? JSON.parse(raw) : (readFile ? JSON.parse(readFile(raw)) : {});
    } catch { cfg = {}; }
  }
  if (cfg.storageBucket) return cfg.storageBucket;
  const projectId = cfg.projectId || env.GCLOUD_PROJECT || env.GCP_PROJECT || env.GOOGLE_CLOUD_PROJECT || '';
  // No project known: undefined lets the Admin SDK pick the app's default bucket.
  return projectId ? `${projectId}.firebasestorage.app` : undefined;
}

// ── Step 9: the legacy private-chat migration ──────────────────────────────────────────

/** The group a whisper goes to when its recipient can't be resolved (or is the sender). */
export function legacyWhisperGroupId(senderUid, recipientName) {
  return `legacy-whispers__${senderUid}__${shortHash(String(recipientName ?? '').trim().toLowerCase())}`;
}

function legacyMessage({ senderUid, senderName, createdAt, kind = 'text', text = '', roll = null }) {
  return {
    senderUid, senderName: clip(senderName, SENDER_NAME_MAX), createdAt, kind,
    text: String(text ?? '').slice(0, MESSAGE_MAX_CHARS),
    attachments: [], share: null, roll, replyTo: null, mentions: [], reactions: {}, editedAt: null, deleted: false,
    legacy: true,
  };
}

/** A private dice doc as a roll payload: modifier = total − the sum of the kept dice. */
export function legacyRollPayload(d) {
  const dice = (Array.isArray(d.results) ? d.results : []).map(Number).filter(Number.isFinite);
  const total = Number.isFinite(Number(d.total)) ? Number(d.total) : dice.reduce((a, b) => a + b, 0);
  const expression = String(d.expression ?? '').slice(0, 200) || '?';
  const label = typeof d.label === 'string' && d.label ? d.label.slice(0, 120) : null;
  return { expression, dice: dice.slice(0, 100), modifier: total - dice.reduce((a, b) => a + b, 0), total, label };
}

/**
 * Plan one campaign's move (plans/messaging/MESSAGING-PLAN.md step 9):
 *  (a) VTT whispers in `log` → the sender's direct conversation with the resolved recipient; unresolvable,
 *      ambiguous or self-targeted → a group "Whispers to <name> (old chat)" whose only participant is the sender;
 *  (b) DM /note lines → 'dmteam';
 *  (c) private dice → a roll message in the roller's direct conversation with the owner, or 'dmteam' when the
 *      roller is on the DM team;
 *  (d) the 'dmteam' conversation when the campaign has none.
 * Inputs: members = uid → row; characterNames = uid → string[]; logEntries / diceDocs = [{ id, data }];
 * existingThreadIds = the campaign's thread ids. Participants are limited to CURRENT members (a departed
 * sender's direct stays with the recipient only, like any direct a member left).
 * Returns { skip, threadCreates: [{ tid, data }], messages: [{ tid, id, data, source: 'log'|'dice', sourceId }],
 * counts }.
 */
export function planLegacyMigration({ cid, campaign, members = {}, characterNames = {}, logEntries = [], diceDocs = [], existingThreadIds = [], now }) {
  const counts = {
    whispersResolved: 0, whispersUnresolved: 0, notes: 0, rollsDmTeam: 0, rollsPlayer: 0,
    dmteamBackfill: 0, threadsCreated: 0, skipped: 0,
  };
  const out = { skip: null, threadCreates: [], messages: [], counts };
  if (!campaign) return { ...out, skip: 'campaign-missing' };
  if (campaign.kind === 'proving') return { ...out, skip: 'proving' };

  const existing = new Set(existingThreadIds);
  const planned = new Set();
  const current = (uid) => isCurrentMember(uid, campaign);
  const role = (uid) => roleIn(uid, campaign, members);
  const ensure = (tid, make) => {
    if (existing.has(tid) || planned.has(tid)) return;
    planned.add(tid);
    out.threadCreates.push({ tid, data: make() });
    if (tid === DM_TEAM_THREAD_ID) counts.dmteamBackfill++;
    else counts.threadsCreated++;
  };
  const ensureDirect = (a, b, createdBy) => {
    const tid = directThreadId(a, b);
    ensure(tid, () => ({
      campaignId: cid, kind: 'direct',
      participantUids: uniq([a, b]).filter(current).sort(),
      needsPlayerMessaging: needsPlayerMessaging('direct', { participantRoles: [role(a), role(b)], creatorRole: role(createdBy) }),
      title: null, createdBy, createdAt: now, lastMessageAt: null, lastMessage: null, messageCount: 0,
    }));
    return tid;
  };
  const ensureDmTeam = () => {
    ensure(DM_TEAM_THREAD_ID, () => newDmTeamThread(cid, dmTeamUids(campaign, members), now));
    return DM_TEAM_THREAD_ID;
  };

  // (d) first, so notes and team rolls have somewhere to go
  ensureDmTeam();

  const candidates = (Array.isArray(campaign.memberUids) ? campaign.memberUids : []).map(uid => ({
    uid,
    username: String(members[uid]?.username || (uid === campaign.dmUid ? campaign.dmUsername : '') || ''),
    characterNames: (characterNames[uid] ?? []).filter(n => typeof n === 'string'),
  }));

  for (const { id, data } of logEntries) {
    const whisper = parseLegacyWhisper(data ?? {});
    if (whisper) {
      const sender = typeof data.actorUid === 'string' ? data.actorUid : '';
      if (!sender) { counts.skipped++; continue; }
      const hit = resolveWhisperTarget(whisper.recipientName, candidates);
      let tid;
      if (hit && 'uid' in hit && hit.uid !== sender) {
        tid = ensureDirect(sender, hit.uid, sender);
        counts.whispersResolved++;
      } else {
        tid = legacyWhisperGroupId(sender, whisper.recipientName);
        ensure(tid, () => ({
          campaignId: cid, kind: 'group', participantUids: [sender].filter(current),
          needsPlayerMessaging: needsPlayerMessaging('group', { participantRoles: [role(sender)], creatorRole: role(sender) }),
          title: clip(`Whispers to ${whisper.recipientName} (old chat)`, GROUP_TITLE_MAX),
          createdBy: sender, createdAt: now, lastMessageAt: null, lastMessage: null, messageCount: 0,
        }));
        counts.whispersUnresolved++;
      }
      out.messages.push({
        tid, id: `legacy-log-${id}`, source: 'log', sourceId: id,
        data: legacyMessage({ senderUid: sender, senderName: data.actorName ?? memberName(sender, campaign, members), createdAt: data.timestamp ?? now, text: whisper.text }),
      });
      continue;
    }
    if (isLegacyDmNote(data ?? {})) {
      const sender = typeof data.actorUid === 'string' && data.actorUid ? data.actorUid : campaign.dmUid;
      out.messages.push({
        tid: ensureDmTeam(), id: `legacy-log-${id}`, source: 'log', sourceId: id,
        data: legacyMessage({ senderUid: sender, senderName: data.actorName ?? 'DM', createdAt: data.timestamp ?? now, text: data.message ?? '' }),
      });
      counts.notes++;
    }
  }

  for (const { id, data } of diceDocs) {
    if (data?.isPrivate !== true) continue;
    const roller = typeof data.rollerUid === 'string' ? data.rollerUid : '';
    if (!roller) { counts.skipped++; continue; }
    const team = isDmTeamRole(role(roller));
    const tid = team ? ensureDmTeam() : ensureDirect(roller, campaign.dmUid, roller);
    if (team) counts.rollsDmTeam++; else counts.rollsPlayer++;
    out.messages.push({
      tid, id: `legacy-dice-${id}`, source: 'dice', sourceId: id,
      data: legacyMessage({
        senderUid: roller, senderName: data.rollerName ?? memberName(roller, campaign, members),
        createdAt: data.timestamp ?? now, kind: 'roll', roll: legacyRollPayload(data),
      }),
    });
  }
  return out;
}
