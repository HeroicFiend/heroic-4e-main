/**
 * 0.8.363 (Discord Dec 1 — "the activity log tells players what the DM placed … there is no way to place
 * enemies hidden, and no way to clear the log or remove a line"): every line the table writes has an audience.
 *
 * The session log (`campaigns/{id}/log`) and the combat log (`combatLog`) are read by every member; Firestore cannot hide
 * part of a readable collection, and a rule is not a filter. So a line for the DM's eyes is written to a SEPARATE
 * collection only the DM and co-DMs can read (`dmLog`, `dmCombatLog` — firestore.rules), and a player's client never
 * receives it. A query filter on an audience field would also have needed every player query to carry the filter and a
 * rule to refuse the ones that do not; two collections keep the public ones exactly as they were.
 *
 * - DM-side setup (placing creatures, rolling their initiative) is the DM's only (`audience: 'dm'` at the writer).
 * - A line about a creature hidden from the players is the DM's only (found by name, utils/creatureView `maskLine`).
 * - A line naming a creature the players know only by its label is written twice: the players' line with the label
 *   ("Creature A hits Kael"), and the DM's full line in the DM's collection under the same id, which the DM's screen
 *   shows in its place.
 * - An unseen creature's attack that lands on the party is still heard ("An unseen creature hits Kael"), as before.
 */
import { maskLine, type CreatureNaming, type CreatureSubject } from './creatureView.js';

export type LogAudience = 'everyone' | 'dm';
export type AudienceTokens = ReadonlyArray<CreatureSubject & { hidden?: boolean }>;

export interface LineRoute {
  /** The line the players read, or null when there is none (the DM's only). */
  publicText: string | null;
  /** The DM's full line, or null when the public line is the whole story. */
  dmText: string | null;
}

/** Where a session-log line goes. */
export function routeLine(
  message: string,
  tokens: AudienceTokens,
  naming: CreatureNaming,
  opts: { audience?: LogAudience; about?: readonly string[]; publicText?: string | null } = {},
): LineRoute {
  if (opts.audience === 'dm') return { publicText: null, dmText: message };
  const m = maskLine(opts.publicText ?? message, tokens, naming, opts.about ?? []);
  if (m.aboutHidden) return { publicText: null, dmText: message };
  if (m.changed || (opts.publicText != null && opts.publicText !== message)) return { publicText: m.text, dmText: message };
  return { publicText: message, dmText: null };
}

export type CombatRoute<T> = { audience: 'everyone' } | { audience: 'dm' } | { audience: 'pair'; publicEntry: T };

interface CombatLike {
  kind?: string;
  actor?: { hidden?: boolean } | null;
  targets?: ReadonlyArray<{ side?: string }> | null;
}

/** Every string in a structured entry, masked (ids and kinds are not names: keys ending in Id/id, and `kind`, stay). */
function maskDeep(v: unknown, mask: (s: string) => string, key = ''): unknown {
  if (typeof v === 'string') return /(^|[a-z])Id$|^id$|^kind$|^ref$|^side$|^outcome$/.test(key) ? v : mask(v);
  if (Array.isArray(v)) return v.map(x => maskDeep(x, mask, key));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = maskDeep(x, mask, k);
    return out;
  }
  return v;
}

/** Where a combat-log entry goes. */
export function routeCombatEntry<T extends CombatLike>(entry: T, tokens: AudienceTokens, naming: CreatureNaming): CombatRoute<T> {
  let aboutHidden = false;
  let changed = false;
  const heard = !!entry.actor?.hidden && (entry.kind === 'power' || entry.kind === 'damage')
    && (entry.targets ?? []).some(t => t.side === 'pc' || t.side === 'ally');
  const masked = maskDeep(entry, (s) => {
    const m = maskLine(s, tokens, naming, [], heard ? 'An unseen creature' : null);
    aboutHidden ||= m.aboutHidden;
    changed ||= m.changed;
    return m.text;
  }) as T;
  if (aboutHidden && !heard) return { audience: 'dm' };
  if (changed) return { audience: 'pair', publicEntry: masked };
  return { audience: 'everyone' };
}

// ── The DM's screen: the public lines and the DM's own, merged ────────────────────────────────────────────────────────

export interface AudienceLogEntry { id?: string; timestamp?: unknown; replaces?: string | null }

const millis = (v: unknown): number => {
  const t = v as { toMillis?: () => number; seconds?: number } | null;
  if (!t) return Number.MAX_SAFE_INTEGER; // a pending server time is the newest line
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  return 0;
};

/** The DM's log: public lines, with each one the DM has the full line for replaced by it, and the DM's own lines;
 *  oldest first, as the public log is. A DM line is marked `audience: 'dm'` (players never read it) or `'pair'` (the
 *  players read a masked twin). */
export function mergeAudienceLog<E extends AudienceLogEntry>(publicEntries: readonly E[], dmEntries: readonly E[]): Array<E & { audience?: 'dm' | 'pair' }> {
  const replaced = new Set(dmEntries.map(e => e.replaces).filter((x): x is string => !!x));
  const out: Array<E & { audience?: 'dm' | 'pair' }> = [
    ...publicEntries.filter(e => !e.id || !replaced.has(e.id)),
    ...dmEntries.map(e => ({ ...e, audience: (e.replaces ? 'pair' : 'dm') as 'dm' | 'pair' })),
  ];
  return out.sort((a, b) => millis(a.timestamp) - millis(b.timestamp));
}

/** The DM's combat log: the same, keyed by id (a DM twin carries the public entry's id), newest first. */
export function mergeAudienceCombat<E extends { id?: string; ts: number; replaces?: string | null }>(publicEntries: readonly E[], dmEntries: readonly E[]): Array<E & { audience?: 'dm' | 'pair' }> {
  const dmIds = new Set(dmEntries.map(e => e.id));
  const out: Array<E & { audience?: 'dm' | 'pair' }> = [
    ...publicEntries.filter(e => !dmIds.has(e.id)),
    ...dmEntries.map(e => ({ ...e, audience: (e.replaces ? 'pair' : 'dm') as 'dm' | 'pair' })),
  ];
  return out.sort((a, b) => b.ts - a.ts);
}
