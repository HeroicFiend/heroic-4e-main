/**
 * Campaign messaging data layer (plans/messaging/MESSAGING-PLAN.md): EVERY Firestore and Storage call for
 * conversations goes through this file, and nothing else touches these paths.
 *
 *   campaigns/{cid}/threads/{tid}                   conversations (direct / group / dmteam)
 *   campaigns/{cid}/threads/{tid}/messages/{mid}    messages (soft delete only)
 *   campaigns/{cid}/threads/{tid}/reads/{uid}       read receipts
 *   campaigns/{cid}/threads/{tid}/typing/{uid}      typing signal
 *   users/{uid}/inbox/{cid}__{tid}                  the conversation list (functions write; we flip flags)
 *   users/{uid}/notifications/msg__{cid}__{tid}     the bell's grouped message notification
 *   campaign-messages/{cid}/{tid}/{uploadId}/{name} attachments — read with getBlob() ONLY, never a download URL
 * (A device's web-push token, users/{uid}/pushTokens/{token}, is firebasePush.ts's.)
 *
 * Every write here has to pass firestore.rules / storage.rules exactly as written (field sets included);
 * scripts/check-messaging-rules.mjs is the emulator matrix for those rules.
 */
import {
  doc, getDoc, getDocFromServer, setDoc, updateDoc, deleteDoc, collection, query, where, orderBy, limit, limitToLast, startAfter,
  startAt, endBefore,
  getDocs, onSnapshot, serverTimestamp, arrayUnion, arrayRemove, runTransaction,
  type Unsubscribe, type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import {
  ref as storageRef, uploadBytesResumable, getBlob, deleteObject, type UploadTask,
} from 'firebase/storage';
import { getDb, getStorageInstance, submitContentReport } from './firebase.js';
import {
  ATTACHMENT_MAX_BYTES, DM_TEAM_THREAD_ID, MESSAGES_PAGE_SIZE, attachmentPrefix, directThreadId, inboxRowId,
  messageBellId,
  type FirestoreMessageThread, type FirestoreThreadMessage, type FirestoreInboxRow, type MessageAttachment,
  type OutgoingMessage, type ReactionKey, type ThreadRead,
} from '@heroic4e/shared';
import {
  attachmentSizeError, attachmentTypeOf, displayNameFor, fitWithin, isAttachmentType, safeObjectName, uploadPlan,
  discardableAttachmentPaths, materialGrantAdditions,
} from './utils/messagingFiles.js';

// ── Paths ────────────────────────────────────────────────────

const threadsCol = (cid: string) => collection(getDb(), 'campaigns', cid, 'threads');
const threadRef = (cid: string, tid: string) => doc(getDb(), 'campaigns', cid, 'threads', tid);
const messagesCol = (cid: string, tid: string) => collection(getDb(), 'campaigns', cid, 'threads', tid, 'messages');
const messageRef = (cid: string, tid: string, mid: string) => doc(getDb(), 'campaigns', cid, 'threads', tid, 'messages', mid);
const readRef = (cid: string, tid: string, uid: string) => doc(getDb(), 'campaigns', cid, 'threads', tid, 'reads', uid);
const typingRef = (cid: string, tid: string, uid: string) => doc(getDb(), 'campaigns', cid, 'threads', tid, 'typing', uid);
const inboxCol = (uid: string) => collection(getDb(), 'users', uid, 'inbox');
const inboxRef = (uid: string, cid: string, tid: string) => doc(getDb(), 'users', uid, 'inbox', inboxRowId(cid, tid));
const bellRef = (uid: string, cid: string, tid: string) => doc(getDb(), 'users', uid, 'notifications', messageBellId(cid, tid));

const isDenied = (e: unknown) => (e as { code?: string })?.code === 'permission-denied';

const toThread = (d: QueryDocumentSnapshot<DocumentData>) => ({ id: d.id, ...d.data() }) as FirestoreMessageThread;
const toMessage = (d: QueryDocumentSnapshot<DocumentData>) => ({ id: d.id, ...d.data() }) as FirestoreThreadMessage;

// ── Threads ──────────────────────────────────────────────────

/**
 * The caller's conversations in one campaign, newest activity first (live). Conversations nobody has written
 * in yet (lastMessageAt null) sort last. The query MUST constrain on participantUids array-contains uid: the
 * rules deny any list that could include someone else's conversation.
 */
export function watchMyThreads(
  cid: string,
  uid: string,
  cb: (threads: FirestoreMessageThread[]) => void,
  onError?: (e: { code?: string; message: string }) => void,
): Unsubscribe {
  return onSnapshot(
    query(threadsCol(cid), where('participantUids', 'array-contains', uid), orderBy('lastMessageAt', 'desc')),
    snap => cb(snap.docs.map(toThread)),
    e => { onError?.(e); cb([]); },
  );
}

/** One conversation, or null when it doesn't exist or the caller isn't in it (the rules answer both the same way
 *  for anyone but the two uids of a direct id). */
export async function getThread(cid: string, tid: string): Promise<FirestoreMessageThread | null> {
  try {
    const snap = await getDoc(threadRef(cid, tid));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as FirestoreMessageThread) : null;
  } catch (e) {
    if (isDenied(e)) return null;
    throw e;
  }
}

export function watchThread(
  cid: string,
  tid: string,
  cb: (thread: FirestoreMessageThread | null) => void,
): Unsubscribe {
  return onSnapshot(
    threadRef(cid, tid),
    snap => cb(snap.exists() ? ({ id: snap.id, ...snap.data() } as FirestoreMessageThread) : null),
    () => cb(null),
  );
}

/**
 * Find or start the one direct conversation between `me` and `other`. `needsPlayerMessaging` must be the value
 * the rules compute (shared needsPlayerMessaging('direct', …)): true when neither of the two runs the table.
 * Returns the thread id. Two members opening it at the same moment: the second create is refused as an update,
 * and the re-read finds the first one's.
 */
export async function openDirectThread(
  cid: string,
  me: string,
  other: string,
  opts: { needsPlayerMessaging: boolean },
): Promise<string> {
  const tid = directThreadId(me, other);
  const existing = await getThread(cid, tid);
  if (existing) return tid;
  const [a, b] = me < other ? [me, other] : [other, me];
  try {
    await setDoc(threadRef(cid, tid), {
      campaignId: cid,
      kind: 'direct',
      participantUids: [a, b],
      needsPlayerMessaging: opts.needsPlayerMessaging,
      title: null,
      createdBy: me,
      createdAt: serverTimestamp(),
      lastMessageAt: null,
      lastMessage: null,
      messageCount: 0,
    });
  } catch (e) {
    if (!isDenied(e)) throw e;
    if (await getThread(cid, tid)) return tid;
    throw e;
  }
  return tid;
}

/** Start a group conversation (the DM team always; a player when D1 is on). The creator is added if missing. */
export async function createGroupThread(
  cid: string,
  me: string,
  opts: { title: string; participantUids: string[]; needsPlayerMessaging: boolean },
): Promise<string> {
  const ref = doc(threadsCol(cid));
  const participants = [...new Set([me, ...opts.participantUids])];
  await setDoc(ref, {
    campaignId: cid,
    kind: 'group',
    participantUids: participants,
    needsPlayerMessaging: opts.needsPlayerMessaging,
    title: opts.title.trim(),
    createdBy: me,
    createdAt: serverTimestamp(),
    lastMessageAt: null,
    lastMessage: null,
    messageCount: 0,
  });
  return ref.id;
}

// Every title / participantUids change carries `changedBy: <the caller's uid>` (the rules require it to be the
// caller), so the function's system line names who made the change.

/** Rename a group (its creator or the DM team, from inside the group). The function writes the system line. */
export async function renameGroup(cid: string, tid: string, title: string, changedBy: string): Promise<void> {
  await updateDoc(threadRef(cid, tid), { title: title.trim(), changedBy });
}

/** Replace a group's participant list (its creator or the DM team; added uids must be campaign members). */
export async function setGroupParticipants(cid: string, tid: string, participantUids: string[], changedBy: string): Promise<void> {
  await updateDoc(threadRef(cid, tid), { participantUids: [...new Set(participantUids)], changedBy });
}

/** Leave a group: take only your own uid out. */
export async function leaveGroup(cid: string, tid: string, uid: string): Promise<void> {
  await updateDoc(threadRef(cid, tid), { participantUids: arrayRemove(uid), changedBy: uid });
}

/** Delete a group (its creator or the DM team). onThreadWritten deletes the messages, attachments and rows. */
export async function deleteGroup(cid: string, tid: string): Promise<void> {
  await deleteDoc(threadRef(cid, tid));
}

export const dmTeamThreadId = DM_TEAM_THREAD_ID;

// ── Messages ─────────────────────────────────────────────────

/**
 * A position in a conversation: a message document itself. Used as a query cursor, the SDK orders by createdAt and
 * then by document id on its own, so a range needs no composite index. Only server-stamped messages are cursors.
 */
export type MessageCursor = QueryDocumentSnapshot<DocumentData>;

const stamped = (d: QueryDocumentSnapshot<DocumentData>) => d.get('createdAt') != null;

/**
 * The newest `pageSize` messages of a conversation, live, oldest first in the callback — the conversation's first
 * paint. `oldest` is the cursor of the oldest one (null when there's none, or it isn't server-stamped yet);
 * `full` says the page came back full, so older messages may exist. `fromCache` is true for a snapshot the local
 * cache answered (it may hold fewer messages than the server has).
 */
export function watchNewestMessages(
  cid: string,
  tid: string,
  cb: (messages: FirestoreThreadMessage[], meta: { hasPendingWrites: boolean; fromCache: boolean; oldest: MessageCursor | null; full: boolean }) => void,
  onError?: (e: { code?: string; message: string }) => void,
  pageSize = MESSAGES_PAGE_SIZE,
): Unsubscribe {
  return onSnapshot(
    query(messagesCol(cid, tid), orderBy('createdAt', 'desc'), limit(pageSize)),
    { includeMetadataChanges: true },
    (snap) => {
      const last = snap.docs[snap.docs.length - 1];
      cb(snap.docs.map(toMessage).reverse(), {
        hasPendingWrites: snap.metadata.hasPendingWrites,
        fromCache: snap.metadata.fromCache,
        oldest: last && stamped(last) ? last : null,
        full: snap.docs.length >= pageSize,
      });
    },
    e => onError?.(e),
  );
}

/**
 * Every message from `from` (inclusive; null = the very first message) up to `to` (exclusive; null = open-ended:
 * every newer message as it arrives), live, oldest first. The conversation is a chain of these ranges, so every
 * message on screen stays live — an edit, a deletion or a reaction on a message from months ago shows at once —
 * and nothing slides out of view as new messages arrive (the newest range is anchored, not a sliding window).
 */
export function watchMessageRange(
  cid: string,
  tid: string,
  from: MessageCursor | null,
  to: MessageCursor | null,
  cb: (messages: FirestoreThreadMessage[], meta: { hasPendingWrites: boolean; fromCache: boolean }) => void,
  onError?: (e: { code?: string; message: string }) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      messagesCol(cid, tid),
      orderBy('createdAt', 'asc'),
      ...(from ? [startAt(from)] : []),
      ...(to ? [endBefore(to)] : []),
    ),
    { includeMetadataChanges: true },
    snap => cb(snap.docs.map(toMessage), { hasPendingWrites: snap.metadata.hasPendingWrites, fromCache: snap.metadata.fromCache }),
    e => onError?.(e),
  );
}

/**
 * Messages at or after `since` (a Date), live, oldest first — the VTT's inline private lines for this session. The
 * NEWEST 200 of them (limitToLast): an ascending limit(200) would stop at the 200th and never show a newer line.
 */
export function watchMessagesSince(
  cid: string,
  tid: string,
  since: Date,
  cb: (messages: FirestoreThreadMessage[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(messagesCol(cid, tid), where('createdAt', '>=', since), orderBy('createdAt', 'asc'), limitToLast(200)),
    snap => cb(snap.docs.map(toMessage)),
    () => cb([]),
  );
}

/**
 * The page of messages just before `before` (the oldest one loaded), oldest first, with the cursor of that page's
 * oldest message. `reachedStart` is true when nothing older is left. The caller then keeps the page live with
 * watchMessageRange(oldest, before) — or (null, before) at the start.
 */
export async function fetchPageBefore(
  cid: string,
  tid: string,
  before: MessageCursor,
  pageSize = MESSAGES_PAGE_SIZE,
): Promise<{ messages: FirestoreThreadMessage[]; oldest: MessageCursor | null; reachedStart: boolean }> {
  const snap = await getDocs(query(messagesCol(cid, tid), orderBy('createdAt', 'desc'), startAfter(before), limit(pageSize)));
  const last = snap.docs[snap.docs.length - 1];
  return {
    messages: snap.docs.map(toMessage).reverse(),
    oldest: last ?? null,
    reachedStart: snap.docs.length < pageSize,
  };
}

/** A fresh message id, so an optimistic row and its retry write the same document. */
export function newMessageId(cid: string, tid: string): string {
  return doc(messagesCol(cid, tid)).id;
}

/** Options of a send. `grantMaterialTo`: the DM team sharing a handout — the recipients to add to its sharedWith. */
export interface SendOptions {
  grantMaterialTo?: string[];
}

/**
 * Send (or retry) a message with a client-chosen id. The write carries exactly the fields the rules allow:
 * createdAt is the server's clock, reactions {} / editedAt null / deleted false.
 *
 * A handout share from the DM team (`grantMaterialTo`) is ONE transaction: the message and the handout's
 * sharedWith land together or not at all (0.8.349 — the access used to be written first, so a send that failed
 * still shared the handout). The recipients can open the card the moment the message arrives. A handout that no
 * longer exists sends the message alone (the card says it's gone). Unlike a plain send, this one needs a connection.
 */
export async function sendMessage(
  cid: string,
  tid: string,
  id: string,
  sender: { uid: string; name: string },
  draft: OutgoingMessage,
  opts: SendOptions = {},
): Promise<void> {
  const data = messageWrite(sender, draft);
  const grant = draft.share?.type === 'material' ? (opts.grantMaterialTo ?? []).filter(Boolean) : [];
  if (grant.length === 0 || !draft.share) {
    await setDoc(messageRef(cid, tid, id), data);
    return;
  }
  const materialRef = doc(getDb(), 'campaigns', cid, 'materials', draft.share.id);
  await runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(materialRef);
    tx.set(messageRef(cid, tid, id), data);
    if (!snap.exists()) return;
    const add = materialGrantAdditions((snap.data() as { sharedWith?: unknown }).sharedWith, grant);
    // arrayUnion on a list (never on the 'all' string, which it would replace)
    if (add.length) tx.update(materialRef, { sharedWith: arrayUnion(...add) });
  });
}

/** The message document a send writes (exactly the fields firestore.rules allows on create). */
function messageWrite(sender: { uid: string; name: string }, draft: OutgoingMessage) {
  return {
    senderUid: sender.uid,
    senderName: sender.name.slice(0, 80),
    createdAt: serverTimestamp(),
    kind: draft.kind,
    text: draft.text,
    attachments: draft.attachments ?? [],
    share: draft.share ?? null,
    roll: draft.roll ?? null,
    replyTo: draft.replyTo ?? null,
    mentions: draft.mentions ?? [],
    reactions: {},
    editedAt: null,
    deleted: false,
  };
}

/**
 * A discarded failed send: delete the files it had uploaded (0.8.349 — they used to stay in Storage forever).
 * First asks the SERVER whether the message landed after all (a lost acknowledgement): if it did, or the server
 * can't be reached, nothing is deleted (the daily sweep in functions/ catches whatever is really unsent).
 * Resolves to the number of files deleted.
 */
export async function deleteDiscardedUploads(
  cid: string,
  tid: string,
  id: string,
  attachments: ReadonlyArray<MessageAttachment> | null | undefined,
): Promise<number> {
  const paths = discardableAttachmentPaths(cid, tid, attachments);
  if (paths.length === 0) return 0;
  try {
    const snap = await getDocFromServer(messageRef(cid, tid, id));
    if (snap.exists()) return 0;
  } catch {
    return 0;
  }
  let n = 0;
  for (const p of paths) {
    try { await deleteObject(storageRef(getStorageInstance(), p)); n++; } catch { /* gone already, or not ours */ }
  }
  return n;
}

/** Edit your own message's text (D7). The UI shows "edited" from editedAt. */
export async function editMessage(cid: string, tid: string, mid: string, text: string, mentions: string[]): Promise<void> {
  await updateDoc(messageRef(cid, tid, mid), { text, mentions, editedAt: serverTimestamp() });
}

/** Soft-delete your own message: it becomes "Message deleted"; onThreadMessageUpdated removes its attachments. */
export async function deleteMessage(cid: string, tid: string, mid: string): Promise<void> {
  await updateDoc(messageRef(cid, tid, mid), {
    deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [], replyTo: null,
  });
}

/** Add or remove YOUR reaction (the rules refuse anyone else's uid and any key outside REACTIONS). */
export async function setReaction(cid: string, tid: string, mid: string, key: ReactionKey, uid: string, on: boolean): Promise<void> {
  await updateDoc(messageRef(cid, tid, mid), { [`reactions.${key}`]: on ? arrayUnion(uid) : arrayRemove(uid) });
}

// ── Reading, receipts, typing ────────────────────────────────

/**
 * Mark a conversation read: the receipt (reads/{uid}), the inbox row's unread → 0 and mention flag off, and the
 * grouped bell notification read. The inbox and bell halves are best-effort (the row may not exist yet).
 */
export async function markThreadRead(cid: string, tid: string, uid: string, lastMessageId: string | null): Promise<void> {
  await setDoc(readRef(cid, tid, uid), { lastReadAt: serverTimestamp(), lastReadMessageId: lastMessageId });
  try { await updateDoc(inboxRef(uid, cid, tid), { unread: 0, mentioned: false }); } catch { /* no row yet */ }
  try { await updateDoc(bellRef(uid, cid, tid), { read: true }); } catch { /* no bell doc */ }
}

/** Every participant's receipt (for "Seen" / "Seen by N"). */
export function watchThreadReads(
  cid: string,
  tid: string,
  cb: (reads: Array<ThreadRead & { uid: string }>) => void,
): Unsubscribe {
  return onSnapshot(
    collection(getDb(), 'campaigns', cid, 'threads', tid, 'reads'),
    snap => cb(snap.docs.map(d => ({ uid: d.id, ...(d.data() as ThreadRead) }))),
    () => cb([]),
  );
}

/** "I'm typing" — call at most every TYPING_WRITE_MS while the composer changes. */
export async function signalTyping(cid: string, tid: string, uid: string): Promise<void> {
  await setDoc(typingRef(cid, tid, uid), { at: serverTimestamp() });
}

export async function clearTyping(cid: string, tid: string, uid: string): Promise<void> {
  try { await deleteDoc(typingRef(cid, tid, uid)); } catch { /* gone already */ }
}

/** Who is typing: uid → the server time of their last signal (the UI shows it for TYPING_SHOW_MS). */
export function watchTyping(
  cid: string,
  tid: string,
  cb: (typing: Array<{ uid: string; at: Date | null }>) => void,
): Unsubscribe {
  return onSnapshot(
    collection(getDb(), 'campaigns', cid, 'threads', tid, 'typing'),
    snap => cb(snap.docs.map(d => ({ uid: d.id, at: (d.data().at as { toDate?: () => Date } | null)?.toDate?.() ?? null }))),
    () => cb([]),
  );
}

// ── Inbox (the conversation list across campaigns) ──────────

/** The signed-in user's conversation rows across every campaign, newest first (live). */
export function watchInbox(
  uid: string,
  cb: (rows: FirestoreInboxRow[]) => void,
  onError?: (e: { code?: string; message: string }) => void,
): Unsubscribe {
  return onSnapshot(
    query(inboxCol(uid), orderBy('lastMessageAt', 'desc'), limit(300)),
    snap => cb(snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreInboxRow)),
    e => { onError?.(e); cb([]); },
  );
}

/** Mute / hide a conversation for yourself, or silence its device alerts (pushMuted, 0.8.351) — the only inbox fields a
 *  client writes besides clearing unread. */
export async function setInboxFlags(uid: string, cid: string, tid: string, flags: { muted?: boolean; hidden?: boolean; pushMuted?: boolean }): Promise<void> {
  await updateDoc(inboxRef(uid, cid, tid), flags);
}

// ── Attachments (Lane B) ─────────────────────────────────────

export interface PreparedAttachment {
  blob: Blob;
  name: string;
  contentType: MessageAttachment['contentType'];
  width?: number;
  height?: number;
}

/** Decode an image file (EXIF orientation applied) — createImageBitmap where it exists, an <img> otherwise. */
async function decodeImage(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch { /* fall through to <img> (older Safari) */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('The image could not be read.'));
      el.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function drawToBlob(
  img: { source: CanvasImageSource },
  width: number,
  height: number,
  type: string,
  quality: number,
  background: string | null,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return Promise.reject(new Error('This browser cannot resize images.'));
  if (background) { g.fillStyle = background; g.fillRect(0, 0, width, height); }
  g.imageSmoothingQuality = 'high';
  g.drawImage(img.source, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob(
    b => (b ? resolve(b) : reject(new Error('The image could not be re-encoded.'))), type, quality));
}

/**
 * Prepare a picked file for upload: images are decoded, resized to IMAGE_MAX_EDGE on the long side and re-encoded
 * (GIFs pass through unresized so they keep their animation); PDFs pass through. Rejects anything outside
 * ATTACHMENT_TYPES or over ATTACHMENT_MAX_BYTES after resizing, with a message the composer can show.
 *
 * Re-encoding also drops the file's metadata, so a phone photo's location never leaves the device.
 */
export async function prepareAttachment(file: File): Promise<PreparedAttachment> {
  const contentType = attachmentTypeOf(file);
  if (!contentType) throw new Error(`${file.name}: only JPEG, PNG, WebP or GIF images and PDFs can be attached.`);
  if (uploadPlan(contentType) === 'passthrough') {
    const err = attachmentSizeError(file.size);
    if (err) throw new Error(`${file.name}: ${err}`);
    const out: PreparedAttachment = { blob: file, name: displayNameFor(file.name, contentType), contentType };
    if (contentType === 'image/gif') {
      try {
        const img = await decodeImage(file);
        out.width = img.width; out.height = img.height;
        img.close();
      } catch { /* dimensions are optional */ }
    }
    return out;
  }
  const img = await decodeImage(file).catch(() => { throw new Error(`${file.name}: the image could not be read.`); });
  try {
    const size = fitWithin(img.width, img.height);
    let blob = await drawToBlob(img, size.width, size.height, contentType, 0.9, null);
    // A browser that can't encode the asked type (WebP on older Safari) hands back PNG: keep what it made.
    let outType = (isAttachmentType(blob.type) ? blob.type : 'image/png') as MessageAttachment['contentType'];
    if (blob.size > ATTACHMENT_MAX_BYTES) {
      // a huge PNG: fall back to JPEG on white (transparency can't survive JPEG)
      blob = await drawToBlob(img, size.width, size.height, 'image/jpeg', 0.85, '#ffffff');
      outType = 'image/jpeg';
    }
    const err = attachmentSizeError(blob.size);
    if (err) throw new Error(`${file.name}: even resized, ${err.charAt(0).toLowerCase()}${err.slice(1)}`);
    return { blob, name: displayNameFor(file.name, outType), contentType: outType, width: size.width, height: size.height };
  } finally {
    img.close();
  }
}

/** A random upload folder name (one path segment). */
function newUploadId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, '');
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Upload one prepared attachment to campaign-messages/{cid}/{tid}/{uploadId}/{name} with
 * customMetadata.uploaderUid = uid, reporting progress 0..1. Resolves to the MessageAttachment the message
 * carries. It NEVER asks Storage for a tokened download URL (reads go through getBlob, checked every time).
 */
export function uploadAttachment(
  cid: string,
  tid: string,
  uid: string,
  prepared: PreparedAttachment,
  onProgress?: (fraction: number) => void,
): { promise: Promise<MessageAttachment>; cancel: () => void } {
  let task: UploadTask | null = null;
  const promise = new Promise<MessageAttachment>((resolve, reject) => {
    try {
      const path = `${attachmentPrefix(cid, tid)}${newUploadId()}/${safeObjectName(prepared.name, prepared.contentType)}`;
      task = uploadBytesResumable(storageRef(getStorageInstance(), path), prepared.blob, {
        contentType: prepared.contentType,
        customMetadata: { uploaderUid: uid },
      });
      task.on(
        'state_changed',
        snap => onProgress?.(snap.totalBytes > 0 ? snap.bytesTransferred / snap.totalBytes : 0),
        e => reject(e),
        () => {
          onProgress?.(1);
          // Firestore refuses undefined fields: width/height only when known.
          const att: MessageAttachment = {
            path,
            name: prepared.name.slice(0, 200),
            contentType: prepared.contentType,
            size: prepared.blob.size,
          };
          if (prepared.width && prepared.height) { att.width = Math.round(prepared.width); att.height = Math.round(prepared.height); }
          resolve(att);
        },
      );
    } catch (e) {
      reject(e);
    }
  });
  return { promise, cancel: () => { (task as UploadTask | null)?.cancel(); } };
}

/** Remove an attachment you uploaded but took off the message before sending (storage.rules: the uploader). */
export async function deleteUploadedAttachment(path: string): Promise<void> {
  try { await deleteObject(storageRef(getStorageInstance(), path)); } catch { /* gone already, or never landed */ }
}

// Object URLs for attachments, by storage path, least recently used first. Small on purpose: a conversation
// renders ~50 messages, and every URL holds its blob in memory until revoked.
const URL_CACHE_MAX = 60;
const urlCache = new Map<string, Promise<string>>();
let urlCacheHolders = 0;

function revokeLater(p: Promise<string>): void {
  p.then(u => URL.revokeObjectURL(u)).catch(() => { /* never resolved: nothing to revoke */ });
}

/**
 * An object URL for an attachment, fetched with getBlob() (so storage.rules checks the reader every time) and
 * cached for the page's life by path. Revoke with revokeAttachmentUrls() when leaving messaging surfaces.
 */
export async function attachmentObjectUrl(path: string): Promise<string> {
  const hit = urlCache.get(path);
  if (hit) {
    urlCache.delete(path);
    urlCache.set(path, hit);
    return hit;
  }
  const p = getBlob(storageRef(getStorageInstance(), path)).then(b => URL.createObjectURL(b));
  urlCache.set(path, p);
  // a failed read isn't cached: the next render tries again (and storage.rules checks again)
  p.catch(() => { if (urlCache.get(path) === p) urlCache.delete(path); });
  while (urlCache.size > URL_CACHE_MAX) {
    const oldest = urlCache.keys().next().value as string;
    const old = urlCache.get(oldest)!;
    urlCache.delete(oldest);
    revokeLater(old);
  }
  return p;
}

export function revokeAttachmentUrls(): void {
  for (const p of urlCache.values()) revokeLater(p);
  urlCache.clear();
}

/**
 * Every mounted messaging surface holds the cache; when the last one lets go, the object URLs are revoked (the
 * blobs leave memory, and nothing outlives the conversation on screen). Returns the release function.
 */
export function holdAttachmentUrls(): () => void {
  urlCacheHolders++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    urlCacheHolders = Math.max(0, urlCacheHolders - 1);
    if (urlCacheHolders === 0) revokeAttachmentUrls();
  };
}

// ── Shares (Lane B) ──────────────────────────────────────────

// The DM team's handout share is written with its message: sendMessage(…, { grantMaterialTo }) above.

/** A handout a message points at, as the reader may see it: the materials rules answer permission-denied to a
 *  player it isn't shared with (and to a player for a deleted one). */
export async function getSharedMaterial(cid: string, materialId: string): Promise<
  | { status: 'ok'; material: { id: string; name: string; fileName: string; contentType: string; size: number; url: string; sharedWith: 'all' | string[] } }
  | { status: 'denied' }
  | { status: 'missing' }
> {
  try {
    const snap = await getDoc(doc(getDb(), 'campaigns', cid, 'materials', materialId));
    if (!snap.exists()) return { status: 'missing' };
    const d = snap.data() as Record<string, unknown>;
    return {
      status: 'ok',
      material: {
        id: snap.id,
        name: String(d.name ?? d.fileName ?? 'Handout'),
        fileName: String(d.fileName ?? ''),
        contentType: String(d.contentType ?? ''),
        size: Number(d.size ?? 0),
        url: String(d.url ?? ''),
        sharedWith: d.sharedWith === 'all' ? 'all' : (Array.isArray(d.sharedWith) ? d.sharedWith as string[] : []),
      },
    };
  } catch (e) {
    if (isDenied(e)) return { status: 'denied' };
    throw e;
  }
}

// ── Reports (Lane B) ─────────────────────────────────────────

/**
 * Report a message to the site admin queue (reports, targetType 'message'): which message (its id and the
 * conversation path), the reason and the reporter — and NO copy of the message, which a modified client could
 * fake. A Cloud Function reads the message from the conversation and writes what it says to
 * reports/{id}/private/snapshot, readable by the site owner only.
 */
export async function reportMessage(input: {
  campaignId: string;
  threadId: string;
  messageId: string;
  reporterUid: string;
  reporterUsername: string;
  reason: string;
  description: string;
}): Promise<void> {
  await submitContentReport({
    reporterUid: input.reporterUid,
    reporterUsername: input.reporterUsername,
    targetType: 'message',
    targetId: input.messageId,
    parentId: `${input.campaignId}/${input.threadId}`,
    reason: input.reason,
    description: input.description,
    contentUrl: null,
  });
}
