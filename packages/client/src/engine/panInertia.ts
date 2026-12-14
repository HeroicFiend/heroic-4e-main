/**
 * 0.8.363 (yDWy27sz: "if I release the middle mouse button too quickly the map keeps scrolling for quite some
 * time, as if it has way too much momentum").
 *
 * The map's view came with pixi-viewport's `decelerate` plugin at its default (friction 0.98 per 16 ms frame, so a
 * released drag kept going for about three quarters of a second times its speed — several screens after a quick flick).
 * A mouse or pen drag now stops where it is let go: people pan with a mouse in several short strokes and judge each by
 * where it lands. A finger's fling keeps a short glide that dies away within a few frames, as a phone's lists do.
 */

/** Friction per 16 ms frame for a finger's fling: the glide covers about a sixth of a second of its speed. */
export const TOUCH_GLIDE_FRICTION = 0.9;
/** Below this speed (px per ms) the glide stops. */
export const TOUCH_GLIDE_MIN_SPEED = 0.05;

/** Does a drag begun with this pointer glide after it is let go? Only a finger's (an unknown pointer counts as a mouse). */
export function panGlides(pointerType: string | null | undefined): boolean {
  return pointerType === 'touch';
}

/** How far (px) a glide at `speed` px/ms travels with `friction` per 16 ms frame — the decelerate plugin's own sum. */
export function glideDistance(speed: number, friction: number): number {
  return (speed * 16) / -Math.log(friction);
}
