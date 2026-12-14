<script setup lang="ts">
/**
 * RecruitmentCard — the DM's recruiting console (roadmap C4).
 * Publishing creates the campaign's ONLY public surface: a listing doc
 * with exactly what the DM types here (the campaign itself — members,
 * maps, notes — stays private). Seat requests arrive below; accepting
 * one writes the invite code into the requester's own request doc, so
 * the whole loop needs no messaging system.
 */
import { ref, onMounted } from 'vue';
import type { CampaignListing, SeatRequest } from '@heroic4e/shared';
import {
  publishListing, setListingStatus, deleteListing, getListing,
  listSeatRequests, answerSeatRequest, withdrawSeatRequest,
} from '../../firebaseCampaigns.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';
import { copyText as copyToClipboard } from '../../utils/clipboard.js';

const props = defineProps<{ campaignId: string; campaignName: string; inviteCode: string; myUid: string; myUsername: string }>();
const toast = useToast();

const listing = ref<CampaignListing | null>(null);
const requests = ref<SeatRequest[]>([]);
const loading = ref(true);
const editing = ref(false);
const saving = ref(false);

const pitch = ref('');
const schedule = ref('');
const seatsOpen = ref(2);

onMounted(refresh);
async function refresh(): Promise<void> {
  loading.value = true;
  try {
    listing.value = await getListing(props.campaignId);
    if (listing.value) {
      pitch.value = listing.value.pitch;
      schedule.value = listing.value.schedule;
      seatsOpen.value = listing.value.seatsOpen;
      requests.value = await listSeatRequests(props.campaignId);
    }
  } catch { /* transient */ }
  loading.value = false;
}

async function save(): Promise<void> {
  if (saving.value) return;
  if (!pitch.value.trim()) { toast.warn('Write a pitch — it is the whole listing.'); return; }
  if (!listing.value) {
    const ok = await confirmDialog({
      title: 'Publish this campaign for recruitment?',
      message: 'Creates a public page with your pitch, schedule, and DM name — nothing else from the campaign is exposed. Requests to join arrive here; you accept or decline each one. Unpublish anytime.',
      confirmLabel: 'Publish listing',
    });
    if (!ok) return;
  }
  saving.value = true;
  try {
    await publishListing(props.campaignId, {
      campaignId: props.campaignId,
      dmUid: props.myUid,
      dmUsername: props.myUsername,
      name: props.campaignName,
      pitch: pitch.value.trim(),
      schedule: schedule.value.trim(),
      seatsOpen: Math.max(0, Math.round(seatsOpen.value) || 0),
      status: listing.value?.status ?? 'open',
    });
    editing.value = false;
    await refresh();
    toast.success('Listing published.');
  } catch (err) {
    toast.error(`Publish failed: ${(err as Error).message}`);
  } finally {
    saving.value = false;
  }
}

async function toggleStatus(): Promise<void> {
  if (!listing.value) return;
  const next = listing.value.status === 'open' ? 'closed' : 'open';
  await setListingStatus(props.campaignId, next);
  await refresh();
}

async function unpublish(): Promise<void> {
  if (!(await confirmDialog({ title: 'Unpublish the listing?', message: 'The public page goes away; pending requests are removed with it.', confirmLabel: 'Unpublish' }))) return;
  // Request docs don't cascade — remove the loaded queue first so nothing
  // orphans under the deleted listing.
  for (const r of requests.value) {
    try { await withdrawSeatRequest(props.campaignId, r.uid); } catch { /* best effort */ }
  }
  await deleteListing(props.campaignId);
  listing.value = null;
  requests.value = [];
}

async function answer(r: SeatRequest, status: 'accepted' | 'declined'): Promise<void> {
  await answerSeatRequest(props.campaignId, r.uid, status, status === 'accepted' ? props.inviteCode : null);
  await refresh();
  if (status === 'accepted') toast.success(`${r.username} gets the invite code on their request page.`);
}

const listingUrl = () => `${window.location.origin}/play/${props.campaignId}`;
function copyUrl(): void {
  // 0.8.351: utils/clipboard (timeout + fallback; a failure is a toast, never an unhandled rejection).
  void copyToClipboard(listingUrl(), { success: 'Listing link copied.' });
}
</script>

<template>
  <div class="recruit">
    <div class="rc-head">
      <h3 class="section-title">Recruitment</h3>
      <div v-if="listing" class="rc-head-actions">
        <span class="rc-status" :class="`rc-status--${listing.status}`">{{ listing.status }}</span>
        <button class="rc-btn" @click="copyUrl">Copy link</button>
        <button class="rc-btn" @click="toggleStatus">{{ listing.status === 'open' ? 'Mark full' : 'Reopen' }}</button>
        <button class="rc-btn" @click="editing = !editing">{{ editing ? 'Cancel' : 'Edit' }}</button>
        <button class="rc-btn rc-btn--danger" @click="unpublish">Unpublish</button>
      </div>
    </div>

    <p v-if="!listing && !editing" class="rc-empty">
      Looking for players? Publish a public recruitment page — your pitch and
      schedule, a request-a-seat button, and nothing else from the campaign.
      <button class="rc-btn rc-btn--primary" @click="editing = true">Set up listing</button>
    </p>

    <div v-if="editing || (!listing && editing)" class="rc-editor">
      <textarea v-model="pitch" rows="4" maxlength="2000" class="rc-input" placeholder="The pitch — setting, tone, what kind of table this is, what you expect from players…"></textarea>
      <div class="rc-editor-row">
        <input v-model="schedule" maxlength="200" class="rc-input" placeholder="Schedule — e.g. Sundays 7pm ET, weekly" />
        <label class="rc-seats">Seats <input v-model.number="seatsOpen" type="number" min="0" max="12" /></label>
      </div>
      <button class="rc-btn rc-btn--primary" :disabled="saving" @click="save">{{ saving ? 'Saving…' : (listing ? 'Save changes' : 'Publish listing') }}</button>
    </div>

    <template v-if="listing && !editing">
      <div v-if="requests.length" class="rc-requests">
        <div v-for="r in requests" :key="r.uid" class="rc-req" :class="{ 'rc-req--done': r.status !== 'new' }">
          <div class="rc-req-head">
            <b>{{ r.username }}</b>
            <span class="rc-req-status">{{ r.status }}</span>
          </div>
          <p v-if="r.message" class="rc-req-msg">{{ r.message }}</p>
          <div v-if="r.status === 'new'" class="rc-req-actions">
            <button class="rc-btn rc-btn--primary" @click="answer(r, 'accepted')">Accept — send invite code</button>
            <button class="rc-btn" @click="answer(r, 'declined')">Decline</button>
          </div>
        </div>
      </div>
      <p v-else-if="!loading" class="rc-empty">No seat requests yet — share the listing link, or find players via the Community page.</p>
    </template>
  </div>
</template>

<style scoped>
.recruit { margin-top: var(--space-4); }

.rc-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
.rc-head-actions { display: flex; gap: var(--space-1); align-items: center; flex-wrap: wrap; }

.rc-status { font-size: var(--text-2xs); text-transform: uppercase; letter-spacing: 0.05em; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--border-primary); }
.rc-status--open { color: var(--accent-green); border-color: var(--accent-green); }
.rc-status--closed { color: var(--text-muted, #888); }

.rc-btn {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); padding: 3px 10px;
  font-size: var(--text-xs); cursor: pointer;
}
.rc-btn--primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.rc-btn--danger { color: var(--accent-red); }
.rc-btn:disabled { opacity: 0.6; cursor: default; }

.rc-empty { color: var(--text-muted, #a2a2a0); font-size: var(--text-base); display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }

.rc-editor { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
.rc-editor-row { display: flex; gap: var(--space-2); align-items: center; }
.rc-editor-row .rc-input { flex: 1; }
.rc-input {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); padding: var(--space-2); font-size: var(--text-base); width: 100%;
}
.rc-seats { display: flex; align-items: center; gap: 6px; font-size: var(--text-sm); color: var(--text-secondary); }
.rc-seats input { width: 3.5rem; background: var(--bg-primary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); color: var(--text-primary); padding: 4px; }

.rc-requests { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
.rc-req { border: 1px solid var(--border-primary); border-radius: var(--border-radius); padding: var(--space-2) var(--space-3); font-size: var(--text-base); }
.rc-req--done { opacity: 0.55; }
.rc-req-head { display: flex; justify-content: space-between; }
.rc-req-status { font-size: var(--text-2xs); color: var(--text-muted, #888); text-transform: uppercase; }
.rc-req-msg { margin: var(--space-1) 0; color: var(--text-secondary); white-space: pre-wrap; }
.rc-req-actions { display: flex; gap: var(--space-2); margin-top: var(--space-1); }
</style>
