/**
 * 0.8.363 (liqqmrZq: "neither the health bar at the top of the screen nor the health bar on the VTT token shows
 * any indication of THP … a small bar appended to the end of the green bar would be my preference").
 *
 * One rule for every hit point bar that shows temporary hit points: the bar's full width is the larger of the creature's
 * maximum and what it has now with its temporary hit points; the hit points fill from the left and the temporary hit
 * points sit right after them, in blue. At full health a temp gain shortens the green a little so the blue fits; when
 * hurt, the blue fills part of the gap.
 */

export interface HpBarSegments {
  /** The hit point fill, 0..1 of the bar's width (negative hit points draw nothing). */
  hp: number;
  /** The temporary hit point segment's width, 0..1 of the bar; it starts where `hp` ends. */
  temp: number;
  /** The hit points as a fraction of the maximum, for the bar's colour (bloodied, low…); 0..1. */
  ratio: number;
}

/** Temporary hit points blue: the bar segment and the "+N" beside the numbers. */
export const TEMP_HP_COLOR = 0x4aa8ff;
export const TEMP_HP_CSS = '#4aa8ff';

export function hpBarSegments(currentHp: number | null | undefined, maxHp: number | null | undefined, tempHp?: number | null): HpBarSegments {
  const max = Math.max(0, maxHp ?? 0);
  const hp = Math.max(0, currentHp ?? 0);
  const temp = Math.max(0, Math.floor(tempHp ?? 0));
  if (max <= 0) return { hp: 0, temp: 0, ratio: 0 };
  const scale = Math.max(max, hp + temp);
  return {
    hp: Math.min(hp, max) / scale,
    temp: temp / scale,
    ratio: Math.max(0, Math.min(1, hp / max)),
  };
}
