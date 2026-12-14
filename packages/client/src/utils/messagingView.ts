/**
 * Campaign messaging — the pure view logic (plans/messaging/MESSAGING-PLAN.md, "Reading and presence").
 *
 * Everything the messaging components decide that doesn't need Vue or Firebase: the conversation list rows and
 * their titles, grouping and filtering; merging the live window, older pages and optimistic sends into one
 * timeline; read receipts ("Seen" / "Seen by N"); the typing line; reactions; in-conversation search paging;
 * @mention autocomplete; who a uid is on screen (never the name a message wrote for itself first); the reply chip's
 * live state; what the admin page shows of a reported message. tests/unit/messaging-view.test.ts pins them.
 */
import {
  REACTIONS, TYPING_SHOW_MS, directThreadUids, previewOf, clip,
  type FirestoreInboxRow, type FirestoreMessageThread, type FirestoreThreadMessage, type OutgoingMessage,
  type ReactionKey, type ReplyRef, type ThreadKind, type ThreadMessage,
} from '@heroic4e/shared';

// ── Time ─────────────────────────────────────────────────────

/** Firestore Timestamp / {seconds,nanoseconds} / Date / epoch ms → epoch ms; null for a pending server time. */
export function toMillis(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'object') {
    const o = v as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.seconds === 'number') return o.seconds * 1000 + Math.floor((o.nanoseconds ?? 0) / 1e6);
  }
  return null;
}

/** Local calendar day, for the day separators ("2026-09-30"). */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Today", "Yesterday", "Monday, September 28", "September 28, 2025". */
export function dayLabel(ms: number, now = Date.now()): string {
  if (dayKey(ms) === dayKey(now)) return 'Today';
  if (dayKey(ms) === dayKey(now - 86_400_000)) return 'Yesterday';
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  if (sameYear && now - ms < 6 * 86_400_000) return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  return d.toLocaleDateString(undefined, sameYear ? { month: 'long', day: 'numeric' } : { year: 'numeric', month: 'long', day: 'numeric' });
}

/** The time beside a message ("3:04 PM"). */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** The short time in a conversation list row: a clock time today, a weekday this week, else a date. */
export function listTime(ms: number | null, now = Date.now()): string {
  if (ms == null) return '';
  if (dayKey(ms) === dayKey(now)) return clockTime(ms);
  const d = new Date(ms);
  if (now - ms < 6 * 86_400_000) return d.toLocaleDateString(undefined, { weekday: 'short' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { year: '2-digit', month: 'short', day: 'numeric' });
}

// ── Names ────────────────────────────────────────────────────

/**
 * uid → the name of someone who is no longer in the conversation or the campaign: the thread's `departedNames`,
 * which the Cloud Functions write when a member leaves or is removed. The shared thread type doesn't carry it, so
 * it is read defensively from whatever doc is at hand (a thread, an inbox row).
 */
export type DepartedNames = Record<string, string>;

export function departedNamesOf(doc: unknown): DepartedNames {
  const d = (doc as { departedNames?: unknown } | null | undefined)?.departedNames;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return {};
  const out: DepartedNames = {};
  for (const [uid, name] of Object.entries(d as Record<string, unknown>)) {
    if (typeof name === 'string' && name.trim()) out[uid] = name.trim();
  }
  return out;
}

export const FORMER_MEMBER = 'A former member';
/** Shown for a name while the campaign's member list is still loading. */
export const NAME_PENDING = '…';

/** How someone who left reads: "Mira (left)". */
export function leftName(name: string): string {
  return `${name} (left)`;
}

/** Where member names come from: the campaign's member rows (useCampaignMessaging). */
export interface NameSource {
  /** A current member's name, or null for anyone not in the campaign now. */
  memberName: (uid: string) => string | null;
  /** The member list has loaded (before that, nobody is known to have left). */
  ready: boolean;
}

/** What else is known about a uid where it is shown. */
export interface NameHints {
  /** The thread's departedNames (departedNamesOf(thread)). */
  departed?: DepartedNames | null;
  /** The name a document stored for itself (a message's senderName, a reply's quoted name). Anyone can write any
   *  senderName, so it is used only when nothing else knows the uid. */
  stored?: string | null;
}

/**
 * The name shown for a uid:
 *   1. a current member: their member-row name;
 *   2. the member list still loading: a placeholder (never the stored name, which could say anything);
 *   3. someone who left: their departedNames entry, as "Mira (left)";
 *   4. the stored name, when nothing above knows the uid;
 *   5. "A former member".
 */
export function displayName(uid: string, source: NameSource, hints: NameHints = {}): string {
  const member = uid ? source.memberName(uid) : null;
  if (member) return member;
  if (!source.ready) return NAME_PENDING;
  const departed = uid ? hints.departed?.[uid] : undefined;
  if (departed) return leftName(departed);
  const stored = String(hints.stored ?? '').trim();
  if (stored) return clip(stored, 80);
  return FORMER_MEMBER;
}

// ── Conversation list ───────────────────────────────────────

/** A uid → name function for list rows and receipts; `hints` carries the thread's departedNames and a stored name. */
export type NameOf = (uid: string, hints?: NameHints) => string;

export interface ThreadListItem {
  /** `${cid}__${tid}` (the inbox row id). */
  key: string;
  cid: string;
  tid: string;
  campaignName: string;
  kind: ThreadKind;
  /** Group title, "DM team", or the other person's name. */
  title: string;
  /** Who else is in it (groups and the DM team). */
  subtitle: string;
  preview: string;
  lastSenderName: string;
  /** Last activity (the last message, else creation), epoch ms; null while the server time is pending. */
  lastAt: number | null;
  unread: number;
  mentioned: boolean;
  muted: boolean;
  hidden: boolean;
  /** An inbox row exists (the functions write it with the first message); mute/hide need one. */
  hasRow: boolean;
  /** A direct conversation whose other member left the campaign. */
  readOnly: boolean;
}

/** The title a conversation shows: a group's own title, "DM team", or the other participant(s). */
export function threadTitle(kind: ThreadKind, title: string | null | undefined, otherNames: string[]): string {
  if (kind === 'dmteam') return 'DM team';
  if (kind === 'group') return (title ?? '').trim() || otherNames.join(', ') || 'Group';
  return otherNames[0] || FORMER_MEMBER;
}

function othersLine(kind: ThreadKind, otherNames: string[]): string {
  if (kind === 'direct') return '';
  if (otherNames.length === 0) return 'Just you';
  return otherNames.length > 4 ? `${otherNames.slice(0, 4).join(', ')} +${otherNames.length - 4}` : otherNames.join(', ');
}

/**
 * Campaign mode: the live threads query joined with the caller's inbox rows (unread, mute, hide, mention). Names
 * come from `nameOf` (member rows, then the thread's departedNames), never first from what a message stored.
 */
export function itemsFromThreads(
  threads: ReadonlyArray<FirestoreMessageThread>,
  rowFor: (tid: string) => FirestoreInboxRow | null,
  myUid: string,
  nameOf: NameOf,
  campaignName = '',
): ThreadListItem[] {
  return threads.map((t) => {
    const row = rowFor(t.id);
    const departed = departedNamesOf(t);
    const name = (u: string) => nameOf(u, { departed });
    let others = t.participantUids.filter(u => u !== myUid);
    if (t.kind === 'direct' && others.length === 0) {
      // the other member left: the id still names them
      others = (directThreadUids(t.id) ?? []).filter(u => u !== myUid);
    }
    const otherNames = others.map(name);
    const last = t.lastMessage;
    const cid = t.campaignId || row?.campaignId || '';
    const lastSender = !last || last.kind === 'system'
      ? ''
      : last.senderUid === myUid ? 'You' : nameOf(last.senderUid, { departed, stored: last.senderName });
    return {
      key: `${cid}__${t.id}`,
      cid,
      tid: t.id,
      campaignName: row?.campaignName || campaignName,
      kind: t.kind,
      title: threadTitle(t.kind, t.title, otherNames),
      subtitle: othersLine(t.kind, t.participantUids.filter(u => u !== myUid).map(name)),
      preview: last ? last.preview : (row?.preview ?? ''),
      lastSenderName: last ? lastSender : (row?.lastSenderName ?? ''),
      lastAt: toMillis(t.lastMessageAt) ?? toMillis(t.createdAt),
      unread: row?.unread ?? 0,
      mentioned: row?.mentioned ?? false,
      muted: row?.muted ?? false,
      hidden: row?.hidden ?? false,
      hasRow: !!row,
      readOnly: t.kind === 'direct' && t.participantUids.length < 2,
    };
  });
}

/**
 * Every-campaign mode (/messages, the header dropdown): straight from the inbox rows (the functions write their
 * names from the member rows). A direct whose other member left names them from the row's departedNames when the
 * row carries one, else "A former member".
 */
export function itemsFromInbox(rows: ReadonlyArray<FirestoreInboxRow>, myUid: string): ThreadListItem[] {
  return rows.map((r) => {
    const uids = Array.isArray(r.participantUids) ? r.participantUids : [];
    const names = Array.isArray(r.participantNames) ? r.participantNames : [];
    // participantNames lines up with participantUids; a row written without uids shows every name
    let otherNames = uids.length === names.length
      ? names.filter((_, i) => uids[i] !== myUid)
      : names;
    if (r.kind === 'direct' && otherNames.length === 0) {
      const other = (directThreadUids(r.threadId) ?? []).find(u => u !== myUid);
      const gone = other ? departedNamesOf(r)[other] : undefined;
      if (gone) otherNames = [leftName(gone)];
    }
    return {
      key: `${r.campaignId}__${r.threadId}`,
      cid: r.campaignId,
      tid: r.threadId,
      campaignName: r.campaignName ?? '',
      kind: r.kind,
      title: threadTitle(r.kind, r.title, otherNames),
      subtitle: othersLine(r.kind, otherNames),
      preview: r.preview ?? '',
      lastSenderName: r.lastSenderName ?? '',
      lastAt: toMillis(r.lastMessageAt),
      unread: Math.max(0, r.unread ?? 0),
      mentioned: r.mentioned === true,
      muted: r.muted === true,
      hidden: r.hidden === true,
      hasRow: true,
      readOnly: r.kind === 'direct' && uids.length > 0 && uids.length < 2,
    };
  });
}

/** Newest activity first; a conversation whose server time is still pending (just created) sorts to the top. */
export function sortItems(items: ThreadListItem[]): ThreadListItem[] {
  return [...items].sort((a, b) => {
    const ta = a.lastAt ?? Number.MAX_SAFE_INTEGER;
    const tb = b.lastAt ?? Number.MAX_SAFE_INTEGER;
    return tb - ta || a.key.localeCompare(b.key);
  });
}

/** The list's filter box: title, who's in it, the preview and the campaign name, case-insensitive. */
export function filterItems(items: ThreadListItem[], query: string): ThreadListItem[] {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return items;
  return items.filter(i => [i.title, i.subtitle, i.preview, i.lastSenderName, i.campaignName]
    .some(s => (s ?? '').toLowerCase().includes(q)));
}

/** Does a row show a badge count (not muted) or just a dot (muted and not mentioned)? */
export function unreadBadge(item: Pick<ThreadListItem, 'unread' | 'muted' | 'mentioned'>): { count: number; dot: boolean } {
  if (item.unread <= 0) return { count: 0, dot: false };
  if (item.muted && !item.mentioned) return { count: 0, dot: true };
  return { count: item.unread, dot: false };
}

export interface CampaignGroup {
  campaignId: string;
  campaignName: string;
  items: ThreadListItem[];
  /** Badge-counting unread (muted rows count only when mentioned). */
  unread: number;
}

/** /messages: conversations grouped by campaign, the campaign with the newest activity first. */
export function groupByCampaign(items: ThreadListItem[]): CampaignGroup[] {
  const groups = new Map<string, CampaignGroup>();
  for (const it of sortItems(items)) {
    let g = groups.get(it.cid);
    if (!g) { g = { campaignId: it.cid, campaignName: it.campaignName || 'Campaign', items: [], unread: 0 }; groups.set(it.cid, g); }
    g.items.push(it);
    if (!it.hidden) g.unread += unreadBadge(it).count;
  }
  return [...groups.values()];
}

// ── The conversation timeline ───────────────────────────────

export type SendStatus = 'sent' | 'sending' | 'failed';

export interface ConversationMessage extends FirestoreThreadMessage {
  /** Server time in epoch ms; null while it is pending (an optimistic send). */
  at: number | null;
  status: SendStatus;
  /** Why a send failed (status 'failed'). */
  error: string | null;
  /** When this client queued it (optimistic sends sort by this until the server time lands). */
  localAt: number | null;
}

export interface PendingSend {
  id: string;
  /** The message as it will be written (createdAt null until the server stamps it). */
  message: FirestoreThreadMessage;
  draft: OutgoingMessage;
  /** Send options a retry repeats (a DM's handout share: who gets access with the message). */
  options?: { grantMaterialTo?: string[] };
  status: 'sending' | 'sent' | 'failed';
  error: string | null;
  queuedAt: number;
}

/** The optimistic-send key for one account's conversation: `uid|cid/tid` ('' when any part is missing). */
export function pendingSendKey(uid: string | null | undefined, cid: string | null | undefined, tid: string | null | undefined): string {
  return uid && cid && tid ? `${uid}|${cid}/${tid}` : '';
}

/**
 * The optimistic sends kept for the page's life (useConversation holds one, over a reactive Map). `reset(uid)`
 * clears them all when the signed-in account changes — sign-out, or another account in the same tab — so nobody
 * sees someone else's unsent text; it answers whether it cleared.
 */
export function createPendingSends<M extends Map<string, PendingSend[]>>(map: M): {
  map: M;
  reset: (uid: string | null | undefined) => boolean;
} {
  let account: string | null = null;
  return {
    map,
    reset(uid) {
      const next = uid || null;
      if (next === account) return false;
      account = next;
      map.clear();
      return true;
    },
  };
}

function wrap(m: FirestoreThreadMessage): ConversationMessage {
  const at = toMillis(m.createdAt);
  return { ...m, at, status: at == null ? 'sending' : 'sent', error: null, localAt: null };
}

/**
 * One timeline from the older pages, the live newest-50 window and the optimistic sends, oldest first. The live
 * copy of a message wins over an older-page copy; a server copy (with its time) wins over an optimistic one, so a
 * retried send that actually landed never shows twice or as failed.
 */
export function mergeConversation(
  older: ReadonlyArray<FirestoreThreadMessage>,
  live: ReadonlyArray<FirestoreThreadMessage>,
  pending: ReadonlyArray<PendingSend>,
): ConversationMessage[] {
  const byId = new Map<string, ConversationMessage>();
  for (const m of older) byId.set(m.id, wrap(m));
  for (const m of live) byId.set(m.id, wrap(m));
  for (const p of pending) {
    const have = byId.get(p.id);
    if (have && have.at != null) continue;
    if (have) {
      have.localAt = p.queuedAt;
      if (p.status === 'failed') { have.status = 'failed'; have.error = p.error; }
      continue;
    }
    byId.set(p.id, {
      ...p.message, at: null, localAt: p.queuedAt,
      status: p.status === 'failed' ? 'failed' : p.status === 'sent' ? 'sent' : 'sending',
      error: p.status === 'failed' ? p.error : null,
    });
  }
  const key = (m: ConversationMessage) => m.at ?? (1e15 + (m.localAt ?? 0));
  return [...byId.values()].sort((a, b) => key(a) - key(b) || a.id.localeCompare(b.id));
}

/** The older live ranges' messages with `add` folded in, de-duplicated (the later copy wins) and oldest first. */
export function mergeOlder(current: ReadonlyArray<FirestoreThreadMessage>, add: ReadonlyArray<FirestoreThreadMessage>): FirestoreThreadMessage[] {
  const byId = new Map<string, FirestoreThreadMessage>();
  for (const m of current) byId.set(m.id, m);
  for (const m of add) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => (toMillis(a.createdAt) ?? 0) - (toMillis(b.createdAt) ?? 0) || a.id.localeCompare(b.id));
}

// ── Read receipts ────────────────────────────────────────────

export interface ReceiptRead {
  uid: string;
  lastReadAt: unknown;
  lastReadMessageId: string | null;
}

export interface Receipt {
  /** The message the receipt sits under (your last sent message). */
  messageId: string;
  /** "Seen", "Seen by 2", "Seen by everyone". */
  label: string;
  /** Who has seen it (group names on hover or tap). */
  names: string[];
}

/**
 * "Seen" under your last message in a direct conversation once the other person's receipt reaches it; "Seen by N"
 * (with names) in a group or the DM team. A receipt reaches it when its last-read message is that message or a
 * later one, or when its time is at or after the message's (a message older than the loaded window).
 */
export function receiptFor(opts: {
  kind: ThreadKind;
  myUid: string;
  messages: ReadonlyArray<ConversationMessage>;
  reads: ReadonlyArray<ReceiptRead>;
  participantUids: ReadonlyArray<string>;
  nameOf: (uid: string) => string;
}): Receipt | null {
  const { messages, myUid } = opts;
  let mineIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.senderUid === myUid && m.kind !== 'system' && m.status === 'sent' && m.at != null) { mineIdx = i; break; }
  }
  if (mineIdx < 0) return null;
  const mine = messages[mineIdx];
  const indexOf = new Map(messages.map((m, i) => [m.id, i] as const));
  const others = opts.participantUids.filter(u => u !== myUid);
  const seen = others.filter((uid) => {
    const r = opts.reads.find(x => x.uid === uid);
    if (!r) return false;
    const idx = r.lastReadMessageId ? indexOf.get(r.lastReadMessageId) : undefined;
    if (idx !== undefined && idx >= mineIdx) return true;
    const at = toMillis(r.lastReadAt);
    return at != null && mine.at != null && at >= mine.at;
  });
  if (seen.length === 0) return null;
  const names = seen.map(opts.nameOf);
  if (opts.kind === 'direct') return { messageId: mine.id, label: 'Seen', names };
  const label = seen.length === others.length && others.length > 1 ? 'Seen by everyone' : `Seen by ${seen.length}`;
  return { messageId: mine.id, label, names };
}

// ── Typing ───────────────────────────────────────────────────

/** uid → the server time of their last typing signal and when THIS client saw it change. */
export type TypingState = Record<string, { at: number | null; seenAt: number }>;

/**
 * Fold a typing snapshot into the state. A signal counts from the moment this client sees it change, so the 6 s
 * window doesn't depend on the two clocks agreeing; a signal already there when the conversation opens counts
 * only when its server time is recent. Removed docs drop out.
 */
export function nextTypingState(
  prev: TypingState,
  docs: ReadonlyArray<{ uid: string; at: Date | number | null }>,
  now: number,
  freshMs = TYPING_SHOW_MS,
): TypingState {
  const out: TypingState = {};
  for (const d of docs) {
    const at = d.at == null ? null : typeof d.at === 'number' ? d.at : d.at.getTime();
    const before = prev[d.uid];
    if (before && before.at === at) { out[d.uid] = before; continue; }
    if (before) { out[d.uid] = { at, seenAt: now }; continue; }
    // first sight: only a recent signal is live (an old doc left behind is not someone typing)
    out[d.uid] = { at, seenAt: at != null && Math.abs(now - at) < freshMs ? now : Number.NEGATIVE_INFINITY };
  }
  return out;
}

/** "Mira is typing…", "Mira and Kael are typing…", "Several people are typing…", or null. */
export function typingLabel(
  state: TypingState,
  now: number,
  myUid: string,
  nameOf: (uid: string) => string,
  showMs = TYPING_SHOW_MS,
): string | null {
  const names = Object.entries(state)
    .filter(([uid, s]) => uid !== myUid && now - s.seenAt < showMs)
    .map(([uid]) => nameOf(uid))
    .sort();
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return 'Several people are typing…';
}

/** Is anyone (else) inside the typing window? (Drives the 1 s clock that expires the line.) */
export function typingActive(state: TypingState, now: number, myUid: string, showMs = TYPING_SHOW_MS): boolean {
  return Object.entries(state).some(([uid, s]) => uid !== myUid && now - s.seenAt < showMs);
}

// ── Reactions ────────────────────────────────────────────────

export interface ReactionChip {
  key: ReactionKey;
  emoji: string;
  label: string;
  count: number;
  mine: boolean;
  names: string[];
}

/** The reaction chips under a message, in the fixed REACTIONS order, empty ones left out. */
export function reactionChips(
  reactions: Partial<Record<ReactionKey, string[]>> | null | undefined,
  myUid: string,
  nameOf: (uid: string) => string,
): ReactionChip[] {
  const out: ReactionChip[] = [];
  for (const r of REACTIONS) {
    const uids = [...new Set(reactions?.[r.key] ?? [])];
    if (uids.length === 0) continue;
    out.push({ key: r.key, emoji: r.emoji, label: r.label, count: uids.length, mine: uids.includes(myUid), names: uids.map(u => (u === myUid ? 'You' : nameOf(u))) });
  }
  return out;
}

/** Tapping a reaction toggles YOUR uid: the value to write (true = add). */
export function reactionToggle(reactions: Partial<Record<ReactionKey, string[]>> | null | undefined, key: ReactionKey, uid: string): boolean {
  return !(reactions?.[key] ?? []).includes(uid);
}

/** The reactions map after adding or removing `uid` under `key` (the optimistic copy of an older-page message). */
export function applyReaction(
  reactions: Partial<Record<ReactionKey, string[]>> | null | undefined,
  key: ReactionKey,
  uid: string,
  on: boolean,
): Partial<Record<ReactionKey, string[]>> {
  const next: Partial<Record<ReactionKey, string[]>> = { ...(reactions ?? {}) };
  const list = (next[key] ?? []).filter(u => u !== uid);
  if (on) list.push(uid);
  next[key] = list;
  return next;
}

// ── Search ───────────────────────────────────────────────────

/** Does a message match the in-conversation search (its text, share title, roll, attachment names)? */
export function messageMatches(m: Pick<FirestoreThreadMessage, 'text' | 'share' | 'roll' | 'attachments' | 'deleted' | 'kind'>, query: string): boolean {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q || m.deleted) return false;
  const hay = [
    m.text,
    m.share?.title, m.share?.sub,
    m.roll ? `${m.roll.label ?? ''} ${m.roll.expression} ${m.roll.total}` : '',
    ...(m.attachments ?? []).map(a => a.name),
  ];
  return hay.some(s => (s ?? '').toLowerCase().includes(q));
}

/** Matching message ids, NEWEST first (the search steps from the newest match back in time). */
export function findMatches(messages: ReadonlyArray<ConversationMessage>, query: string): string[] {
  const out: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) if (messageMatches(messages[i], query)) out.push(messages[i].id);
  return out;
}

/**
 * Load older pages until `found()` is true or the conversation's start is reached (or a page adds nothing, or the
 * page cap is hit — a failing network must not spin forever). Resolves to whether it was found.
 */
export async function loadUntil(
  found: () => boolean,
  pager: { atStart: () => boolean; loadOlder: () => Promise<void>; count: () => number },
  maxPages = 400,
): Promise<boolean> {
  for (let i = 0; i < maxPages; i++) {
    if (found()) return true;
    if (pager.atStart()) return false;
    const before = pager.count();
    await pager.loadOlder();
    if (pager.count() === before && !pager.atStart()) return found();
  }
  return found();
}

/** Split text around case-insensitive occurrences of `query`, for <mark>ing search hits as text nodes. */
export function splitHighlight(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const src = String(text ?? '');
  const q = String(query ?? '').trim();
  if (!q) return [{ text: src, hit: false }];
  const lower = src.toLowerCase();
  const ql = q.toLowerCase();
  const out: Array<{ text: string; hit: boolean }> = [];
  let from = 0;
  let at = lower.indexOf(ql, from);
  while (at !== -1) {
    if (at > from) out.push({ text: src.slice(from, at), hit: false });
    out.push({ text: src.slice(at, at + q.length), hit: true });
    from = at + q.length;
    at = lower.indexOf(ql, from);
  }
  if (from < src.length) out.push({ text: src.slice(from), hit: false });
  return out.length ? out : [{ text: src, hit: false }];
}

// ── @mentions ────────────────────────────────────────────────

/** The `@partial` being typed at the caret, if any: where its @ is and the text after it. */
export function mentionQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const upto = String(text ?? '').slice(0, Math.max(0, caret));
  const at = upto.lastIndexOf('@');
  if (at === -1) return null;
  const prev = at > 0 ? upto[at - 1] : ' ';
  if (/[\p{L}\p{N}_]/u.test(prev)) return null;
  const query = upto.slice(at + 1);
  if (query.length > 32 || /[\n@]/.test(query) || /^\s/.test(query)) return null;
  return { start: at, query };
}

/** Participants whose name starts with (or has a word starting with) the partial, you left out. */
export function mentionCandidates(
  participants: ReadonlyArray<{ uid: string; name: string }>,
  query: string,
  myUid: string,
  max = 6,
): Array<{ uid: string; name: string }> {
  const q = String(query ?? '').toLowerCase();
  const pool = participants.filter(p => p.uid !== myUid && p.name);
  const starts = pool.filter(p => p.name.toLowerCase().startsWith(q));
  const words = pool.filter(p => !starts.includes(p) && p.name.toLowerCase().split(/\s+/).some(w => w.startsWith(q)));
  return [...starts, ...words].slice(0, max);
}

/** Replace the `@partial` at [start, caret) with `@Name ` and return the new text and caret. */
export function insertMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const src = String(text ?? '');
  const insert = `@${name} `;
  const rest = src.slice(caret).replace(/^ /, '');
  return { text: src.slice(0, start) + insert + rest, caret: start + insert.length };
}

// ── Replies and reports ──────────────────────────────────────

/**
 * The quote a reply carries (rules: senderName ≤ 80, preview ≤ 140). `senderName` is the name shown for the quoted
 * message's sender (displayName), not the one it stored; the functions normalize the stored quote on the server.
 */
export function replyRefFor(m: FirestoreThreadMessage, senderName?: string | null): ReplyRef {
  return { id: m.id, senderName: clip(senderName || m.senderName || 'Someone', 80), preview: clip(previewOf(m), 140) };
}

/** What a reply chip shows. */
export interface ReplyView {
  id: string;
  senderName: string;
  preview: string;
  /** The quoted message has since been deleted. */
  deleted: boolean;
  /** Read from the quoted message itself (loaded), not from the quote the reply stored. */
  live: boolean;
}

/**
 * A reply chip: the quoted message as it is NOW when it's loaded — "Message deleted" once deleted, its current text
 * after an edit, its sender's current name — and otherwise the quote the reply stored.
 */
export function replyViewFor(
  replyTo: ReplyRef,
  original: (Pick<ThreadMessage, 'senderUid' | 'senderName' | 'kind' | 'text' | 'attachments' | 'share' | 'roll' | 'deleted'> & { id: string }) | null | undefined,
  nameOf: (uid: string, stored?: string | null) => string,
): ReplyView {
  if (original && original.id === replyTo.id) {
    return {
      id: replyTo.id,
      senderName: nameOf(original.senderUid, original.senderName),
      preview: original.deleted ? 'Message deleted' : clip(previewOf(original), 140),
      deleted: !!original.deleted,
      live: true,
    };
  }
  // the functions quote nothing ({ senderName: '', preview: '' }) when the original couldn't be found
  const preview = clip(replyTo.preview ?? '', 140);
  return {
    id: replyTo.id,
    senderName: clip(replyTo.senderName || 'Someone', 80),
    preview: preview || 'Original message unavailable',
    deleted: false,
    live: false,
  };
}

// ── Reported messages (the admin page) ──────────────────────

/**
 * What the function copied of a reported message into reports/{id}/private/snapshot, checked against the
 * conversation (the reporter's client sends no content). Only the site owner can read it.
 */
export interface VerifiedReportSnapshot {
  text?: string;
  senderUid?: string;
  senderName?: string;
  attachmentNames?: string[];
  sentAt?: unknown;
  deleted?: boolean;
  editedAt?: unknown;
  verifiedAt?: unknown;
  /** Context for a message without text (a roll or a share). */
  kind?: string;
  shareTitle?: string | null;
  roll?: string | null;
  /** Set instead of the content when the function couldn't check the message. */
  error?: string;
}

/** The private snapshot doc as the admin page reads it. */
export type ReportSnapshotRead =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ok'; data: VerifiedReportSnapshot }
  | { status: 'denied' }
  | { status: 'failed'; message: string };

export type MessageReportView =
  /** The read-only QA viewer (or anyone else): the report row without content. */
  | { state: 'owner-only'; text: string }
  /** The function hasn't written the snapshot yet. */
  | { state: 'checking'; text: string }
  | { state: 'error'; text: string }
  | {
    state: 'verified';
    note: string;
    text: string;
    senderUid: string;
    senderName: string;
    attachmentNames: string[];
    shareTitle: string | null;
    roll: string | null;
    sentAt: number | null;
    editedAt: number | null;
    verifiedAt: number | null;
    deleted: boolean;
  };

export const REPORT_OWNER_ONLY = 'Message content is visible to the site owner only.';

/** Epoch ms from a Firestore Timestamp, {seconds}, a Date, a number or an ISO string; null otherwise. */
function anyMillis(v: unknown): number | null {
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return toMillis(v);
}

/** What the admin page shows for one reported message. */
export function messageReportView(isOwner: boolean, read: ReportSnapshotRead | null | undefined): MessageReportView {
  if (!isOwner) return { state: 'owner-only', text: REPORT_OWNER_ONLY };
  if (!read || read.status === 'loading' || read.status === 'missing') {
    return { state: 'checking', text: 'Checking the message against the conversation…' };
  }
  if (read.status === 'denied') return { state: 'error', text: "The report's message copy couldn't be read (permission denied)." };
  if (read.status === 'failed') return { state: 'error', text: `The report's message copy couldn't be read: ${read.message}` };
  const d = read.data;
  if (typeof d.error === 'string' && d.error) {
    return { state: 'error', text: `The message couldn't be checked against the conversation: ${d.error}` };
  }
  const verifiedAt = anyMillis(d.verifiedAt);
  return {
    state: 'verified',
    note: 'Checked against the conversation',
    text: String(d.text ?? ''),
    senderUid: String(d.senderUid ?? ''),
    senderName: String(d.senderName ?? ''),
    attachmentNames: Array.isArray(d.attachmentNames) ? d.attachmentNames.map(String) : [],
    shareTitle: typeof d.shareTitle === 'string' && d.shareTitle ? d.shareTitle : null,
    roll: typeof d.roll === 'string' && d.roll ? d.roll : null,
    sentAt: anyMillis(d.sentAt),
    editedAt: anyMillis(d.editedAt),
    verifiedAt,
    deleted: d.deleted === true,
  };
}
