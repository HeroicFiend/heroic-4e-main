/**
 * What a client may write at the campaign table, mirrored from firestore.rules so the VTT stops ATTEMPTING writes the
 * rules refuse (0.8.349, lane C-PERM). Telemetry: ten unhandled "Missing or insufficient permissions" rejections on
 * /campaign/:id/vtt in 14 days, five players across three campaigns. Every one came from a fire-and-forget write the
 * player's role cannot make — the clearest a player's Warlock's Curse, whose designation wrote the curse onto the
 * MONSTER's token document (the DM's to write) in the same second as the log line "designates … as their curse".
 *
 * The rules are the authority; these helpers only keep the client from asking. scripts/check-vtt-rules.mjs pins the
 * rule side of every cell (the emulator), tests/unit/vtt-permissions-1103.test.ts pins this side.
 */

/** Who runs the table: the campaign's owner (dmUid) or a member whose row says 'dm' / 'co-dm' — firestore.rules'
 *  isDMorCoDM() and campaignRoster.isRosterDm(). */
export function runsTable(
  campaign: { dmUid?: string | null } | null | undefined,
  uid: string | null | undefined,
  memberRole: string | null | undefined,
): boolean {
  if (!uid) return false;
  if (campaign?.dmUid && campaign.dmUid === uid) return true;
  return memberRole === 'dm' || memberRole === 'co-dm';
}

export type TokenWriteOp = 'create' | 'update' | 'delete';

/**
 * May this client write the session token document (campaigns/{id}/session/current/tokens/{tokenId})?
 *
 * firestore.rules: create/delete are the DM's or a co-DM's; update is theirs, or a member's when the token's
 * `ownerId` (as the SERVER holds it) is their own uid. A token the server has never sent this client is a CREATE as
 * far as the rules go — useTokenSync writes with setDoc(merge), which creates a missing document — and a stored
 * token without an `ownerId` field is refused (the rule reads `resource.data.ownerId`, and a missing key denies).
 */
export function tokenWriteAllowed(
  op: TokenWriteOp,
  ctx: {
    runsTable: boolean;
    uid: string | null | undefined;
    /** The token as the server last sent it: absent = never seen (the write would create it). */
    remote: { ownerId: string | null | undefined } | null | undefined;
    /** 0.8.367 (lane S): the token is a by-hand summon (`summonOf`) — its player creates and removes their own. */
    summon?: { ownerId: string | null | undefined } | null;
  },
): boolean {
  if (ctx.runsTable) return true;
  if (!ctx.uid) return false;
  if (op !== 'update' && ctx.summon && ctx.summon.ownerId === ctx.uid) return true;
  if (op !== 'update') return false;
  if (!ctx.remote) return false;
  return !!ctx.remote.ownerId && ctx.remote.ownerId === ctx.uid;
}

/**
 * Is this token kept off this viewer's board?
 *
 * Two kinds of hiding: the token's own `hidden` flag (right-click → Hide from Players), and the CHARACTER the DM has
 * hidden from the players (campaign.hiddenCharacterIds — the 0.8.314 private NPC). Before 0.8.349 only the first was
 * read here, so a hidden character whose token was on the map was still a token every player could see, name and
 * double-click: the roster said nothing, the board said everything. The token's own player keeps seeing it either
 * way (a DM hiding a player's PC hides it from the rest of the table — omitHiddenCombatants' rule), and the DM view
 * sees everything.
 */
export function tokenConcealedFromViewer(
  token: { hidden?: boolean | null; ownerId?: string | null; characterId?: string | null },
  view: { isDMView: boolean; viewerUid: string | null | undefined; hiddenCharacterIds?: ReadonlySet<string> | null },
): boolean {
  if (view.isDMView) return false;
  if (!isTokenConcealed(token, view.hiddenCharacterIds)) return false;
  return !(view.viewerUid && token.ownerId === view.viewerUid);
}

/** Hidden by either route — what the DM view dims. */
export function isTokenConcealed(
  token: { hidden?: boolean | null; characterId?: string | null },
  hiddenCharacterIds?: ReadonlySet<string> | null,
): boolean {
  if (token.hidden) return true;
  return !!token.characterId && !!hiddenCharacterIds?.has(token.characterId);
}

/** A Firestore rejection the rules made (as opposed to the network or a missing document). */
export function isPermissionDenied(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === 'permission-denied'
    || (err instanceof Error && /missing or insufficient permissions/i.test(err.message));
}
