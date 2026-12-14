/**
 * 3D dice themes (a user's wave 3): colorsets for dice-box-threejs.
 *
 * Everything uses texture "none" — the library resolves texture paths
 * relative to the CURRENT PAGE URL, which 404s on nested SPA routes
 * (/campaign/x/vtt), so flat colors are the reliable v1. Palettes for
 * the damage types are lifted from the library's own "Damage Types"
 * colorsets minus the textures.
 *
 * Preferences are per-browser (localStorage), like the flavor prefixes.
 */

export interface DiceColorset {
  name: string;
  foreground: string;            // number/pip color
  background: string | string[]; // die body (arrays vary per die)
  outline: string;
  edge?: string;
  texture: string;               // always "none" for now
  material: string;
}

const solid = (name: string, fg: string, bg: string | string[], outline = 'black', material = 'plastic'): DiceColorset =>
  ({ name, foreground: fg, background: bg, outline, texture: 'none', material });

/** User-pickable base themes (used when a roll has no damage type). */
export const DICE_THEMES: Record<string, DiceColorset> = {
  arcane:   solid('Arcane', '#e8dff5', ['#3b2a5e', '#4a3573', '#584088', '#2d2048'], 'black', 'glass'),
  classic:  solid('Classic', '#111111', '#f4efe6'),
  obsidian: solid('Obsidian', '#e8e8e8', ['#1a1a1e', '#232329', '#2c2c34'], '#000000', 'metal'),
  crimson:  solid('Crimson', '#f5e6c8', ['#5e1212', '#7a1a1a', '#8f2020'], 'black'),
  emerald:  solid('Emerald', '#eafff2', ['#0f4d2e', '#166b40', '#1d8a52'], 'black', 'glass'),
  gold:     solid('Gold', '#3b2a08', ['#c9a227', '#e0b93e', '#f0cf62'], '#6b5510', 'metal'),
  sea:      solid('Sea', '#dff6ff', ['#0b3a5e', '#0e4a78', '#125e99'], 'black', 'glass'),
  bone:     solid('Bone', '#4a3b28', ['#e8ddc4', '#f2ead6'], '#8a7a5c'),
};

export type DiceThemeId = keyof typeof DICE_THEMES;

/** Damage-type palettes (the maintainer: "yellow for electric, red for fire"). */
export const DAMAGE_DICE_COLORS: Record<string, DiceColorset> = {
  fire:      solid('Fire', '#f8d84f', ['#f9b02d', '#f43c04', '#910200', '#4c1009']),
  cold:      solid('Cold', '#60E9FF', ['#214fa3', '#3c6ac1', '#0b56e2', '#09317a'], 'black', 'glass'),
  lightning: solid('Lightning', '#1c1c1c', ['#f5e63d', '#f7d002', '#e3b600'], '#7a6a00', 'metal'),
  thunder:   solid('Thunder', '#e8e8ff', ['#1e2340', '#2a3157', '#39426e'], 'black'),
  acid:      solid('Acid', '#0e2a0e', ['#a6ff00', '#7ad400', '#57aa00'], '#2c5c00', 'glass'),
  poison:    solid('Poison', '#D6A8FF', ['#313866', '#504099', '#934fc3', '#c949fc'], 'black'),
  necrotic:  solid('Necrotic', '#bfaecc', ['#100a14', '#1f1428', '#2e1e3c'], '#000000'),
  radiant:   solid('Radiant', '#8a6a00', ['#fff7d6', '#ffe9a3', '#ffd76b'], '#c9a227', 'glass'),
  psychic:   solid('Psychic', '#ffe6fb', ['#7a1f66', '#a02988', '#c433aa'], 'black', 'glass'),
  force:     solid('Force', '#0a2e33', ['#7ef4ff', '#4fd8e8', '#2ab7c9'], '#0e6a77', 'glass'),
};

// ── Preferences (per-browser) ───────────────────────────────────────────────

const K_ENABLED = 'heroic4e_dice3d_on';
const K_DMGCOLOR = 'heroic4e_dice3d_damage_colors';
const K_THEME = 'heroic4e_dice3d_theme';
const K_QUICK = 'heroic4e_dice3d_quick';

/** 3D dice default ON — but respect OS reduced-motion the first time. */
export function dice3dEnabled(): boolean {
  const v = localStorage.getItem(K_ENABLED);
  if (v != null) return v === '1';
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
}
export function setDice3dEnabled(on: boolean): void {
  localStorage.setItem(K_ENABLED, on ? '1' : '0');
}

/** Quick dice (attack+damage in series reads slow at the table) —
 *  shorter linger and settle cap. Default OFF; the full theater stays
 *  the default experience. */
export function quickDiceEnabled(): boolean {
  return localStorage.getItem(K_QUICK) === '1';
}
export function setQuickDiceEnabled(on: boolean): void {
  localStorage.setItem(K_QUICK, on ? '1' : '0');
}

export function damageColorsEnabled(): boolean {
  return localStorage.getItem(K_DMGCOLOR) !== '0'; // default ON
}
export function setDamageColorsEnabled(on: boolean): void {
  localStorage.setItem(K_DMGCOLOR, on ? '1' : '0');
}

export function diceTheme(): DiceThemeId {
  const v = localStorage.getItem(K_THEME) as DiceThemeId | null;
  return v && DICE_THEMES[v] ? v : 'arcane';
}
export function setDiceTheme(id: DiceThemeId): void {
  localStorage.setItem(K_THEME, id);
}

/** The colorset a roll should use. */
export function colorsetFor(damageType: string | null | undefined): DiceColorset {
  if (damageType && damageColorsEnabled()) {
    const c = DAMAGE_DICE_COLORS[damageType.toLowerCase()];
    if (c) return c;
  }
  return DICE_THEMES[diceTheme()];
}
