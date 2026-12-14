/**
 * 0.8.353 (O-OPS-C): the session HUD's HP tint without color-mix() where the browser lacks it (Safari 16.0–16.1,
 * Chrome < 111). An inline style cannot carry an @supports fallback (the stylesheets get one from
 * packages/client/scripts/postcss-color-mix-fallback.mjs), so the HUD asks once and, without color-mix, draws the HP
 * fill as a 3px full-colour line along the bottom edge instead of the 30% tint (which there rendered as nothing).
 */

let cached: boolean | null = null;

/** Does this browser understand color-mix()? (No CSS object, e.g. tests: assume yes, the current behaviour.) */
export function supportsColorMix(): boolean {
  if (cached != null) return cached;
  try {
    cached = typeof CSS === 'undefined' || typeof CSS.supports !== 'function'
      ? true
      : CSS.supports('color', 'color-mix(in srgb, currentColor 30%, transparent)');
  } catch {
    cached = true;
  }
  return cached;
}

export function hpStripStyle(color: string, pct: number, colorMix: boolean = supportsColorMix()): string {
  if (colorMix) {
    return `background: linear-gradient(to right, color-mix(in srgb, ${color} 30%, transparent) ${pct}%, transparent ${pct}%)`;
  }
  return `background: linear-gradient(to right, ${color} ${pct}%, transparent ${pct}%) bottom / 100% 3px no-repeat`;
}
