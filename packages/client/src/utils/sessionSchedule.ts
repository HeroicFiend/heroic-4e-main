/**
 * 0.8.351 (F-SCHED, Discord Nov 5): the campaign session scheduler's rules, kept pure so they are unit-tested
 * (tests/unit/campaign-sessions-1105.test.ts, campaign-sessions-1106.test.ts) apart from Firestore.
 *
 * Shape (firestore.rules `campaigns/{c}/sessions/{s}` and `.../votes/{uid}`):
 *  - a session: title, note, `options` = a map optionId -> { at: ISO instant, since?: version }, `optionsVersion` (an
 *    int that goes up every time the set of times changes), `chosenOptionId` (the DM's confirmed time, or null);
 *    0.8.353 adds `keepVotesFrom`, `rev` and `lockAt` (below).
 *  - a vote: one document per member per session — `picks` = optionId -> 'yes' | 'maybe' | 'no', stamped with the
 *    session's `optionsVersion` when it was cast (and, 0.8.353, the voter's time zone `tz`, for the bell notice).
 *
 * 0.8.353 (F-SCHED2, plan decision 9) — the reset is PER TIME, not per session:
 *  - An option's time never changes in place. Editing a time replaces it with a NEW option id (planSessionSave), so
 *    the picks on the old id stop counting and the picks on every other time keep counting. Adding a time starts it
 *    with no votes; removing one drops its votes. The rules pin it: an existing option id's value may not change.
 *  - A pick counts when its option still exists and the vote is at least as new as the option (`since`; an option
 *    written before 0.8.353 has none and counts from `keepVotesFrom`, which the first 0.8.353 save sets to the
 *    session's version then — so a 0.8.351 session whose votes had been reset stays reset).
 *  - Past sessions are read-only: `lockAt` (the confirmed time — else the latest proposed time — plus the 6 h grace)
 *    is written with every save, and the rules refuse a vote after it.
 *  - `rev` goes up by one on every 0.8.353 write, so a 0.8.351 DM tab (which edits times in place and knows nothing
 *    of `lockAt`) cannot save over a session a 0.8.353 client has written.
 *
 * Times (0.8.353, item 4): new times are stored as instants with the DM's own offset ("2026-11-08T19:00:00-05:00") and
 * shown in each viewer's zone with the zone's name. A pre-0.8.351 value has no zone ("2026-11-08T19:00"): it reads as
 * the viewer's local time, as it always did, and the card says "(time zone not recorded)".
 *
 * The old single-session shape — `campaign.nextSession = { date, note }` plus `campaigns/{c}/rsvp/{uid} = { status }`
 * — reads as one confirmed session with id 'legacy' (legacySession), so no backfill runs. The first DM save writes it
 * as a real `sessions/legacy` document; until its time changes, the old RSVPs still count as votes on it.
 * 0.8.353 (item 3): `campaign.nextSession` now FOLLOWS the nearest confirmed session (planNextSessionMirror) so a tab
 * still on the 0.8.350 card shows the right date; the mirror carries `sessionId`, which tells the reader it is not an
 * old session of its own.
 */

export type SessionPick = 'yes' | 'maybe' | 'no';
export const SESSION_PICKS: readonly SessionPick[] = ['yes', 'maybe', 'no'];

export interface SessionOption {
  at: string;
  /** 0.8.353: the session's optionsVersion when this time was added (a vote counts on it only from then on). */
  since?: number;
}

export interface CampaignSession {
  id: string;
  title: string;
  note?: string;
  options: Record<string, SessionOption>;
  optionsVersion: number;
  chosenOptionId?: string | null;
  createdBy?: string;
  createdAtMs?: number;
  /** When the times last changed; absent until the first change. */
  timesChangedAtMs?: number;
  /** 0.8.353: picks on a time with no `since` count from this version (absent: the session's version — 0.8.351). */
  keepVotesFrom?: number;
  /** 0.8.353: the write counter (each 0.8.353 write is exactly one more). */
  rev?: number;
  /** 0.8.353: the stored lock — votes are refused after it. */
  lockAtMs?: number;
  /** Read from the old `campaign.nextSession` field; not yet a sessions/ document. */
  legacy?: boolean;
}

export interface SessionVote {
  uid: string;
  picks: Record<string, SessionPick>;
  optionsVersion: number;
  /** 0.8.353: the voter's IANA time zone, so the bell notice can name times in it. */
  tz?: string;
}

export interface SessionDraft {
  title: string;
  note: string;
  options: Record<string, SessionOption>;
}

export const LEGACY_SESSION_ID = 'legacy';
export const LEGACY_OPTION_ID = 'legacy';
/** A session stays "upcoming" this long after its start (it is being played). */
export const SESSION_GRACE_MS = 6 * 60 * 60 * 1000;
export const MAX_SESSION_OPTIONS = 12;

// ── times ────────────────────────────────────────────────────────────────────────────

const ZONE_SUFFIX = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

/** Does the stored time name its zone (an instant)? The pre-0.8.351 field held a bare wall-clock value. */
export function hasZone(at: string | undefined | null): boolean {
  return !!at && ZONE_SUFFIX.test(at.trim());
}

/** A stored time to epoch ms. A bare wall-clock value ("2026-11-08T19:00") parses as the viewer's local time — what
 *  the old card showed. */
export function timeMs(at: string | undefined | null): number {
  if (!at) return NaN;
  return Date.parse(at);
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** epoch ms -> "2026-11-08T19:00:00-05:00" at the given offset (minutes east of UTC; default: this machine's). */
export function isoWithOffset(ms: number, offsetMin: number = -new Date(ms).getTimezoneOffset()): string {
  const d = new Date(ms + offsetMin * 60_000);
  const date = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`
    + `T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
  const a = Math.abs(offsetMin);
  return `${date}${offsetMin >= 0 ? '+' : '-'}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}

/** datetime-local input value (the DM's wall clock) -> an instant with the DM's offset; '' when empty or invalid. */
export function localInputToIso(v: string): string {
  if (!v) return '';
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? isoWithOffset(ms) : '';
}

/** Stored time -> datetime-local input value in the viewer's zone. */
export function isoToLocalInput(at: string): string {
  const ms = timeMs(at);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export interface SessionTimeText {
  text: string;
  /** False for a bare wall-clock value: shown as the viewer's local time, "(time zone not recorded)". */
  zoneKnown: boolean;
}

/** "Sat, Nov 8, 7:00 PM EST" in the viewer's zone (or `timeZone`), the zone named; a bare wall-clock value is shown
 *  as local time without a zone name. */
export function formatSessionTime(at: string, opts: { timeZone?: string; locale?: string } = {}): SessionTimeText {
  const ms = timeMs(at);
  if (!Number.isFinite(ms)) return { text: at, zoneKnown: false };
  const zoneKnown = hasZone(at);
  const base: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  const locale = opts.locale ?? 'en-US';
  if (!zoneKnown) return { text: new Date(ms).toLocaleString(locale, base), zoneKnown };
  try {
    return { text: new Date(ms).toLocaleString(locale, { ...base, timeZoneName: 'short', ...(opts.timeZone ? { timeZone: opts.timeZone } : {}) }), zoneKnown };
  } catch {
    return { text: new Date(ms).toLocaleString(locale, { ...base, timeZoneName: 'short' }), zoneKnown };
  }
}

/** This browser's IANA zone ('' when the runtime will not say). */
export function viewerTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

export function newOptionId(): string {
  return 'o' + Math.random().toString(36).slice(2, 10);
}

/** The session's options as a list ordered by time (unparseable times last). */
export function sortedOptions(s: Pick<CampaignSession, 'options'>): Array<{ id: string; at: string; ms: number }> {
  return Object.entries(s.options ?? {})
    .map(([id, o]) => ({ id, at: o?.at ?? '', ms: timeMs(o?.at) }))
    .sort((a, b) => (Number.isFinite(a.ms) ? a.ms : Infinity) - (Number.isFinite(b.ms) ? b.ms : Infinity) || a.id.localeCompare(b.id));
}

// ── the vote-reset rule (per time) ─────────────────────────────────────────────────────

/** Same set of option ids, each at the same time. */
export function sameOptions(a: Record<string, SessionOption>, b: Record<string, SessionOption>): boolean {
  const ka = Object.keys(a ?? {});
  const kb = Object.keys(b ?? {});
  if (ka.length !== kb.length) return false;
  return ka.every((k) => k in (b ?? {}) && (a[k]?.at ?? '') === (b[k]?.at ?? ''));
}

export interface SessionTimeChange {
  /** The option id the time is stored under after the save. */
  id: string;
  at: string;
  /** An edited time: the id and time it replaces (whose votes stop counting). */
  fromId?: string;
  fromAt?: string;
}

export interface SessionSavePlan {
  /** The times were added, removed or edited. */
  timesChanged: boolean;
  /** Some votes on this session stop counting: a time was edited or removed (adding one resets nothing). */
  resetsVotes: boolean;
  /** The options to store: unchanged times exactly as they were, an edited time under a new id. */
  options: Record<string, SessionOption>;
  optionsVersion: number;
  chosenOptionId: string | null;
  keepVotesFrom: number;
  rev: number;
  changed: SessionTimeChange[];
  added: SessionTimeChange[];
  removed: Array<{ id: string; at: string }>;
  /** The lock to store (votes refused after it); null when the session has no time yet. */
  lockAtMs: number | null;
}

function validVersion(n: unknown): number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 1;
}

/**
 * What a DM's save does (0.8.353, plan decision 9). A new session starts at version 1, every time stamped `since: 1`.
 * On an existing one:
 *  - a time left as it was is stored exactly as it was (its votes keep counting);
 *  - an EDITED time is stored under a new option id with `since` = the new version (its old votes stop counting; the
 *    rules refuse changing an option id's value in place);
 *  - an added time starts with no votes; a removed time takes its votes with it;
 *  - any of those bumps optionsVersion; a title/note-only edit keeps it;
 *  - the confirmation stays unless the confirmed time itself was edited or removed.
 */
export function planSessionSave(
  before: CampaignSession | null, draft: SessionDraft, newId: () => string = newOptionId,
): SessionSavePlan {
  const draftOpts = draft.options ?? {};
  if (!before) {
    const options: Record<string, SessionOption> = {};
    for (const [id, o] of Object.entries(draftOpts)) if (o?.at) options[id] = { at: o.at, since: 1 };
    return {
      timesChanged: false, resetsVotes: false, options, optionsVersion: 1, chosenOptionId: null, keepVotesFrom: 1, rev: 1,
      changed: [], added: [], removed: [], lockAtMs: lockMsOf(options, null),
    };
  }
  const prevOpts = before.options ?? {};
  const version = validVersion(before.optionsVersion);
  const next = version + 1;
  const options: Record<string, SessionOption> = {};
  const changed: SessionTimeChange[] = [];
  const added: SessionTimeChange[] = [];
  const removed: Array<{ id: string; at: string }> = [];
  const taken = new Set([...Object.keys(prevOpts), ...Object.keys(draftOpts)]);
  const freshId = () => {
    let id = newId();
    for (let i = 0; taken.has(id) && i < 50; i++) id = newId();
    taken.add(id);
    return id;
  };
  for (const [id, o] of Object.entries(draftOpts)) {
    if (!o?.at) continue;
    const prev = prevOpts[id];
    if (prev && (prev.at ?? '') === o.at) { options[id] = prev; continue; }
    if (prev) {
      const nid = freshId();
      options[nid] = { at: o.at, since: next };
      changed.push({ id: nid, at: o.at, fromId: id, fromAt: prev.at });
      continue;
    }
    options[id] = { at: o.at, since: next };
    added.push({ id, at: o.at });
  }
  for (const [id, o] of Object.entries(prevOpts)) {
    if (!draftOpts[id]?.at) removed.push({ id, at: o?.at ?? '' });
  }
  const timesChanged = changed.length + added.length + removed.length > 0;
  const chosen = before.chosenOptionId && before.chosenOptionId in options ? before.chosenOptionId : null;
  return {
    timesChanged,
    resetsVotes: changed.length + removed.length > 0,
    options: timesChanged ? options : { ...prevOpts },
    optionsVersion: timesChanged ? next : version,
    chosenOptionId: chosen,
    keepVotesFrom: votesCountFrom(before),
    rev: (Number.isInteger(before.rev) && (before.rev as number) > 0 ? (before.rev as number) : 0) + 1,
    changed, added, removed,
    lockAtMs: lockMsOf(timesChanged ? options : prevOpts, chosen),
  };
}

/** Picks on a time with no `since` (written before 0.8.353) count from this version. */
export function votesCountFrom(s: Pick<CampaignSession, 'keepVotesFrom' | 'optionsVersion'>): number {
  const k = s.keepVotesFrom;
  return typeof k === 'number' && Number.isInteger(k) && k >= 1 ? k : validVersion(s.optionsVersion);
}

/** The version from which a pick on this time counts. */
export function optionSince(s: CampaignSession, optionId: string): number {
  const since = s.options?.[optionId]?.since;
  return typeof since === 'number' && Number.isInteger(since) && since >= 1 ? since : votesCountFrom(s);
}

/** Does this vote's pick on this time count? The time still exists and the vote is at least as new as the time. */
export function pickCounts(s: CampaignSession, v: Pick<SessionVote, 'optionsVersion'>, optionId: string): boolean {
  if (!s.options?.[optionId]) return false;
  return (v.optionsVersion ?? 0) >= optionSince(s, optionId);
}

/** The votes that count on the session now: each vote's picks only for times that still exist and that it was cast
 *  on (a vote with nothing left is dropped). */
export function currentVotes(s: CampaignSession, votes: SessionVote[]): SessionVote[] {
  const out: SessionVote[] = [];
  for (const v of votes) {
    const picks: Record<string, SessionPick> = {};
    for (const [id, p] of Object.entries(v.picks ?? {})) {
      if ((SESSION_PICKS as readonly string[]).includes(p) && pickCounts(s, v, id)) picks[id] = p;
    }
    if (Object.keys(picks).length) out.push({ ...v, picks });
  }
  return out;
}

export interface VoteResetInfo {
  /** How many of this member's picks stopped counting (their time was edited or removed). */
  lost: number;
  /** The times added or changed since this member voted — the ones to vote on again. */
  newTimes: Array<{ id: string; at: string }>;
}

/** This member's vote lost picks since they cast it (a time they voted on was edited or removed); null when not. */
export function voteResetInfo(s: CampaignSession, mine: SessionVote | undefined): VoteResetInfo | null {
  if (!mine) return null;
  let lost = 0;
  for (const [id, p] of Object.entries(mine.picks ?? {})) {
    if ((SESSION_PICKS as readonly string[]).includes(p) && !pickCounts(s, mine, id)) lost++;
  }
  if (!lost) return null;
  const newTimes = sortedOptions(s)
    .filter((o) => optionSince(s, o.id) > (mine.optionsVersion ?? 0))
    .map((o) => ({ id: o.id, at: o.at }));
  return { lost, newTimes };
}

/** This member voted before a time they picked changed (or went) and has not voted again. */
export function voteWasReset(s: CampaignSession, mine: SessionVote | undefined): boolean {
  return !!voteResetInfo(s, mine);
}

/** How many counted picks each time has — what a save that edits or removes it throws away. */
export function votesOnTime(s: CampaignSession, votes: SessionVote[], optionId: string): number {
  return currentVotes(s, votes).filter((v) => optionId in v.picks).length;
}

export type OptionTally = Record<SessionPick, string[]>;

export function tally(s: CampaignSession, votes: SessionVote[]): Record<string, OptionTally> {
  const out: Record<string, OptionTally> = {};
  for (const id of Object.keys(s.options ?? {})) out[id] = { yes: [], maybe: [], no: [] };
  for (const v of currentVotes(s, votes)) {
    for (const [id, p] of Object.entries(v.picks)) out[id]?.[p].push(v.uid);
  }
  return out;
}

/**
 * The best-voted time: most yes, then most maybe, then fewest no, then earliest. With `nowMs`, only times not yet
 * past count. null when there is no time to pick (no votes still returns the earliest time).
 */
export function bestOption(s: CampaignSession, votes: SessionVote[], nowMs?: number): { id: string; at: string; yes: number } | null {
  const t = tally(s, votes);
  const opts = sortedOptions(s).filter((o) => Number.isFinite(o.ms) && (nowMs === undefined || o.ms >= nowMs));
  let best: { id: string; at: string; ms: number } | null = null;
  const key = (id: string) => [t[id]?.yes.length ?? 0, t[id]?.maybe.length ?? 0, -(t[id]?.no.length ?? 0)];
  for (const o of opts) {
    if (!best) { best = o; continue; }
    const a = key(o.id); const b = key(best.id);
    for (let i = 0; i < 3; i++) {
      if (a[i] > b[i]) { best = o; break; }
      if (a[i] < b[i]) break;
    }
  }
  return best ? { id: best.id, at: best.at, yes: t[best.id]?.yes.length ?? 0 } : null;
}

// ── upcoming / past and the "next session" line ─────────────────────────────────────────

export function chosenMs(s: CampaignSession): number {
  return s.chosenOptionId ? timeMs(s.options?.[s.chosenOptionId]?.at) : NaN;
}

function lockMsOf(options: Record<string, SessionOption>, chosenOptionId: string | null | undefined): number | null {
  const c = chosenOptionId ? timeMs(options[chosenOptionId]?.at) : NaN;
  if (Number.isFinite(c)) return c + SESSION_GRACE_MS;
  const times = Object.values(options).map((o) => timeMs(o?.at)).filter(Number.isFinite);
  return times.length ? Math.max(...times) + SESSION_GRACE_MS : null;
}

/** When the session locks (votes refused): its confirmed time — unconfirmed, its latest proposed time — plus the
 *  grace; null when it has no time yet (never locks). The value the client writes as `lockAt`. */
export function sessionLockMs(s: Pick<CampaignSession, 'options' | 'chosenOptionId'>): number | null {
  return lockMsOf(s.options ?? {}, s.chosenOptionId);
}

/** Past = its lock has gone by. A session with no times yet is never past. */
export function isPastSession(s: CampaignSession, nowMs: number): boolean {
  const l = sessionLockMs(s);
  return l !== null && l < nowMs;
}

/** The time an upcoming session sorts by: its confirmed time, else its earliest time not yet past, else its earliest
 *  time; sessions with no time sort last (by creation). */
export function upcomingSortMs(s: CampaignSession, nowMs: number): number {
  const c = chosenMs(s);
  if (Number.isFinite(c)) return c;
  const times = sortedOptions(s).map((o) => o.ms).filter(Number.isFinite);
  const live = times.filter((m) => m + SESSION_GRACE_MS >= nowMs);
  if (live.length) return live[0];
  if (times.length) return times[0];
  return Infinity;
}

export function splitSessions(sessions: CampaignSession[], nowMs: number): { upcoming: CampaignSession[]; past: CampaignSession[] } {
  const upcoming: CampaignSession[] = [];
  const past: CampaignSession[] = [];
  for (const s of sessions) (isPastSession(s, nowMs) ? past : upcoming).push(s);
  upcoming.sort((a, b) => upcomingSortMs(a, nowMs) - upcomingSortMs(b, nowMs) || (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
  const lastMs = (s: CampaignSession) => {
    const c = chosenMs(s);
    if (Number.isFinite(c)) return c;
    const times = sortedOptions(s).map((o) => o.ms).filter(Number.isFinite);
    return times.length ? Math.max(...times) : 0;
  };
  past.sort((a, b) => lastMs(b) - lastMs(a));
  return { upcoming, past };
}

export interface NextSessionPick {
  session: CampaignSession;
  optionId: string;
  at: string;
  confirmed: boolean;
  yes: number;
}

/**
 * The dashboard's "next session" line: the nearest upcoming session with a confirmed time; when none is confirmed,
 * the session whose best-voted time (among times not yet started) comes first. null when nothing has a time.
 */
export function pickNextSession(
  sessions: CampaignSession[],
  votesBySession: Record<string, SessionVote[]>,
  nowMs: number,
): NextSessionPick | null {
  const confirmed = nearestConfirmed(sessions, nowMs);
  if (confirmed) {
    const id = confirmed.chosenOptionId as string;
    return { session: confirmed, optionId: id, at: confirmed.options[id].at, confirmed: true, yes: tally(confirmed, votesBySession[confirmed.id] ?? [])[id]?.yes.length ?? 0 };
  }
  const { upcoming } = splitSessions(sessions, nowMs);
  let best: NextSessionPick | null = null;
  for (const s of upcoming) {
    if (s.chosenOptionId) continue;
    const b = bestOption(s, votesBySession[s.id] ?? [], nowMs);
    if (!b) continue;
    if (!best || timeMs(b.at) < timeMs(best.at)) best = { session: s, optionId: b.id, at: b.at, confirmed: false, yes: b.yes };
  }
  return best;
}

/** The nearest session with a confirmed time that has not gone by (within the grace). */
export function nearestConfirmed(sessions: CampaignSession[], nowMs: number): CampaignSession | null {
  let out: CampaignSession | null = null;
  for (const s of sessions) {
    const c = chosenMs(s);
    if (!Number.isFinite(c) || c + SESSION_GRACE_MS < nowMs) continue;
    if (!out || c < chosenMs(out)) out = s;
  }
  return out;
}

// ── the old single-session shape ─────────────────────────────────────────────────────

export interface LegacyNextSession {
  date?: string;
  note?: string;
  /** 0.8.353: set when the field is the write-through of a sessions/ document (planNextSessionMirror), not an old
   *  session of its own. */
  sessionId?: string;
}

/** `campaign.nextSession` as one confirmed session (version 1); null when it holds no date, or when it is only the
 *  0.8.353 mirror of a session document. */
export function legacySession(next: LegacyNextSession | null | undefined): CampaignSession | null {
  if (!next?.date || next.sessionId) return null;
  return {
    id: LEGACY_SESSION_ID,
    title: 'Next session',
    ...(next.note ? { note: next.note } : {}),
    options: { [LEGACY_OPTION_ID]: { at: next.date } },
    optionsVersion: 1,
    chosenOptionId: LEGACY_OPTION_ID,
    legacy: true,
  };
}

/** The old RSVPs (uid -> 'yes'|'no'|'maybe') as votes on the legacy session's one time, version 1. */
export function legacyVotes(rsvps: Record<string, string>): SessionVote[] {
  const out: SessionVote[] = [];
  for (const [uid, status] of Object.entries(rsvps ?? {})) {
    if ((SESSION_PICKS as readonly string[]).includes(status)) {
      out.push({ uid, picks: { [LEGACY_OPTION_ID]: status as SessionPick }, optionsVersion: 1 });
    }
  }
  return out;
}

/** Sessions from the sessions/ collection plus the old field read as one session, unless it was already written
 *  as sessions/legacy (or is only the mirror of a session document). */
export function withLegacySession(sessions: CampaignSession[], next: LegacyNextSession | null | undefined): CampaignSession[] {
  if (sessions.some((s) => s.id === LEGACY_SESSION_ID)) return sessions;
  const legacy = legacySession(next);
  return legacy ? [...sessions, legacy] : sessions;
}

/** Votes for a session: its vote documents, and for the legacy session the old RSVPs of members who have not voted
 *  on it since (they only count while its time is unchanged). */
export function votesWithLegacy(s: CampaignSession, docs: SessionVote[], rsvps: Record<string, string>): SessionVote[] {
  if (s.id !== LEGACY_SESSION_ID) return docs;
  const have = new Set(docs.map((v) => v.uid));
  return [...docs, ...legacyVotes(rsvps).filter((v) => !have.has(v.uid))];
}

// ── 0.8.353 (item 3): campaign.nextSession follows the confirmed session ─────────────────

export interface NextSessionMirror { date: string; note?: string; sessionId: string }

/** The old field's value for the nearest confirmed session document — what a 0.8.350 card reads. */
export function nextSessionMirrorValue(docs: CampaignSession[], nowMs: number): NextSessionMirror | null {
  const s = nearestConfirmed(docs.filter((d) => !d.legacy), nowMs);
  if (!s) return null;
  const at = s.options[s.chosenOptionId as string].at;
  const note = `${s.title}${s.note ? ' — ' + s.note : ''}`.slice(0, 280);
  return { date: at, ...(note ? { note } : {}), sessionId: s.id };
}

/**
 * Should the DM team's client write the old field, and with what? Never over an old session that has not been
 * written forward (a field with a date and no `sessionId`, and no sessions/legacy document): that field IS a session.
 * Otherwise the field should be the mirror of the nearest confirmed session document, or null when there is none.
 */
export function planNextSessionMirror(
  docs: CampaignSession[], field: LegacyNextSession | null | undefined, nowMs: number,
): { write: false } | { write: true; value: NextSessionMirror | null } {
  const isMirror = !!field?.sessionId;
  if (field?.date && !isMirror && !docs.some((d) => d.id === LEGACY_SESSION_ID)) return { write: false };
  const want = nextSessionMirrorValue(docs, nowMs);
  const empty = !field || (!field.date && !field.sessionId);
  if (!want) return empty ? { write: false } : { write: true, value: null };
  if (field && field.sessionId === want.sessionId && field.date === want.date && (field.note ?? '') === (want.note ?? '')) return { write: false };
  return { write: true, value: want };
}
