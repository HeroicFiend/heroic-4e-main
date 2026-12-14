<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useCampaign } from '../composables/useCampaign.js';
import { usePartyState } from '../composables/usePartyState.js';
import { useAuthStore } from '../stores/auth.js';
import { useVttSession } from '../composables/useVttSession.js';
import { benchedCharacterSet, hiddenCharacterSet, markersToClear, visibleControlGrants } from '../utils/campaignRoster.js';
import PartyOverview from '../components/campaign/PartyOverview.vue';
import MaterialsPanel from '../components/campaign/MaterialsPanel.vue';
import SessionScheduleCard from '../components/campaign/SessionScheduleCard.vue';
import DiscordTurnPingCard from '../components/campaign/DiscordTurnPingCard.vue';
import { DISCORD_TABLE_LIVE } from '../utils/discordTable.js';
import CampaignHomebrewCard from '../components/campaign/CampaignHomebrewCard.vue';
import CampaignSourcesCard from '../components/campaign/CampaignSourcesCard.vue';
import { lootSaleRuleOf } from '../utils/lootPool.js';
import CampaignGiftsCard from '../components/campaign/CampaignGiftsCard.vue';
import EncounterLibraryCard from '../components/campaign/EncounterLibraryCard.vue';
import CampaignJournal from '../components/campaign/CampaignJournal.vue';
import SessionRecaps from '../components/campaign/SessionRecaps.vue';
import TreasureParcels from '../components/campaign/TreasureParcels.vue';
import XpTracker from '../components/campaign/XpTracker.vue';
import PartyReadiness from '../components/campaign/PartyReadiness.vue';
import CampaignTreasury from '../components/campaign/CampaignTreasury.vue';
import LootPoolCard from '../components/campaign/LootPoolCard.vue';
import SessionPlanCard from '../components/campaign/SessionPlanCard.vue';
import CampaignLibrary from '../components/campaign/CampaignLibrary.vue';
import CampaignLog from '../components/campaign/CampaignLog.vue';
import MemberManagementPanel from '../components/campaign/MemberManagementPanel.vue';
import RecruitmentCard from '../components/campaign/RecruitmentCard.vue';
import PartyWishlistCard from '../components/campaign/PartyWishlistCard.vue';
import CampaignSettingsPanel from '../components/campaign/CampaignSettingsPanel.vue';
import ShareCharacterModal from '../components/campaign/ShareCharacterModal.vue';
import ShareContentModal from '../components/campaign/ShareContentModal.vue';
import MessagesView from '../components/messaging/MessagesView.vue';
import type { CampaignSettings } from '@heroic4e/shared';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { useToast } from '../composables/useToast.js';
import { useCampaignMessaging, DmTeamNotReadyError } from '../composables/useCampaignMessaging.js';
import { useMessagingStore } from '../stores/messaging.js';
import { copyText as copyToClipboard } from '../utils/clipboard.js';
import { ensureOwnerRow, ensureStrongInviteCode } from '../firebaseCampaigns.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const campaignId = computed(() => route.params.campaignId as string);

const toast = useToast();
const campaign = useCampaign();
const { watchActiveCampaign, stopWatchingCampaign, currentCampaign, members, isDm, canDm, myMemberDoc, watchProblem } = campaign;

const partyState = usePartyState();
const { partyChars, rosterChars, watchMembers, stop: stopParty } = partyState;

const vttSession = useVttSession(campaignId.value);

type DashboardTab = 'overview' | 'characters' | 'library' | 'journal' | 'materials' | 'history' | 'settings' | 'messages';
const DASHBOARD_TABS: readonly DashboardTab[] = ['overview', 'characters', 'library', 'journal', 'materials', 'history', 'settings', 'messages'];
const activeTab = ref<DashboardTab>('overview');

// ── Campaign messaging (plans/messaging/MESSAGING-PLAN.md) ──────────────────
// The Messages tab (MessagesView for this campaign), its unread badge, "Message the DM" on the overview, and
// the deep links the bell and the header dropdown use: ?tab=messages&thread=<threadId>. Proving Grounds runs have
// no messaging (D6), so all of it hides there.
const msgCtx = useCampaignMessaging(campaignId);
const messagingStore = useMessagingStore();
const isProvingCampaign = computed(() => (currentCampaign.value as { kind?: string } | null)?.kind === 'proving');
const messagesUnread = computed(() => messagingStore.unreadByCampaign[campaignId.value] ?? 0);
const openThread = ref<{ cid: string; tid: string } | null>(null);

/** ?tab=<tab> opens a tab; ?thread=<tid> opens that conversation on the Messages tab. */
function applyRouteQuery(): void {
  const tab = route.query.tab;
  const thread = route.query.thread;
  if (typeof tab === 'string' && (DASHBOARD_TABS as readonly string[]).includes(tab)) activeTab.value = tab as DashboardTab;
  if (typeof thread === 'string' && thread) {
    activeTab.value = 'messages';
    if (openThread.value?.tid !== thread || openThread.value?.cid !== campaignId.value) {
      openThread.value = { cid: campaignId.value, tid: thread };
    }
  }
}
watch(() => [route.query.tab, route.query.thread], applyRouteQuery, { immediate: true });

// Keep the URL in step with the Messages tab, so a refresh or a shared link lands on the same conversation.
watch([activeTab, openThread], ([tab, t]) => {
  const query: Record<string, string | null | (string | null)[]> = { ...route.query };
  if (tab === 'messages') {
    query.tab = 'messages';
    if (t) query.thread = t.tid; else delete query.thread;
  } else {
    if (query.tab === 'messages') delete query.tab;
    delete query.thread;
  }
  if (JSON.stringify(query) !== JSON.stringify(route.query)) void router.replace({ query });
});

const dmButtonLabel = computed(() => (msgCtx.isDmTeam.value ? 'DM team conversation' : 'Message the DM'));
const openingDm = ref(false);
async function openDmConversation(): Promise<void> {
  if (openingDm.value) return;
  openingDm.value = true;
  try {
    const tid = await msgCtx.dmConversation();
    openThread.value = { cid: campaignId.value, tid };
    activeTab.value = 'messages';
  } catch (e) {
    toast.error(e instanceof DmTeamNotReadyError ? e.message : "Couldn't open the conversation. Check your connection.");
  } finally {
    openingDm.value = false;
  }
}
/** Set when a recap's [[NPC]] link jumps here — the journal expands it. */
const journalFocusId = ref<string | null>(null);
const showShareCharModal = ref(false);
/** 0.8.292: hand one of the DM's linked characters to a player for this campaign (campaign.controlGrants). */
async function onGrantControl(charId: string, uid: string | null): Promise<void> {
  const id = currentCampaign.value?.id;
  if (!id) return;
  try {
    const { setControlGrant } = await import('../firebaseCampaigns.js');
    await setControlGrant(id, charId, uid);
  } catch (e) {
    console.warn('[campaign] control grant failed', e);
  }
}
/** (Discord #site-help): the DM's private NPCs. `hiddenCharacterIds`
 *  is a DM-only field on the campaign doc; every roster surface filters on it. */
const hiddenCharIds = computed(() => hiddenCharacterSet(currentCampaign.value));
async function onToggleHidden(charId: string, hidden: boolean): Promise<void> {
  const id = currentCampaign.value?.id;
  if (!id) return;
  // Hiding a character the DM handed to somebody ("Played by …") takes that
  // player's access with it — the character document stops answering to them
  // (firestore.rules), so their sheet goes blank with no explanation. The
  // grant is LEFT ALONE deliberately: revoking it would silently undo a
  // decision the DM made, and unhiding would not put it back. Say so instead.
  const grantedTo = (currentCampaign.value?.controlGrants ?? {})[charId];
  try {
    const { setCharacterHidden } = await import('../firebaseCampaigns.js');
    await setCharacterHidden(id, charId, hidden);
    if (hidden && grantedTo) {
      const who = members.value.find(m => m.uid === grantedTo)?.username ?? 'the player you handed it to';
      toast.warn(`Hidden — ${who} can no longer open this character while it stays hidden. The hand-over itself is untouched.`);
    }
  } catch (e) {
    console.warn('[campaign] hide toggle failed', e);
  }
}
/** 0.8.325 (Discord: "the ability for characters to be in campaign, but not in party"). `benchedCharacterIds`
 *  is a DM-only field on the campaign doc; the party (party bar, readiness, treasury, XP, initiative, the table's party
 *  list) leaves benched characters out while the roster keeps them. */
const benchedCharIds = computed(() => benchedCharacterSet(currentCampaign.value));
async function onToggleBenched(charId: string, benched: boolean): Promise<void> {
  const id = currentCampaign.value?.id;
  if (!id) return;
  const name = rosterChars.value.find(c => c.charId === charId)?.name || 'The character';
  try {
    const { setCharacterBenched } = await import('../firebaseCampaigns.js');
    await setCharacterBenched(id, charId, benched);
    toast.success(benched ? `${name} stays in the campaign, out of the party.` : `${name} is back in the party.`);
  } catch (e) {
    console.warn('[campaign] bench toggle failed', e);
    toast.error(`Couldn't change ${name}'s place — check your connection and that you still run this campaign.`);
  }
}
/** (4e Discord, 0.8.317): "is there a way for me to remove characters from my campaign?" The DM (or a
 *  co-DM) takes one character off the table — it leaves its owner's member row, the same end state as the owner
 *  unticking it in "Share a Character". Nothing is deleted; the owner can share it again. */
async function onRemoveCharacter(charId: string, memberUid: string): Promise<void> {
  const id = currentCampaign.value?.id;
  const me = auth.currentUser?.uid;
  if (!id || !me) return;
  const name = rosterChars.value.find(c => c.charId === charId)?.name || 'this character';
  const owner = members.value.find(m => m.uid === memberUid);
  const ownerText = memberUid === me ? 'your' : `${owner?.username || 'the player'}'s`;
  if (!(await confirmDialog({
    title: `Remove ${name} from the campaign?`,
    message: `It comes off ${ownerText} roster for this campaign. The character itself is not deleted, and it can be shared again from "Share a Character".`,
    confirmLabel: 'Remove',
  }))) return;
  try {
    const { removeCharacterFromCampaign } = await import('../firebaseCampaigns.js');
    // 0.8.317 round 2: the DM or a co-DM clears the markers the character still carries ("Played by", hidden).
    const { markersLeft } = await removeCharacterFromCampaign(id, memberUid, charId, {
      removerUid: me, clear: markersToClear(currentCampaign.value, charId),
      // 0.8.325: the bench marker is the owner's to clear (a co-DM's leftover is on no roster).
      clearBench: isDm() && benchedCharIds.value.has(charId),
    });
    if (markersLeft) toast.warn(`${name} is off the campaign. Its "Played by" hand-over or hidden flag is still set — the campaign's owner can clear it.`);
    else toast.success(`${name} is off the campaign.`);
  } catch (e) {
    console.warn('[campaign] remove character failed', e);
    toast.error(`Couldn't remove ${name} — check your connection and that you still run this campaign.`);
  }
}
const showShareContentModal = ref(false);

// Settings form
const settingsName = ref('');
const settingsDesc = ref('');
const settingsSaving = ref(false);

onMounted(() => {
  watchActiveCampaign(campaignId.value);
});

// Re-runs when the hidden or benched list changes too, so an eye or bench
// toggle takes effect on every player's dashboard without a reload.
watch([members, hiddenCharIds, benchedCharIds], () => {
  watchMembers([...members.value], { hidden: hiddenCharIds.value, isDm: canDm(), benched: benchedCharIds.value, viewerUid: auth.currentUser?.uid ?? null });
}, { deep: true });

watch(currentCampaign, (c) => {
  if (c) { settingsName.value = c.name; settingsDesc.value = c.description; }
  // 0.8.349: a reveal the DM just switched on reaches this viewer's item browsers without a reload.
  if (c) void import('../composables/useGiftInbox.js').then(m => m.refreshCampaignVisibility(c)).catch(() => {});
  // A campaign still showing an old short invite code gets a current one when its owner opens it (owner only; quiet).
  if (c) void ensureStrongInviteCode(c, auth.currentUser?.uid);
  // A campaign whose owner row was lost when it was made gets it back when its owner opens it (owner only; quiet).
  if (c) void ensureOwnerRow(c, auth.currentUser?.uid, auth.userProfile?.username ?? auth.currentUser?.displayName ?? '');
});

// 0.8.351 (H-GIFT2): DM-only homebrew is enforced by the rules, and the players a campaign reveals it to (and its
// co-DMs) read it through reader documents on the DM's packs. Whoever runs this table keeps those in step with the
// campaign's reveal setting, its packs and its roster — once on open and whenever one of them changes.
const readerSyncKey = computed(() => {
  const c = currentCampaign.value;
  const uid = auth.currentUser?.uid;
  if (!c || !uid || !canDm()) return '';
  return JSON.stringify([
    uid, c.settings?.revealHomebrew ?? null, [...(c.settings?.allowedPackIds ?? [])].sort(), [...(c.memberUids ?? [])].sort(),
    members.value.map(m => `${m.uid}:${m.role}`).sort(),
  ]);
});
let readerSyncTimer: ReturnType<typeof setTimeout> | null = null;
watch(readerSyncKey, (key) => {
  if (!key) return;
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  if (readerSyncTimer) clearTimeout(readerSyncTimer);
  readerSyncTimer = setTimeout(() => {
    void import('../utils/homebrewReaderSync.js').then(m => m.syncHiddenReaders(uid)).catch(() => {});
  }, 1500);
});

onUnmounted(() => { stopWatchingCampaign(); stopParty(); if (readerSyncTimer) clearTimeout(readerSyncTimer); });

const isCurrentDm = computed(() => isDm());
const myMember = computed(() => myMemberDoc());
// Owner-side half of a DM removal: the character document's campaign stamp is
// owner-only, so the DM could not clear it. Clear it here, once per campaign
// per page visit, for the signed-in player's characters that are stamped but
// no longer on their row. Server reads only; any error skips the clean-up
// (see clearStaleCampaignLinksFromServer for the race window that remains).
const staleLinksCheckedFor = new Set<string>();
watch([myMember, () => currentCampaign.value?.id] as const, async ([row, id]) => {
  const me = auth.currentUser?.uid;
  if (!row || !id || !me || staleLinksCheckedFor.has(id)) return;
  staleLinksCheckedFor.add(id);
  try {
    const { clearStaleCampaignLinksFromServer } = await import('../firebaseCampaigns.js');
    await clearStaleCampaignLinksFromServer(id, me);
  } catch { /* offline or refused — skip; the roster already leaves the character off */ }
});

// ── Settings actions ────────────────────────────────────────────────────────

async function saveSettings(): Promise<void> {
  if (!currentCampaign.value) return;
  settingsSaving.value = true;
  try {
    await campaign.editCampaign(campaignId.value, {
      name: settingsName.value.trim(),
      description: settingsDesc.value.trim(),
    });
  } finally {
    settingsSaving.value = false;
  }
}

async function toggleSetting(key: keyof CampaignSettings): Promise<void> {
  if (!currentCampaign.value) return;
  const current = currentCampaign.value.settings[key];
  if (typeof current === 'boolean') {
    await campaign.updateSettings(campaignId.value, {
      ...currentCampaign.value.settings,
      [key]: !current,
    } as CampaignSettings);
  }
}

async function leaveCampaign(): Promise<void> {
  if (!(await confirmDialog({ title: 'Leave campaign?', message: 'You can rejoin later with an invite code.', confirmLabel: 'Leave' }))) return;
  await campaign.leave(campaignId.value);
  router.push({ name: 'campaigns' });
}

async function deleteCampaign(): Promise<void> {
  if (!(await confirmDialog({ title: 'Delete campaign permanently?', message: 'Everything in it goes too. This cannot be undone.', confirmLabel: 'Delete' }))) return;
  await campaign.deleteCampaignById(campaignId.value);
  router.push({ name: 'campaigns' });
}

const codeCopied = ref(false);
let codeCopiedTimer: ReturnType<typeof setTimeout> | undefined;

// House rules (top-level campaign field, DM-editable)
const houseRulesDraft = ref('');
const savingHouseRules = ref(false);
const houseRulesSaveError = ref(false);
watch(currentCampaign, (c) => {
  if (c && !savingHouseRules.value) houseRulesDraft.value = (c as any).houseRules ?? '';
}, { immediate: true });

async function saveHouseRules(): Promise<void> {
  savingHouseRules.value = true;
  houseRulesSaveError.value = false;
  try {
    const { doc, updateDoc } = await import('firebase/firestore');
    const { getDb } = await import('../firebase.js');
    await updateDoc(doc(getDb(), 'campaigns', campaignId.value), { houseRules: houseRulesDraft.value.trim() });
  } catch {
    houseRulesSaveError.value = true;
  } finally { savingHouseRules.value = false; }
}

function copyCode(): void {
  if (!currentCampaign.value) return;
  // 0.8.351: utils/clipboard (timeout + fallback; a failure is a toast, never an unhandled rejection).
  void copyToClipboard(currentCampaign.value.inviteCode).then((ok) => {
    if (!ok) return;
    codeCopied.value = true;
    clearTimeout(codeCopiedTimer);
    codeCopiedTimer = setTimeout(() => { codeCopied.value = false; }, 1500);
  });
}

/** The DM opening the table from an idle campaign marks the session as preparing (the "DM is preparing..." badge). */
function onOpenTable(): void {
  if (isCurrentDm.value && vttSession.isIdle.value) void vttSession.startPreparing();
}

async function regenerateCode(): Promise<void> {
  if (!currentCampaign.value) return;
  if (!(await confirmDialog({ title: 'Generate a new invite code?', message: 'The old code stops working immediately.', confirmLabel: 'Generate' }))) return;
  await campaign.regenerateCode(campaignId.value, currentCampaign.value.inviteCode);
}
</script>

<template>
  <div v-if="!currentCampaign && watchProblem" class="dashboard-denied">
    <h2>{{ watchProblem === 'missing' ? 'Campaign not found' : "You don't have access to this campaign" }}</h2>
    <p v-if="watchProblem === 'missing'">It may have been deleted by its DM.</p>
    <p v-else-if="!auth.currentUser">You're not signed in — sign in first if you're a member of this campaign.</p>
    <p v-else>You're not a member. If your DM sent you an invite link, use it to join.</p>
    <button class="btn btn--primary" @click="router.push({ name: 'campaigns' })">Go to my campaigns</button>
  </div>
  <div v-else-if="!currentCampaign" class="dashboard-loading">Loading campaign...</div>

  <div v-else class="campaign-dashboard">
    <!-- Header -->
    <div class="dash-header">
      <button class="back-link" @click="router.push({ name: 'campaigns' })">← Campaigns</button>
      <div class="dash-header-main">
        <h1>{{ currentCampaign.name }}</h1>
        <p v-if="currentCampaign.description" class="dash-desc">{{ currentCampaign.description }}</p>
      </div>
      <div class="dash-header-actions">
        <!-- Session status -->
        <div v-if="vttSession.isLive.value" class="session-badge session-badge--live">
          Session Live · {{ vttSession.connectedCount.value }} connected
        </div>
        <div v-else-if="vttSession.isPreparing.value" class="session-badge session-badge--prep">
          DM is preparing...
        </div>

        <!-- 0.8.363 (Discord D-3 — "I can't find the table"): ONE way in, for the DM and every player, whatever
             the session's state. A player saw no button at all until the DM had started a session, and the DM's was
             "Start VTT Session", which set the session to preparing and stayed on this page. The DM's press still marks the
             session as preparing (the badge players see) on its way to the table. -->
        <router-link
          :to="`/campaign/${campaignId}/vtt`"
          class="action-btn action-btn--primary action-btn--table"
          data-testid="open-the-table"
          @click="onOpenTable"
        >
          <UiGlyph name="map" /> Open the table
        </router-link>
      </div>
    </div>

    <!-- Tabs -->
    <nav class="dash-tabs">
      <button
        class="dash-tab"
        :class="{ active: activeTab === 'overview' }"
        @click="activeTab = 'overview'"
      >Overview</button>
      <button
        class="dash-tab"
        :class="{ active: activeTab === 'characters' }"
        @click="activeTab = 'characters'"
      >Characters</button>
      <button
        v-if="isCurrentDm"
        class="dash-tab"
        :class="{ active: activeTab === 'library' }"
        @click="activeTab = 'library'"
      >Library</button>
      <button
        class="dash-tab"
        :class="{ active: activeTab === 'journal' }"
        @click="activeTab = 'journal'"
      >Journal</button>
      <button
        class="dash-tab"
        :class="{ active: activeTab === 'materials' }"
        @click="activeTab = 'materials'"
      >Materials</button>
      <button
        class="dash-tab"
        :class="{ active: activeTab === 'history' }"
        @click="activeTab = 'history'"
      >History</button>
      <button
        v-if="!isProvingCampaign"
        class="dash-tab"
        :class="{ active: activeTab === 'messages' }"
        :aria-label="messagesUnread > 0 ? `Messages, ${messagesUnread} unread` : 'Messages'"
        @click="activeTab = 'messages'"
      >Messages<span v-if="messagesUnread > 0" class="dash-tab-badge" aria-hidden="true">{{ messagesUnread > 99 ? '99+' : messagesUnread }}</span></button>
      <button
        v-if="isCurrentDm"
        class="dash-tab"
        :class="{ active: activeTab === 'settings' }"
        @click="activeTab = 'settings'"
      >Settings</button>
    </nav>

    <!-- Tab content -->
    <div class="dash-content">

      <!-- Overview -->
      <div v-if="activeTab === 'overview'" class="tab-panel">
        <!-- Campaign messaging: straight to your conversation with the DM (the DM team's own, for the DM team) -->
        <div v-if="!isProvingCampaign && msgCtx.ready.value && msgCtx.me.value" class="overview-message-row">
          <button
            class="action-btn"
            :disabled="openingDm || !msgCtx.myCanChat.value"
            :title="msgCtx.myCanChat.value ? '' : 'The DM has turned chat off for you in this campaign.'"
            @click="openDmConversation"
          ><UiGlyph name="mail" /> {{ openingDm ? 'Opening…' : dmButtonLabel }}</button>
          <span v-if="messagesUnread > 0" class="card-hint">
            {{ messagesUnread }} unread message{{ messagesUnread === 1 ? '' : 's' }} —
            <button class="link-btn" @click="activeTab = 'messages'">open Messages</button>
          </span>
        </div>
        <div class="overview-grid">
          <!-- Invite code card -->
          <div class="info-card">
            <div class="card-label">Invite Code</div>
            <div class="invite-row">
              <code class="invite-code">{{ currentCampaign.inviteCode }}</code>
              <button class="small-btn" :class="{ 'small-btn--copied': codeCopied }" @click="copyCode" :title="codeCopied ? 'Copied to clipboard' : 'Copy code'">{{ codeCopied ? '✓ Copied!' : 'Copy' }}</button>
              <button v-if="isCurrentDm" class="small-btn" @click="regenerateCode">Regenerate</button>
            </div>
            <p class="card-hint">Share this code with players so they can join at /join/{{ currentCampaign.inviteCode }}</p>
          </div>

          <!-- Quick stats card -->
          <div class="info-card">
            <div class="card-label">Campaign Stats</div>
            <div class="stat-row"><span>Members</span><strong>{{ members.length }}</strong></div>
            <div class="stat-row"><span>Shared Maps</span><strong>{{ currentCampaign.sharedMapIds?.length ?? 0 }}</strong></div>
            <div class="stat-row"><span>Monster Packs</span><strong>{{ currentCampaign.sharedMonsterPackIds?.length ?? 0 }}</strong></div>
            <div class="stat-row"><span>Homebrew Packs</span><strong>{{ currentCampaign.settings?.allowedPackIds?.length ?? 0 }}</strong></div>
          </div>

          <!-- 0.8.351 (F-SCHED): several sessions, votes per time, reset when the times change -->
          <SessionScheduleCard
            :campaign-id="campaignId"
            :can-edit="canDm()"
            :is-owner="isCurrentDm"
            :current-uid="auth.currentUser?.uid ?? ''"
            :next-session="(currentCampaign as any).nextSession"
            :members="members.map(m => ({ uid: m.uid, username: m.username }))"
          />

          <!-- 0.8.363: how you hear your turn when the DM has linked the campaign to Discord -->
          <DiscordTurnPingCard
            v-if="DISCORD_TABLE_LIVE && !isProvingCampaign && auth.currentUser?.uid"
            :campaign-id="campaignId"
            :uid="auth.currentUser.uid"
            :is-dm-team="canDm()"
          />

          <!-- DM prep library: encounter templates + skill challenges (owner
               or co-DM; each sees their OWN prep docs). -->
          <EncounterLibraryCard
            :campaign-id="campaignId"
            :can-dm="canDm()"
          />

          <CampaignHomebrewCard
            :campaign-id="campaignId"
            :is-dm="isCurrentDm"
            :allowed-pack-ids="currentCampaign.settings?.allowedPackIds ?? []"
            :homebrew-allowed="currentCampaign.settings?.homebrewAllowed !== false"
            :member-uids="currentCampaign.memberUids ?? []"
          />

          <!-- 0.8.369 (WHpMxJ74): the campaign's books; match your own Sources to them, or save them as a preset -->
          <CampaignSourcesCard
            v-if="!isProvingCampaign"
            :campaign-id="campaignId"
            :campaign-name="currentCampaign.name ?? ''"
          />

          <!-- 0.8.349: give a homebrew item (DM team); accept or decline one (players) -->
          <CampaignGiftsCard
            v-if="!isProvingCampaign"
            :campaign-id="campaignId"
            :can-dm="canDm()"
            :characters="rosterChars.map(c => ({ charId: c.charId, name: c.name, ownerUid: c.ownerUid, ownerUsername: c.ownerUsername }))"
          />

          <div v-if="(currentCampaign as any).houseRules" class="info-card">
            <div class="card-label">House Rules</div>
            <p class="house-rules-text">{{ (currentCampaign as any).houseRules }}</p>
          </div>
        </div>

        <h3 class="section-title">Party</h3>
        <PartyOverview
          :members="members"
          :dm-uid="currentCampaign.dmUid"
          :party-chars="rosterChars"
          :control-grants="visibleControlGrants(currentCampaign.controlGrants, hiddenCharIds, canDm())"
          :can-grant="isDm()"
          :hidden-char-ids="hiddenCharIds"
          :can-hide="isDm()"
          :can-remove="canDm()"
          :viewer-is-owner="isDm()"
          :benched-char-ids="benchedCharIds"
          :can-bench="isDm()"
          @grant-control="onGrantControl"
          @toggle-hidden="onToggleHidden"
          @remove-character="onRemoveCharacter"
          @toggle-benched="onToggleBenched"
        />
        <p v-if="isDm()" class="card-hint">Running characters for players who don't use the builder? Share your own characters below, then pick who plays each one. They run it at the table; the sheet stays yours.</p>

        <PartyReadiness :party-chars="partyChars" />

        <XpTracker
          v-if="currentCampaign.settings?.xpTracking !== false"
          :campaign-id="campaignId"
          :party-chars="partyChars"
          :is-dm="isCurrentDm"
          :dm-uid="currentCampaign.dmUid"
          :my-uid="auth.currentUser?.uid ?? ''"
          :my-name="auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'DM'"
        />

        <CampaignTreasury
          :campaign-id="campaignId"
          :party-chars="partyChars"
          :is-dm="isCurrentDm"
        />

        <!-- 0.8.366 (AsHNh5sL): the campaign's loot pool — claim, give, sell and split -->
        <LootPoolCard
          v-if="!isProvingCampaign"
          :campaign-id="campaignId"
          :can-dm="canDm()"
          :is-owner="isDm()"
          :claims-off="(currentCampaign.settings as { lootClaimsOff?: boolean } | undefined)?.lootClaimsOff === true"
          :sale-rule="lootSaleRuleOf(currentCampaign.settings)"
          :campaign-pack-ids="currentCampaign.settings?.allowedPackIds ?? []"
          :my-uid="auth.currentUser?.uid ?? ''"
          :my-name="auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'Your DM'"
          :characters="partyChars.filter(c => !c.hidden).map(c => ({ charId: c.charId, name: c.name, ownerUid: c.ownerUid, ownerUsername: c.ownerUsername }))"
        />

        <PartyWishlistCard
          v-if="isCurrentDm"
          :members="members.filter(m => m.uid !== currentCampaign?.dmUid).map(m => ({ uid: m.uid, username: m.username }))"
        />

        <SessionPlanCard v-if="isCurrentDm" :campaign-id="campaignId" />

        <div class="overview-actions">
          <button class="action-btn" @click="showShareCharModal = true">Share a Character</button>
          <button v-if="isCurrentDm" class="action-btn" @click="showShareContentModal = true">Share Content (Maps, Monsters)</button>
          <button v-if="!isCurrentDm" class="action-btn action-btn--danger" @click="leaveCampaign">Leave Campaign</button>
        </div>
      </div>

      <!-- Characters -->
      <div v-if="activeTab === 'characters'" class="tab-panel">
        <CampaignLibrary
          v-if="currentCampaign"
          :campaign="currentCampaign"
          :members="members"
          :current-uid="auth.currentUser?.uid ?? ''"
        />
      </div>

      <!-- Library (DM only) -->
      <div v-if="activeTab === 'library' && isCurrentDm" class="tab-panel">
        <div class="library-header">
          <h3>Content Library</h3>
          <button class="action-btn" @click="showShareContentModal = true">Share Content</button>
        </div>
        <CampaignLibrary
          v-if="currentCampaign"
          :campaign="currentCampaign"
          :members="members"
          :current-uid="auth.currentUser?.uid ?? ''"
        />
        <TreasureParcels
          :campaign-id="campaignId"
          :parcels="(currentCampaign as any)?.treasureParcels"
          :members="members.filter(m => m.uid !== currentCampaign?.dmUid).map(m => ({ uid: m.uid, username: m.username }))"
          :party-size="partyChars.filter(c => !c.hidden).length"
          :characters="partyChars.filter(c => !c.hidden).map(c => ({ charId: c.charId, name: c.name, ownerUid: c.ownerUid }))"
        />
      </div>

      <!-- Journal -->
      <div v-if="activeTab === 'journal'" class="tab-panel">
        <CampaignJournal :campaign-id="campaignId" :is-dm="isCurrentDm" :focus-entry-id="journalFocusId" />
      </div>

      <!-- Materials (handouts) -->
      <div v-if="activeTab === 'materials'" class="tab-panel">
        <MaterialsPanel
          :campaign-id="campaignId"
          :is-dm="isCurrentDm"
          :current-uid="auth.currentUser?.uid ?? ''"
          :members="members.filter(m => m.uid !== currentCampaign?.dmUid).map(m => ({ uid: m.uid, username: m.username }))"
        />
      </div>

      <!-- Messages (private conversations; not in Proving Grounds runs) -->
      <div v-if="activeTab === 'messages' && !isProvingCampaign" class="tab-panel messages-tab">
        <MessagesView :campaign-id="campaignId" v-model:thread="openThread" />
      </div>

      <!-- History -->
      <div v-if="activeTab === 'history'" class="tab-panel">
        <SessionRecaps
          :campaign-id="campaignId" :is-dm="isCurrentDm"
          @open-journal="id => { journalFocusId = id; activeTab = 'journal'; }"
        />
        <CampaignLog :campaign-id="campaignId" :is-dm="isCurrentDm" />
      </div>

      <!-- Settings (DM only) -->
      <div v-if="activeTab === 'settings' && isCurrentDm" class="tab-panel">
        <div class="settings-section">
          <h3>House Rules</h3>
          <p class="card-hint">Shown to everyone on the campaign overview.</p>
          <textarea v-model="houseRulesDraft" class="house-rules-editor" rows="5"
            placeholder="e.g. Diagonals cost 1.5 · Crits confirm on named villains · Inspiration for good snacks"></textarea>
          <button class="action-btn" :disabled="savingHouseRules" @click="saveHouseRules">
            {{ savingHouseRules ? 'Saving…' : 'Save house rules' }}
          </button>
          <p v-if="houseRulesSaveError" class="card-hint" style="color: var(--accent-red);">
            Couldn't save — check your connection and that you're still this campaign's DM.
          </p>
        </div>
        <div class="settings-section">
          <h3>Campaign Details</h3>
          <div class="field">
            <label>Name</label>
            <input v-model="settingsName" class="field-input" />
          </div>
          <div class="field">
            <label>Description</label>
            <textarea v-model="settingsDesc" class="field-textarea" rows="3" />
          </div>
          <button class="action-btn action-btn--primary" :disabled="settingsSaving" @click="saveSettings">
            {{ settingsSaving ? 'Saving...' : 'Save Details' }}
          </button>
        </div>

        <CampaignSettingsPanel
          :campaign-id="campaignId"
          :campaign="currentCampaign"
        />

        <div class="settings-section">
          <h3>Members</h3>
          <MemberManagementPanel
            :campaign-id="campaignId"
            :members="members"
            :dm-uid="currentCampaign.dmUid"
            :current-uid="auth.currentUser?.uid ?? ''"
          />
        </div>

        <div class="settings-section">
          <RecruitmentCard
            :campaign-id="campaignId"
            :campaign-name="currentCampaign.name"
            :invite-code="currentCampaign.inviteCode"
            :my-uid="auth.currentUser?.uid ?? ''"
            :my-username="auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'DM'"
          />
        </div>

        <div class="settings-section danger-zone">
          <h3>Danger Zone</h3>
          <button class="action-btn action-btn--danger" @click="deleteCampaign">
            Delete Campaign
          </button>
        </div>
      </div>
    </div>

    <!-- Modals -->
    <ShareCharacterModal
      v-if="showShareCharModal && myMember"
      :campaign-id="campaignId"
      :member="myMember"
      @close="showShareCharModal = false"
      @updated="() => {}"
    />
    <ShareContentModal
      v-if="showShareContentModal && currentCampaign"
      :campaign="currentCampaign"
      @close="showShareContentModal = false"
      @updated="() => {}"
    />
  </div>
</template>

<style scoped>
.dashboard-loading { padding: 60px; text-align: center; color: var(--text-muted); }
.dashboard-denied { padding: 60px 20px; text-align: center; }
.dashboard-denied h2 { margin: 0 0 8px; }
.dashboard-denied p { color: var(--text-muted); margin: 0 0 16px; }

.campaign-dashboard {
  max-width: 960px;
  margin: 0 auto;
  padding: var(--space-4);
}

/* Header */
.dash-header { margin-bottom: var(--space-4); }
.back-link {
  background: none; border: none; color: var(--text-muted);
  font-size: var(--text-sm); cursor: pointer; padding: 0; margin-bottom: 8px; display: block;
}
.back-link:hover { color: var(--accent-light); }
.dash-header-main h1 { margin: 0 0 4px; font-size: var(--text-2xl); font-weight: 800; }
.dash-desc { margin: 0; color: var(--text-secondary); font-size: var(--text-sm); }
.dash-header-actions { display: flex; align-items: center; gap: 10px; margin-top: 12px; }

.session-badge {
  padding: 4px 12px; border-radius: 20px; font-size: var(--text-xs); font-weight: 600;
}
.session-badge--live { background: #2a5a2a; color: #6c6; border: 1px solid #4a4; }
.session-badge--prep { background: #4a3a10; color: var(--accent-amber); border: 1px solid #8b6914; }

/* Tabs */
.dash-tabs {
  display: flex; gap: 0; border-bottom: 1px solid var(--border-primary);
  margin-bottom: var(--space-4);
}
.dash-tab {
  padding: var(--space-2) var(--space-4);
  background: none; border: none; border-bottom: 2px solid transparent;
  margin-bottom: -1px; color: var(--text-muted);
  font-size: var(--text-sm); font-weight: 500; cursor: pointer;
}
.dash-tab:hover { color: var(--text-primary); }
.dash-tab.active { color: var(--text-primary); border-bottom-color: var(--accent); font-weight: 600; }
.dash-tab-badge {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 18px; height: 18px; padding: 0 5px; margin-left: 6px;
  border-radius: var(--border-radius-md); background: var(--accent-gold); color: var(--accent-ink);
  font-size: var(--text-2xs); font-weight: 800; vertical-align: 1px;
}

/* Messages tab: a fixed-height two-pane view (one pane on phones) */
.messages-tab { height: clamp(420px, calc(100dvh - var(--header-height) - 230px), 820px); }
/* Phones: the view fills the screen between the header and the bottom tab bar (the page scrolls to it — opening
   a conversation focuses its heading, which brings it into view). */
@media (max-width: 767px) {
  .messages-tab { height: calc(100dvh - var(--header-height) - 58px - 12px - env(safe-area-inset-bottom, 0px)); min-height: 380px; }
}
.overview-message-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.overview-message-row .action-btn:disabled { opacity: 0.5; cursor: default; }
.link-btn { background: none; border: none; padding: 0; color: var(--accent-gold); font: inherit; cursor: pointer; text-decoration: underline; }

/* Content */
.dash-content { }
.tab-panel { }

/* Overview */
.overview-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; }
.info-card {
  padding: 14px; background: var(--bg-secondary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
}
.card-label { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 6px; }
.invite-row { display: flex; align-items: center; gap: 8px; }
.invite-code { font-size: var(--text-lg2); font-weight: 700; letter-spacing: 0.1em; color: var(--accent-light); }
.card-hint { font-size: var(--text-2xs); color: var(--text-muted); margin: 6px 0 0; }
.house-rules-editor {
  width: 100%; background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  padding: 8px 10px; font-size: var(--text-sm); font-family: inherit;
  resize: vertical; margin-bottom: 8px;
}
.house-rules-text { white-space: pre-wrap; font-size: var(--text-sm); color: var(--text-secondary, #ccc); margin: 0; }

.stat-row { display: flex; justify-content: space-between; padding: 3px 0; font-size: var(--text-base); }
.stat-row span { color: var(--text-secondary); }

.section-title { font-size: var(--text-base); font-weight: 700; margin: 20px 0 10px; }

.overview-actions { display: flex; gap: 8px; margin-top: 16px; flex-wrap: wrap; }

/* Library */
.library-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
.library-header h3 { margin: 0; }

/* Settings */
.settings-section { margin-bottom: 24px; }
.settings-section h3 { font-size: var(--text-base); font-weight: 700; margin: 0 0 12px; }
.field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
.field label { font-size: var(--text-xs); font-weight: 600; color: var(--text-muted); }
.field-input {
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); padding: 6px 10px; font-size: var(--text-base);
}
.field-textarea {
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); padding: 6px 10px;
  font-size: var(--text-base); resize: vertical; font-family: inherit;
}
.setting-toggle {
  display: flex; align-items: center; gap: 8px;
  padding: 4px 0; font-size: var(--text-base); color: var(--text-secondary); cursor: pointer;
}
.setting-toggle input { accent-color: var(--accent); }
.danger-zone { border-top: 1px solid var(--border-primary); padding-top: 16px; }

/* Shared button styles */
.action-btn {
  padding: 6px 16px; border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); background: none; color: var(--text-secondary);
  font-size: var(--text-sm); cursor: pointer;
}
.action-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
/* 0.8.363 (verify lane, D-3): the ink the site's gold buttons use (--accent-ink: dark on the dark theme's light gold, white
   on the light theme's dark gold). White on the dark theme's gold read 2.4:1 on "Open the table", 1.9:1 hovered. A hover
   moves the gold away from the ink: lighter under the dark ink, darker under the light theme's white. */
.action-btn--primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); text-decoration: none; }
.action-btn--primary:hover { background: var(--accent); color: var(--accent-ink); filter: brightness(1.1); }
:root.theme-light .action-btn--primary:hover { filter: brightness(0.9); }
/* 0.8.363 (D-3): the way to the table is the page's one big button. */
.action-btn--table {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 10px 22px; font-size: var(--text-base); font-weight: 700;
}
.action-btn--table:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.action-btn--danger { color: var(--accent-red); border-color: var(--accent-red); }
.action-btn--danger:hover { background: rgba(220,60,60,0.12); }
.small-btn {
  padding: 3px 10px; border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); background: none; color: var(--text-muted);
  font-size: var(--text-xs); cursor: pointer;
}
.small-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.small-btn--copied,
.small-btn--copied:hover { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }

@media (max-width: 767px) {
  .overview-grid { grid-template-columns: 1fr; }

  .campaign-dashboard {
    padding: var(--space-2);
  }

  .dash-header-actions {
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .dash-tabs {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    /* Fade the clipped edge so "more tabs this way" is visible */
    -webkit-mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
    mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
  }
  .dash-tabs::-webkit-scrollbar { display: none; }

  .dash-tab {
    white-space: nowrap;
    flex-shrink: 0;
    min-height: 44px;
  }
}
</style>
