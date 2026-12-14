<script setup lang="ts">
import { ref, watch } from 'vue';
import { Map as MapIcon } from 'lucide-vue-next';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import { useRouter } from 'vue-router';
import type { FirestoreCampaign } from '@heroic4e/shared';
import { listMyCampaigns, createCampaign } from '../firebaseCampaigns.js';
import { useAuthStore } from '../stores/auth.js';
import { useMessagingStore } from '../stores/messaging.js';
import { campaignApi } from '../api/campaigns.js';
import CampaignCard from '../components/campaign/CampaignCard.vue';

const router = useRouter();
const auth = useAuthStore();

const campaigns = ref<FirestoreCampaign[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

// Create modal
const showCreate = ref(false);
const createName = ref('');
const createDesc = ref('');
const creating = ref(false);

// Join modal
const showJoin = ref(false);
const joinCode = ref('');
const joining = ref(false);
const joinError = ref<string | null>(null);

watch(() => auth.currentUser, (user) => {
  if (user?.uid) {
    loadCampaigns();
  } else if (auth.isAuthReady) {
    loading.value = false;
  }
}, { immediate: true });

async function loadCampaigns() {
  const uid = auth.currentUser?.uid;
  if (!uid) { loading.value = false; return; }
  loading.value = true;
  error.value = null;
  try {
    campaigns.value = await listMyCampaigns(uid);
  } catch (e) {
    error.value = 'Failed to load campaigns.';
  } finally {
    loading.value = false;
  }
}

async function submitCreate() {
  const uid = auth.currentUser?.uid;
  const username = auth.userProfile?.username ?? auth.userProfile?.displayName ?? 'Unknown';
  if (!uid || !createName.value.trim()) return;
  creating.value = true;
  try {
    const id = await createCampaign(uid, username, {
      name: createName.value.trim(),
      description: createDesc.value.trim(),
    });
    showCreate.value = false;
    createName.value = '';
    createDesc.value = '';
    await loadCampaigns();
    router.push({ name: 'campaign-dashboard', params: { campaignId: id } });
  } finally {
    creating.value = false;
  }
}

async function submitJoin() {
  const code = joinCode.value.trim().toUpperCase();
  if (!code) return;
  joining.value = true;
  joinError.value = null;
  try {
    const result = await campaignApi.joinCampaign(code);
    showJoin.value = false;
    joinCode.value = '';
    await loadCampaigns();
    router.push({ name: 'campaign-dashboard', params: { campaignId: result.campaignId } });
  } catch (e: unknown) {
    joinError.value = e instanceof Error ? e.message : 'Invalid or expired invite code.';
  } finally {
    joining.value = false;
  }
}

function openCampaign(campaign: FirestoreCampaign) {
  router.push({ name: 'campaign-dashboard', params: { campaignId: campaign.id } });
}

// Campaign messaging: the unread badge on each card (muted conversations count only when you were mentioned).
const messaging = useMessagingStore();
function unreadIn(campaignId: string): number {
  return messaging.unreadByCampaign[campaignId] ?? 0;
}
function openMessages(campaign: FirestoreCampaign) {
  router.push({ name: 'campaign-dashboard', params: { campaignId: campaign.id }, query: { tab: 'messages' } });
}
</script>

<template>
  <div class="campaigns-page">
    <div class="campaigns-header">
      <div>
        <h1 class="page-title">Campaigns</h1>
        <p class="page-subtitle">Manage your D&amp;D 4e campaigns</p>
      </div>
      <div v-if="auth.isSignedIn" class="header-actions">
        <button class="btn btn--secondary" @click="showJoin = true">Join Campaign</button>
        <button class="btn btn--primary" @click="showCreate = true">+ New Campaign</button>
      </div>
    </div>

    <!-- Cross-discovery for the DM-less mode (and the only path to it on
         tablet widths, where the header nav has no room for the link). -->
    <router-link to="/proving-grounds" class="campaigns-proving-banner">
      <b>The Proving Grounds</b> — dungeon runs with no DM needed, solo or with
      friends, plus the Weekly Gauntlet leaderboard. →
    </router-link>

    <div v-if="!auth.isSignedIn" class="campaigns-signin-prompt">
      <p>Run campaigns with shared maps, encounters, a party roster, and a campaign wiki — or join a friend's game with an invite code.</p>
      <button class="btn btn--primary" @click="auth.openAuthModal()">Sign In</button>
      <p class="campaigns-try-tools">
        Or try the DM tools without an account:
        <router-link to="/dm-tools/map-editor">Map Maker</router-link> ·
        <router-link to="/dm-tools/encounter-builder">Encounter Builder</router-link> ·
        <router-link to="/dm-tools/encounter-tracker">Encounter Tracker</router-link> ·
        <router-link to="/monster-builder">Monster Builder</router-link>
      </p>
    </div>

    <div v-else-if="loading" class="campaigns-loading">Loading campaigns…</div>

    <div v-else-if="error" class="campaigns-error">{{ error }}</div>

    <UiEmptyState
      v-else-if="campaigns.length === 0"
      class="campaigns-empty"
      :icon="MapIcon"
      title="No campaigns yet"
      text="A campaign is a table: a map, the party and the fights. Start one as the DM, or join a friend's with the invite code they send you."
    >
      <button class="btn btn--secondary" @click="showJoin = true">Join with a code</button>
      <button class="btn btn--primary" @click="showCreate = true">New campaign</button>
    </UiEmptyState>

    <div v-else class="campaigns-list">
      <div v-for="c in campaigns" :key="c.id" class="camp-card-wrap">
        <CampaignCard
          :campaign="c"
          :current-uid="auth.currentUser?.uid"
          @click="openCampaign(c)"
        />
        <!-- Campaign messaging: unread messages in this campaign; opens its Messages tab -->
        <button
          v-if="unreadIn(c.id) > 0"
          type="button"
          class="camp-unread"
          :aria-label="`${unreadIn(c.id)} unread message${unreadIn(c.id) === 1 ? '' : 's'} in ${c.name} — open Messages`"
          @click.stop="openMessages(c)"
        >
          <span aria-hidden="true"><UiGlyph name="mail" /> {{ unreadIn(c.id) > 99 ? '99+' : unreadIn(c.id) }}</span>
        </button>
      </div>
    </div>
  </div>

  <!-- Create campaign modal -->
  <div v-if="showCreate" class="modal-backdrop" @click.self="showCreate = false">
    <div class="modal">
      <div class="modal-header">
        <h3 class="modal-title">New Campaign</h3>
        <button class="modal-close" @click="showCreate = false">✕</button>
      </div>
      <div class="modal-body">
        <label class="form-label">
          Campaign Name
          <input v-model="createName" class="form-input" placeholder="The Scales of War" maxlength="80" />
        </label>
        <label class="form-label">
          Description
          <textarea
            v-model="createDesc"
            class="form-input form-textarea"
            placeholder="An epic adventure across the Nentir Vale…"
            maxlength="500"
            rows="3"
          />
        </label>
      </div>
      <div class="modal-footer">
        <button class="btn btn--secondary" @click="showCreate = false">Cancel</button>
        <button
          class="btn btn--primary"
          :disabled="creating || !createName.trim()"
          @click="submitCreate"
        >
          {{ creating ? 'Creating…' : 'Create' }}
        </button>
      </div>
    </div>
  </div>

  <!-- Join campaign modal -->
  <div v-if="showJoin" class="modal-backdrop" @click.self="showJoin = false">
    <div class="modal">
      <div class="modal-header">
        <h3 class="modal-title">Join Campaign</h3>
        <button class="modal-close" @click="showJoin = false">✕</button>
      </div>
      <div class="modal-body">
        <label class="form-label">
          Invite Code
          <input
            v-model="joinCode"
            class="form-input"
            placeholder="H4E-XXXXX-XXXXX"
            maxlength="24"
            style="text-transform: uppercase; letter-spacing: 0.1em; font-family: monospace; font-size: 1.1em;"
            @keydown.enter="submitJoin"
          />
        </label>
        <p v-if="joinError" class="form-error">{{ joinError }}</p>
      </div>
      <div class="modal-footer">
        <button class="btn btn--secondary" @click="showJoin = false">Cancel</button>
        <button
          class="btn btn--primary"
          :disabled="joining || !joinCode.trim()"
          @click="submitJoin"
        >
          {{ joining ? 'Joining…' : 'Join' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.campaigns-page {
  max-width: 720px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

.campaigns-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  flex-wrap: wrap;
}
.page-title {
  font-size: var(--text-2xl);
  font-weight: 800;
  color: var(--text-primary);
  margin: 0;
}
.page-subtitle { font-size: var(--text-sm); color: var(--text-muted); margin: 4px 0 0; }

.header-actions { display: flex; gap: var(--space-2); }

.campaigns-loading, .campaigns-error {
  text-align: center;
  color: var(--text-muted);
  padding: var(--space-8);
}
.campaigns-error { color: var(--accent-red); }

.campaigns-empty {
  text-align: center;
  color: var(--text-muted);
  padding: var(--space-8) 0;
  font-size: var(--text-sm);
}
.campaigns-empty-sub { font-size: var(--text-sm); margin-top: var(--space-2); }
.campaigns-empty-actions {
  display: flex;
  justify-content: center;
  gap: var(--space-2);
  margin-top: var(--space-4);
}

.campaigns-proving-banner {
  display: block;
  background: var(--bg-secondary);
  border: 1px solid var(--accent-gold, #d4af37);
  border-radius: var(--border-radius-md);
  padding: 12px 16px;
  margin-bottom: 16px;
  color: var(--text-secondary);
  text-decoration: none;
  font-size: var(--text-sm);
  transition: border-color 0.15s, color 0.15s;
}
.campaigns-proving-banner:hover {
  color: var(--text-primary);
  text-decoration: none;
}
.campaigns-proving-banner b { color: var(--accent-gold, #d4af37); }

.campaigns-signin-prompt {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: 28px 24px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.campaigns-signin-prompt p {
  color: var(--text-secondary);
  font-size: var(--text-sm);
  margin: 0;
  max-width: 420px;
}
.campaigns-try-tools {
  font-size: var(--text-xs) !important;
  color: var(--text-muted) !important;
}
.campaigns-try-tools a { color: var(--accent-gold); }

.campaigns-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.camp-card-wrap { position: relative; }
.camp-unread {
  position: absolute;
  top: -9px;
  right: 14px;
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 0 9px;
  border: none;
  border-radius: 999px;
  background: var(--accent-gold);
  color: var(--accent-ink);
  font-size: var(--text-2xs);
  font-weight: 800;
  font-family: inherit;
  cursor: pointer;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
}
.camp-unread:hover { filter: brightness(1.1); }
@media (pointer: coarse) {
  .camp-unread { min-height: 32px; padding: 0 12px; top: -12px; }
}

/* Modal */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 200;
}
.modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: 420px;
  max-width: 95vw;
  display: flex;
  flex-direction: column;
}
.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}
.modal-title { font-size: var(--text-base); font-weight: 700; color: var(--text-primary); margin: 0; }
.modal-close { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-lg); }
.modal-body { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-4);
  border-top: 1px solid var(--border-primary);
}

.form-label { display: flex; flex-direction: column; gap: 6px; font-size: var(--text-sm); font-weight: 600; color: var(--text-secondary); }
.form-input {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 7px 10px;
  color: var(--text-primary);
  font-size: var(--text-sm);
 
  font-family: inherit;
}
.form-input:focus { border-color: var(--accent); }
.form-textarea { resize: vertical; min-height: 72px; }
.form-error { color: var(--accent-red); font-size: var(--text-sm); margin: 0; }

/* .btn chrome comes from main.css (global family). */

/* ── Mobile ── */
@media (max-width: 767px) {
  .campaigns-page {
    padding: var(--space-2);
  }

  .campaigns-header {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
  }

  .header-actions {
    width: 100%;
  }

  .header-actions button {
    width: 100%;
    min-height: 44px;
  }

  .btn {
    min-height: 44px;
  }
}
</style>
