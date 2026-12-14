<script setup lang="ts">
/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss): the campaign page's gift card.
 *  - The DM team: "Give item" (GiveItemModal) and the campaign's gifts with their answers; an open offer can be taken
 *    back, an answered one cleared off the list.
 *  - A player: the items given to their characters here, Accept / Decline (composables/useGiftInbox.ts does the write).
 */
import { ref, computed, watch, onUnmounted } from 'vue';
import type { FirestoreCampaignGift } from '@heroic4e/shared';
import { useGiftInbox } from '../../composables/useGiftInbox.js';
import { useToast } from '../../composables/useToast.js';
import GiveItemModal from './GiveItemModal.vue';
// 0.8.367 (lane L): coin awards share the gifts collection; the loot pool card lists them, not this one.
import { isCoinGift } from '../../utils/coinAwards.js';

const props = defineProps<{
  campaignId: string;
  canDm: boolean;
  characters: ReadonlyArray<{ charId: string; name: string; ownerUid: string; ownerUsername: string }>;
}>();

const toast = useToast();
const inbox = useGiftInbox();
const showGive = ref(false);
const busy = ref<string | null>(null);

// DM team: every gift of the campaign.
const campaignGifts = ref<FirestoreCampaignGift[]>([]);
let unsub: (() => void) | null = null;
watch(() => [props.campaignId, props.canDm] as const, async ([cid, dm]) => {
  unsub?.(); unsub = null; campaignGifts.value = [];
  if (!dm || !cid) return;
  const { watchCampaignGifts } = await import('../../firebaseCampaigns.js');
  unsub = watchCampaignGifts(cid, g => { campaignGifts.value = g; }, () => { campaignGifts.value = []; });
}, { immediate: true });
onUnmounted(() => unsub?.());

const seconds = (g: FirestoreCampaignGift) => (g.createdAt as { seconds?: number } | null)?.seconds ?? 0;
const dmList = computed(() => campaignGifts.value.filter(g => !isCoinGift(g)).sort((a, b) => seconds(b) - seconds(a)).slice(0, 20));
const myOpen = computed(() => inbox.openGifts.value.filter(g => g.campaignId === props.campaignId && !isCoinGift(g)));
const myAnswered = computed(() => inbox.allGifts.value
  .filter(g => g.campaignId === props.campaignId && g.status !== 'offered' && !isCoinGift(g))
  .sort((a, b) => seconds(b) - seconds(a)).slice(0, 5));

async function accept(g: FirestoreCampaignGift): Promise<void> {
  busy.value = g.id;
  const r = await inbox.acceptGift(g);
  busy.value = null;
  if (r.ok) toast.success(`${g.itemName} is in ${g.toCharName}'s inventory, carried. Equip it from the builder's Gear step.`);
  else toast.error(r.error);
}
async function decline(g: FirestoreCampaignGift): Promise<void> {
  busy.value = g.id;
  const r = await inbox.declineGift(g);
  busy.value = null;
  if (!r.ok) toast.error(r.error);
}
async function withdraw(g: FirestoreCampaignGift): Promise<void> {
  busy.value = g.id;
  try {
    const { withdrawGift } = await import('../../firebaseCampaigns.js');
    await withdrawGift(props.campaignId, g.id);
  } catch {
    toast.error("Couldn't remove it — check your connection.");
  } finally { busy.value = null; }
}
const STATUS: Record<string, string> = { offered: 'waiting', accepted: 'accepted', declined: 'declined' };
</script>

<template>
  <div v-if="canDm || myOpen.length || myAnswered.length" class="info-card gifts-card" data-testid="gifts-card">
    <div class="card-label">Item gifts</div>

    <template v-if="canDm">
      <button class="small-btn" :disabled="characters.length === 0" data-testid="gift-open" @click="showGive = true">Give item…</button>
      <p v-if="characters.length === 0" class="card-hint">No characters on the roster yet.</p>
      <ul v-if="dmList.length" class="gift-list">
        <li v-for="g in dmList" :key="g.id" class="gift-row">
          <span><strong>{{ g.itemName }}</strong> → {{ g.toCharName }}</span>
          <span class="gift-status" :class="`gift-status--${g.status}`">{{ STATUS[g.status] ?? g.status }}</span>
          <button class="link-btn" :disabled="busy === g.id" @click="withdraw(g)">{{ g.status === 'offered' ? 'Take back' : 'Clear' }}</button>
        </li>
      </ul>
      <p v-else class="card-hint">Give one of your homebrew items to a character — DM-only items too. The player accepts it from this page or the builder.</p>
    </template>

    <template v-if="myOpen.length || myAnswered.length">
      <ul class="gift-list">
        <li v-for="g in myOpen" :key="g.id" class="gift-row gift-row--open">
          <span><strong>{{ g.itemName }}</strong> for {{ g.toCharName }} <span class="card-hint">from {{ g.fromName }}</span></span>
          <span v-if="g.note" class="card-hint gift-note">"{{ g.note }}"</span>
          <span class="gift-actions">
            <button class="small-btn" :disabled="busy === g.id" data-testid="gift-accept" @click="accept(g)">{{ busy === g.id ? 'Adding…' : 'Accept' }}</button>
            <button class="link-btn" :disabled="busy === g.id" @click="decline(g)">Decline</button>
          </span>
        </li>
        <li v-for="g in myAnswered" :key="g.id" class="gift-row">
          <span>{{ g.itemName }} for {{ g.toCharName }}</span>
          <span class="gift-status" :class="`gift-status--${g.status}`">{{ STATUS[g.status] ?? g.status }}</span>
        </li>
      </ul>
    </template>

    <GiveItemModal v-if="showGive" :campaign-id="campaignId" :characters="characters" @close="showGive = false" />
  </div>
</template>

<style scoped>
.info-card { padding: 14px; background: var(--bg-secondary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md); }
.card-label { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 6px; }
.card-hint { font-size: var(--text-2xs); color: var(--text-muted); margin: 6px 0 0; }
.small-btn { padding: 3px 10px; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); background: none; color: var(--text-muted); font-size: var(--text-xs); cursor: pointer; }
.small-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.small-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.gift-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.gift-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; font-size: var(--text-base); }
.gift-row--open { padding: 6px 8px; border: 1px solid var(--accent, #7b5ea7); border-radius: var(--border-radius); }
.gift-note { flex-basis: 100%; font-style: italic; }
.gift-actions { display: flex; gap: 8px; margin-left: auto; }
.gift-status { font-size: var(--text-2xs); padding: 0 6px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-color, #444); color: var(--text-muted, #888); }
.gift-status--accepted { border-color: var(--accent-green); }
.gift-status--declined { opacity: 0.7; }
.link-btn { background: none; border: none; padding: 0; color: var(--accent-light, #9e7fcb); cursor: pointer; font-size: var(--text-sm); }
.link-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
