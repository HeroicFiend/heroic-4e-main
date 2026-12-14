/**
 * Adventure Packs (roadmap B7) — one portable file for a whole adventure.
 *
 * "Upload all the parts of a pre-built adventure and just run it"
 * (the maintainer, 2026-08-08). A pack bundles maps (native EditorMapData,
 * background images embedded as data URLs), encounter/challenge/trap
 * prep docs, and the scene plan that wires them together. Internal
 * references use LOCAL ids ("map-1", "prep-2"); the importer recreates
 * everything under the importing DM and rewires the scenes.
 *
 * Pure module: building, sniffing, and ref remapping. The UI layer owns
 * Firestore reads/writes and file I/O.
 */
import type { PlannedScene, FirestorePlannedScene } from '@heroic4e/shared';
import type { EditorMapData } from '../api/editorMaps.js';

export const ADVENTURE_FORMAT = 'heroic4e-adventure';

export interface PackPrepDoc {
  localId: string;
  kind: 'encounter' | 'skillChallenge' | 'trap';
  name: string;
  payload: Record<string, unknown>;
}

export interface PackScene {
  order: number;
  title: string;
  notes: string;
  readAloud: string;
  /** Local refs into the pack ("map-1", "prep-3") — never real doc ids. */
  mapRef: string | null;
  encounterRef: string | null;
  challengeRef: string | null;
  trapRef: string | null;
}

export interface AdventurePack {
  format: typeof ADVENTURE_FORMAT;
  version: 1;
  meta: {
    name: string;
    author: string;
    description: string;
    exportedAt: string;
    /** Site version that wrote the pack (debugging aid, not a gate). */
    appVersion?: string;
  };
  maps: Array<{ localId: string; data: EditorMapData }>;
  prep: PackPrepDoc[];
  scenes: PackScene[];
}

/** Cheap structural sniff for dropped/picked files. */
export function isAdventurePack(json: unknown): json is AdventurePack {
  const j = json as AdventurePack | null;
  return !!j && typeof j === 'object'
    && j.format === ADVENTURE_FORMAT
    && Array.isArray(j.maps) && Array.isArray(j.prep) && Array.isArray(j.scenes);
}

export interface BuildInput {
  meta: { name: string; author: string; description: string; appVersion?: string };
  scenes: FirestorePlannedScene[];
  /** Resolved content for every id the scenes reference. Missing entries
   *  are tolerated — the scene keeps its title but drops the dangling ref
   *  (a pack must never fail to build because one encounter was deleted). */
  maps: Map<string, EditorMapData>;
  prepDocs: Map<string, { kind: PackPrepDoc['kind']; name: string; payload: Record<string, unknown> }>;
  exportedAt: string;
}

/** Gather scenes + referenced content into a pack with local ids. */
export function buildAdventurePack(input: BuildInput): AdventurePack {
  const mapLocal = new Map<string, string>();
  const prepLocal = new Map<string, string>();
  const maps: AdventurePack['maps'] = [];
  const prep: PackPrepDoc[] = [];

  const localForMap = (id: string | null): string | null => {
    if (!id) return null;
    if (mapLocal.has(id)) return mapLocal.get(id)!;
    const data = input.maps.get(id);
    if (!data) return null; // dangling — drop the ref, keep the scene
    const localId = `map-${maps.length + 1}`;
    mapLocal.set(id, localId);
    maps.push({ localId, data });
    return localId;
  };

  const localForPrep = (id: string | null): string | null => {
    if (!id) return null;
    if (prepLocal.has(id)) return prepLocal.get(id)!;
    const doc = input.prepDocs.get(id);
    if (!doc) return null;
    const localId = `prep-${prep.length + 1}`;
    prepLocal.set(id, localId);
    prep.push({ localId, kind: doc.kind, name: doc.name, payload: doc.payload });
    return localId;
  };

  const scenes: PackScene[] = input.scenes.map(s => ({
    order: s.order,
    title: s.title,
    notes: s.notes,
    readAloud: s.readAloud,
    mapRef: localForMap(s.mapId),
    encounterRef: localForPrep(s.encounterId),
    challengeRef: localForPrep(s.challengeId),
    trapRef: localForPrep(s.trapId),
  }));

  return {
    format: ADVENTURE_FORMAT,
    version: 1,
    meta: { ...input.meta, exportedAt: input.exportedAt },
    maps,
    prep,
    scenes,
  };
}

/** What an import will create — for the confirm dialog. */
export function describePack(pack: AdventurePack): {
  name: string; maps: number; encounters: number; challenges: number; traps: number; scenes: number;
} {
  return {
    name: pack.meta?.name || 'Untitled adventure',
    maps: pack.maps.length,
    encounters: pack.prep.filter(p => p.kind === 'encounter').length,
    challenges: pack.prep.filter(p => p.kind === 'skillChallenge').length,
    traps: pack.prep.filter(p => p.kind === 'trap').length,
    scenes: pack.scenes.length,
  };
}

/** Rewire a pack's scenes onto the REAL ids the importer created.
 *  `orderBase` appends after any scenes the campaign already has. */
export function remapScenes(
  pack: AdventurePack,
  created: { maps: Map<string, { id: string; name: string }>; prep: Map<string, { id: string; name: string }> },
  orderBase: number,
): Array<Omit<PlannedScene, 'updatedAt'>> {
  return pack.scenes.map((s, i) => {
    const m = s.mapRef ? created.maps.get(s.mapRef) ?? null : null;
    const enc = s.encounterRef ? created.prep.get(s.encounterRef) ?? null : null;
    const ch = s.challengeRef ? created.prep.get(s.challengeRef) ?? null : null;
    const tr = s.trapRef ? created.prep.get(s.trapRef) ?? null : null;
    return {
      order: orderBase + (i + 1) * 10,
      title: s.title,
      notes: s.notes ?? '',
      readAloud: s.readAloud ?? '',
      mapId: m?.id ?? null, mapName: m?.name ?? null,
      encounterId: enc?.id ?? null, encounterName: enc?.name ?? null,
      challengeId: ch?.id ?? null, challengeName: ch?.name ?? null,
      trapId: tr?.id ?? null, trapName: tr?.name ?? null,
      status: 'pending' as const,
    };
  });
}
