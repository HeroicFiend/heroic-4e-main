/**
 * 0.8.353 (lane O-ITEMS2, plan decision 11) — LIGHT AND VISION.
 *
 * The Rules Compendium (p. 220-221, "Light" / "Vision and Special Senses") puts every square in one of three lights:
 *   - BRIGHT light — nothing obscured;
 *   - DIM light   — lightly obscured: a creature in it has (partial) concealment from a viewer WITHOUT low-light vision;
 *   - DARKNESS    — totally obscured: a creature in it has total concealment from a viewer WITHOUT darkvision.
 * Low-light vision ignores dim light; darkvision ignores dim light and darkness. Blindsight and tremorsense perceive
 * through both (the callers keep that rule: `specialSenseSees(...).obscured`).
 *
 * The sight layer is built per square from:
 *   - the map's own layer (`Battlefield.dimLight` / `Battlefield.darkness`; absent = all bright — the delve generator's
 *     rooms stay bright until a generator feature says otherwise);
 *   - the zones standing on the board (`ZoneEffects.light`: "a zone of darkness", "a zone of dim light", "a zone of bright
 *     light"; an aura's light is not read: auras are not in the terrain) — conjurations that make light or darkness are zones in the engine too.
 * Precedence on one square: a zone of darkness (magical darkness, "no light can penetrate") over a zone of bright light,
 * over a zone of dim light, over the map's layer. A zone of dim light over a bright square dims it (Twilight Torch); a
 * zone of bright light over a dim or dark square of the map lights it.
 *
 * What is NOT this layer: a square a card calls "lightly / heavily / totally obscured" (fog, smoke, foliage) keeps the
 * zone's concealment flags (effectText.ts) — those obscure every viewer whatever its vision, as the RC says. Light-
 * shedding creatures and objects ("sheds bright light in a 5-square radius") are not modelled (on a map that is all
 * bright they change nothing).
 *
 * This file imports nothing at runtime from geometry.ts (geometry imports `lightLayerOf` from here).
 */
import type { Combatant, ZoneEffects } from './types.js';

export type LightLevel = 'bright' | 'dim' | 'dark';
export type VisionKind = 'normal' | 'lowLight' | 'darkvision';
export type LightConcealment = 'none' | 'partial' | 'total';

/** The fields of a battlefield the layer reads (a full `Battlefield` and the seat view's battlefield both carry them). */
export interface LightSource { dimLight?: readonly string[]; darkness?: readonly string[] }
/** The fields of a zone the layer reads (`TerrainZone` and the seat view's zone both carry them). */
export interface LightZone { cells: readonly string[]; ownerId?: string | null; effects: Pick<ZoneEffects, 'light' | 'exceptOwner'> }

/** The squares not in bright light (`levels`; absent = bright) and, per square, the creatures the zone that set its light
 *  does not hinder (`exempt` — "You can see perfectly in this area of dim light or darkness", Shadowdance Armor; "You are
 *  immune to these effects"). */
export interface LightLayer { levels: Map<string, LightLevel>; exempt: Map<string, Set<string>> }

const RANK: Record<LightLevel, number> = { bright: 0, dim: 1, dark: 2 };

/**
 * The squares that are NOT in bright light, with their light. A square absent from the map is bright. Built once per
 * terrain (geometry.ts `buildTerrain` keeps it as `Terrain.light`).
 */
export function lightLayerOf(bf: LightSource, zones: readonly LightZone[] = []): LightLayer {
  const levels = new Map<string, LightLevel>();
  const exempt = new Map<string, Set<string>>();
  for (const k of bf.dimLight ?? []) levels.set(k, 'dim');
  for (const k of bf.darkness ?? []) levels.set(k, 'dark');
  if (!zones.some(z => z.effects.light)) return { levels, exempt };
  // Zones in the precedence order: dim, then bright (lights what dim and the map left), then dark (wins). A square's
  // exemptions are those of the zones of the level that won it; two such zones exempt only a creature both exempt.
  for (const want of ['dim', 'bright', 'dark'] as const) {
    const setHere = new Set<string>();
    for (const z of zones) {
      if (z.effects.light !== want) continue;
      const mine = z.effects.exceptOwner && z.ownerId ? [z.ownerId] : [];
      for (const k of z.cells) {
        if (want === 'bright') { levels.delete(k); exempt.delete(k); continue; }
        levels.set(k, want);
        if (!setHere.has(k)) { setHere.add(k); if (mine.length) exempt.set(k, new Set(mine)); else exempt.delete(k); continue; }
        const prior = exempt.get(k);
        if (prior) for (const id of [...prior]) if (!mine.includes(id)) prior.delete(id);
      }
    }
  }
  return { levels, exempt };
}

/** The light on one square of a built layer for this viewer (absent = bright; a square whose zone exempts the viewer is
 *  bright to it). */
export function lightAt(layer: LightLayer | undefined, key: string, viewerId?: string): LightLevel {
  const level = layer?.levels.get(key) ?? 'bright';
  if (level !== 'bright' && viewerId && layer?.exempt.get(key)?.has(viewerId)) return 'bright';
  return level;
}

/**
 * How the creature sees in poor light: darkvision from its Senses line / race (`Passives.vision`), from a trait a card
 * grants for good ("You gain darkvision" — the `darkvision` trait), or from a condition that grants it for a while
 * (`custom` with `data.grantsTrait === 'darkvision'`, Unseelie Eyes); low-light vision from the Senses line / race.
 */
export function visionOf(c: Pick<Combatant, 'passives' | 'conditions'>): VisionKind {
  if (c.passives.vision === 'darkvision' || c.passives.traits.includes('darkvision')) return 'darkvision';
  if (c.conditions.some(x => x.kind === 'custom' && x.data?.grantsTrait === 'darkvision')) return 'darkvision';
  return c.passives.vision === 'lowLight' ? 'lowLight' : 'normal';
}

/** The concealment a square's light gives a creature in it, against a viewer with this vision (RC p.220-221). */
export function concealmentOfLight(level: LightLevel, vision: VisionKind): LightConcealment {
  if (level === 'dark') return vision === 'darkvision' ? 'none' : 'total';
  if (level === 'dim') return vision === 'normal' ? 'partial' : 'none';
  return 'none';
}

/**
 * The concealment the light gives `subject` against `viewer`: judged per square of the subject's space, the BEST square
 * for the viewer (a Large creature with one square in bright light is seen there — the 0.8.331 per-square reading of
 * obscured squares, PHB p.273). Special senses that see through obscurement are the caller's rule.
 */
export function lightConcealment(layer: LightLayer | undefined, viewer: Pick<Combatant, 'id' | 'passives' | 'conditions'>,
  subject: Pick<Combatant, 'pos' | 'sizeCells'>): LightConcealment {
  if (!layer || layer.levels.size === 0) return 'none';
  const vision = visionOf(viewer);
  let best: LightConcealment = 'total';
  for (let dx = 0; dx < subject.sizeCells; dx++) {
    for (let dy = 0; dy < subject.sizeCells; dy++) {
      const got = concealmentOfLight(lightAt(layer, `${subject.pos.x + dx},${subject.pos.y + dy}`, viewer.id), vision);
      if (got === 'none') return 'none';
      if (got === 'partial') best = 'partial';
    }
  }
  return best;
}

/** The worse of two concealments ('total' > 'partial' > 'none'). */
export function worseConcealment(a: LightConcealment, b: LightConcealment): LightConcealment {
  const r = (x: LightConcealment): number => (x === 'total' ? 2 : x === 'partial' ? 1 : 0);
  return r(a) >= r(b) ? a : b;
}

/** The darker of two lights. */
export function darkerLight(a: LightLevel, b: LightLevel): LightLevel { return RANK[a] >= RANK[b] ? a : b; }

/**
 * A monster's Senses line ("Perception +11; Darkvision", "low-light vision") or a race's Vision field ("Low-light",
 * "Darkvision", "Normal") → its vision; null when it names neither.
 */
export function visionFromText(text: string | readonly string[] | null | undefined): 'lowLight' | 'darkvision' | null {
  const s = (Array.isArray(text) ? text.join('; ') : String(text ?? '')).toLowerCase();
  if (/\bdarkvision\b/.test(s)) return 'darkvision';
  if (/\blow[-\s]?light\b/.test(s)) return 'lowLight';
  return null;
}

/**
 * The zone clause's light — "creates a zone of darkness", "a cloud of darkness", "a wall of darkness", "the zone is
 * darkness"; "a zone of dim light", "the zone is dim light"; "a zone of bright light", "squares in the zone are brightly
 * lit". Null when the clause names no light of the zone's own: a creature or object that "sheds bright light" is not the
 * zone's, and an AURA's light ("The aura is brightly lit" — Dispel the Darkness, White Well Invocation) is not read: auras
 * are not in the terrain the light layer is built from, so reading it would claim a rule the engine does not play.
 */
export function zoneLightOf(clause: string): LightLevel | null {
  const s = clause.replace(/\s+/g, ' ').trim();
  if (/\baura\b/i.test(s)) return null;
  // A power named after its darkness ("your cloud of darkness power" — Dark Retreat) and a place a teleport must end in
  // ("the destination space must be an area of dim light or darkness" — Dancing Shadows) are not a zone's light.
  if (/\bof (?:darkness|dim light|bright light) power\b|\bdestination\b|\bmust be\b/i.test(s)) return null;
  if (/\bsheds?\b|\bemits?\b|\bradiates?\b|\bshines?\b|\billuminated?\b/i.test(s) && !/\bzone\b/i.test(s)) return null;
  if (/\b(?:zone|cloud|wall|area|field|sphere|veil) of (?:pure,? )?(?:magical )?darkness\b|\b(?:zone|cloud|wall|area) is (?:filled with )?(?:magical )?darkness\b|\bsquares? (?:in|within|inside) the (?:zone|wall) (?:is|are) (?:dark|darkness)\b/i.test(s)) return 'dark';
  if (/\b(?:zone|cloud|area) of dim light\b|\bzone is (?:filled with )?dim light\b|\bsquares? (?:in|within|inside) the zone (?:is|are) (?:in )?dim light\b/i.test(s)) return 'dim';
  if (/\b(?:zone|area) of bright light\b|\bzone is (?:filled with )?bright light\b|\bzone is brightly lit\b|\bsquares? (?:in|within|inside) the zone (?:is|are) brightly lit\b/i.test(s)) return 'bright';
  return null;
}
