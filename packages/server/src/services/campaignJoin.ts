/**
 * The join decision for POST /api/campaigns/join, kept free of Firestore so it can be tested on its own.
 *
 * The route reads the documents (the invite code, the campaign it names, the campaign owner's member row, and — after
 * the join — the shared maps and attached packs) and this module decides what may happen. The route writes through
 * the Admin SDK, which the security rules do not see, so everything it trusts is checked here:
 *  - a code joins only the campaign that currently shows that code (`campaign.inviteCode`), which only the campaign's
 *    owner can set — a code document on its own proves nothing;
 *  - only codes in the current long format are accepted; the old four-character codes are retired;
 *  - the campaign must look like one its owner set up (the owner is on the roster with a 'dm' row);
 *  - read access is granted only on maps and packs that belong to the campaign's owner and were shared with this
 *    campaign — never on anything else a campaign document happens to list;
 *  - the joiner's name comes from the name they claimed (the unique `usernames` index), not from free profile text.
 */

/** No 0/O/1/I, so a code read aloud or copied by hand survives. 32 characters: a random byte & 31 is unbiased. */
export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_CHAR = '[A-HJ-NP-Z2-9]';
/** The current format: H4E-XXXXX-XXXXX (ten random characters, about 10^15 codes). */
export const STRONG_INVITE_CODE_RE = new RegExp(`^H4E-${CODE_CHAR}{5}-${CODE_CHAR}{5}$`);
/** The old four-character format. Recognised only so the player is told to ask for the new code. */
export const RETIRED_INVITE_CODE_RE = new RegExp(`^H4E-${CODE_CHAR}{4}$`);
const LOOSE_STRONG_RE = new RegExp(`^(?:H4E-?)?(${CODE_CHAR}{5})-?(${CODE_CHAR}{5})$`);

/** Trim, upper-case and drop spaces; a ten-character code typed without its prefix or dashes is put back in shape. */
export function normalizeInviteCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().toUpperCase().replace(/\s+/g, '');
  const m = LOOSE_STRONG_RE.exec(s);
  return m ? `H4E-${m[1]}-${m[2]}` : s;
}

export function isStrongInviteCode(code: unknown): code is string {
  return typeof code === 'string' && STRONG_INVITE_CODE_RE.test(code);
}

export interface JoinRefusal {
  kind: 'refuse';
  status: number;
  /** Shown to the player as is. */
  error: string;
  /** For the server log only. */
  reason:
    | 'no-caller' | 'missing-code' | 'retired-code' | 'bad-format'
    | 'code-not-found' | 'campaign-missing' | 'code-replaced' | 'integrity';
}
export type JoinDecision =
  | { kind: 'join'; campaignId: string; dmUid: string }
  | { kind: 'already-member'; campaignId: string; dmUid: string }
  | JoinRefusal;

export const JOIN_MESSAGES = {
  missing: 'Enter the invite code your DM gave you.',
  retired: 'This invite code is no longer valid. Ask your DM for the current code (it looks like H4E-XXXXX-XXXXX).',
  badFormat: 'That doesn\'t look like an invite code. Codes look like H4E-XXXXX-XXXXX — check it and try again.',
  notFound: 'That invite code wasn\'t found. Check it for typos, or ask your DM for the current code.',
  campaignMissing: 'The campaign for this invite code no longer exists.',
  integrity: 'This campaign can\'t take new players right now. Let your DM know, and try again later.',
} as const;

function refuse(status: number, reason: JoinRefusal['reason'], error: string): JoinRefusal {
  return { kind: 'refuse', status, reason, error };
}

/** The format check alone — the route runs it before reading anything. Null when the code is well formed. */
export function checkInviteCodeFormat(code: string): JoinRefusal | null {
  if (!code) return refuse(400, 'missing-code', JOIN_MESSAGES.missing);
  if (RETIRED_INVITE_CODE_RE.test(code)) return refuse(410, 'retired-code', JOIN_MESSAGES.retired);
  if (!STRONG_INVITE_CODE_RE.test(code)) return refuse(400, 'bad-format', JOIN_MESSAGES.badFormat);
  return null;
}

/** A Firestore document id this route will put in a path: one segment, nothing that could reach another document. */
export function isPlainDocId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 200 && !id.includes('/') && id !== '.' && id !== '..'
    && !/^__.*__$/.test(id);
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

export interface JoinInput {
  /** Already normalised (normalizeInviteCode). */
  code: string;
  /** inviteCodes/{code} data, or null when it does not exist. */
  codeDoc: unknown;
  /** campaigns/{codeDoc.campaignId} data, or null when it does not exist (or was not read). */
  campaignDoc: unknown;
  /** campaigns/{id}/members/{campaign.dmUid} data, or null. */
  dmMemberRow: unknown;
  callerUid: string;
}

/** Whether `callerUid` may join with `code`, given the documents read. Every refusal says what the player can do. */
export function decideJoin(input: JoinInput): JoinDecision {
  if (!input.callerUid) return refuse(401, 'no-caller', 'Sign in to join a campaign.');
  const formatProblem = checkInviteCodeFormat(input.code);
  if (formatProblem) return formatProblem;

  const codeDoc = asRecord(input.codeDoc);
  const campaignId = codeDoc?.campaignId;
  if (!codeDoc || !isPlainDocId(campaignId)) return refuse(404, 'code-not-found', JOIN_MESSAGES.notFound);

  const campaign = asRecord(input.campaignDoc);
  if (!campaign) return refuse(404, 'campaign-missing', JOIN_MESSAGES.campaignMissing);

  // The tie between code and campaign: the campaign must show this very code. Only its owner can write that field,
  // so a code document made for someone else's campaign, or a code the DM has since replaced, opens nothing.
  if (campaign.inviteCode !== input.code) return refuse(410, 'code-replaced', JOIN_MESSAGES.retired);

  const dmUid = campaign.dmUid;
  const memberUids = campaign.memberUids;
  const dmRow = asRecord(input.dmMemberRow);
  if (typeof dmUid !== 'string' || !dmUid
      || !Array.isArray(memberUids) || !memberUids.every(u => typeof u === 'string')
      || !memberUids.includes(dmUid)
      || !dmRow || dmRow.role !== 'dm') {
    return refuse(409, 'integrity', JOIN_MESSAGES.integrity);
  }

  if (memberUids.includes(input.callerUid)) return { kind: 'already-member', campaignId, dmUid };
  return { kind: 'join', campaignId, dmUid };
}

/** At most this many maps or packs are looked at per join (a campaign document is owner-written text). */
export const MAX_JOIN_GRANTS = 100;

function idList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter(isPlainDocId))].slice(0, MAX_JOIN_GRANTS);
}

/** The map ids the campaign lists as shared (clean, unique, capped) — the route reads these under the owner. */
export function sharedMapIdsOf(campaign: unknown): string[] {
  return idList(asRecord(campaign)?.sharedMapIds);
}

/** The pack ids the campaign lists as attached (clean, unique, capped). */
export function allowedPackIdsOf(campaign: unknown): string[] {
  return idList(asRecord(asRecord(campaign)?.settings)?.allowedPackIds);
}

export interface ReadDoc { id: string; data: unknown }

/**
 * Which maps and packs the new member may be given read access to.
 *  - a map: one of the owner's own (the route reads it at users/{dmUid}/editorMaps/{id}) that names this campaign in
 *    `meta.campaignIds` — the stamp the owner's own share writes (shareMap / stampMapCampaigns);
 *  - a pack: owned by the campaign's owner and not already open to everyone (public and unlisted packs need no grant).
 * `maps` and `packs` hold the documents that exist; a missing one is simply absent.
 */
export function planJoinGrants(input: {
  campaignId: string; dmUid: string; maps: readonly ReadDoc[]; packs: readonly ReadDoc[];
}): { mapIds: string[]; packIds: string[] } {
  const mapIds = input.maps.filter((m) => {
    const meta = asRecord(asRecord(m.data)?.meta);
    const ids = meta?.campaignIds;
    return isPlainDocId(m.id) && Array.isArray(ids) && ids.includes(input.campaignId);
  }).map(m => m.id);
  const packIds = input.packs.filter((p) => {
    const d = asRecord(p.data);
    if (!d || !isPlainDocId(p.id) || d.ownerUid !== input.dmUid) return false;
    return d.visibility !== 'public' && d.visibility !== 'unlisted';
  }).map(p => p.id);
  return { mapIds: [...new Set(mapIds)], packIds: [...new Set(packIds)] };
}

/** Names are shown in rosters, logs and notifications: one line, no control or formatting characters, short. */
export const JOIN_NAME_MAX = 30;
export const JOIN_NAME_FALLBACK = 'Player';

export function cleanDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/ {2,}/g, ' ').trim();
  return [...s].slice(0, JOIN_NAME_MAX).join('').trim();
}

/**
 * The name a joiner appears under. `claimedNames` are the ids of the `usernames` documents whose `uid` is the caller
 * (the index stores names lower-cased, one owner each). The profile's `username` keeps the case the person chose, so
 * it is used when it is one of their claimed names; otherwise the claimed name itself; with none claimed, "Player".
 */
export function pickJoinerName(claimedNames: readonly unknown[], profileUsername: unknown): string {
  const claimed = claimedNames.filter((n): n is string => typeof n === 'string' && n.length > 0)
    .map(n => n.toLowerCase()).sort();
  if (!claimed.length) return JOIN_NAME_FALLBACK;
  const display = typeof profileUsername === 'string' && claimed.includes(profileUsername.toLowerCase())
    ? profileUsername : claimed[0];
  return cleanDisplayName(display) || JOIN_NAME_FALLBACK;
}
