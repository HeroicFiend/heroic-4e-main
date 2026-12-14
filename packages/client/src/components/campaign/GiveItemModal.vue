<script setup lang="ts">
/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss): "Give item" — the DM (or a co-DM) offers one homebrew item from their own
 * packs, DM-only items included, to one character on the campaign's roster. The gift document carries the item's
 * display fields and the converted entries the character's homebrew snapshot keeps for it, so the player can take it
 * without reading the pack. The player accepts or declines from the campaign page or the builder.
 */
import { ref, computed, onMounted } from 'vue';
import type { FirestoreHomebrewEntry, FirestoreHomebrewPack } from '@heroic4e/shared';
import { useAuthStore } from '../../stores/auth.js';
import { useToast } from '../../composables/useToast.js';
import { entryIsDmOnly } from '../../utils/homebrewVisibility.js';
import { firestoreSafe } from '../../utils/campaignGifts.js';

const props = defineProps<{
  campaignId: string;
  /** Characters on the roster: who may receive (the owner is the one who accepts; '' = read it from the character). */
  characters: ReadonlyArray<{ charId: string; name: string; ownerUid: string; ownerUsername: string }>;
  /** Preselect a character (the VTT party panel's row). */
  initialCharId?: string | null;
}>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'given', name: string): void }>();

const auth = useAuthStore();
const toast = useToast();

const loading = ref(true);
const packs = ref<FirestoreHomebrewPack[]>([]);
const items = ref<Array<{ pack: FirestoreHomebrewPack; entry: FirestoreHomebrewEntry; dmOnly: boolean }>>([]);
const search = ref('');
const charId = ref<string>(props.initialCharId ?? '');
const pickedKey = ref<string>('');
const note = ref('');
const giving = ref(false);
const loadError = ref('');

onMounted(async () => {
  const uid = auth.currentUser?.uid;
  if (!uid) { loading.value = false; return; }
  try {
    const { listMyPacks, listHomebrewEntries } = await import('../../firebaseHomebrew.js');
    packs.value = await listMyPacks(uid);
    const rows: typeof items.value = [];
    for (const pack of packs.value) {
      try {
        for (const entry of await listHomebrewEntries(pack.id)) {
          if (entry.category !== 'item') continue;
          rows.push({ pack, entry, dmOnly: entryIsDmOnly(entry, pack) });
        }
      } catch { /* one unreadable pack does not empty the list */ }
    }
    items.value = rows.sort((a, b) => a.entry.name.localeCompare(b.entry.name));
  } catch (e) {
    console.warn('[gifts] could not list your packs', e);
    loadError.value = "Couldn't read your homebrew packs — check your connection.";
  } finally {
    loading.value = false;
  }
});

const keyOf = (r: { pack: { id: string }; entry: { id: string } }) => `${r.pack.id}/${r.entry.id}`;
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q ? items.value.filter(r => r.entry.name.toLowerCase().includes(q) || r.pack.name.toLowerCase().includes(q)) : items.value;
});
const picked = computed(() => items.value.find(r => keyOf(r) === pickedKey.value) ?? null);
const recipient = computed(() => props.characters.find(c => c.charId === charId.value) ?? null);

async function give(): Promise<void> {
  const r = picked.value;
  const to = recipient.value;
  const uid = auth.currentUser?.uid;
  if (!r || !to || !uid || giving.value) return;
  giving.value = true;
  try {
    const { makeHomebrewId, resolveHomebrewBundle } = await import('../../utils/homebrewResolve.js');
    const rootId = makeHomebrewId(r.pack.id, r.entry.id);
    // The converted entries the character's snapshot keeps — the bundle the builder itself would save for this item.
    const bundle = await resolveHomebrewBundle(rootId);
    // The VTT's party list does not carry the owner; the character document does (the DM team can read it).
    let toUid = to.ownerUid;
    if (!toUid) {
      const { loadCharacter } = await import('../../firebase.js');
      toUid = (await loadCharacter(to.charId))?.ownerUid ?? '';
    }
    if (!toUid) throw new Error('owner unknown');
    const { offerGift } = await import('../../firebaseCampaigns.js');
    await offerGift(props.campaignId, firestoreSafe({
      itemRef: { packId: r.pack.id, entryId: r.entry.id, rootId },
      itemName: r.entry.name,
      itemFields: {
        category: r.entry.category,
        magicItemType: r.entry.magicItemType ?? null,
        itemSlot: r.entry.itemSlot ?? null,
        rarity: r.entry.rarity ?? null,
        level: r.entry.level ?? null,
        goldCost: r.entry.goldCost ?? null,
        fields: r.entry.fields ?? {},
        description: r.entry.description ?? '',
      },
      itemSnapshot: { entries: bundle, packName: r.pack.name },
      toUid,
      toCharId: to.charId,
      toCharName: to.name,
      fromUid: uid,
      fromName: auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'Your DM',
      note: note.value.trim() || null,
    }));
    toast.success(`${r.entry.name} offered to ${to.name}. ${to.ownerUsername || 'The player'} sees it on the campaign page and accepts it there.`);
    emit('given', r.entry.name);
    emit('close');
  } catch (e) {
    console.warn('[gifts] give failed', e);
    toast.error("Couldn't send the gift — check your connection and that you still run this campaign.");
  } finally {
    giving.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @click.self="emit('close')">
      <div class="give-modal" role="dialog" aria-label="Give an item">
        <div class="modal-header">
          <h3>Give an item</h3>
          <button class="modal-close" aria-label="Close" @click="emit('close')">✕</button>
        </div>
        <div class="modal-body">
          <label class="field-label" for="give-to">To</label>
          <select id="give-to" v-model="charId" class="field-input" data-testid="gift-character">
            <option value="" disabled>Pick a character…</option>
            <option v-for="c in characters" :key="c.charId" :value="c.charId">{{ c.name }}{{ c.ownerUsername ? ` (${c.ownerUsername})` : '' }}</option>
          </select>

          <label class="field-label" for="give-search">Item from your homebrew packs</label>
          <input id="give-search" v-model="search" class="field-input" placeholder="Search your items…" />
          <div v-if="loading" class="muted">Loading your packs…</div>
          <div v-else-if="loadError" class="muted">{{ loadError }}</div>
          <div v-else-if="items.length === 0" class="muted">No homebrew items in your packs yet. Make one in Homebrew → your pack → + Item.</div>
          <div v-else class="item-list" role="listbox">
            <button
              v-for="r in shown" :key="keyOf(r)" type="button" role="option"
              class="item-row" :class="{ 'item-row--on': pickedKey === keyOf(r) }" :aria-selected="pickedKey === keyOf(r)"
              @click="pickedKey = keyOf(r)"
            >
              <span class="item-name">{{ r.entry.name }}</span>
              <span class="item-meta">{{ r.pack.name }}<template v-if="r.entry.level"> · level {{ r.entry.level }}</template><template v-if="r.entry.magicItemType"> · {{ r.entry.magicItemType }}</template></span>
              <span v-if="r.dmOnly" class="dm-only">DM only</span>
            </button>
          </div>

          <label class="field-label" for="give-note">Note <span class="muted">(optional)</span></label>
          <input id="give-note" v-model="note" class="field-input" maxlength="200" placeholder="Found in the lich's reliquary" />
          <p class="muted small">The player sees the gift on the campaign page and in the builder, and accepts or declines it. Accepting puts the item in that character's inventory (carried, taken free) with its rules, so it works on the sheet and at the table even when the item is DM only.</p>
        </div>
        <div class="modal-actions">
          <button class="btn" @click="emit('close')">Cancel</button>
          <button class="btn btn--primary" :disabled="!picked || !recipient || giving" data-testid="gift-give" @click="give">
            {{ giving ? 'Sending…' : 'Give' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.6); display: flex; align-items: center; justify-content: center; z-index: 2000; }
.give-modal { background: var(--bg-card, #1e2228); border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-md); width: min(520px, 94vw); max-height: 86vh; display: flex; flex-direction: column; box-shadow: 0 8px 32px rgba(0,0,0,0.5); }
.modal-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid var(--border-color, #333); }
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close { background: none; border: none; color: var(--text-muted, #888); cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm); }
.modal-body { padding: 12px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--border-color, #333); }
.field-label { font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary, #bbb); margin-top: 6px; }
.field-input { padding: 6px 8px; border-radius: var(--border-radius); border: 1px solid var(--border-color, #333); background: var(--bg-primary); color: var(--text-primary, #e8e8e8); }
.item-list { display: flex; flex-direction: column; gap: 2px; max-height: 260px; overflow-y: auto; border: 1px solid var(--border-color, #333); border-radius: var(--border-radius); padding: 4px; }
.item-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; text-align: left; padding: 6px 8px; border: 1px solid transparent; border-radius: var(--border-radius-sm); background: none; color: inherit; cursor: pointer; }
.item-row:hover { background: var(--bg-hover, #2a2d35); }
.item-row--on { border-color: var(--accent, #7b5ea7); background: var(--bg-hover, #2a2d35); }
.item-name { font-weight: 600; }
.item-meta { font-size: var(--text-xs); color: var(--text-muted, #888); }
.dm-only { font-size: var(--text-2xs); padding: 0 5px; border: 1px solid var(--border-color, #555); border-radius: var(--border-radius-sm); color: var(--text-muted, #888); }
.muted { color: var(--text-muted, #888); font-size: var(--text-sm); }
.small { font-size: var(--text-xs); }
.btn { padding: 6px 14px; border-radius: var(--border-radius); border: 1px solid var(--border-color, #333); background: none; color: inherit; cursor: pointer; }
.btn--primary { background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
