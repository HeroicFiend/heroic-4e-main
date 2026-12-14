/**
 * vttMessaging — the pure half of the VTT's campaign-messaging surfaces (plans/messaging/MESSAGING-PLAN.md, step 4):
 * the chat's /w and /note parsing, who a /w goes to (and whether the D1–D5 matrix lets it), the roll message a
 * "Roll to DM" posts, this session's private conversation lines merged into the chat, and which inbox changes
 * earn an arrival toast. No Vue and no Firebase here, so tests/unit/vtt-messaging.test.ts runs it directly;
 * VttPage wires it to useCampaignMessaging and firebaseMessaging.
 *
 * Everything that ends up on screen from a message is plain text (rendered with mustaches, never as raw HTML).
 * Names come from the sender's uid (the page's nameOf: the member row, then the thread's departedNames), never
 * first from the senderName a message stored for itself.
 */
import {
  DM_TEAM_THREAD_ID, MESSAGE_MAX_CHARS, MESSAGING_BLOCK_TEXT, clip, directThreadUids, messagingBlock, previewOf,
  resolveWhisperTarget,
  type CampaignRole, type FirestoreCampaignLogEntry, type RollPayload, type ThreadKind, type ThreadMessage,
  type WhisperCandidate,
} from '@heroic4e/shared';
import { departedNamesOf, type NameOf } from '../../utils/messagingView.js';
import { diceLine } from '../../utils/diceLine.js';

// ── Time ─────────────────────────────────────────────────────

/** Milliseconds from a Firestore Timestamp, a {seconds} object, a Date or a number; null when not stamped yet. */
export function timeMs(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  const t = v as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000 + Math.floor((t.nanoseconds ?? 0) / 1e6);
  return null;
}

// ── Chat commands ────────────────────────────────────────────

export type ChatCommand =
  | { kind: 'chat'; text: string }
  | { kind: 'whisper'; name: string; text: string }
  | { kind: 'note'; text: string }
  /** A malformed /w or /note: show `text` as a local line and send nothing (a half-typed whisper must never
   *  fall through to the public chat). */
  | { kind: 'usage'; text: string };

export const WHISPER_USAGE = 'To send a private message: /w name message. Put a name with spaces in quotes: /w "Mira Stone" hello.';
export const NOTE_USAGE = 'To write to the DM team: /note message';
export const NOTE_DM_ONLY = 'Only the DM and co-DMs can use /note. Use /w DM message to write to the DM.';
export const TOO_LONG = `Messages can be up to ${MESSAGE_MAX_CHARS.toLocaleString('en-US')} characters.`;

/**
 * Read one line typed into the VTT chat. `/w name text` (or `/whisper`), with the name in quotes when it has
 * spaces; `/note text` for the DM team. Anything else is public chat.
 */
export function parseChatCommand(raw: string, opts: { isDm: boolean }): ChatCommand | null {
  const msg = String(raw ?? '').trim();
  if (!msg) return null;
  const w = /^\/(?:w|whisper)(?:\s+([\s\S]*))?$/i.exec(msg);
  if (w) {
    const rest = (w[1] ?? '').trim();
    const quoted = /^"([^"]+)"\s+([\s\S]+)$/.exec(rest) ?? /^“([^”]+)”\s+([\s\S]+)$/.exec(rest);
    // An opening quote with no closing quote and message after it is a half-typed name, not a name.
    const plain = quoted || /^["“]/.test(rest) ? null : /^(\S+)\s+([\s\S]+)$/.exec(rest);
    const m = quoted ?? plain;
    const name = m ? m[1].trim() : '';
    const text = m ? m[2].trim() : '';
    if (!name || !text) return { kind: 'usage', text: WHISPER_USAGE };
    return { kind: 'whisper', name, text };
  }
  const n = /^\/note(?:\s+([\s\S]*))?$/i.exec(msg);
  if (n) {
    if (!opts.isDm) return { kind: 'usage', text: NOTE_DM_ONLY };
    const text = (n[1] ?? '').trim();
    return text ? { kind: 'note', text } : { kind: 'usage', text: NOTE_USAGE };
  }
  return { kind: 'chat', text: msg };
}

// ── /w: who it goes to ───────────────────────────────────────

export interface WhisperMember {
  uid: string;
  username: string;
  role: CampaignRole;
}

export interface WhisperChoice {
  uid: string;
  username: string;
  characterNames: string[];
  /** Why you can't message this one (MESSAGING_BLOCK_TEXT), or null. */
  blockText: string | null;
}

export type WhisperPlan =
  | { kind: 'send'; uid: string }
  /** "/w DM …" with nobody of that name: the DM conversation (dmConversation()). */
  | { kind: 'dm' }
  | { kind: 'choose'; candidates: WhisperChoice[] }
  | { kind: 'error'; text: string };

/**
 * Decide where `/w name …` goes: resolveWhisperTarget against the members' usernames and their characters'
 * names, then the D1–D5 matrix. Yourself is dropped from an ambiguous match (typing a name you share with a
 * party member means them). A single match that is blocked, or no match, is an error line; several are a
 * chooser.
 */
export function planWhisper(opts: {
  name: string;
  me: string;
  myRole: CampaignRole;
  myCanChat: boolean;
  playerMessaging: boolean;
  members: ReadonlyArray<WhisperMember>;
  /** owner uid → the names of their characters in this campaign */
  characterNames: ReadonlyMap<string, readonly string[]>;
}): WhisperPlan {
  if (!opts.myCanChat) return { kind: 'error', text: MESSAGING_BLOCK_TEXT['cannot-chat'] };
  const candidates: WhisperCandidate[] = opts.members.map(m => ({
    uid: m.uid,
    username: m.username,
    characterNames: [...(opts.characterNames.get(m.uid) ?? [])],
  }));
  const roleOf = (uid: string): CampaignRole => opts.members.find(m => m.uid === uid)?.role ?? 'player';
  const blockOf = (uid: string) => messagingBlock({
    fromRole: opts.myRole, toRole: roleOf(uid), playerMessaging: opts.playerMessaging, fromCanChat: opts.myCanChat,
  });
  const single = (uid: string): WhisperPlan => {
    if (uid === opts.me) return { kind: 'error', text: MESSAGING_BLOCK_TEXT.self };
    const block = blockOf(uid);
    return block ? { kind: 'error', text: MESSAGING_BLOCK_TEXT[block] } : { kind: 'send', uid };
  };
  const found = resolveWhisperTarget(opts.name, candidates);
  if (!found) {
    if (opts.name.trim().toLowerCase() === 'dm') return { kind: 'dm' };
    return { kind: 'error', text: `Nobody in this campaign is called “${clip(opts.name, 60)}”. /w takes a username or a character's name.` };
  }
  if ('uid' in found) return single(found.uid);
  const others = found.ambiguous.filter(uid => uid !== opts.me);
  if (others.length === 0) return { kind: 'error', text: MESSAGING_BLOCK_TEXT.self };
  if (others.length === 1) return single(others[0]);
  return {
    kind: 'choose',
    candidates: others
      .map((uid) => {
        const c = candidates.find(x => x.uid === uid)!;
        const block = blockOf(uid);
        return { uid, username: c.username, characterNames: c.characterNames, blockText: block ? MESSAGING_BLOCK_TEXT[block] : null };
      })
      .sort((a, b) => a.username.localeCompare(b.username)),
  };
}

// ── Roll to DM ───────────────────────────────────────────────

/** The parts of a local RollResult (composables/useDice) a roll message needs. */
export interface RollLike {
  expression: string;
  results: number[];
  total: number;
  label?: string | null;
  groups: ReadonlyArray<{ dice: ReadonlyArray<unknown>; modifier: number }>;
}

/**
 * The roll a "Roll to DM" posts (kind 'roll'): the expression, the kept die values in order, the flat modifier
 * total, the total and the label — inside the rules' limits (expression ≤ 200, ≤ 100 dice, label ≤ 120).
 */
export function rollPayloadFrom(r: RollLike): RollPayload {
  const modifier = r.groups.filter(g => g.dice.length === 0).reduce((s, g) => s + (Number(g.modifier) || 0), 0);
  const label = r.label ? clip(r.label, 120) : '';
  return {
    expression: String(r.expression ?? '').slice(0, 200),
    dice: (r.results ?? []).slice(0, 100),
    modifier,
    total: r.total,
    label: label || null,
  };
}

/** One line for a roll: "🎲 Stealth: 1d20+7 = [14]+7 = 21" (0.8.363, mx8S7Tzl: the dice, term by term). */
export function rollSummary(r: Pick<RollPayload, 'expression' | 'dice' | 'total' | 'label'>): string {
  return `🎲 ${r.label ? `${r.label}: ` : ''}${diceLine(r.expression, r.dice, r.total)}`;
}

// ── Private lines in the chat ────────────────────────────────

export interface PrivateChatLine {
  /** `${threadId}/${messageId}` — a pending line and its delivered message share it. */
  id: string;
  threadId: string;
  messageId: string;
  /** ms; null = not stamped by the server yet (sorts last). */
  at: number | null;
  /** 'to' = you sent it; 'from' = someone else did. */
  direction: 'to' | 'from';
  /** "to Kael", "from Mira", the group's title, or "DM team". */
  label: string;
  /** Who wrote it (shown for groups and the DM team, where the label doesn't say). */
  senderName: string;
  text: string;
  isRoll: boolean;
  deleted: boolean;
  /** Local only: a line still being sent, or one that failed. */
  state?: 'sending' | 'failed';
  kind: ThreadKind;
}

export interface ThreadLike {
  id: string;
  kind: ThreadKind;
  participantUids: string[];
  title: string | null;
  /** uid → the name of someone who left (the functions write it on the thread). */
  departedNames?: Record<string, string> | null;
}

/** A thread we only know by id (just opened, not in the list snapshot yet). */
export function threadFromId(threadId: string): ThreadLike {
  if (threadId === DM_TEAM_THREAD_ID) return { id: threadId, kind: 'dmteam', participantUids: [], title: null };
  const pair = directThreadUids(threadId);
  if (pair) return { id: threadId, kind: 'direct', participantUids: [...pair], title: null };
  return { id: threadId, kind: 'group', participantUids: [], title: null };
}

/** The other person in a direct conversation (from the id when they've left and the list shows one). */
export function directOther(thread: ThreadLike, me: string): string | null {
  const pair = directThreadUids(thread.id);
  const pool = thread.participantUids.length >= 2 || !pair ? thread.participantUids : pair;
  return pool.find(u => u !== me) ?? null;
}

/**
 * The chat's label for a line: "to Kael" / "from Mira" (direct), the group's title, "DM team". `senderName` is the
 * sender as already resolved from their uid (for "from …"); the other person of a "to …" line is resolved here,
 * with the thread's departedNames ("to Mira (left)").
 */
export function lineLabel(thread: ThreadLike, direction: 'to' | 'from', me: string, senderName: string, nameOf: NameOf): string {
  if (thread.kind === 'dmteam') return 'DM team';
  if (thread.kind === 'group') return thread.title?.trim() || 'Group conversation';
  if (direction === 'from') return `from ${senderName}`;
  const other = directOther(thread, me);
  return `to ${other ? nameOf(other, { departed: departedNamesOf(thread) }) : 'a former member'}`;
}

type MessageLike = Pick<ThreadMessage, 'senderUid' | 'senderName' | 'createdAt' | 'kind' | 'text' | 'attachments' | 'share' | 'roll' | 'deleted'> & { id: string };

/**
 * A delivered message as a chat line; null for the functions' system lines, which stay in the conversation. The
 * sender is named from their uid (nameOf: the member row, the thread's departedNames), with the message's stored
 * senderName only as the last resort — a line can't claim to be from the DM.
 */
export function privateLineFrom(message: MessageLike, thread: ThreadLike, me: string, nameOf: NameOf): PrivateChatLine | null {
  if (message.kind === 'system') return null;
  const direction = message.senderUid === me ? 'to' : 'from';
  const senderName = nameOf(message.senderUid, { departed: departedNamesOf(thread), stored: message.senderName });
  const isRoll = message.kind === 'roll' && !!message.roll && !message.deleted;
  const text = message.deleted
    ? 'Message deleted'
    : isRoll
      ? rollSummary(message.roll!)
      : message.kind === 'text' && message.text
        ? message.text
        : previewOf(message);
  return {
    id: `${thread.id}/${message.id}`,
    threadId: thread.id,
    messageId: message.id,
    at: timeMs(message.createdAt),
    direction,
    label: lineLabel(thread, direction, me, senderName, nameOf),
    senderName,
    text,
    isRoll,
    deleted: !!message.deleted,
    kind: thread.kind,
  };
}

/**
 * Every private line to show: the delivered messages of the watched conversations, plus the pending lines not
 * delivered yet (a delivered message replaces its pending line — same id). Oldest first; unstamped last.
 */
export function privateLinesFor(opts: {
  threads: ReadonlyArray<ThreadLike>;
  messagesByThread: Readonly<Record<string, ReadonlyArray<MessageLike>>>;
  me: string;
  nameOf: NameOf;
  pending?: ReadonlyArray<PrivateChatLine>;
}): PrivateChatLine[] {
  const out: PrivateChatLine[] = [];
  const seen = new Set<string>();
  for (const [tid, messages] of Object.entries(opts.messagesByThread)) {
    const thread = opts.threads.find(t => t.id === tid) ?? threadFromId(tid);
    for (const m of messages) {
      const line = privateLineFrom(m, thread, opts.me, opts.nameOf);
      if (!line) continue;
      seen.add(line.id);
      out.push(line);
    }
  }
  for (const p of opts.pending ?? []) if (!seen.has(p.id)) out.push(p);
  return sortByTime(out, l => l.at);
}

// ── Local lines (the /w chooser and error lines; never stored) ─

export type LocalChatLine =
  | { kind: 'error'; id: string; at: number; text: string; /** the typed line, offered back to the input */ draft?: string }
  /** `text` is the question shown; `message` is the whisper waiting for a pick. */
  | { kind: 'choose'; id: string; at: number; name: string; text: string; message: string; candidates: WhisperChoice[] };

/** The chooser's question for an ambiguous /w. */
export function chooserText(name: string): string {
  return `More than one person here goes by “${clip(name, 60)}”. Who should get it?`;
}

// ── Merging ──────────────────────────────────────────────────

export type ChatItem =
  | { type: 'log'; key: string; at: number | null; entry: FirestoreCampaignLogEntry }
  | { type: 'private'; key: string; at: number | null; line: PrivateChatLine }
  | { type: 'local'; key: string; at: number | null; line: LocalChatLine };

/** Stable sort by time; null (not stamped yet) sorts after everything, in arrival order. */
function sortByTime<T>(items: T[], at: (item: T) => number | null): T[] {
  return items
    .map((item, i) => ({ item, i, t: at(item) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => (a.t - b.t) || (a.i - b.i))
    .map(x => x.item);
}

/** The chat panel's one timeline: the campaign log lines, your private lines and the chat's local lines. */
export function mergeChatItems(
  entries: ReadonlyArray<FirestoreCampaignLogEntry>,
  privateLines: ReadonlyArray<PrivateChatLine> = [],
  localLines: ReadonlyArray<LocalChatLine> = [],
): ChatItem[] {
  const items: ChatItem[] = [
    ...entries.map((entry): ChatItem => ({ type: 'log', key: `log:${entry.id}`, at: timeMs(entry.timestamp), entry })),
    ...privateLines.map((line): ChatItem => ({ type: 'private', key: `pm:${line.id}`, at: line.at, line })),
    ...localLines.map((line): ChatItem => ({ type: 'local', key: `local:${line.id}`, at: line.at, line })),
  ];
  return sortByTime(items, i => i.at);
}

// ── Arrival toasts ───────────────────────────────────────────

export interface InboxRowLike {
  campaignId: string;
  threadId: string;
  unread: number;
  muted: boolean;
  mentioned: boolean;
  hidden: boolean;
  lastSenderName: string;
  preview: string;
  lastMessageAt?: unknown;
}

/**
 * The uid behind an inbox row's last message: the conversation's own lastMessage, when it is the same message
 * (the same lastMessageAt — the function writes both in one transaction). Null when the thread isn't known or
 * shows a different message.
 */
export function lastSenderUidFor(
  row: Pick<InboxRowLike, 'threadId' | 'lastMessageAt'>,
  threads: ReadonlyArray<{ id: string; lastMessageAt?: unknown; lastMessage?: { senderUid: string; kind?: string } | null }>,
): string | null {
  const t = threads.find(x => x.id === row.threadId);
  const rowAt = timeMs(row.lastMessageAt);
  if (!t?.lastMessage || rowAt == null || timeMs(t.lastMessageAt) !== rowAt) return null;
  return t.lastMessage.senderUid || null;
}

/**
 * Which conversation rows of this campaign just got a message worth a toast: unread went up, and the row counts
 * (the store's rule: not muted unless you were mentioned, not hidden), and the last sender isn't you. `prime`
 * records the current counts without toasting (the first snapshot, and anything unread from before the VTT opened).
 *
 * The sender is named from their uid when `lastSenderUid` knows it (nameOf: the member row), so a message can't
 * toast as coming from someone else; the row's stored lastSenderName is the last resort.
 */
export function inboxArrivals(
  prev: ReadonlyMap<string, number>,
  rows: ReadonlyArray<InboxRowLike>,
  opts: {
    campaignId: string;
    myName: string;
    prime?: boolean;
    myUid?: string;
    lastSenderUid?: (row: InboxRowLike) => string | null;
    nameOf?: NameOf;
  },
): { next: Map<string, number>; arrivals: Array<{ threadId: string; text: string }> } {
  const next = new Map<string, number>();
  const arrivals: Array<{ threadId: string; text: string }> = [];
  for (const r of rows) {
    if (r.campaignId !== opts.campaignId) continue;
    next.set(r.threadId, r.unread);
    if (opts.prime) continue;
    const before = prev.get(r.threadId) ?? 0;
    if (r.unread <= before) continue;
    if (r.hidden || (r.muted && !r.mentioned)) continue;
    const senderUid = opts.lastSenderUid?.(r) ?? null;
    if (senderUid) {
      if (opts.myUid && senderUid === opts.myUid) continue;
    } else if (r.lastSenderName && r.lastSenderName === opts.myName) {
      continue;
    }
    const who = senderUid && opts.nameOf
      ? opts.nameOf(senderUid, { stored: r.lastSenderName })
      : r.lastSenderName || 'someone';
    const preview = clip(r.preview ?? '', 90);
    arrivals.push({ threadId: r.threadId, text: preview ? `New message from ${who}: ${preview}` : `New message from ${who}` });
  }
  return { next, arrivals };
}
