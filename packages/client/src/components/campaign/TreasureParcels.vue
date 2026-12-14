<script setup lang="ts">
/**
 * Treasure parcel planner — a level's treasure for the campaign, tracked as a checklist on the campaign doc.
 *
 * Two ways (0.8.366, ujjgJfqs):
 *  - Parcels (DMG pp. 125-129): the magic item parcels for the party's size (5 characters: levels +4…+1), and the six
 *    printed monetary parcels (data/dmgTreasureParcels.ts). "Vary the coin" gives each parcel one of its printed forms
 *    (coins, gems, art objects, potions) and spreads the coin unevenly, the level's total kept (utils/parcelCoin.ts).
 *  - Random treasure (Rules Compendium p.298, "Treasure by Party Level" — the Essentials table): a d20 for each line of
 *    the party level's row, per treasure (utils/randomTreasure.ts; the table is read from the compendium).
 * Item parcels draw from the party's wishlists fairly (utils/treasureParcels.ts drawWishes; 0.8.366
 * rYdFbMDC: they had all come from one player's list). Every row can be re-rolled on its own; Generate re-rolls all.
 * The DM puts a row into the campaign's loot pool in one press (firebaseLoot.ts; AsHNh5sL).
 */
import { ref, computed, watch } from 'vue';
import { doc, updateDoc } from 'firebase/firestore';
import { getDb } from '../../firebase.js';
import { getPartyWishlists } from '../../firebaseWishlist.js';
import {
  copyParcels, toggleParcel, sameParcels, drawWishes, itemParcelOffsets,
  type TreasureParcel, type WishCandidate,
} from '../../utils/treasureParcels.js';
import { giveParcels, rerollParcel, formatParts } from '../../utils/parcelCoin.js';
import { poolRowsFor, findPotionRow } from '../../utils/parcelLoot.js';
import { parseTreasureTable, rollTreasure, rollLine, type TreasureTable, type TreasureLine, type RolledLine } from '../../utils/randomTreasure.js';
import { gp, lootLabel, planShare, COIN_UNITS } from '../../utils/lootPool.js';
import type { NewLoot } from '../../firebaseLoot.js';
import type { AnyGift } from '../../utils/coinAwards.js';
import { useAuthStore } from '../../stores/auth.js';
import { useToast } from '../../composables/useToast.js';

type Parcel = TreasureParcel;

const props = defineProps<{
  campaignId: string;
  parcels: readonly Readonly<Parcel>[] | undefined;
  /** Party members (non-DM) — their wishlists seed the item parcels. */
  members?: Array<{ uid: string; username: string }>;
  /** Characters in the party (the DMG sizes the item parcels by it); defaults to the number of players. */
  partySize?: number;
  /** 0.8.367 (lane L): the party's characters (with their owners) — "Share the coin" sends each a coin award. */
  characters?: ReadonlyArray<{ charId: string; name: string; ownerUid: string }>;
}>();

const auth = useAuthStore();
const toast = useToast();

const level = ref(1);
const method = ref<'parcels' | 'random'>('parcels');
const vary = ref(false);
const treasures = ref(1);
const sizeOverride = ref<number | null>(null);
const partySize = computed(() => sizeOverride.value ?? (props.partySize || props.members?.length || 5));

// lane V (9XbqSppc): plain copies of the planner's own — the campaign's list is read-only (`useCampaign`), and a
// tick set on it was dropped without a word, so nothing was ever saved after a reload (utils/treasureParcels.ts).
const localParcels = ref<Parcel[]>(copyParcels(props.parcels));
const saving = ref(false);
const saveError = ref<string | null>(null);
let pendingSaves = 0;
// The campaign's list as it changes (another tab, another DM screen), unless this planner has a write in flight.
watch(() => props.parcels, (next) => {
  if (pendingSaves > 0) return;
  const copy = copyParcels(next);
  if (!sameParcels(copy, localParcels.value)) localParcels.value = copy;
});

/** Magic item price by level (RC p.277: 360/520/680/840/1000, ×5 per tier). */
function itemPrice(lvl: number): number {
  const base = [360, 520, 680, 840, 1000][(lvl - 1) % 5];
  return base * Math.pow(5, Math.floor((lvl - 1) / 5));
}

const generating = ref(false);

async function loadWishes(): Promise<WishCandidate[]> {
  if (!props.members?.length) return [];
  try {
    const byUid = await getPartyWishlists(props.members.map(m => m.uid));
    const nameOf = new Map(props.members.map(m => [m.uid, m.username]));
    return Object.entries(byUid).flatMap(([uid, items]) => items.map(it => ({
      uid, username: nameOf.get(uid) ?? 'a player', entryId: it.id, name: it.name, level: it.level ?? null,
      internalId: it.internalId, goldCost: it.goldCost ?? null,
    })));
  } catch { return []; /* wishlists unavailable - plain parcels */ }
}

// The Rules Compendium table, read once from the compendium.
let rcTable: TreasureTable | null = null;
const rcError = ref<string | null>(null);
async function loadRcTable(): Promise<TreasureTable | null> {
  if (rcTable) return rcTable;
  try {
    const { api } = await import('../../api/client.js');
    const found = await api.search('Treasure by Party Level', { category: 'glossary', limit: 5 });
    const hit = found.items.map(i => i.entry).find(e => e.name === 'Treasure by Party Level');
    if (!hit) throw new Error('not found');
    const { entry } = await api.getEntry(hit.id);
    const { table } = parseTreasureTable(String((entry as { description?: string }).description ?? ''));
    if (!table[1]) throw new Error('unreadable');
    rcTable = table;
    rcError.value = null;
    return table;
  } catch {
    rcError.value = 'The Treasure by Party Level table could not be read from the compendium just now. Try again, or use parcels.';
    return null;
  }
}

function itemRow(id: string, lvl: number, partyLevel: number, suggestion: Parcel['suggestion'], extra: Partial<Parcel> = {}): Parcel {
  return {
    id, label: `Magic item, level ${lvl}`, distributed: false, kind: 'item', level: lvl, partyLevel,
    suggestion: suggestion ?? null, ...extra,
  };
}

function dmgMoneyRow(given: ReturnType<typeof giveParcels>[number], partyLevel: number): Parcel {
  const label = formatParts(given.parts);
  return {
    id: `gold-${given.number}`, label, distributed: false, kind: 'money', source: 'dmg', number: given.number,
    value: given.value, printedValue: given.printedValue, partyLevel,
    alternatives: given.others.filter(o => o !== label),
  };
}

function rcRow(t: number, r: RolledLine, partyLevel: number): Parcel {
  const base = { distributed: false, source: 'rc' as const, group: t, line: r.line, partyLevel };
  if (!r.text) {
    const what: Record<TreasureLine, string> = { coins: 'no coins', gems: 'no gems', art: 'no art objects', item: 'no magic item' };
    return { ...base, id: `rc-${t}-${r.line}`, label: `Treasure ${t}: ${what[r.line]} (d20 ${r.d20})`, distributed: true };
  }
  return { ...base, id: `rc-${t}-${r.line}`, label: `Treasure ${t}: ${r.text} (d20 ${r.d20})`, kind: 'money', value: r.value ?? 0 };
}

async function generate() {
  if (generating.value) return;
  generating.value = true;
  try {
    const l = Math.max(1, Math.min(30, Math.round(level.value) || 1));
    const wishes = await loadWishes();
    if (method.value === 'parcels') {
      const { offsets, dropParcel5 } = itemParcelOffsets(partySize.value);
      const itemLevels = offsets.map(o => Math.min(30, l + o));
      const picks = drawWishes(itemLevels, wishes);
      const items = itemLevels.map((lvl, i) => itemRow(`item-${i}`, lvl, l, picks[i], { source: 'dmg' }));
      const money = giveParcels(l, { vary: vary.value, dropParcel5 }).map(g => dmgMoneyRow(g, l));
      localParcels.value = [...items, ...money];
    } else {
      const table = await loadRcTable();
      if (!table) return;
      const rows: Parcel[] = [];
      const itemSlots: Array<{ t: number; k: number; lvl: number; d20: number }> = [];
      for (let t = 1; t <= Math.max(1, Math.min(10, Math.round(treasures.value) || 1)); t++) {
        for (const r of rollTreasure(table, l)) {
          if (r.line === 'item' && r.itemLevels?.length) {
            r.itemLevels.forEach((lvl, k) => itemSlots.push({ t, k, lvl, d20: r.d20 }));
            rows.push(...r.itemLevels.map((lvl, k) => itemRow(`rc-${t}-item-${k}`, lvl, l, null, { source: 'rc', group: t, line: 'item' })));
          } else rows.push(rcRow(t, r, l));
        }
      }
      const picks = drawWishes(itemSlots.map(s => s.lvl), wishes);
      itemSlots.forEach((s, i) => {
        const row = rows.find(r => r.id === `rc-${s.t}-item-${s.k}`);
        if (row) { row.suggestion = picks[i]; row.label = `Treasure ${s.t}: magic item, level ${s.lvl} (d20 ${s.d20})`; }
      });
      localParcels.value = rows;
    }
    void persist();
  } finally {
    generating.value = false;
  }
}

/** Re-roll one row: another fair wish for an item parcel, another printed form for a money parcel, another d20 for a
 *  random-treasure line. */
async function reroll(p: Parcel) {
  const l = p.partyLevel ?? level.value;
  let next: Parcel | null = null;
  if (p.kind === 'item' && p.level != null) {
    const wishes = await loadWishes();
    const others = localParcels.value.filter(o => o.id !== p.id && o.suggestion);
    const served = new Map<string, number>();
    for (const o of others) if (o.suggestion?.uid) served.set(o.suggestion.uid, (served.get(o.suggestion.uid) ?? 0) + 1);
    const [pick] = drawWishes([p.level], wishes, Math.random, {
      taken: others.map(o => o.suggestion!.entryId), served, avoid: p.suggestion ? [p.suggestion.entryId] : [],
    });
    next = { ...p, suggestion: pick ?? null };
  } else if (p.source === 'dmg' && p.number) {
    const g = rerollParcel(l, p.number, p.value ?? p.printedValue ?? 0, Math.random, vary.value);
    if (g) next = { ...dmgMoneyRow(g, l), distributed: p.distributed };
  } else if (p.source === 'rc' && p.group && p.line && p.line !== 'item') {
    const table = await loadRcTable();
    const bands = table?.[l]?.[p.line as TreasureLine];
    if (bands) next = rcRow(p.group, rollLine(p.line as TreasureLine, bands, Math.random), l);
  }
  if (!next) return;
  localParcels.value = localParcels.value.map(o => (o.id === p.id ? next! : o));
  void persist();
}

async function persist() {
  saving.value = true;
  saveError.value = null;
  pendingSaves++;
  try {
    await updateDoc(doc(getDb(), 'campaigns', props.campaignId), {
      treasureParcels: copyParcels(localParcels.value),
    });
  } catch (err) {
    saveError.value = (err as { code?: string })?.code === 'permission-denied'
      ? 'Not saved: only the campaign’s owner can change its parcels.'
      : 'Not saved — check your connection and tick again.';
  } finally {
    pendingSaves--;
    if (pendingSaves === 0) saving.value = false;
  }
}

function toggle(p: Parcel) {
  localParcels.value = toggleParcel(localParcels.value, p.id);
  void persist();
}

const remaining = computed(() => localParcels.value.filter(p => !p.distributed).length);

// ── Into the loot pool (one press per row) ──────────────────────────────────────────────────────────────────────────
const pooling = ref<string | null>(null);

function canPool(p: Parcel): boolean {
  if (p.pooled) return false;
  if (p.kind === 'item') return !!p.suggestion;
  return p.kind === 'money' && (p.value ?? 0) > 0;
}

/**
 * What one row puts in the pool: an item; or a money parcel / rolled line as counted rows — each coin its own row
 * ("300 sp"), gems and art objects by how many and what each is worth, potions as items (0.8.367, utils/parcelLoot.ts:
 * the same conversion the Encounter Builder's Loot Roller uses).
 */
async function lootFor(p: Parcel): Promise<NewLoot[]> {
  if (p.kind === 'item' && p.suggestion) {
    const s = p.suggestion;
    return [{ kind: 'item', name: s.name, entryId: s.entryId, internalId: s.internalId ?? null, level: s.level,
      value: s.goldCost ?? itemPrice(s.level ?? p.level ?? 1), wishOf: s.username }];
  }
  return poolRowsFor(p.label, p.value ?? 0, findPotionRow);
}

/**
 * 0.8.367 (lane L): the DM hands out a money parcel's coin — each coin shared among the party's characters as coin
 * awards they accept onto their coin purses (a character the DM runs is paid at once), what does not share evenly, its
 * gems, art objects and potions into the loot pool. The same writes as the pool's own Share (firebaseLoot.ts).
 */
async function shareCoin(p: Parcel) {
  const uid = auth.currentUser?.uid;
  const chars = props.characters ?? [];
  if (!uid || pooling.value || !chars.length) return;
  pooling.value = p.id;
  try {
    const rows = await lootFor(p);
    const { addLoot, shareAmongParty } = await import('../../firebaseLoot.js');
    const ids = await addLoot(props.campaignId, uid, rows);
    const me = { uid, name: auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'Your DM' };
    const written: Awaited<ReturnType<typeof shareAmongParty>> = [];
    const shared: string[] = [];
    for (const [i, r] of rows.entries()) {
      if (r.kind !== 'money' || !r.unit || !COIN_UNITS.includes(r.unit)) continue;
      const row = { ...r, id: ids[i], status: 'pool' as const };
      const plan = planShare(row, chars.length);
      if (!plan) continue;
      written.push(...await shareAmongParty(props.campaignId, me, row, chars, plan));
      shared.push(`${lootLabel(row, plan.each)} each`);
    }
    const mine = written.filter(w => w.to.ownerUid === uid);
    if (mine.length) {
      const { useGiftInbox, quietGifts } = await import('../../composables/useGiftInbox.js');
      quietGifts(mine.map(w => w.id));
      for (const w of mine) await useGiftInbox().acceptGift({ ...(w.doc as unknown as AnyGift), id: w.id, campaignId: props.campaignId, status: 'offered', createdAt: null });
    }
    localParcels.value = localParcels.value.map(o => (o.id === p.id ? { ...o, pooled: true, distributed: true } : o));
    void persist();
    toast.success(shared.length
      ? `Shared ${shared.join(', ')} — waiting for each player to accept it. The rest is in the loot pool.`
      : 'Nothing here shares evenly among the party — it is in the loot pool.');
  } catch {
    toast.error('Could not hand it out — check your connection and that you run this campaign.');
  } finally {
    pooling.value = null;
  }
}

async function toPool(p: Parcel) {
  const uid = auth.currentUser?.uid;
  if (!uid || pooling.value) return;
  pooling.value = p.id;
  try {
    const rows = await lootFor(p);
    const { addLoot } = await import('../../firebaseLoot.js');
    await addLoot(props.campaignId, uid, rows);
    localParcels.value = localParcels.value.map(o => (o.id === p.id ? { ...o, pooled: true, distributed: true } : o));
    void persist();
    toast.success(`In the loot pool: ${rows.map(r => (r.kind === 'money' ? lootLabel(r) : r.name)).join(', ')}.`);
  } catch {
    toast.error('Could not add it to the loot pool — check your connection and that you run this campaign.');
  } finally {
    pooling.value = null;
  }
}
</script>

<template>
  <div class="parcels" data-testid="treasure-parcels">
    <div class="tp-head">
      <h3>Treasure</h3>
      <div class="tp-gen">
        <label>Way
          <select v-model="method" class="tp-select" data-testid="tp-method">
            <option value="parcels">Parcels (DMG)</option>
            <option value="random">Random treasure (Rules Compendium / Essentials)</option>
          </select>
        </label>
        <label>Party level
          <input v-model.number="level" type="number" min="1" max="30" class="tp-level" data-testid="tp-level" />
        </label>
        <label v-if="method === 'parcels'" title="The DMG adds or removes item parcels for parties other than five (p.125)">Characters
          <input :value="partySize" type="number" min="1" max="8" class="tp-level" @input="sizeOverride = Number(($event.target as HTMLInputElement).value) || null" />
        </label>
        <label v-if="method === 'parcels'" class="tp-check" title="Each money parcel in one of its printed forms (coins, gems, art objects, potions), the coin spread unevenly; the level's total is kept">
          <input v-model="vary" type="checkbox" data-testid="tp-vary" /> Vary the coin
        </label>
        <label v-else>Treasures
          <input v-model.number="treasures" type="number" min="1" max="10" class="tp-level" />
        </label>
        <button class="tp-btn" :disabled="generating" data-testid="tp-generate" @click="generate"
          :title="localParcels.length > 0 ? 'Rolls everything again (replaces the current list)' : 'Make this level\'s treasure'">
          <UiGlyph name="dices" /> {{ localParcels.length > 0 ? 'Reroll all' : 'Generate' }}
        </button>
      </div>
    </div>

    <p v-if="rcError" class="tp-error" role="alert">{{ rcError }}</p>

    <p v-if="localParcels.length === 0" class="tp-empty">
      <template v-if="method === 'parcels'">
        The DMG's parcels for a level: a magic item for all but one of the characters, drawn from the players'
        wishlists (a different player's list each time), and the six printed money parcels. Tick them off as you place
        them; put one in the loot pool when the party finds it.
      </template>
      <template v-else>
        The Rules Compendium's Treasure by Party Level table (the Essentials method, p.298): for each treasure, a d20
        for coins, gems, art objects and a magic item; each roll in its range puts that kind in the hoard. Magic items
        come from the players' wishlists where one fits.
      </template>
    </p>

    <template v-else>
      <p class="tp-status">{{ remaining }} of {{ localParcels.length }} still to place{{ saving ? ' · saving…' : '' }}</p>
      <p v-if="saveError" class="tp-error" role="alert">{{ saveError }}</p>
      <div v-for="p in localParcels" :key="p.id" class="tp-item" :class="{ done: p.distributed }" data-testid="tp-row">
        <input type="checkbox" :checked="p.distributed" :aria-label="`Placed: ${p.label}`" @change="toggle(p)" />
        <span class="tp-text">
          {{ p.label }}
          <template v-if="p.suggestion">
            <router-link :to="`/entry/${p.suggestion.entryId}`" class="tp-wish" data-testid="tp-wish" @click.stop>
              <UiGlyph name="gift" /> {{ p.suggestion.name }}</router-link>
            <span class="tp-wish-who" data-testid="tp-wish-who">({{ p.suggestion.username }}'s wishlist<template v-if="p.suggestion.alsoFor?.length">; also on {{ p.suggestion.alsoFor.join(', ') }}'s</template>)</span>
          </template>
          <span v-else-if="p.kind === 'item'" class="tp-wish-who">— no wishlist item at this level; pick one</span>
          <span v-if="p.kind === 'money' && p.source === 'dmg'" class="tp-value">{{ gp(p.value ?? 0) }}</span>
          <span v-if="p.alternatives?.length" class="tp-alt">{{ p.printedValue != null && p.value !== p.printedValue ? `Printed (DMG): ${p.alternatives.join(' · or ')}` : `or ${p.alternatives.join(' · or ')}` }}</span>
        </span>
        <span class="tp-actions">
          <button v-if="p.kind === 'item' || p.source" class="tp-icon" :title="p.kind === 'item' ? 'Another wish for this parcel' : 'Roll this one again'"
            :aria-label="`Reroll ${p.label}`" data-testid="tp-reroll" @click="reroll(p)"><UiGlyph name="refresh-cw" /></button>
          <span v-if="p.pooled" class="tp-pooled">in the loot pool</span>
          <button v-else-if="canPool(p)" class="tp-icon tp-icon--text" :disabled="pooling === p.id"
            title="The party found it: put it in the campaign's loot pool" data-testid="tp-pool" @click="toPool(p)">
            <UiGlyph name="package" /> To loot pool</button>
          <button v-if="!p.pooled && p.kind === 'money' && canPool(p) && (characters?.length ?? 0) > 0" class="tp-icon tp-icon--text" :disabled="pooling === p.id"
            title="Share the coin among the party's characters (each player accepts it onto their coin purse); gems, art and potions go to the loot pool" data-testid="tp-share" @click="shareCoin(p)">
            <UiGlyph name="coins" /> Share the coin</button>
        </span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.parcels { display: flex; flex-direction: column; gap: 8px; margin-top: 18px; }
.tp-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.tp-head h3 { margin: 0; }
.tp-gen { display: flex; align-items: center; gap: 8px; font-size: var(--text-sm); color: var(--text-muted, #999); flex-wrap: wrap; }
.tp-gen label { display: flex; align-items: center; gap: 6px; }
.tp-level, .tp-select {
  background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius); padding: 4px 6px;
}
.tp-level { width: 52px; }
.tp-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 12px; background: none;
  border: 1px solid var(--accent-gold, #c9a227); border-radius: var(--border-radius);
  color: var(--accent-gold, #c9a227); font-size: var(--text-sm); cursor: pointer;
}
.tp-empty { color: var(--text-muted, #999); font-size: var(--text-sm); margin: 0; }
.tp-status { color: var(--text-muted, #999); font-size: var(--text-xs); margin: 0; }
.tp-error { color: var(--accent-red); font-size: var(--text-xs); margin: 0; }
.tp-item {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 6px 10px; border: 1px solid var(--border-primary, #2a2a2e);
  border-radius: var(--border-radius); font-size: var(--text-sm); color: var(--text-primary, #e8e6e1);
}
.tp-item input { accent-color: var(--accent-gold, #c9a227); margin-top: 3px; }
.tp-item.done .tp-text { opacity: 0.55; text-decoration: line-through; }
.tp-text { flex: 1; min-width: 0; }
.tp-wish { color: var(--accent-gold, #c9a227); text-decoration: none; margin-left: 6px; }
.tp-wish:hover { text-decoration: underline; }
.tp-wish-who, .tp-value { color: var(--text-muted, #999); font-size: var(--text-xs); margin-left: 4px; }
.tp-alt { display: block; color: var(--text-muted, #999); font-size: var(--text-xs); }
.tp-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.tp-icon {
  display: inline-flex; align-items: center; gap: 4px; background: none; cursor: pointer;
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  color: var(--text-secondary, #bbb); padding: 2px 6px; font-size: var(--text-xs);
}
.tp-icon:hover { color: var(--accent-gold, #c9a227); border-color: var(--accent-gold, #c9a227); }
.tp-pooled { color: var(--text-muted, #999); font-size: var(--text-xs); }
.tp-check { cursor: pointer; }
</style>
