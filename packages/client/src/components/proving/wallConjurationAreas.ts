/**
 * 0.8.351 (lane T-WALLS): a WALL conjuration (the Chitine Web Crafter's Wall of Webs, the PC Wall of Fire) stands on
 * every square it was laid on — the engine kept only its first square before (engine/effects.ts `conjure`). The map
 * draws a conjuration as ONE ghost token on its top-left square (VttPage `provingSyncConjurationTokens`), so the rest
 * of the wall was invisible: a player walked into "Wall of Webs is in the way" with nothing on the board. A conjuration
 * of more than one square is also drawn as a tinted area with its card on hover / tap, like a zone.
 */
import type { PlayerView } from '@heroic4e/shared/combat/types.js';
import type { MapArea } from './delveFlowUi.js';

/** The conjuration ghost token's colour (VttPage `provingSyncConjurationTokens`). */
export const CONJURATION_COLOR = 0x9a86d8;

export function conjurationWallAreas(v: Pick<PlayerView, 'conjurations' | 'combatants'> | null | undefined): MapArea[] {
  if (!v) return [];
  const out: MapArea[] = [];
  for (const cj of v.conjurations ?? []) {
    if (cj.cells.length < 2) continue;
    const cells = cj.cells.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; }).filter(c => Number.isFinite(c.x) && Number.isFinite(c.y));
    if (cells.length < 2) continue;
    const owner = v.combatants.find(c => c.id === cj.ownerId)?.name ?? null;
    const detail = ['Conjuration', owner ? `made by ${owner}` : null, cj.attackable ? 'can be attacked' : null].filter(Boolean).join(' · ');
    out.push({ id: `conj:${cj.id}`, kind: 'zone', title: cj.label, detail, cells, color: CONJURATION_COLOR });
  }
  return out;
}
