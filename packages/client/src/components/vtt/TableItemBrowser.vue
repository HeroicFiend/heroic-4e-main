<script setup lang="ts">
/**
 * 0.8.351 (H-GIFT2, OWED-1105 item 36 — "no item browser at the table or in the delve"): the Gear step's item
 * browser (ItemPickerDrawer: search, type and level filters, homebrew merged in with DM-only entries left out) in a
 * drawer at the campaign table and in the delve, so a DM can hand an item to a character mid-session and a player can
 * find one.
 *
 *  - The DM (table): pick an item, pick a character, "Give" — a campaign gift (the player accepts it, as with the
 *    0.8.349 "Give item"); compendium items as well as homebrew.
 *  - A player (table): pick an item, "Add to <their character>" — it lands carried and free, as found gear does.
 *  - The delve: look items up only. A delve plays copies of the characters, so nothing is added mid-run (what a delve
 *    finds is T-LOOT's loot list on the room card, 0.8.353).
 *
 * 0.8.353 (B-HBW3): the browser browses FOR a character picked here ("Browsing for"): its level drives the level + 4
 * soft cap and its stamp's proficiencies the "Proficient only" filter (composables/itemBrowserCharacter). Before, the
 * drawer read the builder store, which at the table holds whatever character was last opened, or none (level 1 + 4).
 * It starts on the viewer's selected character when it is in the list, else the only one; the DM may pick nobody
 * (every level, no proficiency filter).
 */
import { ref, computed, watch, provide } from 'vue';
import ItemPickerDrawer from '../builder/equipment/ItemPickerDrawer.vue';
import type { EquipmentItem } from '../../composables/useEquipmentFilters.js';
import { useAuthStore } from '../../stores/auth.js';
import { useToast } from '../../composables/useToast.js';
import { compendiumGiftItem, homebrewGiftItem, homebrewRowIds, type GiftItem } from '../../utils/giftOffer.js';
import { firestoreSafe } from '../../utils/campaignGifts.js';
import { ITEM_BROWSER_CHARACTER, itemBrowserCharacterFromDoc, type ItemBrowserCharacter } from '../../composables/itemBrowserCharacter.js';

const props = defineProps<{
  campaignId: string;
  isDm: boolean;
  /** A delve (or an engine-run table): look-up only. */
  lookupOnly: boolean;
  /** The table's characters: who the DM may give to, and (owned by the viewer) where a player may add. */
  party: ReadonlyArray<{ id: string; name: string; ownerUid: string }>;
  /** The viewer's selected character at the table (the "Browsing for" default when it is in the list). */
  selectedCharId?: string | null;
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const auth = useAuthStore();
const toast = useToast();
const picked = ref<EquipmentItem | null>(null);
const charId = ref('');
const note = ref('');
const busy = ref(false);

const myUid = computed(() => auth.currentUser?.uid ?? null);
const myChars = computed(() => props.party.filter(c => c.ownerUid && c.ownerUid === myUid.value));
const targets = computed(() => props.isDm ? props.party : myChars.value);
const mode = computed<'give' | 'add' | 'look'>(() => props.lookupOnly ? 'look' : props.isDm ? 'give' : myChars.value.length ? 'add' : 'look');
const pickLabel = computed(() => mode.value === 'give' ? 'Give…' : mode.value === 'add' ? 'Add…' : 'Details');

// ── Browsing for (0.8.353, B-HBW3) ──────────────────────────────────────────
/** Who the browser may browse for: the characters the viewer can act for, or (look-up) the whole table. */
const browseChoices = computed(() => (mode.value === 'look' ? props.party : targets.value));
const forCharId = ref('');
const forChar = ref<ItemBrowserCharacter | null>(null);
const forLoading = ref(false);
provide(ITEM_BROWSER_CHARACTER, forChar);
const docCache = new Map<string, ItemBrowserCharacter | null>();
function defaultFor(): string {
  const list = browseChoices.value;
  if (props.selectedCharId && list.some(c => c.id === props.selectedCharId)) return props.selectedCharId;
  if (list.length === 1) return list[0].id;
  // A player with several characters starts on the first; the DM starts on nobody (every level).
  return !props.isDm && list.length ? list[0].id : '';
}
forCharId.value = defaultFor();
let forSeq = 0;
watch(forCharId, async (id) => {
  const seq = ++forSeq;
  if (!id) { forChar.value = null; forLoading.value = false; return; }
  if (charId.value !== id && targets.value.some(c => c.id === id)) charId.value = id;
  if (docCache.has(id)) { forChar.value = docCache.get(id) ?? null; return; }
  forLoading.value = true;
  try {
    const { loadCharacter } = await import('../../firebase.js');
    const doc = await loadCharacter(id);
    const c = doc ? itemBrowserCharacterFromDoc({ ...(doc as unknown as Record<string, unknown>), id } as Parameters<typeof itemBrowserCharacterFromDoc>[0]) : null;
    docCache.set(id, c);
    if (seq === forSeq) forChar.value = c;
  } catch (e) {
    console.warn('[items] could not read the character to browse for', e);
    if (seq === forSeq) forChar.value = null;
  } finally {
    if (seq === forSeq) forLoading.value = false;
  }
}, { immediate: true });
/** The drawer is remounted when the character changes, so its first page is asked at that character's level. */
const drawerKey = computed(() => `${forCharId.value}:${forChar.value?.id ?? ''}`);

function pick(item: EquipmentItem): void {
  picked.value = item;
  if (!charId.value || !targets.value.some(c => c.id === charId.value)) charId.value = targets.value.length === 1 ? targets.value[0].id : '';
}

async function giftItemFor(item: EquipmentItem): Promise<GiftItem> {
  const hb = homebrewRowIds(item);
  if (!hb) return compendiumGiftItem(item);
  const [{ getHomebrewEntry, getHomebrewPack }, { resolveHomebrewBundle }] = await Promise.all([
    import('../../firebaseHomebrew.js'), import('../../utils/homebrewResolve.js'),
  ]);
  const entry = await getHomebrewEntry(hb.packId, hb.entryId);
  if (!entry) throw new Error('That homebrew item could not be read.');
  const pack = await getHomebrewPack(hb.packId).catch(() => null);
  const bundle = await resolveHomebrewBundle(hb.rootId);
  return homebrewGiftItem(hb, entry, pack?.name ?? 'Homebrew', bundle as unknown[]);
}

async function act(): Promise<void> {
  const item = picked.value;
  const to = targets.value.find(c => c.id === charId.value);
  if (!item || !to || busy.value) return;
  busy.value = true;
  try {
    const gift = await giftItemFor(item);
    if (mode.value === 'give') {
      const { offerGift } = await import('../../firebaseCampaigns.js');
      await offerGift(props.campaignId, firestoreSafe({
        ...gift,
        toUid: to.ownerUid,
        toCharId: to.id,
        toCharName: to.name,
        fromUid: myUid.value ?? '',
        fromName: auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'Your DM',
        note: note.value.trim() || null,
      }));
      toast.success(`${item.name} offered to ${to.name} — the player accepts it from their campaign page or builder.`);
    } else {
      const { addFoundItem } = await import('../../composables/useGiftInbox.js');
      const r = await addFoundItem(to.id, gift);
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(`${item.name} is on ${to.name}, carried${r.statsRefreshed ? '' : ' (the sheet’s numbers catch up at the next builder save)'} — equip it from the sheet or the builder.`);
    }
    picked.value = null;
    note.value = '';
  } catch (e) {
    console.warn('[items] table browser action failed', e);
    toast.error(mode.value === 'give'
      ? "Couldn't send the gift — check your connection and that you still run this campaign."
      : "Couldn't add the item — check your connection.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="tib-overlay" data-testid="table-item-browser" @click.self="emit('close')">
      <div class="tib-container">
        <div v-if="browseChoices.length" class="tib-for">
          <label class="tib-label" for="tib-for">Browsing for</label>
          <select id="tib-for" v-model="forCharId" class="tib-input" data-testid="table-item-for">
            <option v-if="isDm || mode === 'look'" value="">Nobody in particular (every level)</option>
            <option v-for="c in browseChoices" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <span class="tib-muted" data-testid="table-item-for-note">{{ forLoading ? 'Reading the character…'
            : forChar ? `Level ${forChar.level}: items up to level ${Math.min(30, forChar.level + 4)} unless you set the level range; Proficient only uses ${forChar.name}'s proficiencies${forChar.proficiencies.length ? '' : ' (none saved — re-save the character in the builder)'}.`
            : forCharId ? 'That character could not be read, so the list is not narrowed to it.' : 'Every level; no proficiency filter.' }}</span>
        </div>
        <ItemPickerDrawer v-if="!forLoading" :key="drawerKey" slot-type="gear" :pick-label="pickLabel" @select="pick" @preview="() => {}" @close="emit('close')" />
        <div v-if="picked" class="tib-action" role="region" aria-label="Chosen item">
          <div class="tib-item">
            <strong>{{ picked.name }}</strong>
            <span v-if="picked.level" class="tib-muted"> · Level {{ picked.level }}</span>
            <span v-if="picked.goldCost" class="tib-muted"> · {{ picked.goldCost }} gp</span>
            <p v-if="picked.shortDescription" class="tib-muted tib-desc">{{ picked.shortDescription }}</p>
          </div>
          <template v-if="mode === 'look'">
            <p class="tib-muted">{{ lookupOnly
              ? 'A delve plays copies of the characters, so this browser adds nothing mid-run. What the party finds in the delve is on the Loot list on the room card — Give it to a hero there, and Keep on sheet adds it to your character.'
              : 'None of the characters at this table is yours, so there is nowhere to add it.' }}</p>
            <button class="tib-btn" @click="picked = null">Back to the list</button>
          </template>
          <template v-else>
            <label class="tib-label" for="tib-to">{{ mode === 'give' ? 'Give to' : 'Add to' }}</label>
            <select id="tib-to" v-model="charId" class="tib-input" data-testid="table-item-target">
              <option value="" disabled>Pick a character…</option>
              <option v-for="c in targets" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <input v-if="mode === 'give'" v-model="note" class="tib-input" maxlength="200" placeholder="A note for the player (optional)" />
            <p class="tib-muted">{{ mode === 'give'
              ? 'The player gets a notice and accepts it; it lands in the inventory, carried and free.'
              : 'It lands in the inventory, carried and free, like found gear.' }}</p>
            <div class="tib-row">
              <button class="tib-btn tib-btn--primary" :disabled="!charId || busy" data-testid="table-item-act" @click="act">
                {{ busy ? 'Working…' : mode === 'give' ? 'Give' : 'Add' }}
              </button>
              <button class="tib-btn" :disabled="busy" @click="picked = null">Cancel</button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.tib-overlay {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 400;
  display: flex; align-items: center; justify-content: center;
}
.tib-container {
  width: 92vw; max-width: 540px; max-height: 86vh; display: flex; flex-direction: column;
  background: var(--bg-secondary, #1e1e1e); border: 1px solid var(--border-primary, #444);
  border-radius: var(--border-radius); overflow: hidden;
}
.tib-container > :not(.tib-for):not(.tib-action) { flex: 1 1 auto; min-height: 0; overflow: auto; }
.tib-for { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 8px 12px; border-bottom: 1px solid var(--border-primary, #444); }
.tib-for .tib-muted { flex-basis: 100%; }
.tib-action { flex: none; border-top: 1px solid var(--border-primary, #444); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.tib-item { font-size: var(--text-sm); }
.tib-desc { margin: 2px 0 0; }
.tib-muted { color: var(--text-muted, #999); font-size: var(--text-xs); }
.tib-label { font-size: var(--text-xs); color: var(--text-secondary, #ccc); }
.tib-input { padding: 5px 8px; background: var(--bg-primary, #111); color: var(--text-primary, #eee); border: 1px solid var(--border-primary, #444); border-radius: var(--border-radius-sm); }
.tib-row { display: flex; gap: 8px; }
.tib-btn { padding: 5px 12px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-primary, #444); background: var(--bg-primary, #111); color: var(--text-primary, #eee); cursor: pointer; }
.tib-btn--primary { border-color: var(--accent-gold, #c4a35a); color: var(--accent-gold, #c4a35a); }
.tib-btn:disabled { opacity: 0.6; cursor: default; }
@media (max-width: 640px) {
  .tib-overlay { align-items: flex-end; }
  .tib-container { width: 100vw; max-width: none; max-height: 90vh; border-radius: 10px 10px 0 0; }
}
</style>
