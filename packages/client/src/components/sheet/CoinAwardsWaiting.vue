<script setup lang="ts">
/**
 * 0.8.367 (lane L): coin awards waiting for THIS character, on the sheet beside the coin purse — a share of a campaign's
 * loot sale, a money row or treasury the DM handed out (utils/coinAwards.ts). Accept puts the coins in the purse as one
 * ledger line saying where they came from; a second accept adds nothing.
 */
import { computed, ref } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { useGiftInbox } from '../../composables/useGiftInbox.js';
import { useToast } from '../../composables/useToast.js';
import { isCoinGift, type AnyGift } from '../../utils/coinAwards.js';

const store = useBuilderV3Store();
const inbox = useGiftInbox();
const toast = useToast();
const busy = ref<string | null>(null);

const waiting = computed(() => store.charId && !store.viewingReadOnly
  ? (inbox.openGifts.value as AnyGift[]).filter(g => isCoinGift(g) && g.toCharId === store.charId)
  : []);

async function accept(g: AnyGift) {
  busy.value = g.id;
  try {
    const r = await inbox.acceptGift(g);
    if (r.ok) toast.success(`${g.itemName} added to the coin purse.`); else toast.error(r.error);
  } finally { busy.value = null; }
}
</script>

<template>
  <div v-if="waiting.length" class="coin-awards" data-testid="sheet-coin-awards">
    <div v-for="g in waiting" :key="g.id" class="ca-row">
      <UiGlyph name="coins" />
      <span class="ca-text"><strong>{{ g.itemName }}</strong> from {{ inbox.campaignNames.value.get(g.campaignId) ?? 'your campaign' }}<template v-if="g.note"> · {{ g.note }}</template></span>
      <button type="button" class="ca-btn" :disabled="busy === g.id" data-testid="sheet-coin-accept" @click="accept(g)">{{ busy === g.id ? 'Adding…' : 'Accept' }}</button>
    </div>
  </div>
</template>

<style scoped>
.coin-awards { display: flex; flex-direction: column; gap: var(--space-1); margin: var(--space-1) 0 var(--space-2); }
.ca-row {
  display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;
  padding: 4px 8px; border: 1px solid var(--accent-gold, #c9a227); border-radius: var(--border-radius-sm);
  font-size: var(--text-xs); color: var(--text-secondary);
}
.ca-text { flex: 1; min-width: 10rem; }
.ca-btn {
  border: 1px solid var(--border-color, #3a3a42); border-radius: var(--border-radius-sm); padding: 2px 10px;
  background: var(--bg-secondary); color: var(--accent-gold); cursor: pointer; font-size: var(--text-xs);
}
.ca-btn:disabled { opacity: 0.5; cursor: default; }
</style>
