/**
 * 0.8.353 (U-VERIFY-TABLE, V-CTABLE2's found-not-fixed): when a DM's press on a token opens the monster (stat block)
 * panel.
 *
 * The press handler gated the panel on `!isProving`, and `isProving` is also true at a campaign table running "Run with
 * the engine" (VttPage `isProving = isDelve || tableEngineBlock.state === 'active'`). So during a table run a DM's
 * click on a monster only picked it on the engine panel; the monster panel never opened, and V-CTABLE2's routing of its
 * damage / healing / condition buttons into the engine (tableEngineVitalsEdit / tableEngineConditionEdit) could not be
 * reached from the map. A delve keeps the old rule: there is no DM seat and the monsters are the engine's.
 */
export interface MonsterPanelPress {
  isDm: boolean;
  /** A Proving Grounds delve (kind 'proving'); an engine-run campaign table is NOT a delve. */
  isDelve: boolean;
  /** The map tool in hand ('select' is the pointer). */
  tool: string;
  isPlayerControlled: boolean;
  hasStatBlock: boolean;
}

/** True when the press opens the monster panel: a DM with the pointer, on a creature with a stat block that is not a
 *  player's character (companions and DM-run PC-side creatures included), at any table that is not a delve — by hand
 *  or during an engine run. */
export function pressOpensMonsterPanel(p: MonsterPanelPress): boolean {
  return p.isDm && !p.isDelve && p.tool === 'select' && (!p.isPlayerControlled || p.hasStatBlock);
}

/**
 * 0.8.363 (Discord Nov 30): a DM's press on a hero — a player's character, or any player-controlled token
 * with no stat block — opens the Targets panel on it (vitals, damage / heal / temporary hit points / conditions), the
 * DM's way to heal a PC from the map. A delve has no DM seat. 0.8.366 (lane A, utils/tableAuthority): a fight the table
 * runs too — the panel's edits of a creature the fight seats go into the fight (it was by-hand tables only, one of the
 * gates that left the DM with no way to touch a hero for the length of the fight). `isProving` is kept in the signature
 * for the callers and no longer decides.
 */
export function pressOpensHeroCard(p: { isDm: boolean; isDelve: boolean; isProving: boolean; tool: string; isHero: boolean; hasStatBlock: boolean }): boolean {
  return p.isDm && !p.isDelve && p.tool === 'select' && p.isHero && !p.hasStatBlock;
}

/**
 * 0.8.366 (6pbV63WI): a player's FINGER on a creature at a campaign table run by hand opens the creature's
 * pop-up and marks nothing. A tap used to mark it as a target (the mouse's click-to-mark, 0.8.29x), so a double tap for
 * the pop-up marked, unmarked and marked again, and the "what marking means" bar (0.8.365) covered the map. Targets are
 * marked in the power's own targeting step (the card's Target). The mouse keeps click-to-mark; a delve and a table the
 * engine runs keep their tap (it fills their Targets panel, the place their cards roll from).
 */
export function touchTapOpensPopup(p: { isProving: boolean; pointerType: string }): boolean {
  return !p.isProving && p.pointerType === 'touch';
}
