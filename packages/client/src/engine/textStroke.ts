/**
 * 0.8.366 (wDgRX80n — "the 'Marked' symbol has little black lines coming up from the 'M'"): the outline drawn
 * round the map's text (condition pills, nameplates, damage numbers, labels). Pixi strokes text with the canvas default
 * MITER join, and at a sharp corner — the points of an M, a W, a V, an A — a miter runs out far past the letter: on the
 * condition pill's small bold "M" the black outline stood up as spikes above it. A round join follows the letter's corner.
 * Every stroked text on the map is drawn with this.
 */
export interface TextStroke { color: number; width: number; join: 'round' }
export function textStroke(color: number, width: number): TextStroke {
  return { color, width, join: 'round' };
}
