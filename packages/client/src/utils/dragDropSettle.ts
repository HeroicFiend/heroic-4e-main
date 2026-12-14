/**
 * 0.8.350 (lane D-OPEN2; tracker mlwAXAnnjTOnllnFflg0): where a token drag lands is
 * where the DRAG put the token, not wherever something else wrote the token's square while the finger was down.
 *
 * The map's token drag reads its drop from the token's own x/y at release. Other writers move that same store token
 * during a press: the session listener applies any snapshot it does not suppress (a late, queued write of an earlier
 * walk — on a slow link the token writes ran tens of seconds behind the fight), and the engine mirror re-asserts the
 * engine's square. So a press on your own hero that straddled one of those writes was read as a drag to the square
 * the write named: in the reported run, a Move from the hero's square to a corridor square the hero had walked through 50 seconds
 * earlier (21 squares, refused against speed 6), with no drag by the player.
 *
 * The drag's own last cell (set on press and on every pointer move) is the drop. A press that never moved the
 * pointer off its starting cell is a tap, never a move; the token then rests on the engine's square in a delve (the
 * truth), or wherever the newest writer put it on an ordinary table (a DM moving it is real there).
 */

export interface Cell { x: number; y: number }

/** The last cell the drag itself put a token on, keyed by the token, so a stale record of another drag never counts. */
export interface DragCell extends Cell { id: string }

export interface DropSettle {
  /** The square the token should stand on now (before the drop's own rules run). */
  at: Cell;
  /** True when the drag moved the token off its starting cell: judge a move from `start` to `at`. False = a tap. */
  moved: boolean;
  /** Something other than the drag moved the token during the press (an echo, a mirror write). */
  displaced: boolean;
}

const same = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y;

export function settleDragDrop(args: {
  /** Where the press began (the token's square at pointerdown). */
  start: Cell;
  /** The drag's own last cell for this token; null when no record (treated as never moved). */
  dragCell: DragCell | null;
  tokenId: string;
  /** The token's square in the store right now. */
  tokenNow: Cell;
  /** A delve's engine square for this token (the truth); null outside a delve or for a token the engine does not place. */
  engineSquare?: Cell | null;
}): DropSettle {
  const drag: Cell = args.dragCell && args.dragCell.id === args.tokenId ? { x: args.dragCell.x, y: args.dragCell.y } : { ...args.start };
  const displaced = !same(args.tokenNow, drag);
  const moved = !same(drag, args.start);
  if (moved) return { at: drag, moved, displaced };
  const rest = args.engineSquare ?? args.tokenNow;
  return { at: { x: rest.x, y: rest.y }, moved: false, displaced };
}
