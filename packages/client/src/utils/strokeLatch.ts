/**
 * 0.8.351 (T-TOUCH, 85114FjKwyEp3VtD4ouQ): when a token stroke on the canvas is over.
 *
 * A token press sets the page's drag latch (`dragTokenId`), which holds the fog still (`suspendLoS`), pauses one-finger
 * panning and waits for that finger's release. On a phone the release can fail to come: the browser drops the touch,
 * the app is switched away mid-stroke. In a touch rebuild of the reporter's teleport the latch stayed set for good: the fog stopped
 * following the hero, one-finger panning stayed off, and the NEXT tap anywhere on the map was read as that stroke's
 * drop (a Move from where it began, "That drag will spend your standard action"), while the hero was drawn back on
 * the stroke's starting square, a square from where the engine had him.
 */

/** A new press while a stroke is still live: that stroke's release never came, so it is put down (not dropped). */
export function staleStrokeOnPress(dragTokenId: string | null, _capturedPointerId: number | null, _pointerId: number): boolean {
  return dragTokenId !== null;
}

/** A release by a pointer other than the one the live stroke captured (a second finger): not this stroke's drop. */
export function releaseIsForeign(dragTokenId: string | null, capturedPointerId: number | null, pointerId: number): boolean {
  return dragTokenId !== null && capturedPointerId !== null && pointerId !== capturedPointerId;
}

export interface LatchCell { x: number; y: number }

/**
 * 0.8.353 (T-TOUCH2, 85114FjKwyEp3VtD4ouQ): the engine moved the token out from under a live stroke.
 *
 * A delve stroke is judged from the square it began on. When the engine's square for that token stops being that
 * square while the stroke is still live (a move window that timed out and let the engine pick, a push, a slide),
 * the stroke is stale: its release would be a Move from a square the engine no longer has, refused, and the refusal
 * snapped the token back to the stroke's start — the hero drawn on (10,26) while the engine had (9,25), until some
 * later batch moved him. Null engine square (no engine, or a token the engine does not place) is never stale.
 */
export function strokeOutrunByEngine(start: LatchCell | null, engineSquare: LatchCell | null): boolean {
  if (!start || !engineSquare) return false;
  return start.x !== engineSquare.x || start.y !== engineSquare.y;
}

/** Where a delve token is put down or snapped back to: the engine's square when the engine places it, else `fallback`. */
export function putDownSquare(engineSquare: LatchCell | null, fallback: LatchCell): LatchCell {
  return engineSquare ? { x: engineSquare.x, y: engineSquare.y } : { x: fallback.x, y: fallback.y };
}

/**
 * 0.8.353 (T-TOUCH2): the square a session snapshot of a token must land on in the tab that runs a delve's engine.
 * The token listener applied any echo it did not suppress (it suppresses one per write, and a walk writes several), so a
 * late echo of an earlier walk put the hero back on a square of it for seconds while the engine had moved on — in a
 * desktop rebuild of a user's room the hero was drawn on (15,28) with the engine at (10,26), and Center centred on
 * the stale square. The engine's square is the truth there; a creature away on another floor, removed, or under the
 * finger's own live stroke is left to the snapshot.
 */
export function enginePinFor(
  c: { pos: LatchCell; kind?: string; status?: { away?: unknown; removed?: unknown } } | null | undefined,
  stroking: boolean,
): LatchCell | null {
  if (!c || stroking || c.kind === 'object' || c.status?.away != null || c.status?.removed) return null;
  return { x: c.pos.x, y: c.pos.y };
}
