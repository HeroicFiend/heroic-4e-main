<script setup lang="ts">
/**
 * CampaignListingPage — /play/:campaignId (roadmap C4).
 * The public face of a recruiting campaign: pitch, schedule, DM, seats.
 * Request a seat (signed-in, one per user, withdrawable); when the DM
 * accepts, YOUR request shows the invite code right here — no DMs, no
 * notifications machinery, just your own doc updating.
 */
import { ref, onMounted, computed } from 'vue';
import { useRoute } from 'vue-router';
import type { CampaignListing, SeatRequest } from '@heroic4e/shared';
import { getListing, requestSeat, getMySeatRequest, withdrawSeatRequest } from '../firebaseCampaigns.js';
import { useFirebaseAuth } from '../firebase.js';
import { useAuthStore } from '../stores/auth.js';
import { useToast } from '../composables/useToast.js';
import ReportModal from '../components/community/ReportModal.vue';
import { setPageMeta } from '../composables/usePageMeta.js';
import { siteName } from '../site.js';

const route = useRoute();
const toast = useToast();
const auth = useAuthStore();
const campaignId = route.params.campaignId as string;

const listing = ref<CampaignListing | null>(null);
const myRequest = ref<SeatRequest | null>(null);
const loading = ref(true);
const message = ref('');
const sending = ref(false);
const showReport = ref(false);

const me = useFirebaseAuth().currentUser;
const isDm = computed(() => !!me.value && listing.value?.dmUid === me.value.uid);

onMounted(async () => {
  try {
    listing.value = await getListing(campaignId);
    if (listing.value && me.value) {
      myRequest.value = await getMySeatRequest(campaignId, me.value.uid);
    }
    if (listing.value) {
      setPageMeta({
        title: `${listing.value.name} — recruiting players | ${siteName()}`,
        description: listing.value.pitch.slice(0, 150),
        canonicalPath: `/play/${campaignId}`,
      });
    }
  } catch { /* not found renders below */ }
  loading.value = false;
});

async function send(): Promise<void> {
  if (sending.value || !listing.value) return;
  const uid = me.value?.uid;
  if (!uid) { auth.openAuthModal(); return; }
  sending.value = true;
  try {
    const username = auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'A player';
    await requestSeat(campaignId, uid, username, message.value.trim());
    myRequest.value = await getMySeatRequest(campaignId, uid);
    toast.success('Request sent — check back here for the answer.');
  } catch (err) {
    toast.error(`Request failed: ${(err as Error).message}`);
  } finally {
    sending.value = false;
  }
}

async function withdraw(): Promise<void> {
  const uid = me.value?.uid;
  if (!uid) return;
  try {
    await withdrawSeatRequest(campaignId, uid);
    myRequest.value = null;
  } catch (err) {
    toast.error(`Withdraw failed: ${(err as Error).message}`);
  }
}
</script>

<template>
  <div class="listing-page">
    <div v-if="loading" class="lp-state"><UiLoading :rows="4" /></div>
    <div v-else-if="!listing" class="lp-state">
      <h2>No listing here</h2>
      <p>This campaign isn't recruiting (or the listing was taken down).</p>
      <router-link to="/community" class="lp-link">Browse recruiting games →</router-link>
    </div>

    <template v-else>
      <div class="lp-card">
        <div class="lp-head">
          <h1>{{ listing.name }}</h1>
          <span class="lp-status" :class="`lp-status--${listing.status}`">
            {{ listing.status === 'open' ? `${listing.seatsOpen} seat${listing.seatsOpen === 1 ? '' : 's'} open` : 'Currently full' }}
          </span>
        </div>
        <div class="lp-meta">
          Run by <router-link :to="`/user/${listing.dmUsername}`" class="lp-link">@{{ listing.dmUsername }}</router-link>
          <span v-if="listing.schedule"> · {{ listing.schedule }}</span>
        </div>
        <p class="lp-pitch">{{ listing.pitch }}</p>

        <div v-if="isDm" class="lp-own">
          This is your listing — manage it from the
          <router-link :to="`/campaign/${campaignId}`" class="lp-link">campaign dashboard</router-link>.
        </div>

        <template v-else>
          <div v-if="myRequest" class="lp-request">
            <template v-if="myRequest.status === 'accepted'">
              <div class="lp-accepted">
                <UiGlyph name="party-popper" /> You're in! Join with code
                <router-link :to="`/join/${myRequest.inviteCode}`" class="lp-code">{{ myRequest.inviteCode }}</router-link>
              </div>
            </template>
            <template v-else-if="myRequest.status === 'declined'">
              <p class="lp-declined">The DM went another way this time. The dice giveth…</p>
            </template>
            <template v-else>
              <p class="lp-pending">Your request is in — the answer appears right here when the DM responds.</p>
              <button class="lp-report" @click="withdraw">Withdraw request</button>
            </template>
          </div>

          <div v-else-if="listing.status === 'open'" class="lp-request-form">
            <textarea v-model="message" rows="3" maxlength="300" class="lp-input" placeholder="A line about you — experience with 4e, what you like to play, timezone… (optional)"></textarea>
            <button class="lp-btn" :disabled="sending" @click="send">{{ sending ? 'Sending…' : 'Request a seat' }}</button>
            <p class="lp-note">Signed-in only. The DM sees your username and this message — nothing else.</p>
          </div>
        </template>
      </div>

      <button class="lp-report" @click="showReport = true">⚑ Report listing</button>
      <ReportModal
        v-if="showReport"
        target-type="campaign"
        :target-id="campaignId"
        :target-name="listing.name"
        @close="showReport = false"
      />
    </template>
  </div>
</template>

<style scoped>
.listing-page { max-width: 720px; margin: 0 auto; padding: var(--space-4); }

.lp-state { text-align: center; padding: 48px 0; color: var(--text-secondary); }

.lp-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
}

.lp-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
.lp-head h1 { margin: 0; font-size: var(--text-2xl); }

.lp-status { font-size: var(--text-sm); padding: 2px 10px; border-radius: 999px; border: 1px solid var(--border-primary); }
.lp-status--open { color: var(--accent-green); border-color: var(--accent-green); }
.lp-status--closed { color: var(--text-muted, #888); }

.lp-meta { margin-top: 4px; color: var(--text-secondary); font-size: var(--text-base); }
.lp-pitch { margin: var(--space-3) 0; white-space: pre-wrap; line-height: 1.55; }

.lp-link { color: var(--accent); text-decoration: none; }
.lp-link:hover { text-decoration: underline; }

.lp-own { font-size: var(--text-base); color: var(--text-secondary); }

.lp-request-form { display: flex; flex-direction: column; gap: var(--space-2); }
.lp-input {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); padding: var(--space-2); font-size: var(--text-base);
}
.lp-btn {
  align-self: flex-start;
  background: var(--accent); border: none; border-radius: var(--border-radius);
  color: var(--accent-ink); padding: var(--space-2) var(--space-4); font-size: var(--text-base); cursor: pointer;
}
.lp-btn:disabled { opacity: 0.6; }
.lp-note { margin: 0; font-size: var(--text-xs); color: var(--text-muted, #888); }

.lp-request { font-size: var(--text-base); }
.lp-accepted { font-size: var(--text-lg); }
.lp-code { font-weight: 800; letter-spacing: 0.05em; color: var(--accent-gold, #c9a227); }
.lp-pending { color: var(--text-secondary); }
.lp-declined { color: var(--text-muted, #888); }

.lp-report {
  margin-top: var(--space-3);
  background: none; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-muted, #888); padding: 2px 10px; font-size: var(--text-xs); cursor: pointer;
}
</style>
