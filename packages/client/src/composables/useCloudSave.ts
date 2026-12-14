/**
 * Cloud save/load for authenticated users — uses Firestore.
 * Falls back gracefully when auth is not available.
 */

import { ref } from 'vue';
import { useAuthStore } from '../stores/auth.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { listCharacters, saveCharacter, loadCharacter, deleteCharacter, type FirestoreCharacter } from '../firebase.js';

export type CloudCharacter = FirestoreCharacter;

/** Recursively replace undefined values with null so Firestore doesn't reject them */
function sanitizeForFirestore<T>(obj: T): T {
  if (obj === undefined) return null as unknown as T;
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore) as unknown as T;
  return Object.fromEntries(
    Object.entries(obj as Record<string, unknown>).map(([k, v]) => [k, sanitizeForFirestore(v)])
  ) as T;
}

export function useCloudSave() {
  const authStore = useAuthStore();
  const store = useBuilderV3Store();

  const cloudChars = ref<CloudCharacter[]>([]);
  const loading = ref(false);

  async function listCloudCharacters(): Promise<CloudCharacter[]> {
    if (!authStore.isSignedIn || !authStore.currentUser) return [];
    loading.value = true;
    try {
      const chars = await listCharacters(authStore.currentUser.uid);
      cloudChars.value = chars;
      return chars;
    } catch (e) {
      console.error('Failed to list cloud characters:', e);
      return [];
    } finally {
      loading.value = false;
    }
  }

  async function saveToCloud(existingId?: string): Promise<CloudCharacter | null> {
    if (!authStore.isSignedIn || !authStore.currentUser) return null;

    const payload = store.serializePayload();
    const name = store.characterName || 'Unnamed Character';
    const level = store.level;
    const raceName = store.raceName ?? null;
    const className = store.className ?? null;

    // Cache derived stats on the doc so the VTT reads real numbers without
    // re-running the interpreter. ONE snapshot contract for every save path
    // — a hand-rolled copy here drifted from the store's (missing
    // savingThrowBonus/resistances), so sheet-saved characters silently
    // lost VTT save bonuses and resist math.
    let cachedStats;
    try { cachedStats = store.cachedStatsSnapshot(); }
    catch (e) { console.warn('[cloud-save] cachedStats snapshot failed — saving without it:', e); cachedStats = undefined; }
    // 0.8.353 (B-HYB3): the assassin poisons the build knows, for the table and the delve lobby (no rule bundles there).
    if (cachedStats && typeof store.poisonUseSnapshot === 'function') {
      const pu = await store.poisonUseSnapshot();
      if (pu) (cachedStats as { poisonUse?: unknown }).poisonUse = pu;
    }

    try {
      const id = await saveCharacter(authStore.currentUser.uid, existingId || null, {
        name,
        level,
        raceName,
        className,
        payload: sanitizeForFirestore(payload),
        cachedStats,
      });
      return {
        id,
        ownerUid: authStore.currentUser.uid,
        name,
        level,
        raceName,
        className,
        visibility: 'private',
        campaignIds: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        payload: sanitizeForFirestore(payload),
      };
    } catch (e) {
      console.error('Failed to save to cloud:', e);
      return null;
    }
  }

  async function loadFromCloud(id: string): Promise<Record<string, unknown> | null> {
    if (!authStore.isSignedIn) return null;
    try {
      const char = await loadCharacter(id);
      if (!char) return null;
      return char.payload as Record<string, unknown>;
    } catch (e) {
      console.error('Failed to load from cloud:', e);
      return null;
    }
  }

  async function deleteFromCloud(id: string): Promise<boolean> {
    if (!authStore.isSignedIn) return false;
    try {
      await deleteCharacter(id);
      return true;
    } catch (e) {
      console.error('Failed to delete from cloud:', e);
      return false;
    }
  }

  async function importToCloud(name: string, level: number, raceName: string | null, className: string | null, payload: Record<string, unknown>): Promise<CloudCharacter | null> {
    if (!authStore.isSignedIn || !authStore.currentUser) return null;
    try {
      const id = await saveCharacter(authStore.currentUser.uid, null, {
        name,
        level,
        raceName,
        className,
        payload: sanitizeForFirestore(payload),
      });
      return {
        id,
        ownerUid: authStore.currentUser.uid,
        name,
        level,
        raceName,
        className,
        visibility: 'private',
        campaignIds: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        payload: sanitizeForFirestore(payload),
      };
    } catch (e) {
      console.error('Failed to import to cloud:', e);
      return null;
    }
  }

  return { cloudChars, loading, listCloudCharacters, saveToCloud, loadFromCloud, deleteFromCloud, importToCloud };
}
