/**
 * useCampaign — campaign CRUD and membership management.
 * Handles create, list, watch, leave, and settings updates.
 * Joining requires the server endpoint (see api/campaigns.ts).
 */

import { ref, readonly } from 'vue';
import type { FirestoreCampaign, FirestoreCampaignMember, CampaignSettings } from '@heroic4e/shared';
import {
  createCampaign, updateCampaign, deleteCampaign,
  getCampaign, listMyCampaigns, watchCampaign,
  getCampaignMembers, watchCampaignMembers,
  updateMemberCharacters, kickMember, leaveCampaign,
  updateCampaignSettings, regenerateInviteCode,
} from '../firebaseCampaigns.js';
import { useAuthStore } from '../stores/auth.js';
import { isRosterDm } from '../utils/campaignRoster.js';

export function useCampaign() {
  const auth = useAuthStore();

  const myCampaigns = ref<FirestoreCampaign[]>([]);
  const currentCampaign = ref<FirestoreCampaign | null>(null);
  const members = ref<FirestoreCampaignMember[]>([]);
  const loading = ref(false);
  const saving = ref(false);
  const error = ref<string | null>(null);

  let campaignUnsub: (() => void) | null = null;
  let membersUnsub: (() => void) | null = null;

  /** Why the watched campaign has no data: permission-denied ('denied') or
   *  the doc doesn't exist ('missing'). Null while loading or when loaded. */
  const watchProblem = ref<'denied' | 'missing' | null>(null);

  // ── Campaign list ─────────────────────────────────────────

  async function loadMyCampaigns() {
    if (!auth.currentUser?.uid) return;
    loading.value = true;
    error.value = null;
    try {
      myCampaigns.value = await listMyCampaigns(auth.currentUser.uid);
    } catch (e) {
      error.value = String(e);
    } finally {
      loading.value = false;
    }
  }

  // ── Watch active campaign ─────────────────────────────────

  function watchActiveCampaign(campaignId: string) {
    campaignUnsub?.();
    membersUnsub?.();
    currentCampaign.value = null;
    members.value = [];
    watchProblem.value = null;

    campaignUnsub = watchCampaign(campaignId, (c) => {
      currentCampaign.value = c;
      watchProblem.value = c ? null : 'missing';
    }, (e) => {
      // Rules read resource.data, so both "not a member" and "doesn't exist"
      // surface as permission-denied for outsiders — treat as no access.
      watchProblem.value = e.code === 'permission-denied' ? 'denied' : 'missing';
    });
    membersUnsub = watchCampaignMembers(campaignId, (m) => {
      members.value = m;
    });
  }

  function stopWatchingCampaign() {
    campaignUnsub?.();
    membersUnsub?.();
    campaignUnsub = null;
    membersUnsub = null;
  }

  async function loadCampaign(campaignId: string) {
    loading.value = true;
    error.value = null;
    try {
      currentCampaign.value = await getCampaign(campaignId);
      members.value = await getCampaignMembers(campaignId);
    } catch (e) {
      error.value = String(e);
    } finally {
      loading.value = false;
    }
  }

  // ── Create ────────────────────────────────────────────────

  async function create(data: { name: string; description: string }): Promise<string | null> {
    if (!auth.currentUser?.uid || !auth.userProfile?.username) return null;
    saving.value = true;
    error.value = null;
    try {
      const id = await createCampaign(auth.currentUser.uid, auth.userProfile.username, data);
      await loadMyCampaigns();
      return id;
    } catch (e) {
      error.value = String(e);
      return null;
    } finally {
      saving.value = false;
    }
  }

  // ── Update settings ───────────────────────────────────────

  async function updateSettings(campaignId: string, settings: CampaignSettings) {
    saving.value = true;
    error.value = null;
    try {
      await updateCampaignSettings(campaignId, settings);
    } catch (e) {
      error.value = String(e);
    } finally {
      saving.value = false;
    }
  }

  async function editCampaign(campaignId: string, data: { name: string; description: string }) {
    saving.value = true;
    error.value = null;
    try {
      await updateCampaign(campaignId, data);
    } catch (e) {
      error.value = String(e);
    } finally {
      saving.value = false;
    }
  }

  // ── Member management ─────────────────────────────────────

  async function shareCharacters(campaignId: string, characterIds: string[]) {
    if (!auth.currentUser?.uid) return;
    await updateMemberCharacters(campaignId, auth.currentUser.uid, characterIds);
  }

  async function kick(campaignId: string, uid: string) {
    saving.value = true;
    try {
      await kickMember(campaignId, uid);
    } catch (e) {
      error.value = String(e);
    } finally {
      saving.value = false;
    }
  }

  async function leave(campaignId: string) {
    if (!auth.currentUser?.uid) return;
    await leaveCampaign(campaignId, auth.currentUser.uid);
    myCampaigns.value = myCampaigns.value.filter(c => c.id !== campaignId);
  }

  async function deleteCampaignById(campaignId: string) {
    saving.value = true;
    try {
      await deleteCampaign(campaignId);
      myCampaigns.value = myCampaigns.value.filter(c => c.id !== campaignId);
    } catch (e) {
      error.value = String(e);
    } finally {
      saving.value = false;
    }
  }

  async function regenerateCode(campaignId: string, oldCode: string): Promise<string> {
    if (!auth.currentUser?.uid) return oldCode;
    return regenerateInviteCode(campaignId, oldCode, auth.currentUser.uid);
  }

  const isDm = (campaignId?: string) =>
    !!currentCampaign.value &&
    (campaignId ? currentCampaign.value.id === campaignId : true) &&
    currentCampaign.value.dmUid === auth.currentUser?.uid;

  const myMemberDoc = () => members.value.find(m => m.uid === auth.currentUser?.uid) ?? null;

  /**
   * Who RUNS this table, as firestore.rules' `isDMorCoDM()` means it: the
   * campaign's owner, or a member carrying the 'dm' / 'co-dm' role. Same
   * test `useVttSession.canControl` already used, so a co-DM sees the same
   * table on the dashboard as they do on the VTT.
   *
   * `isDm()` above stays the OWNER test on purpose — the campaign document's
   * `allow update: if isDM()` reserves writes (renaming, invite codes, the
   * hidden-character list itself) for the owner, and widening it would hand
   * a co-DM buttons Firestore then refuses.
   */
  const canDm = (campaignId?: string) => {
    if (!currentCampaign.value) return false;
    if (campaignId && currentCampaign.value.id !== campaignId) return false;
    return isRosterDm(
      currentCampaign.value,
      auth.currentUser?.uid ?? null,
      members.value.map(m => ({ uid: m.uid, role: m.role, characterIds: [] })),
    );
  };

  return {
    myCampaigns,
    currentCampaign: readonly(currentCampaign),
    members: readonly(members),
    loading: readonly(loading),
    saving: readonly(saving),
    error: readonly(error),
    watchProblem: readonly(watchProblem),

    loadMyCampaigns,
    loadCampaign,
    watchActiveCampaign,
    stopWatchingCampaign,
    create,
    editCampaign,
    updateSettings,
    shareCharacters,
    kick,
    leave,
    deleteCampaignById,
    regenerateCode,
    isDm,
    canDm,
    myMemberDoc,
  };
}
