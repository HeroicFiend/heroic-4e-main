/**
 * Zones & auras — pure rules helpers (Wave 4 Bet 1, phase 1).
 *
 * These target the VTT's EXISTING map-zone shape (engine ZoneEffect:
 * cells as "x,y" strings + the turn-aware extension fields) — structural
 * types here so shared/ never imports client engine types. Everything is
 * advisory math for the tracker and renderer: which cells a burst/aura
 * covers, whose turn-start surfaces a prompt, who is standing in what.
 * No damage application, no auto-deletion — the DM confirms everything.
 */

export interface Cell { x: number; y: number }

/** The lifecycle-relevant subset of a map zone (engine ZoneEffect). */
export interface ZoneLifecycle {
  id: string;
  label: string;
  cells: string[];
  durationType?: 'rounds' | 'endOfOwnerNext' | 'saveEnds' | 'sustain' | 'endOfEncounter';
  ownerCombatantId?: string;
  sustainAction?: 'minor' | 'move' | 'standard';
  lastSustainedRound?: number;
  roundPlaced?: number;
  description?: string;
  anchorTokenId?: string;
  auraRadius?: number;
}

export const cellKey = (x: number, y: number): string => `${x},${y}`;

/** Square burst/aura footprint (4e areas are squares — Chebyshev):
 *  radius 0 = 1 cell, radius 1 = 9 cells, radius 2 = 25. */
export function burstCells(center: Cell, radius: number): string[] {
  const out: string[] = [];
  const r = Math.max(0, Math.floor(radius));
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      out.push(cellKey(center.x + dx, center.y + dy));
    }
  }
  return out;
}

/** Aura footprint around a token occupying size×size cells at top-left
 *  (x,y): every cell within `radius` of ANY of the token's cells, token
 *  cells included (4e: an aura surrounds the whole creature). */
export function auraCells(tokenTopLeft: Cell, tokenSize: number, radius: number): string[] {
  const out = new Set<string>();
  const s = Math.max(1, Math.floor(tokenSize));
  const r = Math.max(0, Math.floor(radius));
  for (let x = tokenTopLeft.x - r; x < tokenTopLeft.x + s + r; x++) {
    for (let y = tokenTopLeft.y - r; y < tokenTopLeft.y + s + r; y++) {
      out.add(cellKey(x, y));
    }
  }
  return [...out];
}

export type ZoneExpiryState = 'endingThisTurn' | 'overdue' | 'unsustained';

export interface ZoneExpiryPrompt<Z extends ZoneLifecycle = ZoneLifecycle> {
  zone: Z;
  state: ZoneExpiryState;
}

/** Prompts due when the OWNER's turn starts in `round`:
 *  - endOfOwnerNext: placed round R → lives through the owner's next
 *    turn. At the start of that turn (R+1) it is 'endingThisTurn'; any
 *    later owner turn it still exists is 'overdue'.
 *  - sustain: must be sustained every round after placement; un-sustained
 *    for a full round → 'unsustained'.
 *  - rounds / saveEnds / endOfEncounter: never prompted here (the round
 *    counter, a save, or encounter end handles them). */
export function zoneExpiryPrompts<Z extends ZoneLifecycle>(
  zones: Z[] | undefined,
  ownerCombatantId: string,
  round: number,
): Array<ZoneExpiryPrompt<Z>> {
  const out: Array<ZoneExpiryPrompt<Z>> = [];
  for (const z of zones ?? []) {
    if (z.ownerCombatantId !== ownerCombatantId) continue;
    const placed = z.roundPlaced ?? 1;
    if (z.durationType === 'endOfOwnerNext') {
      if (round === placed + 1) out.push({ zone: z, state: 'endingThisTurn' });
      else if (round > placed + 1) out.push({ zone: z, state: 'overdue' });
    } else if (z.durationType === 'sustain') {
      const last = z.lastSustainedRound ?? placed;
      if (round > last + 1) out.push({ zone: z, state: 'unsustained' });
    }
  }
  return out;
}

/** Zones whose footprint contains any of the given cells — the
 *  turn-start "starts its turn in..." reminder for a token occupying
 *  size×size cells at top-left. */
export function zonesAtToken<Z extends ZoneLifecycle>(
  zones: Z[] | undefined,
  tokenTopLeft: Cell,
  tokenSize: number,
): Z[] {
  const mine = new Set<string>();
  const s = Math.max(1, Math.floor(tokenSize));
  for (let x = tokenTopLeft.x; x < tokenTopLeft.x + s; x++) {
    for (let y = tokenTopLeft.y; y < tokenTopLeft.y + s; y++) {
      mine.add(cellKey(x, y));
    }
  }
  return (zones ?? []).filter(z => z.cells.some(c => mine.has(c)));
}

/** Power-text hints → placement defaults. Matches "area burst 2",
 *  "wall 8", "aura 1"; returns null when the text names none. */
export function zoneHintFromText(text: string): { kind: 'zone' | 'aura'; shape: 'burst' | 'wall'; size: number } | null {
  const aura = /\baura\s+(\d{1,2})\b/i.exec(text);
  if (aura) return { kind: 'aura', shape: 'burst', size: Math.min(10, Number(aura[1])) };
  const wall = /\bwall\s+(\d{1,2})\b/i.exec(text);
  if (wall) return { kind: 'zone', shape: 'wall', size: Math.min(16, Number(wall[1])) };
  const burst = /\b(?:area\s+)?burst\s+(\d{1,2})\b/i.exec(text);
  if (burst && /\bzone\b/i.test(text)) return { kind: 'zone', shape: 'burst', size: Math.min(10, Number(burst[1])) };
  if (/\bzone\b/i.test(text)) return { kind: 'zone', shape: 'burst', size: 1 };
  return null;
}
