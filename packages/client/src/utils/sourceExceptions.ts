/**
 * Per-entry source exceptions for one character (t408qZfh: "Allow cherry-picking source material").
 *
 * The Sources filter works by book. A table often allows a whole book except one thing, or bans a book except one
 * thing; until now the only way to take that one thing was to switch the whole book on. An exception is kept with the
 * character (builder store `sourceExceptions`, saved in the character payload):
 *  - allow: list this entry in the builder even though its book is switched off;
 *  - ban:   leave this entry out of the builder's lists even though its book is on.
 *
 * The builder's list requests carry them inside the same `excludeSources` list as `@allow:<id>` / `@ban:<id>` tokens
 * (server util/sourceExclusion.ts), and lists already in hand are judged with `entryExcluded`.
 * Pure: no Vue, no store.
 */
import { sourceBookExcluded } from './sourceAliases.js';

export const ALLOW_PREFIX = '@allow:';
export const BAN_PREFIX = '@ban:';
/** A character keeps at most this many of each kind (the list rides in every builder request). */
export const MAX_EXCEPTIONS_PER_KIND = 200;

export type SourceExceptionKind = 'allow' | 'ban';

export interface SourceExceptionEntry {
  /** The entry's UUID. */
  id: string;
  /** The entry's internal id (ID_FMP_...), when it has one: what builder choices and the character store use. */
  internalId: string | null;
  name: string;
  category: string;
  sourceBook: string | null;
}

export interface SourceExceptions {
  allow: SourceExceptionEntry[];
  ban: SourceExceptionEntry[];
}

/** Anything that names an entry: a compendium row, a builder option, a choice option. */
export interface EntryRef {
  id?: string | null;
  internalId?: string | null;
  name?: string | null;
  category?: string | null;
  sourceBook?: string | null;
}

export function emptySourceExceptions(): SourceExceptions {
  return { allow: [], ban: [] };
}

/** The id the server matches (an internal id when there is one; ids never hold commas). */
export function exceptionKey(e: { id: string; internalId: string | null }): string {
  return e.internalId || e.id;
}

function cleanEntry(raw: unknown): SourceExceptionEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  const internalId = typeof r.internalId === 'string' && r.internalId.trim() ? r.internalId.trim() : null;
  if (!id && !internalId) return null;
  if ((id + (internalId ?? '')).includes(',')) return null;
  return {
    id: id || (internalId as string),
    internalId,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : (internalId || id),
    category: typeof r.category === 'string' ? r.category : '',
    sourceBook: typeof r.sourceBook === 'string' && r.sourceBook.trim() ? r.sourceBook.trim() : null,
  };
}

/** Read a saved value (anything: an older save has none) into a clean pair of lists; an entry is never in both. */
export function normalizeSourceExceptions(raw: unknown): SourceExceptions {
  const out = emptySourceExceptions();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const seen = new Set<string>();
  for (const kind of ['ban', 'allow'] as const) {
    const list = Array.isArray(r[kind]) ? (r[kind] as unknown[]) : [];
    for (const item of list) {
      const e = cleanEntry(item);
      if (!e) continue;
      const k = exceptionKey(e);
      if (seen.has(k) || seen.has(e.id)) continue;
      if (out[kind].length >= MAX_EXCEPTIONS_PER_KIND) break;
      seen.add(k); seen.add(e.id);
      out[kind].push(e);
    }
  }
  return out;
}

function sameEntry(e: SourceExceptionEntry, ref: EntryRef): boolean {
  return (!!ref.id && (e.id === ref.id || e.internalId === ref.id))
    || (!!ref.internalId && (e.internalId === ref.internalId || e.id === ref.internalId));
}

/** Which exception (if any) the character has for this entry. */
export function exceptionOf(ex: SourceExceptions, ref: EntryRef): SourceExceptionKind | null {
  if (ex.ban.some(e => sameEntry(e, ref))) return 'ban';
  if (ex.allow.some(e => sameEntry(e, ref))) return 'allow';
  return null;
}

/** A new pair with the entry allowed, banned, or (null) cleared. Never mutates `ex`. */
export function setException(ex: SourceExceptions, ref: EntryRef, kind: SourceExceptionKind | null): SourceExceptions {
  const allow = ex.allow.filter(e => !sameEntry(e, ref));
  const ban = ex.ban.filter(e => !sameEntry(e, ref));
  if (kind) {
    const entry = cleanEntry(ref);
    if (entry) {
      const list = kind === 'allow' ? allow : ban;
      if (list.length < MAX_EXCEPTIONS_PER_KIND) list.push(entry);
    }
  }
  return { allow, ban };
}

export function exceptionCount(ex: SourceExceptions): number {
  return ex.allow.length + ex.ban.length;
}

/** The tokens the builder's list requests append to `excludeSources`. */
export function exceptionTokens(ex: SourceExceptions): string[] {
  return [
    ...ex.allow.map(e => ALLOW_PREFIX + exceptionKey(e)),
    ...ex.ban.map(e => BAN_PREFIX + exceptionKey(e)),
  ];
}

/** `excludeSources` (a comma list of book names, or nothing) with the character's exception tokens appended. */
export function appendExceptionTokens(param: string | undefined, ex: SourceExceptions): string | undefined {
  const tokens = exceptionTokens(ex);
  if (!tokens.length) return param || undefined;
  return param ? `${param},${tokens.join(',')}` : tokens.join(',');
}

/** The book names of an `excludeSources` value, without exception tokens (for code that reads the list as books). */
export function booksOfSourceParam(param: string | undefined): string[] {
  return (param ?? '').split(',').map(s => s.trim()).filter(s => s && !s.startsWith(ALLOW_PREFIX) && !s.startsWith(BAN_PREFIX));
}

export interface ExceptionIdSets { allow: ReadonlySet<string>; ban: ReadonlySet<string> }

/** Both ids of every exception, for judging rows that carry only one of them. */
export function exceptionIdSets(ex: SourceExceptions): ExceptionIdSets {
  const allow = new Set<string>();
  const ban = new Set<string>();
  for (const e of ex.allow) { allow.add(e.id); if (e.internalId) allow.add(e.internalId); }
  for (const e of ex.ban) { ban.add(e.id); if (e.internalId) ban.add(e.internalId); }
  return { allow, ban };
}

function hit(set: ReadonlySet<string>, ref: EntryRef): boolean {
  return (!!ref.id && set.has(ref.id)) || (!!ref.internalId && set.has(ref.internalId));
}

/** True when the builder leaves this entry out: banned, or its book is off and it is not allowed. */
export function entryExcluded(ref: EntryRef, excludedBooks: ReadonlySet<string>, sets: ExceptionIdSets): boolean {
  if (sets.ban.size && hit(sets.ban, ref)) return true;
  if (!sourceBookExcluded(ref.sourceBook ?? null, excludedBooks)) return false;
  return !(sets.allow.size && hit(sets.allow, ref));
}
