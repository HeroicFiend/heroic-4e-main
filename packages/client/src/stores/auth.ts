/**
 * Auth store — manages user identity and auth state.
 * On sign-in, ensures a Firestore user profile exists.
 */

import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import {
  useFirebaseAuth, signOut,
  getUserProfile, createUserProfile, type UserProfile,
  setAnalyticsUserId,
} from '../firebase.js';

export const useAuthStore = defineStore('auth', () => {
  const { currentUser, isAuthReady, isAuthEnabled } = useFirebaseAuth();

  const userProfile = ref<UserProfile | null>(null);
  const syncing = ref(false);
  const showAuthModal = ref(false);
  const isSignedIn = computed(() => !!currentUser.value);
  const needsUsername = computed(() => isSignedIn.value && userProfile.value && !userProfile.value.username);

  // Sync Firestore profile when Firebase user changes
  watch(currentUser, async (user) => {
    setAnalyticsUserId(user?.uid ?? null);
    if (!user) {
      userProfile.value = null;
      return;
    }
    syncing.value = true;
    try {
      let profile = await getUserProfile(user.uid);
      if (!profile) {
        // First sign-in — create profile
        await createUserProfile(user.uid, {
          displayName: user.displayName || user.email?.split('@')[0] || 'User',
          email: user.email || '',
        });
        profile = await getUserProfile(user.uid);
      }
      userProfile.value = profile;
    } catch (err) {
      console.error('Profile sync failed:', err);
    } finally {
      syncing.value = false;
    }
  });

  function openAuthModal() {
    showAuthModal.value = true;
  }

  function closeAuthModal() {
    showAuthModal.value = false;
  }

  async function logout() {
    await signOut();
    userProfile.value = null;
  }

  async function refreshProfile() {
    if (!currentUser.value) return;
    const profile = await getUserProfile(currentUser.value.uid);
    userProfile.value = profile;
  }

  return {
    currentUser, isAuthReady, isAuthEnabled, isSignedIn,
    userProfile, syncing, needsUsername,
    showAuthModal, openAuthModal, closeAuthModal,
    logout, refreshProfile,
  };
});
