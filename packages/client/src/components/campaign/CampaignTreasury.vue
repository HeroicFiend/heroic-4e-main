<script setup lang="ts">
/**
 * CampaignTreasury — per-character gold + consumables that live with the
 * CAMPAIGN (roadmap A5 MVP). Same characterState docs as XP, so the data
 * survives rebuilds and never bloats the portable character file. DM
 * edits inline; players read. Treasure-parcel awards land here later
 * (A3-full).
 *
 * 0.8.367 (lane L): what the treasury is for now. Money the party finds reaches the SHEETS (the loot pool's sale and
 * hand-outs are coin awards the players accept onto their coin purses — utils/coinAwards.ts); the treasury stays the
 * DM's own note of what each character holds with the campaign (a bank, a share kept back). 0.8.366 put sale shares
 * here; "Hand out the treasury" sends every character's treasury gold to their purse the same way (a coin award; a
 * character the DM runs is paid at once) and sets it to 0, in one batch — nothing vanishes and nothing is paid twice.
 */
import { ref, computed, onMounted, onUnmounted } from 'vue';
import type { DeepReadonly } from 'vue';
import type { CampaignCharacterState } from '@heroic4e/shared';
import { watchCampaignCharacterStates, updateCharacterTreasury } from '../../firebaseCampaigns.js';
import type { PartyCharacter } from '../../composables/usePartyState.js';
import { useToast } from '../../composables/useToast.js';
import { useAuthStore } from '../../stores/auth.js';
import { useGiftInbox, quietGifts } from '../../composables/useGiftInbox.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import type { AnyGift } from '../../utils/coinAwards.js';

const props = defineProps<{
  campaignId: string;
  partyChars: readonly DeepReadonly<PartyCharacter>[];
  isDm: boolean;
}>();

const toast = useToast();
const auth = useAuthStore();
const inbox = useGiftInbox();
const states = ref<Map<string, CampaignCharacterState>>(new Map());
let unsub: (() => void) | null = null;

onMounted(() => {
  unsub = watchCampaignCharacterStates(props.campaignId, (m) => { states.value = m; });
});
onUnmounted(() => { unsub?.(); });

const rows = computed(() =>
  props.partyChars.map(c => ({
    charId: c.charId,
    name: c.name,
    gold: states.value.get(c.charId)?.gold ?? 0,
    consumables: states.value.get(c.charId)?.consumables ?? '',
  })));

const partyGold = computed(() => rows.value.reduce((sum, r) => sum + r.gold, 0));
const anyTreasury = computed(() => rows.value.some(r => r.gold > 0 || r.consumables));

/** charId being edited, or null. One row at a time keeps saves obvious. */
const editing = ref<string | null>(null);
const draftGold = ref(0);
const draftConsumables = ref('');
const saving = ref(false);

function startEdit(r: { charId: string; gold: number; consumables: string }): void {
  editing.value = r.charId;
  draftGold.value = r.gold;
  draftConsumables.value = r.consumables;
}

const handing = ref(false);
async function handOut(): Promise<void> {
  const uid = auth.currentUser?.uid;
  const paying = rows.value.filter(r => r.gold > 0);
  if (!uid || handing.value || !paying.length) return;
  const ok = await confirmDialog({
    title: 'Hand out the treasury?',
    message: `${paying.map(r => `${r.gold.toLocaleString()} gp to ${r.name}`).join(', ')} — into each character's coin purse once its player accepts it (a character you run is paid at once). The treasury goes to 0.`,
    confirmLabel: 'Hand it out',
  });
  if (!ok) return;
  handing.value = true;
  try {
    const { handOutTreasury } = await import('../../firebaseLoot.js');
    const byId = new Map(props.partyChars.map(c => [c.charId, c]));
    const written = await handOutTreasury(props.campaignId,
      { uid, name: auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'Your DM' },
      paying.map(r => ({ to: { charId: r.charId, name: r.name, ownerUid: byId.get(r.charId)?.ownerUid ?? '' }, gold: r.gold })));
    const mine = written.filter(w => w.to.ownerUid === uid);
    quietGifts(mine.map(w => w.id));
    for (const w of mine) await inbox.acceptGift({ ...(w.doc as unknown as AnyGift), id: w.id, campaignId: props.campaignId, status: 'offered', createdAt: null });
    toast.success('Handed out — each player accepts their gold from the campaign page or their sheet.');
  } catch {
    toast.error("Couldn't hand it out — nothing changed. Check your connection.");
  } finally {
    handing.value = false;
  }
}

async function saveEdit(): Promise<void> {
  if (!editing.value || saving.value) return;
  saving.value = true;
  try {
    await updateCharacterTreasury(props.campaignId, editing.value, {
      gold: Math.max(0, Math.round(draftGold.value) || 0),
      consumables: draftConsumables.value.trim(),
    });
    editing.value = null;
  } catch (err) {
    toast.error(`Save failed: ${(err as Error).message}`);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="partyChars.length && (isDm || anyTreasury)" class="treasury">
    <div class="ty-head">
      <h3 class="section-title">Treasury</h3>
      <span class="ty-total">Party gold: {{ partyGold.toLocaleString() }} gp</span>
    </div>

    <p v-if="isDm || anyTreasury" class="ty-empty" data-testid="treasury-purpose">
      The DM's note of what each character keeps with the campaign — not on their sheets. Found money goes onto the sheets through the loot pool.
    </p>
    <button v-if="isDm && partyGold > 0" class="ty-btn ty-btn--primary" :disabled="handing" data-testid="treasury-hand-out" @click="handOut">
      {{ handing ? 'Handing out…' : 'Hand out the treasury' }}</button>

    <div class="ty-rows">
      <div v-for="r in rows" :key="r.charId" class="ty-row">
        <template v-if="editing === r.charId">
          <span class="ty-name">{{ r.name }}</span>
          <input v-model.number="draftGold" class="ty-gold-input" type="number" min="0" aria-label="Gold" @keydown.enter="saveEdit" />
          <input v-model="draftConsumables" class="ty-cons-input" type="text" maxlength="200" placeholder="2× potion of healing, sunrod…" aria-label="Consumables" @keydown.enter="saveEdit" />
          <button class="ty-btn ty-btn--primary" :disabled="saving" @click="saveEdit">{{ saving ? '…' : 'Save' }}</button>
          <button class="ty-btn" :disabled="saving" @click="editing = null">Cancel</button>
        </template>
        <template v-else>
          <span class="ty-name">{{ r.name }}</span>
          <span class="ty-gold">{{ r.gold.toLocaleString() }} gp</span>
          <span class="ty-cons" :title="r.consumables">{{ r.consumables || '—' }}</span>
          <button v-if="isDm" class="ty-btn" @click="startEdit(r)">Edit</button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.treasury { margin-top: var(--space-4); }

.ty-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}

.ty-total {
  color: var(--text-secondary);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}

.ty-empty {
  color: var(--text-muted, #a2a2a0);
  font-size: var(--text-base);
}

.ty-rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.ty-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  background: var(--bg-secondary);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-base);
  flex-wrap: wrap;
}

.ty-name {
  font-weight: 600;
  min-width: 8rem;
}

.ty-gold {
  min-width: 5.5rem;
  font-variant-numeric: tabular-nums;
}

.ty-cons {
  flex: 1;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 8rem;
}

.ty-gold-input {
  width: 6rem;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 2px var(--space-1);
}

.ty-cons-input {
  flex: 1;
  min-width: 10rem;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 2px var(--space-1);
}

.ty-btn {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 1px var(--space-2);
  font-size: var(--text-xs);
  cursor: pointer;
}

.ty-btn--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
}

.ty-btn:disabled { opacity: 0.6; cursor: default; }
</style>
