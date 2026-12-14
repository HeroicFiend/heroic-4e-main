/**
 * 0.8.353 (lane O-ITEMS2, plan decision 11): the map's LIGHT shading, read from the engine's own light layer.
 *
 * The engine judges dim light and darkness per square (`@heroic4e/shared/combat/lightVision1106.ts`): dim light conceals a
 * creature from a viewer without low-light vision, darkness totally from one without darkvision. This helper answers
 * the map's question with the same functions — which squares of the seat's view read as dim or dark FOR THE PARTY'S BEST
 * VISION (a dwarf's low-light vision lights the dim squares for the table it shares, a drow's darkvision the dark ones) —
 * so the drawing (the fog layer's owner: lanes T-FOG / V-SIGHT-SEAT2) can tint them without a second rule.
 *
 * Darkness does not block line of sight (RC p.220-221: it hides what is IN it); a zone that also "blocks line of sight"
 * keeps its sight flags (`sightZonesOf`) and the fog's own lines.
 */
import { concealmentOfLight, lightAt, lightLayerOf, type LightLayer, type VisionKind } from '@heroic4e/shared/combat/lightVision1106.js';
import type { PlayerView } from '@heroic4e/shared/combat/types.js';

/** The best vision among the creatures the party sees with (the seat's own heroes and companions): darkvision over
 *  low-light vision over normal. */
export function partyVisionOf(combatants: ReadonlyArray<Pick<PlayerView['combatants'][number], 'side' | 'vision'>> | null | undefined, side: string = 'party'): VisionKind {
  let best: VisionKind = 'normal';
  for (const c of combatants ?? []) {
    if (c.side !== side) continue;
    if (c.vision === 'darkvision') return 'darkvision';
    if (c.vision === 'lowLight') best = 'lowLight';
  }
  return best;
}

/** The view's light layer (the map's dim-light and darkness squares, then the zones' own light). */
export function viewLightLayer(view: Pick<PlayerView, 'battlefield' | 'zones'> | null | undefined): LightLayer {
  return lightLayerOf(view?.battlefield ?? {}, (view?.zones ?? []).map(z => ({ cells: z.cells, ownerId: z.ownerId, effects: { ...(z.light ? { light: z.light } : {}), ...(z.exceptOwner ? { exceptOwner: true } : {}) } })));
}

/**
 * The squares the party sees poorly: `dim` — partial concealment for a creature standing there (dim light and no
 * low-light vision); `dark` — total concealment (darkness and no darkvision). `viewerId` = a seat's own creature whose
 * exemptions count (the maker of a zone that "can see perfectly" in it). Squares the party sees normally are in neither.
 */
export function lightShadeOf(view: Pick<PlayerView, 'battlefield' | 'zones'> | null | undefined, vision: VisionKind, viewerId?: string): { dim: string[]; dark: string[] } {
  const layer = viewLightLayer(view);
  const dim: string[] = [];
  const dark: string[] = [];
  for (const key of layer.levels.keys()) {
    const got = concealmentOfLight(lightAt(layer, key, viewerId), vision);
    if (got === 'total') dark.push(key);
    else if (got === 'partial') dim.push(key);
  }
  return { dim, dark };
}
