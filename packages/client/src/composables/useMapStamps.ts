/**
 * useMapStamps — reusable map chunks ("stamps"/prefabs).
 *
 * Capture a rect of the map (tiles, walls, doors, objects, terrain markers,
 * elevations) as a named stamp saved per user; paste it anywhere on any
 * map/floor. Shared reactive state between StampTool and StampsPanel.
 */
import { ref } from 'vue';
import {
  collection, addDoc, deleteDoc, doc, getDocs, query, orderBy, limit,
} from 'firebase/firestore';
import { getDb, useFirebaseAuth } from '../firebase.js';
import type { WallSegment, DoorSegment, PlacedObject, TerrainMarker } from '../engine/types.js';

export interface MapStamp {
  id?: string;
  name: string;
  w: number; h: number; // size in cells
  tiles: Record<string, string>;          // relative "x,y" → terrain
  walls: WallSegment[];                   // relative world px
  doors: DoorSegment[];
  objects: PlacedObject[];
  terrainMarkers: TerrainMarker[];        // relative cells
  elevations: Record<string, number>;
  createdAt: number;
}

const stamps = ref<MapStamp[]>([]);
const loaded = ref(false);
/** 'capture' = drag a region to save; 'paste' = click to place the armed stamp. */
const mode = ref<'capture' | 'paste'>('capture');
const armed = ref<MapStamp | null>(null);

function stampsRef() {
  const uid = useFirebaseAuth().currentUser.value?.uid;
  if (!uid) throw new Error('Sign in to use stamps');
  return collection(getDb(), 'users', uid, 'mapStamps');
}

export function useMapStamps() {
  async function load(force = false): Promise<void> {
    if (loaded.value && !force) return;
    try {
      const snap = await getDocs(query(stampsRef(), orderBy('createdAt', 'desc'), limit(100)));
      stamps.value = snap.docs.map(d => ({ id: d.id, ...(d.data() as MapStamp) }));
      loaded.value = true;
    } catch (e) {
      console.error('Stamps: failed to load:', e);
    }
  }

  async function save(stamp: MapStamp): Promise<void> {
    const { id: _ignored, ...data } = stamp;
    const refDoc = await addDoc(stampsRef(), data);
    stamps.value.unshift({ ...stamp, id: refDoc.id });
  }

  async function remove(id: string): Promise<void> {
    await deleteDoc(doc(stampsRef(), id));
    stamps.value = stamps.value.filter(s => s.id !== id);
    if (armed.value?.id === id) armed.value = null;
  }

  return { stamps, mode, armed, load, save, remove };
}
