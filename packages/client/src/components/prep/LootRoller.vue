<script setup lang="ts">
/**
 * Loot Roller (a user's ask) — random treasure by party level.
 *
 * Follows the DMG parcel system. Items rolled once leave the table until
 * you reset it, so a session never hands out the same sword twice —
 * consumables (potions, alchemy, ammo) are exempt and can repeat.
 *
 * 0.8.367 (lane L — "the Loot Roller uses its own split"): the same parcels as the campaign table's treasure planner
 * (components/campaign/TreasureParcels.vue), not gold piles of its own. Item parcels by party size (DMG p.125,
 * utils/treasureParcels.ts itemParcelOffsets); the six printed monetary parcels of the level with their printed forms
 * (coins, gems, art objects, potions) and "Vary the coin" (utils/parcelCoin.ts giveParcels). And the same "send to the
 * campaign's loot pool": a rolled row (or all of them) goes into a campaign you run as the planner's rows do
 * (utils/parcelLoot.ts poolRowsFor — counted coin, gem and art rows; potions as items).
 */
import { ref, computed, onMounted } from 'vue';
import { api, type ListItem } from '../../api/client.js';
import { useSourceFilter, sourcesReady } from '../../composables/useSourceFilter.js';
import { useToast } from '../../composables/useToast.js';
import { copyText as copyToClipboard } from '../../utils/clipboard.js';
import EntryDetailModal from '../common/EntryDetailModal.vue';
import { giveParcels, formatParts, printedTotalGp } from '../../utils/parcelCoin.js';
import { itemParcelOffsets } from '../../utils/treasureParcels.js';
import { poolRowsFor, findPotionRow, type PoolRow } from '../../utils/parcelLoot.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{ initialLevel: number; /** 0.8.367: characters in the party (the DMG sizes item parcels by it). */ partySize?: number }>();
const auth = useAuthStore();
const size = computed(() => Math.max(1, Math.min(8, Math.round(props.partySize || 5))));
/** Each money parcel in one of its printed forms with the coin spread unevenly (the planner's "Vary the coin"). */
const vary = ref(false);

const toast = useToast();
const { excludeSourcesParam } = useSourceFilter();

const level = ref(Math.min(30, Math.max(1, props.initialLevel || 1)));
// All-levels reference table (PASS2 ask: "show all levels at once") —
// the DMG parcel numbers for every level in one glance, no rolling.
const showAllLevels = ref(false);
const allLevelRows = computed(() => Array.from({ length: 30 }, (_, i) => {
  const lvl = i + 1;
  const { offsets } = itemParcelOffsets(size.value);
  return {
    lvl,
    items: offsets.map(o => Math.min(30, lvl + o)).join(', '),
    gold: printedTotalGp(lvl),
    perItem: itemPrice(lvl),
  };
}));
/** The item levels of a level's parcels for this party (DMG p.125). */
const parcelItemLevels = computed(() => itemParcelOffsets(size.value).offsets.map(o => Math.min(30, level.value + o)));
const itemLevelMode = ref<'parcel' | number>('parcel');
const rolling = ref(false);
const openEntryId = ref<string | null>(null);

interface LootResult {
  key: string;
  kind: 'item' | 'gold';
  name: string;
  id?: string;
  internalId?: string;
  goldCost?: number | null;
  level?: number | null;
  rarity?: string | null;
  gold?: number;
  repeat?: boolean;
  /** 0.8.367: put in a campaign's loot pool already. */
  pooled?: boolean;
}
/** One roll action = one group, so batches read separately (a user's ask). */
interface LootGroup { key: string; label: string; items: LootResult[] }
const groups = ref<LootGroup[]>([]);
/** Items already handed out this session — off the table until reset. */
const rolledIds = ref<Set<string>>(new Set());
let rollNumber = 0;

const allResults = computed(() => groups.value.flatMap(g => g.items));
const totalGold = computed(() =>
  allResults.value.reduce((sum, r) => sum + (r.gold ?? 0), 0));
const itemCount = computed(() => allResults.value.filter(r => r.kind === 'item').length);

function pushGroup(label: string, items: LootResult[]) {
  rollNumber++;
  groups.value.unshift({ key: key(), label: `Roll ${rollNumber} · ${label}`, items });
}
function groupGold(g: LootGroup): number {
  return g.items.reduce((sum, r) => sum + (r.gold ?? 0), 0);
}
function groupSummary(g: LootGroup): string {
  const items = g.items.filter(r => r.kind === 'item').length;
  const gold = groupGold(g);
  const parts: string[] = [];
  if (items > 0) parts.push(`${items} item${items === 1 ? '' : 's'}`);
  if (gold > 0) parts.push(`${gold.toLocaleString()} gp`);
  return parts.join(' · ');
}

/** Standard magic item price: 360/520/680/840/1000 gp, ×5 every 5 levels. */
function itemPrice(lvl: number): number {
  const n = Math.min(30, Math.max(1, lvl));
  return [360, 520, 680, 840, 1000][(n - 1) % 5] * Math.pow(5, Math.floor((n - 1) / 5));
}

/** Generic consumables stay on the table (a user's healing-potion carve-out). */
function isGeneric(item: ListItem): boolean {
  return /potion|consumable|alchemical|ammunition|reagent|whetstone|food/i.test(item.magicItemType ?? '');
}

const key = () => Math.random().toString(36).slice(2);
const randInt = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));

async function fetchRandomItem(lvl: number): Promise<ListItem | null> {
  await sourcesReady();
  try {
    const data = await api.getEntries({
      category: 'item', random: true, limit: 1,
      level_min: lvl, level_max: lvl,
      excludeSources: excludeSourcesParam.value || undefined,
    });
    return data.items[0] ?? null;
  } catch { return null; }
}

/** Roll one item at the given level, rerolling past already-seen items. */
async function rollItemAt(lvl: number): Promise<LootResult | null> {
  let last: ListItem | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const item = await fetchRandomItem(lvl);
    if (!item) break;
    last = item;
    if (isGeneric(item) || !rolledIds.value.has(item.id)) {
      if (!isGeneric(item)) rolledIds.value.add(item.id);
      return { key: key(), kind: 'item', name: item.name, id: item.id, internalId: item.internalId, goldCost: item.goldCost ?? null, level: item.level, rarity: item.rarity };
    }
  }
  // Table's running dry at this level — hand the dupe back, flagged.
  if (last) return { key: key(), kind: 'item', name: last.name, id: last.id, internalId: last.internalId, goldCost: last.goldCost ?? null, level: last.level, rarity: last.rarity, repeat: true };
  return null;
}

async function rollItem() {
  if (rolling.value) return;
  rolling.value = true;
  try {
    const lvl = itemLevelMode.value === 'parcel'
      ? Math.min(30, level.value + randInt(1, 4))
      : itemLevelMode.value;
    const r = await rollItemAt(lvl);
    if (r) pushGroup(`Item (level ${lvl})`, [r]);
    else toast.error(`No items found at level ${lvl} in your enabled sources`);
  } finally { rolling.value = false; }
}

/** One of the level's six printed monetary parcels (DMG pp.126-129), in one of its printed forms. */
function rollGold() {
  const all = giveParcels(level.value, { vary: vary.value });
  const g = all[Math.floor(Math.random() * all.length)];
  pushGroup(`Money parcel ${g.number} (level ${level.value})`, [{ key: key(), kind: 'gold', name: formatParts(g.parts), gold: g.value }]);
}

/** A level's parcels for this party: the item parcels (DMG p.125) and the printed monetary parcels — as the planner. */
async function rollParcels() {
  if (rolling.value) return;
  rolling.value = true;
  try {
    const batch: LootResult[] = [];
    const { dropParcel5 } = itemParcelOffsets(size.value);
    for (const lvl of parcelItemLevels.value) {
      const r = await rollItemAt(lvl);
      if (r) batch.push(r);
    }
    for (const g of giveParcels(level.value, { vary: vary.value, dropParcel5 })) {
      batch.push({ key: key(), kind: 'gold', name: formatParts(g.parts), gold: g.value });
    }
    if (batch.length === 0) { toast.error('Nothing rollable — check your source filter'); return; }
    pushGroup(`Parcel set (level ${level.value})`, batch);
  } finally { rolling.value = false; }
}

function removeResult(groupKey: string, itemKey: string) {
  const g = groups.value.find(g => g.key === groupKey);
  if (!g) return;
  g.items = g.items.filter(r => r.key !== itemKey);
  if (g.items.length === 0) groups.value = groups.value.filter(x => x.key !== groupKey);
}

function resetTable() {
  groups.value = [];
  rolledIds.value = new Set();
  rollNumber = 0;
}

// ── 0.8.367: into a campaign's loot pool (the planner's one-press path) ─────────────────────────────────────────────
const myCampaigns = ref<Array<{ id: string; name: string }>>([]);
const poolCampaign = ref('');
const pooling = ref(false);
onMounted(async () => {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    const { listMyCampaigns, getMyMember } = await import('../../firebaseCampaigns.js');
    const mine = await listMyCampaigns(uid);
    const run: Array<{ id: string; name: string }> = [];
    for (const c of mine) {
      if ((c as { isProvingCampaign?: boolean }).isProvingCampaign) continue;
      const role = c.dmUid === uid ? 'dm' : (await getMyMember(c.id, uid).catch(() => null))?.role;
      if (role === 'dm' || role === 'co-dm') run.push({ id: c.id, name: c.name });
    }
    myCampaigns.value = run;
    if (run.length === 1) poolCampaign.value = run[0].id;
  } catch { /* no pool to send to */ }
});

async function poolRowsOf(r: LootResult): Promise<PoolRow[]> {
  if (r.kind === 'item') {
    return [{ kind: 'item', name: r.name, entryId: r.id ?? null, internalId: r.internalId ?? null, level: r.level ?? null,
      rarity: r.rarity ?? null, value: r.goldCost ?? itemPrice(r.level ?? level.value) }];
  }
  return poolRowsFor(r.name, r.gold ?? 0, findPotionRow);
}

async function toPool(results: LootResult[]) {
  const uid = auth.currentUser?.uid;
  const todo = results.filter(r => !r.pooled);
  if (!uid || !poolCampaign.value || pooling.value || !todo.length) return;
  pooling.value = true;
  try {
    const rows = (await Promise.all(todo.map(poolRowsOf))).flat();
    const { addLoot } = await import('../../firebaseLoot.js');
    await addLoot(poolCampaign.value, uid, rows);
    for (const r of todo) r.pooled = true;
    const name = myCampaigns.value.find(c => c.id === poolCampaign.value)?.name ?? 'the campaign';
    toast.success(`In ${name}'s loot pool: ${todo.length} row${todo.length === 1 ? '' : 's'}.`);
  } catch {
    toast.error('Could not add it to the loot pool — check your connection and that you run that campaign.');
  } finally {
    pooling.value = false;
  }
}

function copyResults() {
  const lines: string[] = [];
  for (const g of [...groups.value].reverse()) {
    lines.push(`${g.label}:`);
    for (const r of g.items) {
      lines.push(r.kind === 'gold' ? `• ${r.name}` : `• ${r.name} (Lvl ${r.level ?? '?'}${r.rarity ? `, ${r.rarity}` : ''})`);
    }
  }
  lines.push(`Total: ${totalGold.value.toLocaleString()} gp · ${itemCount.value} items`);
  // 0.8.351: utils/clipboard — a failed copy is a toast, never an unhandled rejection.
  void copyToClipboard(lines.join('\n'), { success: 'Loot copied' });
}
</script>

<template>
  <div class="loot">
    <section class="panel">
      <div class="panel-title"><UiGlyph name="coins" /> Loot Roller</div>
      <div class="loot-controls">
        <label class="loot-field">
          <span>Party level</span>
          <input type="number" min="1" max="30" v-model.number="level" />
        </label>
        <label class="loot-field">
          <span>Item level</span>
          <select v-model="itemLevelMode">
            <option value="parcel">Parcel (L+1 – L+4)</option>
            <option v-for="n in 5" :key="n" :value="Math.min(30, level + n - 1)">Level {{ Math.min(30, level + n - 1) }}</option>
          </select>
        </label>
      </div>
      <div class="loot-actions">
        <button class="btn btn--primary" :disabled="rolling" @click="rollItem"><UiGlyph name="dices" /> Roll item</button>
        <button class="btn" @click="rollGold"><UiGlyph name="coins" /> Roll a money parcel</button>
        <button class="btn" :disabled="rolling" @click="rollParcels"><UiGlyph v-if="!(rolling)" name="gift" /> {{ rolling ? 'Rolling…' : 'Roll level parcels' }}</button>
      </div>
      <label class="loot-vary" title="Each money parcel in one of its printed forms (coins, gems, art objects, potions), the coin spread unevenly; the level's total is kept">
        <input v-model="vary" type="checkbox" data-testid="lr-vary" /> Vary the coin
      </label>
      <p class="loot-hint" data-testid="lr-hint">
        Parcels follow the DMG, as the campaign's treasure planner: for {{ size }} character{{ size === 1 ? '' : 's' }}, magic items
        of levels {{ parcelItemLevels.join(', ') }} and the level's printed money parcels, {{ printedTotalGp(level).toLocaleString() }} gp
        in all for a level-{{ level }} party.
        Rolled items leave the table until you reset it; consumables can repeat.
        <button class="loot-alllevels-toggle" @click="showAllLevels = !showAllLevels">{{ showAllLevels ? 'Hide' : 'Show' }} all levels</button>
      </p>
      <div v-if="showAllLevels" class="loot-alllevels">
        <table>
          <thead><tr><th>Level</th><th>Item levels</th><th>Item price (gp)</th><th>Gold parcels (gp)</th></tr></thead>
          <tbody>
            <tr v-for="row in allLevelRows" :key="row.lvl" :class="{ current: row.lvl === level }" @click="level = row.lvl">
              <td>{{ row.lvl }}</td>
              <td>{{ row.items }}</td>
              <td>{{ row.perItem.toLocaleString() }}</td>
              <td>{{ row.gold.toLocaleString() }}</td>
            </tr>
          </tbody>
        </table>
        <p class="loot-hint">Item levels for {{ size }} character{{ size === 1 ? '' : 's' }} (DMG p.125); money is the printed parcels' total (DMG pp.126-129). Click a row to set the roller's level.</p>
      </div>
    </section>

    <section class="panel" v-if="groups.length">
      <div class="panel-title loot-results-head">
        <span>Rolled loot</span>
        <span class="loot-totals">{{ itemCount }} items · {{ totalGold.toLocaleString() }} gp</span>
        <span class="loot-head-actions">
          <select v-if="myCampaigns.length" v-model="poolCampaign" class="loot-pool-select" aria-label="Campaign loot pool" data-testid="lr-pool-campaign">
            <option value="" disabled>Loot pool of…</option>
            <option v-for="c in myCampaigns" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <button v-if="myCampaigns.length" class="btn btn--sm" :disabled="!poolCampaign || pooling" data-testid="lr-pool-all" @click="toPool(allResults)">
            <UiGlyph name="package" /> All to the loot pool</button>
          <button class="btn btn--sm" @click="copyResults">Copy list</button>
          <button class="btn btn--sm" @click="resetTable">Reset table</button>
        </span>
      </div>
      <div v-for="g in groups" :key="g.key" class="loot-group">
        <div class="loot-group-head">
          <span class="loot-group-label">{{ g.label }}</span>
          <span class="loot-group-totals">{{ groupSummary(g) }}</span>
        </div>
        <ul class="loot-list">
          <li v-for="r in g.items" :key="r.key" class="loot-row">
            <button v-if="r.kind === 'item'" class="loot-name loot-name--link" @click="openEntryId = r.id ?? null">
              {{ r.name }}
            </button>
            <span v-else class="loot-name">{{ r.name }}</span>
            <span class="loot-meta" v-if="r.kind === 'item'">Lvl {{ r.level ?? '?' }}{{ r.rarity ? ` · ${r.rarity}` : '' }}<template v-if="r.repeat"> · repeat</template></span>
            <span class="loot-meta" v-else>{{ r.name === `${(r.gold ?? 0).toLocaleString()} gp` ? 'coin' : `worth ${(r.gold ?? 0).toLocaleString()} gp` }}</span>
            <span v-if="r.pooled" class="loot-meta">in the pool</span>
            <button v-else-if="myCampaigns.length" class="loot-x loot-topool" :disabled="!poolCampaign || pooling" title="Put it in the campaign's loot pool" data-testid="lr-pool" @click="toPool([r])"><UiGlyph name="package" /></button>
            <button class="loot-x" aria-label="Remove" @click="removeResult(g.key, r.key)">✕</button>
          </li>
        </ul>
      </div>
    </section>
    <p v-else class="loot-empty">Roll something — results stack up here for the session.</p>

    <EntryDetailModal
      v-if="openEntryId"
      :entry-id="openEntryId"
      @close="openEntryId = null"
      @navigate="id => openEntryId = id"
    />
  </div>
</template>

<style scoped>
.loot { display: flex; flex-direction: column; gap: 14px; max-width: 720px; }
.panel { background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md); padding: 14px; }
.panel-title { font-weight: 600; margin-bottom: 10px; }
.loot-controls { display: flex; gap: 14px; flex-wrap: wrap; }
.loot-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-sm); opacity: 0.9; }
.loot-field input, .loot-field select {
  padding: 6px 8px; border-radius: var(--border-radius); min-width: 120px;
  border: 1px solid var(--border-primary); background: var(--bg-primary); color: inherit;
}
.loot-field input { width: 90px; min-width: 0; }
.loot-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.loot-hint { font-size: var(--text-xs); opacity: 0.6; margin: 10px 0 0; line-height: 1.4; }
.loot-results-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.loot-totals { font-size: var(--text-sm); opacity: 0.7; font-weight: 400; margin-right: auto; }
.loot-head-actions { display: flex; gap: 6px; }
.loot-group { margin-top: 10px; border: 1px solid var(--border-primary); border-radius: var(--border-radius-md); padding: 8px 10px; }
.loot-group:first-of-type { margin-top: 0; }
.loot-group-head {
  display: flex; justify-content: space-between; align-items: baseline; gap: 8px;
  font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.65;
  padding-bottom: 4px; border-bottom: 1px solid var(--border-primary);
}
.loot-group-totals { text-transform: none; letter-spacing: normal; white-space: nowrap; }
.loot-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.loot-row { display: flex; align-items: center; gap: 10px; padding: 7px 2px; border-bottom: 1px solid var(--border-primary); }
.loot-row:last-child { border-bottom: none; }
.loot-name { flex: 1; text-align: left; font: inherit; color: inherit; background: none; border: none; padding: 0; }
.loot-name--link { cursor: pointer; color: var(--accent, #9d86ff); }
.loot-name--link:hover { text-decoration: underline; }
.loot-meta { font-size: var(--text-xs); opacity: 0.6; white-space: nowrap; }
.loot-x { background: none; border: none; color: inherit; opacity: 0.4; cursor: pointer; padding: 2px 6px; }
.loot-x:hover { opacity: 1; }
.loot-topool { opacity: 0.7; }
.loot-vary { display: inline-flex; align-items: center; gap: 6px; margin-top: 10px; font-size: var(--text-sm); }
.loot-pool-select { padding: 3px 6px; border-radius: var(--border-radius); border: 1px solid var(--border-primary); background: var(--bg-primary); color: inherit; font-size: var(--text-xs); }
.loot-empty { opacity: 0.55; font-size: var(--text-base); }
.loot-alllevels-toggle {
  background: none; border: none; color: var(--accent-gold, #c4a35a);
  cursor: pointer; font-size: inherit; padding: 0 0 0 6px; text-decoration: underline;
}
.loot-alllevels { margin-top: 8px; overflow-x: auto; }
.loot-alllevels table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
.loot-alllevels th, .loot-alllevels td {
  text-align: right; padding: 3px 10px; border-bottom: 1px solid var(--border-primary, #2a2d35);
}
.loot-alllevels th:first-child, .loot-alllevels td:first-child { text-align: left; }
.loot-alllevels tbody tr { cursor: pointer; }
.loot-alllevels tbody tr:hover { background: rgba(255, 255, 255, 0.04); }
.loot-alllevels tbody tr.current { background: rgba(196, 163, 90, 0.12); }
</style>