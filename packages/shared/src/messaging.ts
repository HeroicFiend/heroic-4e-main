/**
 * Campaign messaging: private conversations between the members of ONE campaign
 * (plans/messaging/MESSAGING-PLAN.md, a user on Discord: "Private messages in campaign between DM and players?").
 *
 * The types, the D8 limits and the D1–D5 permission matrix live here so the UI, the Cloud Functions
 * (functions/messaging.js keeps its own copy of the few it needs — plain JS, no build step) and firestore.rules
 * all follow one description. The rules can't import this file: scripts/check-messaging-rules.mjs runs the
 * same cases against the emulator and tests/unit/messaging-shared.test.ts pins this matrix to them.
 *
 * Firestore layout:
 *   campaigns/{cid}/threads/{tid}                   MessageThread
 *   campaigns/{cid}/threads/{tid}/messages/{mid}    ThreadMessage
 *   campaigns/{cid}/threads/{tid}/reads/{uid}       ThreadRead
 *   campaigns/{cid}/threads/{tid}/typing/{uid}      ThreadTyping
 *   users/{uid}/inbox/{cid}__{tid}                  InboxRow (functions write; the owner flips muted/hidden/unread→0)
 *   users/{uid}/notifications/msg__{cid}__{tid}     the bell's grouped message notification (functions write)
 * Storage: campaign-messages/{cid}/{tid}/{uploadId}/{fileName}, customMetadata.uploaderUid, read with getBlob()
 * only (never a tokened download URL: those keep working for anyone holding one).
 */
import type { CampaignRole } from './types.js';

// ── Kinds ────────────────────────────────────────────────────

export type ThreadKind = 'direct' | 'group' | 'dmteam';
export type MessageKind = 'text' | 'roll' | 'share' | 'system';
export type ShareType = 'material' | 'entry' | 'character';

// ── Limits and constants (D8) ────────────────────────────────

export const MESSAGE_MAX_CHARS = 4000;
export const MESSAGE_MAX_ATTACHMENTS = 4;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export const ATTACHMENT_TYPES = [...ATTACHMENT_IMAGE_TYPES, 'application/pdf'] as const;
export type AttachmentContentType = typeof ATTACHMENT_TYPES[number];
/** Images are resized in the browser to this many pixels on the long side before upload. */
export const IMAGE_MAX_EDGE = 2048;
export const GROUP_TITLE_MAX = 80;
export const GROUP_MAX_PARTICIPANTS = 50;
export const MENTIONS_MAX = 50;
/** Thread / inbox / bell preview length. */
export const PREVIEW_MAX = 140;
export const SENDER_NAME_MAX = 80;
export const SHARE_TEXT_MAX = 200;
export const MESSAGES_PAGE_SIZE = 50;
/** Typing signal: written at most this often while typing … */
export const TYPING_WRITE_MS = 4000;
/** … and shown for this long after the last write. */
export const TYPING_SHOW_MS = 6000;

export const DM_TEAM_THREAD_ID = 'dmteam';
export const MESSAGES_STORAGE_ROOT = 'campaign-messages';
/** senderUid of the function-written system lines ("Kael joined the conversation"). Clients never write it. */
export const SYSTEM_SENDER_UID = 'system';

/** The fixed reaction set. Stored under the stable KEY (a Firestore field name), shown as the emoji. */
export const REACTIONS = [
  { key: 'up', emoji: '👍', label: 'Thumbs up' },
  { key: 'heart', emoji: '❤️', label: 'Heart' },
  { key: 'laugh', emoji: '😂', label: 'Laugh' },
  { key: 'wow', emoji: '😮', label: 'Surprised' },
  { key: 'sad', emoji: '😢', label: 'Sad' },
  { key: 'd20', emoji: '🎲', label: 'Dice' },
] as const;
export type ReactionKey = typeof REACTIONS[number]['key'];
export const REACTION_KEYS: readonly ReactionKey[] = REACTIONS.map(r => r.key);

// ── Documents ────────────────────────────────────────────────

export interface MessageAttachment {
  /** campaign-messages/{cid}/{tid}/{uploadId}/{fileName}: the rules refuse any other prefix. */
  path: string;
  name: string;
  contentType: AttachmentContentType;
  size: number;
  width?: number;
  height?: number;
}

export interface MessageShare {
  type: ShareType;
  /** material: the materials doc id; entry: the compendium entry id; character: the characters doc id. */
  id: string;
  title: string;
  /** A second line (entry category and level, "Level 5 Dwarf Fighter", the file kind). */
  sub?: string | null;
}

export interface RollPayload {
  expression: string;
  /** The kept die values, in order. */
  dice: number[];
  modifier: number;
  total: number;
  label?: string | null;
}

export interface ReplyRef {
  id: string;
  senderName: string;
  preview: string;
}

export interface ThreadLastMessage {
  /** The message's id, so an edit or delete of the last message refreshes the preview. */
  id: string;
  senderUid: string;
  senderName: string;
  preview: string;
  kind: MessageKind;
}

export interface MessageThread {
  campaignId: string;
  kind: ThreadKind;
  participantUids: string[];
  /** true = a player-only conversation: sending needs settings.playerMessaging (D1). */
  needsPlayerMessaging: boolean;
  /** Groups only (≤ 80 chars); null otherwise. */
  title: string | null;
  createdBy: string;
  createdAt: unknown;
  /** Functions write the last-message fields; a client create writes null / null / 0. */
  lastMessageAt: unknown | null;
  lastMessage: ThreadLastMessage | null;
  messageCount: number;
}
export interface FirestoreMessageThread extends MessageThread { id: string }

export interface ThreadMessage {
  senderUid: string;
  senderName: string;
  createdAt: unknown;
  kind: MessageKind;
  text: string;
  attachments: MessageAttachment[];
  share: MessageShare | null;
  roll: RollPayload | null;
  replyTo: ReplyRef | null;
  mentions: string[];
  /** ReactionKey → the uids that reacted. Each member adds or removes only their own uid. */
  reactions: Partial<Record<ReactionKey, string[]>>;
  editedAt: unknown | null;
  deleted: boolean;
  /** Set only by scripts/migrate-legacy-private-chat.mjs (with the original timestamp). */
  legacy?: boolean;
}
export interface FirestoreThreadMessage extends ThreadMessage { id: string }

/** What a client sends; firebaseMessaging.sendMessage fills the rest (reactions {}, editedAt null, deleted false). */
export interface OutgoingMessage {
  kind: Exclude<MessageKind, 'system'>;
  text: string;
  attachments?: MessageAttachment[];
  share?: MessageShare | null;
  roll?: RollPayload | null;
  replyTo?: ReplyRef | null;
  mentions?: string[];
}

export interface ThreadRead {
  lastReadAt: unknown;
  lastReadMessageId: string | null;
}

export interface ThreadTyping {
  at: unknown;
}

export interface InboxRow {
  campaignId: string;
  campaignName: string;
  threadId: string;
  kind: ThreadKind;
  title: string | null;
  /** Everyone in the conversation, the row's owner included (the list shows the others). */
  participantUids: string[];
  participantNames: string[];
  lastMessageAt: unknown | null;
  preview: string;
  lastSenderName: string;
  unread: number;
  mentioned: boolean;
  muted: boolean;
  hidden: boolean;
  /** 0.8.351: no device alerts (web push) for this conversation, even for a mention; the bell is unchanged. Absent = false. */
  pushMuted?: boolean;
}
export interface FirestoreInboxRow extends InboxRow { id: string }

// ── Ids and paths ────────────────────────────────────────────

/** The one direct conversation per pair: uids sorted, so both sides compute the same id. */
export function directThreadId(a: string, b: string): string {
  const [x, y] = a < b ? [a, b] : [b, a];
  return `direct__${x}__${y}`;
}

/** The two uids of a direct thread id, or null for any other id. */
export function directThreadUids(threadId: string): [string, string] | null {
  const parts = threadId.split('__');
  return parts.length === 3 && parts[0] === 'direct' && parts[1] && parts[2] ? [parts[1], parts[2]] : null;
}

export function inboxRowId(campaignId: string, threadId: string): string {
  return `${campaignId}__${threadId}`;
}

export function messageBellId(campaignId: string, threadId: string): string {
  return `msg__${campaignId}__${threadId}`;
}

export function attachmentPrefix(campaignId: string, threadId: string): string {
  return `${MESSAGES_STORAGE_ROOT}/${campaignId}/${threadId}/`;
}

/** Deep link to a conversation (the dashboard's Messages tab). /messages?c=&t= opens the same one. */
export function conversationLink(campaignId: string, threadId: string): string {
  return `/campaign/${campaignId}?tab=messages&thread=${encodeURIComponent(threadId)}`;
}

// ── The permission matrix (D1–D5) ────────────────────────────

export function isDmTeamRole(role: CampaignRole | null | undefined): boolean {
  return role === 'dm' || role === 'co-dm';
}

/** A member's role for messaging: the campaign owner is always 'dm'; a uid without a member row reads as 'player'
 *  (the rules make the same two choices). */
export function messagingRole(uid: string, dmUid: string, rowRole: CampaignRole | null | undefined): CampaignRole {
  if (uid === dmUid) return 'dm';
  return rowRole ?? 'player';
}

export type MessagingBlock =
  | 'cannot-chat'        // D5 (or a spectator without chat): the DM has chat off for this member
  | 'spectator-dm-only'  // D4: a spectator may message the DM team only
  | 'to-spectator'       // D4: only the DM team starts a conversation with a spectator
  | 'players-off'        // D1: the DM hasn't turned on "Players can message each other"
  | 'self';

export const MESSAGING_BLOCK_TEXT: Record<MessagingBlock, string> = {
  'cannot-chat': 'The DM has turned chat off for you in this campaign.',
  'spectator-dm-only': 'Spectators can message the DM team only.',
  'to-spectator': 'Only the DM team can message spectators.',
  'players-off': 'Players can message each other only when the DM turns it on in campaign settings.',
  self: "That's you.",
};

/**
 * Can `from` start a conversation with (or send to) `to`? Null = yes, else why not. The rules enforce the same
 * matrix at thread create (roles, D1 via needsPlayerMessaging) and message create (D5 canChat, D1).
 */
export function messagingBlock(opts: {
  fromRole: CampaignRole;
  toRole: CampaignRole;
  playerMessaging: boolean;
  fromCanChat: boolean;
  sameUser?: boolean;
}): MessagingBlock | null {
  if (opts.sameUser) return 'self';
  if (!opts.fromCanChat) return 'cannot-chat';
  if (isDmTeamRole(opts.fromRole)) return null;
  if (opts.fromRole === 'spectator') return isDmTeamRole(opts.toRole) ? null : 'spectator-dm-only';
  // a player
  if (isDmTeamRole(opts.toRole)) return null;
  if (opts.toRole === 'spectator') return 'to-spectator';
  return opts.playerMessaging ? null : 'players-off';
}

export function canMessage(opts: {
  fromRole: CampaignRole;
  toRole: CampaignRole;
  playerMessaging: boolean;
  fromCanChat: boolean;
}): boolean {
  return messagingBlock(opts) === null;
}

/** Can this member start a GROUP? The DM team always; a player when D1 is on; a spectator never. */
export function canStartGroup(opts: { role: CampaignRole; canChat: boolean; playerMessaging: boolean }): boolean {
  if (!opts.canChat) return false;
  if (isDmTeamRole(opts.role)) return true;
  return opts.role === 'player' && opts.playerMessaging;
}

/**
 * true = a player-only conversation (sends need D1). direct: neither participant runs the table; group: the
 * creator doesn't; dmteam: never. The rules recompute this at create; onCampaignMemberWritten recomputes it
 * when a role changes.
 */
export function needsPlayerMessaging(kind: ThreadKind, opts: { participantRoles: CampaignRole[]; creatorRole: CampaignRole }): boolean {
  if (kind === 'dmteam') return false;
  if (kind === 'group') return !isDmTeamRole(opts.creatorRole);
  return !opts.participantRoles.some(isDmTeamRole);
}

export type SendBlock = MessagingBlock | 'not-participant' | 'alone' | 'proving' | 'deleted-thread';

export const SEND_BLOCK_TEXT: Record<SendBlock, string> = {
  ...MESSAGING_BLOCK_TEXT,
  'not-participant': "You're not in this conversation.",
  alone: 'The other person has left the campaign. This conversation is read-only.',
  proving: 'Messaging is off in Proving Grounds runs.',
  'deleted-thread': 'This conversation was deleted.',
};

/** Why the composer is disabled in this thread (null = you can send). Mirrors the message-create rule. */
export function sendBlock(opts: {
  thread: Pick<MessageThread, 'kind' | 'participantUids' | 'needsPlayerMessaging'>;
  uid: string;
  canChat: boolean;
  playerMessaging: boolean;
  proving?: boolean;
}): SendBlock | null {
  if (opts.proving) return 'proving';
  if (!opts.thread.participantUids.includes(opts.uid)) return 'not-participant';
  if (opts.thread.kind === 'direct' && opts.thread.participantUids.length < 2) return 'alone';
  if (!opts.canChat) return 'cannot-chat';
  if (opts.thread.needsPlayerMessaging && !opts.playerMessaging) return 'players-off';
  return null;
}

// ── Text helpers ─────────────────────────────────────────────

/** Collapse whitespace and cut to `max` characters with an ellipsis. */
export function clip(text: string, max = PREVIEW_MAX): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * Which participants a message names. `@name` matches a participant's name case-insensitively when the next
 * character isn't a word character; the longest name wins ("@Mira Stone" over "@Mira"). Names with spaces work.
 */
export function parseMentions(text: string, participants: ReadonlyArray<{ uid: string; name: string }>): string[] {
  const found = new Set<string>();
  const lower = String(text ?? '').toLowerCase();
  const byLength = [...participants].filter(p => p.name).sort((a, b) => b.name.length - a.name.length);
  let at = lower.indexOf('@');
  while (at !== -1) {
    // an @ inside a word (an email address) is not a mention
    const prev = at > 0 ? lower[at - 1] : ' ';
    if (!/[\p{L}\p{N}_]/u.test(prev)) {
      for (const p of byLength) {
        const name = p.name.toLowerCase();
        if (!lower.startsWith(name, at + 1)) continue;
        const next = lower[at + 1 + name.length] ?? ' ';
        if (/[\p{L}\p{N}_]/u.test(next)) continue;
        found.add(p.uid);
        break;
      }
    }
    at = lower.indexOf('@', at + 1);
  }
  return [...found];
}

/** The one-line preview of a message (thread list, inbox, bell, reply chips). */
export function previewOf(message: Pick<ThreadMessage, 'kind' | 'text' | 'attachments' | 'share' | 'roll' | 'deleted'>): string {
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

export type TextSegment = { type: 'text'; text: string } | { type: 'link'; text: string; href: string };

/**
 * Split message text into plain runs and http(s) links, for rendering as TEXT nodes and <a> elements (never as
 * raw HTML). Trailing punctuation stays outside the link; a link keeps balanced parentheses.
 */
export function linkSegments(text: string): TextSegment[] {
  const out: TextSegment[] = [];
  const src = String(text ?? '');
  const re = /\bhttps?:\/\/[^\s<>"]+/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    let url = m[0];
    // peel trailing punctuation that almost never belongs to the URL
    while (/[.,;:!?'"]$/.test(url) || (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0))) {
      url = url.slice(0, -1);
    }
    if (m.index > last) out.push({ type: 'text', text: src.slice(last, m.index) });
    let href: string | null = null;
    try {
      const u = new URL(url);
      if (u.protocol === 'http:' || u.protocol === 'https:') href = u.href;
    } catch { /* not a URL after all */ }
    out.push(href ? { type: 'link', text: url, href } : { type: 'text', text: url });
    last = m.index + url.length;
    re.lastIndex = last;
  }
  if (last < src.length) out.push({ type: 'text', text: src.slice(last) });
  return out;
}

// ── Legacy private channels (step 9 migration + the VTT's /w) ─

/**
 * A VTT whisper written to the shared campaign log before this release: `[Whisper to NAME] text`, with the typed
 * NAME also in targetName. Returns the recipient as typed and the whisper text, or null for any other entry.
 */
export function parseLegacyWhisper(entry: { message?: unknown; targetName?: unknown }): { recipientName: string; text: string } | null {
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

/** A legacy DM /note line: type 'note' written as actorName 'DM' with no `tone` key (door and monster lines always
 *  carry `tone`, even when a user's name is "DM"). Matches the log guard in firestore.rules and the functions copy. */
export function isLegacyDmNote(entry: { type?: unknown; actorName?: unknown; tone?: unknown }): boolean {
  return entry.type === 'note' && entry.actorName === 'DM' && !('tone' in entry);
}

export interface WhisperCandidate {
  uid: string;
  username: string;
  characterNames: string[];
}

/**
 * Resolve a /w name against the campaign's members (case-insensitive, trimmed). An exact username and an exact
 * character full name count the same: one member = them, several = ambiguous (ask which) — a username never
 * silently wins over an equally exact character name. Only when neither matches does a character's first name
 * count (one = them, several = ambiguous). None = null. The VTT's /w and the step-9 migration use the same
 * resolver (functions/messagingCore.js keeps a copy; the parity test pins them).
 */
export function resolveWhisperTarget(name: string, members: ReadonlyArray<WhisperCandidate>):
  { uid: string } | { ambiguous: string[] } | null {
  const want = String(name ?? '').trim().toLowerCase();
  if (!want) return null;
  const pick = (uids: string[]): { uid: string } | { ambiguous: string[] } | null => {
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
