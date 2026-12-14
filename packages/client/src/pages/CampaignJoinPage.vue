<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { campaignApi } from '../api/campaigns.js';
import { useAuthStore } from '../stores/auth.js';
import { isRetiredInviteCode, isStrongInviteCode, normalizeInviteCode } from '../utils/inviteCode.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const code = computed(() => normalizeInviteCode(route.params.code as string ?? ''));

const joining = ref(false);
const joinError = ref<string | null>(null);

// Invite codes are checked by the server when the player presses Join (code documents are not readable from the
// page). What the page can tell from the code alone: an old four-character code is retired, and anything not shaped
// like a code is not one.
const loading = computed(() => !auth.isAuthReady);
const retired = computed(() => isRetiredInviteCode(code.value));
const notFound = computed(() => !retired.value && !isStrongInviteCode(code.value));

// Signed-out visitors get a sign-in card that keeps the code (it's in the URL).
const needsSignIn = computed(() => auth.isAuthReady && !auth.isSignedIn);

async function joinCampaign() {
  if (!auth.currentUser) {
    auth.showAuthModal = true;
    return;
  }
  joining.value = true;
  joinError.value = null;
  try {
    const result = await campaignApi.joinCampaign(code.value);
    router.push({ name: 'campaign-dashboard', params: { campaignId: result.campaignId } });
  } catch (e: unknown) {
    joinError.value = e instanceof Error ? e.message : 'Failed to join campaign.';
  } finally {
    joining.value = false;
  }
}
</script>

<template>
  <div class="join-page">
    <div class="join-card">
      <div v-if="loading" class="join-loading">Checking invite code…</div>

      <div v-else-if="needsSignIn" class="join-content">
        <div class="join-icon"><UiGlyph name="swords" /></div>
        <h2 class="join-title">You’ve been invited to a campaign!</h2>
        <p class="join-subtitle">Sign in (or create a free account) to accept the invite — your code <strong>{{ code }}</strong> stays right here.</p>
        <button class="btn btn--primary" @click="auth.showAuthModal = true">Sign In to Join</button>
      </div>

      <div v-else-if="retired" class="join-notfound">
        <div class="join-icon join-icon--error">✕</div>
        <h2 class="join-title">This code is no longer valid</h2>
        <p class="join-subtitle">Invite codes changed to a longer form (H4E-XXXXX-XXXXX). Ask your DM for the current code or link.</p>
        <button class="btn btn--secondary" @click="router.push({ name: 'campaigns' })">
          Back to Campaigns
        </button>
      </div>

      <div v-else-if="notFound" class="join-notfound">
        <div class="join-icon join-icon--error">✕</div>
        <h2 class="join-title">Invalid Code</h2>
        <p class="join-subtitle">That doesn't look like an invite code. Codes look like H4E-XXXXX-XXXXX — check the link, or ask your DM for it again.</p>
        <button class="btn btn--secondary" @click="router.push({ name: 'campaigns' })">
          Back to Campaigns
        </button>
      </div>

      <div v-else class="join-content">
        <div class="join-icon"><UiGlyph name="swords" /></div>
        <h2 class="join-title">You’ve been invited</h2>
        <p class="join-subtitle">Join to see the campaign.</p>
        <div class="join-code">{{ code }}</div>

        <p v-if="joinError" class="join-error">{{ joinError }}</p>

        <button
          class="btn btn--primary btn--large"
          :disabled="joining"
          @click="joinCampaign"
        >
          {{ joining ? 'Joining…' : 'Join Campaign' }}
        </button>

        <button class="btn btn--ghost" @click="router.push({ name: 'campaigns' })">
          Cancel
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.join-page {
  min-height: 60vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-6) var(--space-4);
}

.join-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-lg);
  padding: var(--space-8) var(--space-6);
  max-width: 400px;
  width: 100%;
  text-align: center;
  display: flex;
  align-items: center;
  justify-content: center;
}

.join-loading { color: var(--text-muted); font-size: var(--text-sm); }

.join-notfound, .join-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
}

.join-icon {
  font-size: 40px;
  line-height: 1;
}
.join-icon--error { opacity: 0.5; }

.join-title {
  font-size: var(--text-xl);
  font-weight: 800;
  color: var(--text-primary);
  margin: 0;
}

.join-subtitle {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin: 0;
}

.join-meta {
  display: flex;
  gap: var(--space-4);
  font-size: var(--text-sm);
  color: var(--text-muted);
}

.join-code {
  font-family: monospace;
  font-size: var(--text-xl);
  font-weight: 800;
  color: var(--accent-purple);
  background: rgba(155,109,217,0.1);
  border: 1px solid rgba(155,109,217,0.25);
  padding: 6px 16px;
  border-radius: var(--border-radius);
  letter-spacing: 0.15em;
}

.join-error {
  color: var(--accent-red);
  font-size: var(--text-sm);
  margin: 0;
}

/* .btn chrome from main.css; this page's buttons span the card. */
.btn { width: 100%; }
</style>
