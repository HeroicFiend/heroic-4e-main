/**
 * Campaign roster visibility.
 *
 * Discord #site-help: "Is there a way in a campaign, as a DM, to
 * add a character but have it hidden to the players? Like a private NPC
 * character?"
 *
 * Model: the DM marks one of the campaign's linked characters hidden. The
 * marker is `campaign.hiddenCharacterIds` — on the campaign doc, which only
 * the DM can write (firestore.rules `allow update: if isDM()`), so no player
 * can unhide their way onto the roster. Every surface that turns
 * `member.characterIds` into a list of characters runs it through
 * `visibleRoster()` first, with `isDm` deciding whether the hidden rows come
 * back flagged or not at all.
 *
 * The client filter is the roster's behaviour; the character document's own
 * read rule is what makes hiding STICK. Since 0.8.315 that rule reads the
 * campaign doc's `hiddenCharacterIds` as well as the character's own
 * `hiddenInCampaigns`, so hiding a character somebody ELSE owns is no longer
 * advisory — the document itself stops answering to co-members. The people
 * running the table (dmUid, or a 'dm'/'co-dm' member) keep their read, and
 * so does the character's owner.
 */

export interface RosterMemberLike {
  uid: string;
  username?: string;
  role?: string;
  characterIds: readonly string[];
}

export interface RosterSlot {
  charId: string;
  /** The member whose row this character sits in. */
  uid: string;
  username: string;
  /** DM-only: true when this character is hidden from the players. */
  hidden: boolean;
}

/**
 * Who counts as "the DM" for roster VISIBILITY.
 *
 * 0.8.314 shipped the hidden roster against `campaign.dmUid` alone, so a
 * co-DM — a member the owner promoted to run the table — was shown the
 * players' roster and could not see the private NPCs they are supposed to
 * be running. This is the same test firestore.rules' `isDMorCoDM()` and
 * `useVttSession.canControl` already use: the owner, or a member whose role
 * is 'dm' or 'co-dm'.
 *
 * It answers visibility only. WRITING the hidden list stays the owner's:
 * the campaign document's update rule refuses a co-DM anything but CLEARING
 * a marker (0.8.317 round 2, for "Remove from campaign" — see
 * markersToClear), so the eye toggle keeps gating on `isDm()`.
 */
export function isRosterDm(
  campaign: { dmUid?: string | null } | null | undefined,
  uid: string | null | undefined,
  members: readonly RosterMemberLike[] | null | undefined,
): boolean {
  if (!uid) return false;
  if (campaign?.dmUid === uid) return true;
  const role = (members ?? []).find(m => m.uid === uid)?.role ?? '';
  return role === 'dm' || role === 'co-dm';
}

/** The hidden set, tolerant of a campaign doc that predates the field. */
export function hiddenCharacterSet(
  campaign: { hiddenCharacterIds?: readonly string[] | null } | null | undefined,
): Set<string> {
  const ids = campaign?.hiddenCharacterIds;
  return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id) : []);
}

export function isCharacterHidden(
  charId: string,
  campaign: { hiddenCharacterIds?: readonly string[] | null } | null | undefined,
): boolean {
  return hiddenCharacterSet(campaign).has(charId);
}

/**
 * 0.8.325 (Discord: "the ability for characters to be in campaign, but not in party"): the benched set,
 * tolerant of a campaign doc that predates the field. A benched character stays on the roster — its owner keeps it
 * shared, everyone who could see it still does, the dashboard lists it under "Not in the party" — but the PARTY
 * leaves it out: the party bar, readiness, treasury, XP awards, initiative's "Add from party" and the table's party
 * list (token assignment, surge targets, the delve lobby). Unlike hiding, benching is not a secret.
 */
export function benchedCharacterSet(
  campaign: { benchedCharacterIds?: readonly string[] | null } | null | undefined,
): Set<string> {
  const ids = campaign?.benchedCharacterIds;
  return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id) : []);
}

/** 0.8.325: the party proper — the roster slots that are not benched, in roster order. */
export function activeParty<T extends { charId: string }>(slots: readonly T[], benched: ReadonlySet<string>): T[] {
  return benched.size ? slots.filter(s => !benched.has(s.charId)) : [...slots];
}

/**
 * Flatten the members into roster slots.
 *
 * `isDm` viewers get every slot, hidden ones flagged so the UI can badge
 * them. Everyone else gets the hidden ones dropped — not greyed out, not
 * "one hidden character", dropped: a row saying something is hidden is
 * still information the DM chose not to share.
 */
export function visibleRoster(
  members: readonly RosterMemberLike[],
  hidden: ReadonlySet<string>,
  isDm: boolean,
): RosterSlot[] {
  const out: RosterSlot[] = [];
  const seen = new Set<string>();
  for (const member of members ?? []) {
    for (const charId of member.characterIds ?? []) {
      if (!charId || seen.has(charId)) continue;
      seen.add(charId);
      const isHidden = hidden.has(charId);
      if (isHidden && !isDm) continue;
      out.push({ charId, uid: member.uid, username: member.username ?? '', hidden: isHidden });
    }
  }
  return out;
}

/**
 * The character ids one member's row should show to this viewer.
 * Used by the dashboard roster card, which renders per member.
 */
export function visibleCharacterIds(
  characterIds: readonly string[] | undefined,
  hidden: ReadonlySet<string>,
  isDm: boolean,
): string[] {
  const ids = characterIds ?? [];
  return isDm ? [...ids] : ids.filter(id => !hidden.has(id));
}

/**
 * The initiative list, with the DM's hidden characters taken out of
 * everybody's copy but the DM's and the character's own player's.
 *
 * The tracker already masks a combatant flagged `isHidden` down to "???",
 * but a hidden character is not a hidden monster: the row itself — its
 * place in the order, the fact that a fifth body is in the fight — is what
 * the DM chose not to share. So it is dropped, the same way the roster
 * drops it. The DM's own list is untouched.
 */
export function omitHiddenCombatants<T extends { charId?: string | null; ownerId?: string | null }>(
  rows: readonly T[] | null | undefined,
  hidden: ReadonlySet<string> | null | undefined,
  isDm: boolean,
  /** The signed-in viewer. Their OWN character never disappears from their
   *  initiative list — a DM hiding a player's PC means the rest of the table
   *  doesn't see it, not that its player stops knowing when their turn is. */
  viewerUid?: string | null,
): T[] {
  const list = [...(rows ?? [])];
  if (isDm || !hidden || hidden.size === 0) return list;
  return list.filter(r =>
    !(r.charId && hidden.has(r.charId)) || (!!viewerUid && r.ownerId === viewerUid));
}

/**
 * A control grant on a hidden character must not name it to the grantee's
 * row either — the dashboard lists "handed over by …" rows from the grants
 * map, which is readable by every member.
 */
export function visibleControlGrants(
  grants: Readonly<Record<string, string>> | null | undefined,
  hidden: ReadonlySet<string>,
  isDm: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [charId, uid] of Object.entries(grants ?? {})) {
    if (!isDm && hidden.has(charId)) continue;
    out[charId] = uid;
  }
  return out;
}

/**
 * (4e Discord, 0.8.317): "is there a way for me to remove characters
 * from my campaign?" The DM's roster now has "Remove from campaign", which
 * drops the id from the owning member's `characterIds` (the DM/co-DM may
 * write any member row). The character document's own `campaignIds` stamp is
 * owner-only, so the DM cannot clear it; the owner's client clears it the next
 * time they open the campaign. These are the ids to clear: the owner's own
 * characters still stamped with the campaign but no longer on their row.
 */
export function staleCampaignLinks(
  ownedChars: readonly { id: string; campaignIds?: readonly string[] | null; kind?: string | null }[],
  campaignId: string,
  rowCharacterIds: readonly string[] | null | undefined,
): string[] {
  const onRow = new Set(rowCharacterIds ?? []);
  return ownedChars
    .filter(c => c.kind !== 'proving-clone')
    .filter(c => (c.campaignIds ?? []).includes(campaignId) && !onRow.has(c.id))
    .map(c => c.id);
}

/**
 * 0.8.317 round 2: which of the DM's campaign-side markers a character being
 * removed still carries — its "Played by" hand-over (`controlGrants[charId]`)
 * and the hidden flag (`hiddenCharacterIds`). The removal clears exactly
 * these; a character carrying neither writes nothing to the campaign
 * document. firestore.rules lets the DM and a co-DM take entries out of those
 * two fields (a co-DM's removal used to leave both behind, the campaign
 * document being the owner's alone).
 */
export function markersToClear(
  campaign: {
    controlGrants?: Readonly<Record<string, string>> | null;
    hiddenCharacterIds?: readonly string[] | null;
  } | null | undefined,
  charId: string,
): { grant: boolean; hidden: boolean } {
  const grants = campaign?.controlGrants ?? {};
  return {
    grant: Object.prototype.hasOwnProperty.call(grants, charId),
    hidden: (campaign?.hiddenCharacterIds ?? []).includes(charId),
  };
}
