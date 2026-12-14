/**
 * 0.8.367 (lane C, UXThwgYD — "The VTT should have a persistent display of whichever combatant is active … There
 * should also be a 'Next' button on that bar … the DM *always* needs access to the 'Next' button so hiding it just means
 * extra steps to advance the combat").
 *
 * The turn bar over the campaign table's map: whose turn it is (every seat), the round, the DM's Next and a player's End my
 * turn on their own turn. One model for both kinds of fight at a campaign table:
 *
 *  - BY HAND: the table's initiative order (useInitiative). The name is what this seat reads for that creature — the
 *    token's own name (a player's screen holds the shown name on the token itself: useTokenSync `viewToken`), "Unknown
 *    creature" for a row the DM added hidden with no token, "Another creature" for a row whose token this seat
 *    was not sent. Next is the Initiative list's own (`nextTurn({ expectSeq })`): a press that lands after the turn moved
 *    on does nothing and says so. A player ends their own turn with `endMyTurn`, as the list's button does.
 *  - TABLE-RUN: the engine's view for this seat (names already masked per seat). The DM's Next ends the turn of the
 *    creature the bar shows through the engine (`EndTurn` for that creature); a press after the turn moved on is refused
 *    and said. A player's End my turn is the hero's own End my turn (the seat's action strip, with its just-begun guard).
 *
 * A practice delve has its own turn surfaces (the room card, the action banner) and no DM: no bar there.
 */

export type TurnBarKind = 'hand' | 'engine';

export interface TurnBarModel {
  kind: TurnBarKind;
  /** The name this seat reads for the creature whose turn it is. */
  name: string;
  round: number | null;
  /** The engine's id (table-run) or the order row's id (by hand) of the creature whose turn it is. */
  turnId: string;
  /** The by-hand order's turn counter at render (the Next press's stale guard). */
  turnSeq: number | null;
  /** It is this seat's own creature's turn (a player's End my turn shows only then). */
  mine: boolean;
  /** "Surprise round" while one runs (by hand). */
  surprise: boolean;
}

export interface HandRowLike {
  id: string; name: string; tokenId?: string | null; type?: string; ownerId?: string | null; charId?: string | null; isHidden?: boolean;
}
export interface HandEncounterLike {
  active?: boolean; round?: number; turnIndex?: number; turnSeq?: number; surpriseRound?: boolean; combatants?: readonly HandRowLike[];
}
export interface TurnBarViewer {
  isDm: boolean;
  uid: string | null;
  ownedTokenIds?: readonly string[];
  ownedCharIds?: readonly string[];
}

/** A row this viewer runs: their own row, a token they own (a companion), a character of theirs (InitiativeTracker's ownsRow). */
export function viewerOwnsRow(c: HandRowLike, v: TurnBarViewer): boolean {
  if (!v.uid) return false;
  if (c.ownerId && c.ownerId === v.uid) return true;
  if (c.tokenId && (v.ownedTokenIds ?? []).includes(c.tokenId)) return true;
  return !!c.charId && (v.ownedCharIds ?? []).includes(c.charId);
}

/** The bar for a fight run by hand (null: no fight under way). `tokenName` is this seat's name for a token it holds. */
export function handTurnBar(enc: HandEncounterLike | null | undefined, v: TurnBarViewer, tokenName: (tokenId: string) => string | null | undefined): TurnBarModel | null {
  if (!enc?.active) return null;
  const rows = enc.combatants ?? [];
  const cur = rows[enc.turnIndex ?? 0];
  if (!cur) return null;
  let name: string;
  if (cur.tokenId) {
    const own = tokenName(cur.tokenId);
    name = own ?? (v.isDm || cur.type === 'pc' ? cur.name : 'Another creature');
  } else {
    name = !v.isDm && cur.isHidden && cur.type !== 'pc' ? 'Unknown creature' : cur.name;
  }
  return {
    kind: 'hand', name, round: enc.round ?? null, turnId: cur.id, turnSeq: enc.turnSeq ?? 0,
    mine: !v.isDm && viewerOwnsRow(cur, v), surprise: !!enc.surpriseRound,
  };
}

export interface EngineViewLike {
  phase?: string; round?: number; turnId?: string | null; combatants?: ReadonlyArray<{ id: string; name: string }>;
}

/** The bar for a fight the table runs (null: not in combat). `mine` is the seat's own turn as the engine client says. */
export function engineTurnBar(view: EngineViewLike | null | undefined, mine: boolean): TurnBarModel | null {
  if (!view || (view.phase !== 'combat' && view.phase !== 'surprise') || !view.turnId) return null;
  const c = (view.combatants ?? []).find(x => x.id === view.turnId);
  return {
    kind: 'engine', name: c?.name ?? 'Another creature', round: view.round ?? null, turnId: view.turnId,
    turnSeq: null, mine, surprise: view.phase === 'surprise',
  };
}

/** The bar's headline: "Goblin Cutter's turn" / "Your turn — Aldric". */
export function turnBarWords(m: TurnBarModel): string {
  const possessive = /s$/i.test(m.name) ? `${m.name}'` : `${m.name}'s`;
  return m.mine ? `Your turn: ${m.name}` : `${possessive.charAt(0).toUpperCase()}${possessive.slice(1)} turn`;
}
