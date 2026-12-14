/**
 * Source rules for a whole campaign (0.8.365; a user's t408qZfh asked for the DM to allow or ban things for the
 * campaign — 0.8.363 built the per-character half, utils/sourceExceptions.ts).
 *
 * The DM team keeps, at campaigns/{cid}/settings/sources:
 *  - excludedBooks: the books switched off for the campaign (the campaign's allowed sources are the rest);
 *  - allow: entries offered though their book is off;
 *  - ban:   entries never offered though their book is on.
 * Every character linked to the campaign reads them in the builder, and the sheet flags a taken entry the campaign bans.
 *
 * Merging with the character's own exceptions (`effectiveExceptions`): the campaign's books join the books the reader
 * has switched off; a campaign ban always holds (the character's own allow cannot lift it); the character's own bans
 * still apply on top; the character's own allow still lifts an entry out of a book the READER switched off, but not out
 * of a book the CAMPAIGN switched off (the DM's rule), unless the campaign allows that entry itself.
 * A character linked to several campaigns reads all of them: books, bans and allows are united, and a ban in any one
 * wins over an allow in another.
 * Pure: no Vue, no Firestore.
 */
import {
  normalizeSourceExceptions, exceptionIdSets, MAX_EXCEPTIONS_PER_KIND,
  type SourceExceptions, type SourceExceptionEntry, type EntryRef,
} from './sourceExceptions.js';
import { sourceBookExcluded } from './sourceAliases.js';

/** The most books a campaign may switch off (the source list has ~90; firestore.rules caps the list at this). */
export const MAX_CAMPAIGN_BOOKS = 300;

export interface CampaignSourceRules {
  excludedBooks: string[];
  allow: SourceExceptionEntry[];
  ban: SourceExceptionEntry[];
}

/** The rules of the campaigns a character is linked to, with their names (for "the campaign's rule" notes). */
export interface LinkedCampaignRules {
  /** Campaign names whose rules are in force (non-empty rules only). */
  names: string[];
  rules: CampaignSourceRules;
}

export function emptyCampaignSourceRules(): CampaignSourceRules {
  return { excludedBooks: [], allow: [], ban: [] };
}

export function campaignRulesEmpty(r: CampaignSourceRules | null | undefined): boolean {
  return !r || (!r.excludedBooks.length && !r.allow.length && !r.ban.length);
}

/** Read a stored document (anything: none, an older shape, junk) into clean rules. */
export function normalizeCampaignSourceRules(raw: unknown): CampaignSourceRules {
  const out = emptyCampaignSourceRules();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const books = Array.isArray(r.excludedBooks) ? r.excludedBooks : [];
  const seen = new Set<string>();
  for (const b of books) {
    if (typeof b !== 'string') continue;
    const name = b.trim();
    if (!name || name.includes(',') || seen.has(name)) continue;
    if (out.excludedBooks.length >= MAX_CAMPAIGN_BOOKS) break;
    seen.add(name);
    out.excludedBooks.push(name);
  }
  const ex = normalizeSourceExceptions({ allow: r.allow, ban: r.ban });
  out.allow = ex.allow;
  out.ban = ex.ban;
  return out;
}

const keyOf = (e: SourceExceptionEntry) => e.internalId || e.id;

/** Several campaigns' rules as one: books, allows and bans united; an entry banned anywhere is not also allowed. */
export function mergeCampaignRules(list: readonly CampaignSourceRules[]): CampaignSourceRules {
  const out = emptyCampaignSourceRules();
  const books = new Set<string>();
  const banned = new Set<string>();
  for (const r of list) {
    for (const b of r.excludedBooks) books.add(b);
    for (const e of r.ban) {
      if (banned.has(keyOf(e)) || banned.has(e.id)) continue;
      banned.add(keyOf(e)); banned.add(e.id);
      if (out.ban.length < MAX_EXCEPTIONS_PER_KIND) out.ban.push(e);
    }
  }
  const allowed = new Set<string>();
  for (const r of list) {
    for (const e of r.allow) {
      if (banned.has(keyOf(e)) || banned.has(e.id) || allowed.has(keyOf(e))) continue;
      allowed.add(keyOf(e)); allowed.add(e.id);
      if (out.allow.length < MAX_EXCEPTIONS_PER_KIND) out.allow.push(e);
    }
  }
  out.excludedBooks = [...books];
  return out;
}

function sameRef(e: SourceExceptionEntry, ref: EntryRef): boolean {
  return (!!ref.id && (e.id === ref.id || e.internalId === ref.id))
    || (!!ref.internalId && (e.internalId === ref.internalId || e.id === ref.internalId));
}

/** What the campaign says about one entry: banned, allowed, its book is off, or nothing. */
export type CampaignVerdict = 'ban' | 'allow' | 'book-off' | null;

export function campaignVerdict(rules: CampaignSourceRules | null | undefined, ref: EntryRef): CampaignVerdict {
  if (!rules) return null;
  if (rules.ban.some(e => sameRef(e, ref))) return 'ban';
  if (rules.allow.some(e => sameRef(e, ref))) return 'allow';
  if (ref.sourceBook && rules.excludedBooks.length && sourceBookExcluded(ref.sourceBook, new Set(rules.excludedBooks))) return 'book-off';
  return null;
}

/**
 * The exceptions the builder applies: the campaign's and the character's own, merged as the header says.
 * The result rides in the same `@allow:` / `@ban:` tokens as before (no server change).
 */
export function effectiveExceptions(own: SourceExceptions, campaign: CampaignSourceRules | null | undefined): SourceExceptions {
  if (campaignRulesEmpty(campaign)) return own;
  const c = campaign as CampaignSourceRules;
  const cBan = exceptionIdSets({ allow: [], ban: c.ban }).ban;
  const cAllow = exceptionIdSets({ allow: c.allow, ban: [] }).allow;
  const campaignBooks = new Set(c.excludedBooks);
  const hit = (set: ReadonlySet<string>, e: SourceExceptionEntry) => set.has(e.id) || (!!e.internalId && set.has(e.internalId));
  const ownBan = exceptionIdSets({ allow: [], ban: own.ban }).ban;

  const ban: SourceExceptionEntry[] = [...c.ban];
  for (const e of own.ban) if (!hit(cBan, e)) ban.push(e);

  const allow: SourceExceptionEntry[] = [];
  for (const e of c.allow) if (!hit(ownBan, e)) allow.push(e);
  for (const e of own.allow) {
    if (hit(cBan, e) || hit(cAllow, e)) continue; // banned by the campaign, or already allowed by it
    if (e.sourceBook && campaignBooks.size && sourceBookExcluded(e.sourceBook, campaignBooks)) continue; // the DM's book
    allow.push(e);
  }
  return normalizeSourceExceptions({ ban, allow });
}

/** A taken entry the campaign bans, for the sheet's flag. */
export interface BannedTaken { name: string; category: string }

export function takenCampaignBans(
  rules: CampaignSourceRules | null | undefined,
  taken: ReadonlyArray<EntryRef & { name?: string | null; category?: string | null }>,
): BannedTaken[] {
  if (!rules || !rules.ban.length) return [];
  const out: BannedTaken[] = [];
  const seen = new Set<string>();
  for (const t of taken) {
    const e = rules.ban.find(b => sameRef(b, t));
    if (!e || seen.has(keyOf(e))) continue;
    seen.add(keyOf(e));
    out.push({ name: t.name || e.name, category: t.category || e.category });
  }
  return out;
}
