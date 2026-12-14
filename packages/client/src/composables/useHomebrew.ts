/**
 * Composable for homebrew pack and entry management.
 * Provides reactive state and CRUD operations via Firestore.
 */

import { ref, readonly } from 'vue';
import type {
  FirestoreHomebrewPack,
  FirestoreHomebrewEntry,
  HomebrewEntry,
  HomebrewPack,
} from '@heroic4e/shared';
import {
  createHomebrewPack,
  updateHomebrewPack,
  deleteHomebrewPack,
  getHomebrewPack,
  listMyPacks,
  listPublicPacks,
  listSubscribedPacks,
  saveHomebrewEntry,
  deleteHomebrewEntry,
  listHomebrewEntries,
  getHomebrewEntry,
  watchHomebrewEntries,
  subscribeToHomebrewPack,
  unsubscribeFromHomebrewPack,
  getSubscribedPackIds,
} from '../firebaseHomebrew.js';
import { useAuthStore } from '../stores/auth.js';

export function useHomebrew() {
  const auth = useAuthStore();

  const myPacks = ref<FirestoreHomebrewPack[]>([]);
  const subscribedPacks = ref<FirestoreHomebrewPack[]>([]);
  const publicPacks = ref<FirestoreHomebrewPack[]>([]);
  const currentPack = ref<FirestoreHomebrewPack | null>(null);
  const currentEntries = ref<FirestoreHomebrewEntry[]>([]);
  const loading = ref(false);
  const saving = ref(false);
  const error = ref<string | null>(null);

  // ── Pack operations ────────────────────────────────────────

  async function loadMyPacks() {
    if (!auth.currentUser?.uid) return;
    loading.value = true;
    error.value = null;
    try {
      myPacks.value = await listMyPacks(auth.currentUser.uid);
    } catch (e) {
      error.value = String(e);
    } finally {
      loading.value = false;
    }
  }

  async function loadPublicPacks(sortBy: 'subscribers' | 'recent' = 'recent') {
    loading.value = true;
    error.value = null;
    try {
      publicPacks.value = await listPublicPacks(sortBy);
    } catch (e) {
      error.value = String(e);
    } finally {
      loading.value = false;
    }
  }

  async function loadSubscribedPacks() {
    if (!auth.currentUser?.uid) return;
    loading.value = true;
    error.value = null;
    try {
      const ids = await getSubscribedPackIds(auth.currentUser.uid);
      subscribedPacks.value = await listSubscribedPacks(ids);
    } catch (e) {
      error.value = String(e);
    } finally {
      loading.value = false;
    }
  }

  async function loadPack(packId: string) {
    loading.value = true;
    error.value = null;
    try {
      currentPack.value = await getHomebrewPack(packId);
    } catch (e) {
      error.value = String(e);
    } finally {
      loading.value = false;
    }
  }

  async function createPack(data: {
    name: string;
    description: string;
    visibility: HomebrewPack['visibility'];
    tags: string[];
  }): Promise<string | null> {
    // Say WHY instead of silently failing — Google sign-ins could have no
    // username, and every create then died as a bare "Could not create the
    // pack" (tracker dxqteyqg). The app layout also nudges for
    // a username at sign-in now.
    if (!auth.currentUser?.uid) { error.value = 'Sign in to create packs.'; return null; }
    if (!auth.userProfile?.username) {
      error.value = 'Choose a username first (Profile → Set username) — packs publish under it.';
      return null;
    }
    saving.value = true;
    error.value = null;
    try {
      const id = await createHomebrewPack(auth.currentUser.uid, auth.userProfile.username, data);
      await loadMyPacks();
      return id;
    } catch (e) {
      error.value = String(e);
      return null;
    } finally {
      saving.value = false;
    }
  }

  async function editPack(packId: string, data: Partial<Pick<HomebrewPack, 'name' | 'description' | 'visibility' | 'tags' | 'sharedWith' | 'hiddenFromPlayers'>>) {
    saving.value = true;
    error.value = null;
    try {
      await updateHomebrewPack(packId, data);
      if (currentPack.value?.id === packId) {
        await loadPack(packId);
      }
      await loadMyPacks();
    } catch (e) {
      error.value = String(e);
    } finally {
      saving.value = false;
    }
  }

  async function removePack(packId: string) {
    saving.value = true;
    error.value = null;
    try {
      await deleteHomebrewPack(packId);
      myPacks.value = myPacks.value.filter(p => p.id !== packId);
      if (currentPack.value?.id === packId) currentPack.value = null;
    } catch (e) {
      error.value = String(e);
    } finally {
      saving.value = false;
    }
  }

  // ── Entry operations ───────────────────────────────────────

  let entriesUnsubscribe: (() => void) | null = null;

  function watchPackEntries(packId: string) {
    entriesUnsubscribe?.();
    currentEntries.value = [];
    entriesUnsubscribe = watchHomebrewEntries(packId, (entries) => {
      currentEntries.value = entries;
    });
  }

  function stopWatchingEntries() {
    entriesUnsubscribe?.();
    entriesUnsubscribe = null;
  }

  async function loadEntries(packId: string) {
    loading.value = true;
    error.value = null;
    try {
      currentEntries.value = await listHomebrewEntries(packId);
    } catch (e) {
      error.value = String(e);
    } finally {
      loading.value = false;
    }
  }

  async function saveEntry(
    packId: string,
    entryId: string | null,
    data: Omit<HomebrewEntry, 'createdAt' | 'updatedAt'>,
  ): Promise<string | null> {
    saving.value = true;
    error.value = null;
    try {
      return await saveHomebrewEntry(packId, entryId, data);
    } catch (e) {
      error.value = String(e);
      return null;
    } finally {
      saving.value = false;
    }
  }

  async function loadEntry(packId: string, entryId: string): Promise<FirestoreHomebrewEntry | null> {
    try {
      return await getHomebrewEntry(packId, entryId);
    } catch (e) {
      error.value = String(e);
      return null;
    }
  }

  async function removeEntry(packId: string, entryId: string) {
    saving.value = true;
    error.value = null;
    try {
      await deleteHomebrewEntry(packId, entryId);
      currentEntries.value = currentEntries.value.filter(e => e.id !== entryId);
    } catch (e) {
      error.value = String(e);
    } finally {
      saving.value = false;
    }
  }

  // ── Subscription operations ────────────────────────────────

  async function subscribe(packId: string) {
    if (!auth.currentUser?.uid) return;
    await subscribeToHomebrewPack(auth.currentUser.uid, packId);
    await loadSubscribedPacks();
    // Subscribing means "I want this content" — make it appear without a
    // page reload or hunting for the homebrew toggle (a user subscribed
    // and the pack's entries never showed in the builder):
    // 1. flip the homebrew toggle on, 2. refresh the builder's pack cache
    // (it loads once per session otherwise).
    try {
      const { usePreferencesStore } = await import('../stores/preferences.js');
      usePreferencesStore().showHomebrew = true;
      const { useBuilderHomebrew } = await import('./useBuilderHomebrew.js');
      await useBuilderHomebrew().reloadPacks();
    } catch { /* non-fatal — a reload still picks the pack up */ }
  }

  async function unsubscribe(packId: string) {
    if (!auth.currentUser?.uid) return;
    await unsubscribeFromHomebrewPack(auth.currentUser.uid, packId);
    subscribedPacks.value = subscribedPacks.value.filter(p => p.id !== packId);
  }

  async function isSubscribed(packId: string): Promise<boolean> {
    if (!auth.currentUser?.uid) return false;
    const ids = await getSubscribedPackIds(auth.currentUser.uid);
    return ids.includes(packId);
  }

  return {
    myPacks,
    subscribedPacks,
    publicPacks,
    currentPack,
    currentEntries,
    loading: readonly(loading),
    saving: readonly(saving),
    error: readonly(error),

    loadMyPacks,
    loadPublicPacks,
    loadSubscribedPacks,
    loadPack,
    createPack,
    editPack,
    removePack,
    watchPackEntries,
    stopWatchingEntries,
    loadEntries,
    saveEntry,
    loadEntry,
    removeEntry,
    subscribe,
    unsubscribe,
    isSubscribed,
  };
}
