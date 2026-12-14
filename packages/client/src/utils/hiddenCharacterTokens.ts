/**
 * 0.8.351 (lane V-PERM): a hidden character's token carries the hidden flag on its own document.
 *
 * 0.8.314 hid a character from the players (campaign.hiddenCharacterIds); 0.8.349 kept its token off every player's
 * board (vttPermissions.isTokenConcealed reads the campaign list). But the token DOCUMENT said `hidden: false` unless
 * the character was the DM's own (hiddenForDm), and everything else that reads `token.hidden` — designation targets,
 * the combat log's hidden actor, a token's light and sight, Roll Initiative's hidden row — still treated it as seen.
 *
 * The DM's tab now keeps the two in step: a token whose character is hidden is written `hidden: true` with
 * `hiddenWithCharacter: true`; when the character is revealed, only a token flagged that way is un-hidden (a token the
 * DM hid by hand stays hidden). The token's own player still sees it (tokenConcealedFromViewer's owner exception).
 */

export interface HideableToken {
  id: string;
  characterId?: string | null;
  hidden?: boolean | null;
  hiddenWithCharacter?: boolean | null;
}

export interface HiddenFlagPatch {
  tokenId: string;
  patch: { hidden: boolean; hiddenWithCharacter: boolean };
}

/** The token writes that bring the board's documents in line with the campaign's hidden characters. */
export function hiddenCharacterTokenPatches(
  tokens: ReadonlyArray<HideableToken>,
  hiddenCharacterIds: ReadonlySet<string> | null | undefined,
): HiddenFlagPatch[] {
  const out: HiddenFlagPatch[] = [];
  for (const t of tokens) {
    if (!t.characterId) continue;
    const charHidden = !!hiddenCharacterIds?.has(t.characterId);
    if (charHidden && !t.hidden) {
      out.push({ tokenId: t.id, patch: { hidden: true, hiddenWithCharacter: true } });
    } else if (!charHidden && t.hidden && t.hiddenWithCharacter) {
      out.push({ tokenId: t.id, patch: { hidden: false, hiddenWithCharacter: false } });
    }
  }
  return out;
}

/** A token placed for a character arrives hidden when the character is hidden — any character, not only the DM's own
 *  (the 0.8.314 rule); never in a delve (no DM view there to reveal it from). */
export function placeHidden(
  charId: string,
  hiddenCharacterIds: ReadonlySet<string> | null | undefined,
  isDelve: boolean,
): boolean {
  if (isDelve) return false;
  return !!hiddenCharacterIds?.has(charId);
}
