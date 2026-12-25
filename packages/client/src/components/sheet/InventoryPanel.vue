<script setup lang="ts" generic="T extends { id: string; name: string; quantity?: number }">
import { confirmDialog } from '../../composables/useConfirmDialog.js';
/**
 * The sheet's inventory (sSclOPFjd44LMUl2oEyb, 0.8.326): the
 * flat list of item cards becomes sections (weapons, armor, implements, magic
 * items, consumables, gear, your own items) with a search, a sort, the
 * player's own order, containers that hold other items, a count on every
 * row, items written in by hand, and what it all weighs against the
 * character's load.
 *
 * Equipment rows keep the page's own card and buttons (the #item slot);
 * this component owns only the arrangement around them. Its state is
 * store.inventoryLayout — never the equipment rows the math reads.
 *
 * Drawn by the Digital, Classic and Dense layouts (0.8.327: `compact` for
 * Dense's narrow column); the print sheet prints the same rows
 * (utils/inventory inventoryRows) without the controls.
 */
import { ref, computed, watch } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { baseEntryId } from '../../utils/entryId.js';
import { formatCoins } from '../../utils/coinLedger.js';
import {
  buildInventory, inventoryRows, parseWeight, purseWeight, carryingCapacity,
  formatPounds, SECTION_LABELS, SECTION_ORDER, readInventoryPrefs, writeInventoryPrefs,
  type InventoryRow, type InventorySection, type InventorySort,
} from '../../utils/inventory.js';

const props = defineProps<{
  /** The sheet's equipment rows (display names), in the store's order. */
  items: T[];
  /** An entry's printed fields, when the page has loaded them (Weight). */
  fieldsFor: (entryId: string) => Record<string, string> | undefined;
  /** Smaller controls for a narrow column (the Dense layout, 0.8.327). */
  compact?: boolean;
}>();

const store = useBuilderV3Store();

const search = ref('');
// Sections + sort are saved per browser (0.8.348) and the print sheet honours them.
const savedPrefs = readInventoryPrefs();
const sort = ref<InventorySort>(savedPrefs.sort);
const grouped = ref(savedPrefs.grouped);
watch([grouped, sort], ([g, s]) => writeInventoryPrefs({ grouped: g, sort: s }));
const onlySections = ref<InventorySection[]>([]);

const itemById = computed(() => new Map<string, T>(props.items.map(i => [i.id, i])));

defineSlots<{ item(props: { e: T }): unknown }>();

const rows = computed((): InventoryRow[] => inventoryRows(store.selectedEquipmentList, store.inventoryLayout.custom, {
  shownName: id => itemById.value.get(id)?.name,
  weightOf: id => props.fieldsFor(baseEntryId(id))?.['Weight'],
}));

const coinPounds = computed(() => purseWeight(store.purse as { gp?: number; sp?: number; cp?: number; pp?: number; ad?: number }));
/** 0.8.351 (B-RULES2): carried coins vs the stash (owned, not carried — no weight). */
const carriedCoinsLine = computed(() => formatCoins(store.purse, { zero: '' }));
const stashCoinsLine = computed(() => formatCoins(store.purse.stash ?? { gp: 0, sp: 0, cp: 0 }, { zero: '' }));

const view = computed(() => buildInventory(rows.value, store.inventoryLayout, {
  sort: sort.value, search: search.value, grouped: grouped.value,
  sections: onlySections.value, coinPounds: coinPounds.value,
}));

/** Sections this character has anything in — the filter chips. */
const presentSections = computed(() => SECTION_ORDER.filter(s => rows.value.some(r => r.section === s)));
function toggleSection(s: InventorySection) {
  onlySections.value = onlySections.value.includes(s)
    ? onlySections.value.filter(x => x !== s)
    : [...onlySections.value, s];
}

const containers = computed(() => rows.value.filter(r => r.container));
const containerOf = (id: string): string => store.inventoryLayout.placement[id] ?? '';

const strength = computed(() => Number(store.totalAbilities?.Str ?? 10));
const load = computed(() => carryingCapacity(strength.value));
const overLoad = computed(() => view.value.carried > load.value.normal);

/** The ids as drawn, top to bottom — what "move up/down" moves among. */
const drawnIds = computed(() => view.value.groups.flatMap(g => g.entries.map(e => e.row.id)));

function stepQuantity(r: InventoryRow, d: number) {
  store.setItemQuantity(r.id, r.quantity + d);
}
function typeQuantity(r: InventoryRow, ev: Event) {
  const n = Number((ev.target as HTMLInputElement).value);
  if (Number.isFinite(n) && n >= 1) store.setItemQuantity(r.id, n);
}
function place(r: InventoryRow, ev: Event) {
  store.placeInventoryItem(r.id, (ev.target as HTMLSelectElement).value || null);
}
function move(r: InventoryRow, dir: -1 | 1, siblings?: InventoryRow[]) {
  store.moveInventoryItem(r.id, dir, siblings ? siblings.map(s => s.id) : drawnIds.value);
}

// ── Your own items ─────────────────────────────────────────────────────────
const adding = ref(false);
const draft = ref({ name: '', quantity: 1, weight: '' as string | number, note: '', container: false });
function addDraft() {
  if (!draft.value.name.trim()) return;
  store.addCustomItem({
    name: draft.value.name, quantity: Number(draft.value.quantity) || 1,
    weight: parseWeight(draft.value.weight), note: draft.value.note, container: draft.value.container,
  });
  draft.value = { name: '', quantity: 1, weight: '', note: '', container: false };
  adding.value = false;
}
const editing = ref<string | null>(null);
const editDraft = ref({ name: '', weight: '' as string | number, note: '', container: false });
function startEdit(id: string) {
  const c = store.inventoryLayout.custom.find(x => x.id === id);
  if (!c) return;
  editing.value = id;
  editDraft.value = { name: c.name, weight: c.weight ?? '', note: c.note ?? '', container: !!c.container };
}
function saveEdit() {
  if (!editing.value || !editDraft.value.name.trim()) return;
  const w = parseWeight(editDraft.value.weight);
  store.updateCustomItem(editing.value, {
    name: editDraft.value.name.trim(),
    weight: w ?? undefined,
    note: editDraft.value.note.trim() || undefined,
    container: editDraft.value.container || undefined,
  });
  editing.value = null;
}
async function removeCustom(id: string) {
  const c = store.inventoryLayout.custom.find(x => x.id === id);
  if (c && !(await confirmDialog({ title: `Remove ${c.name}?`, message: 'It is taken off this character.', confirmLabel: 'Remove' }))) return;
  store.removeCustomItem(id);
}
const customNote = (id: string) => store.inventoryLayout.custom.find(x => x.id === id)?.note ?? '';
const foundNote = (id: string): string => (itemById.value.get(id) as { foundNote?: string } | undefined)?.foundNote ?? '';

const SORTS: Array<{ id: InventorySort; label: string }> = [
  { id: 'yours', label: 'Your order' },
  { id: 'name', label: 'Name' },
  { id: 'weight', label: 'Weight' },
  { id: 'value', label: 'Value' },
];
</script>

<template>
  <div class="inv" :class="{ 'inv--compact': compact }">
    <div class="inv-bar">
      <input v-model="search" type="search" class="inv-search" placeholder="Find an item…" aria-label="Find an item" />
      <label class="inv-sort">
        <span class="inv-muted">Sort</span>
        <select v-model="sort" aria-label="Sort items">
          <option v-for="s in SORTS" :key="s.id" :value="s.id">{{ s.label }}</option>
        </select>
      </label>
      <label class="inv-toggle"><input v-model="grouped" type="checkbox" /> Sections</label>
      <button type="button" class="inv-btn" :aria-expanded="adding" @click="adding = !adding">+ Your own item</button>
    </div>

    <div v-if="presentSections.length > 1" class="inv-chips" role="group" aria-label="Show sections">
      <button
        v-for="s in presentSections" :key="s" type="button" class="inv-chip"
        :class="{ on: onlySections.includes(s) }" :aria-pressed="onlySections.includes(s)"
        @click="toggleSection(s)"
      >{{ SECTION_LABELS[s] }}</button>
      <button v-if="onlySections.length" type="button" class="inv-chip inv-chip--clear" @click="onlySections = []">All</button>
    </div>

    <form v-if="adding" class="inv-add" @submit.prevent="addDraft">
      <input v-model="draft.name" class="inv-in inv-in--name" placeholder="Name (a letter, a trophy, a chest…)" aria-label="Item name" required />
      <label class="inv-in-lbl">Count <input v-model.number="draft.quantity" class="inv-in inv-in--num" type="number" min="1" max="9999" /></label>
      <label class="inv-in-lbl">Weight (lb, each) <input v-model="draft.weight" class="inv-in inv-in--num" inputmode="decimal" placeholder="—" /></label>
      <input v-model="draft.note" class="inv-in inv-in--note" placeholder="Note (optional)" aria-label="Note" />
      <label class="inv-toggle"><input v-model="draft.container" type="checkbox" /> Holds other items</label>
      <button type="submit" class="inv-btn inv-btn--go" :disabled="!draft.name.trim()">Add</button>
      <button type="button" class="inv-btn" @click="adding = false">Cancel</button>
    </form>

    <p class="inv-load" :class="{ over: overLoad }">
      Carrying <strong>{{ formatPounds(view.carried) }}</strong>
      <template v-if="coinPounds > 0">&nbsp;(coins {{ formatPounds(coinPounds) }}<span class="inv-muted" title="Every coin weighs the same, fifty to the pound; astral diamonds 500 to the pound (Rules Compendium p.263). Put coins in the stash on the purse to stop carrying them."> — {{ carriedCoinsLine }} carried</span>)</template>
      <template v-if="stashCoinsLine"> · <span data-test="inv-stash">stash {{ stashCoinsLine }}</span><span class="inv-muted">&nbsp;(not&nbsp;carried, no&nbsp;weight)</span></template>
      <!-- 0.8.353 (P-PRINT3): the parentheticals stay on their line (WebKit and Firefox put "(Str 25 × 10)" on a line of its own). -->
      · normal load {{ formatPounds(load.normal) }}&nbsp;(Str&nbsp;{{ strength }}&nbsp;×&nbsp;10)
      <template v-if="overLoad"> — over it, you are slowed; heavy load {{ formatPounds(load.heavy) }}</template>
      <template v-if="view.weightlessHeld > 0"> · {{ formatPounds(view.weightlessHeld) }} held weightless</template>
      <span class="inv-muted"> · items with no printed weight count as 0</span>
    </p>

    <section v-for="g in view.groups" :key="g.section" class="inv-group">
      <h3 v-if="grouped" class="inv-group-title">
        {{ g.label }} <span class="inv-muted">{{ g.entries.length }} · {{ formatPounds(g.weight) }}</span>
      </h3>
      <div v-for="en in g.entries" :key="en.row.id" class="inv-entry" :class="{ 'inv-entry--container': en.row.container }">
        <template v-for="(r, depth) in [en.row, ...en.children]" :key="r.id">
          <div class="inv-row" :class="{ 'inv-row--child': depth > 0 }">
            <div class="inv-body">
              <template v-if="r.custom">
                <div v-if="editing === r.id" class="inv-add inv-add--edit">
                  <input v-model="editDraft.name" class="inv-in inv-in--name" aria-label="Item name" />
                  <label class="inv-in-lbl">Weight (lb, each) <input v-model="editDraft.weight" class="inv-in inv-in--num" inputmode="decimal" /></label>
                  <input v-model="editDraft.note" class="inv-in inv-in--note" placeholder="Note" aria-label="Note" />
                  <label class="inv-toggle"><input v-model="editDraft.container" type="checkbox" /> Holds other items</label>
                  <button type="button" class="inv-btn inv-btn--go" @click="saveEdit">Save</button>
                  <button type="button" class="inv-btn" @click="editing = null">Cancel</button>
                </div>
                <div v-else class="inv-custom">
                  <span class="inv-custom-name">{{ r.name }}<template v-if="r.quantity > 1"> ×{{ r.quantity }}</template></span>
                  <span v-if="customNote(r.id)" class="inv-custom-note">{{ customNote(r.id) }}</span>
                </div>
              </template>
              <slot v-else-if="itemById.get(r.id)" name="item" :e="itemById.get(r.id)!" />
              <!-- 0.8.353 (T-LOOT): a find kept from a delve says where it came from. -->
              <span v-if="!r.custom && foundNote(r.id)" class="inv-custom-note" data-testid="inv-found-note">{{ foundNote(r.id) }}</span>
            </div>
            <div class="inv-ctl">
              <span class="inv-qty" role="group" :aria-label="`How many ${r.name}`">
                <button type="button" class="inv-mini" :disabled="r.quantity <= 1" :aria-label="`One fewer ${r.name}`" @click="stepQuantity(r, -1)">−</button>
                <input
                  class="inv-qty-in ns-off" type="number" min="1" max="9999" :value="r.quantity"
                  :title="r.custom ? 'How many' : 'How many — the gold spent follows the count'"
                  :aria-label="`Count of ${r.name}`" @change="typeQuantity(r, $event)"
                />
                <button type="button" class="inv-mini" :aria-label="`One more ${r.name}`" @click="stepQuantity(r, 1)">+</button>
              </span>
              <span class="inv-w" :title="r.unitWeight == null ? 'No weight printed for this item' : `${formatPounds(r.unitWeight)} each`">
                {{ r.unitWeight == null ? '—' : formatPounds(r.unitWeight * r.quantity) }}
              </span>
              <label v-if="!r.container && containers.length" class="inv-in-lbl inv-place">
                <span class="inv-muted">In</span>
                <select :value="containerOf(r.id)" :aria-label="`Where ${r.name} is kept`" @change="place(r, $event)">
                  <option value="">— loose —</option>
                  <option v-for="c in containers" :key="c.id" :value="c.id">{{ c.name }}</option>
                </select>
              </label>
              <template v-if="sort === 'yours'">
                <button type="button" class="inv-mini" :aria-label="`Move ${r.name} up`" title="Move up"
                  @click="move(r, -1, depth > 0 ? en.children : undefined)">▲</button>
                <button type="button" class="inv-mini" :aria-label="`Move ${r.name} down`" title="Move down"
                  @click="move(r, 1, depth > 0 ? en.children : undefined)">▼</button>
              </template>
              <template v-if="r.custom && editing !== r.id">
                <button type="button" class="inv-mini inv-mini--text" @click="startEdit(r.id)">Edit</button>
                <button type="button" class="inv-mini inv-mini--text inv-danger" @click="removeCustom(r.id)">Remove</button>
              </template>
            </div>
          </div>
        </template>
        <p v-if="en.row.container && !en.children.length" class="inv-empty-box inv-muted">
          Empty — pick "In: {{ en.row.name }}" on any item to put it here.
        </p>
      </div>
    </section>
    <p v-if="!view.groups.length" class="inv-muted inv-none">{{ search || onlySections.length ? 'No item matches.' : 'No items yet.' }}</p>
  </div>
</template>

<style scoped>
.inv { display: flex; flex-direction: column; gap: var(--space-2, 8px); }
.inv-bar { display: flex; flex-wrap: wrap; gap: var(--space-2, 8px); align-items: center; }
.inv-search { flex: 1 1 160px; min-width: 0; padding: 4px 8px; background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm); font-size: var(--text-sm); }
.inv-sort, .inv-toggle, .inv-in-lbl { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-xs); color: var(--text-secondary); }
.inv-sort select, .inv-place select { background: var(--bg-primary); color: var(--text-primary); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); font-size: var(--text-xs); padding: 2px 4px; max-width: 160px; }
.inv-btn { padding: 3px 10px; background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); font-size: var(--text-xs); cursor: pointer; }
.inv-btn:hover { border-color: var(--accent-gold); color: var(--accent-gold); }
.inv-btn--go { border-color: var(--accent-gold); color: var(--accent-gold); }
.inv-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.inv-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.inv-chip { padding: 1px 9px; border-radius: 999px; background: var(--bg-primary); color: var(--text-muted);
  border: 1px solid var(--border-subtle); font-size: var(--text-xs); cursor: pointer; }
.inv-chip.on { color: var(--accent-gold); border-color: var(--accent-gold); background: rgba(196, 163, 90, 0.15); }
.inv-chip--clear { font-style: italic; }
.inv-add { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: var(--space-2, 8px);
  background: var(--bg-secondary); border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm); }
.inv-add--edit { padding: 4px; }
.inv-in { background: var(--bg-primary); color: var(--text-primary); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); font-size: var(--text-xs); padding: 3px 6px; }
.inv-in--name { flex: 1 1 180px; min-width: 0; }
.inv-in--note { flex: 2 1 200px; min-width: 0; }
.inv-in--num { width: 64px; }
.inv-load { margin: 0; font-size: var(--text-xs); color: var(--text-secondary); }
.inv-load.over { color: var(--accent-red); }
.inv-muted { color: var(--text-muted); font-weight: 400; }
.inv-group { display: flex; flex-direction: column; gap: 4px; }
.inv-group-title { margin: var(--space-2, 8px) 0 0; font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--accent-gold); }
.inv-entry { display: flex; flex-direction: column; gap: 4px; }
.inv-entry--container { border-left: 2px solid var(--border-subtle); padding-left: 6px; }
.inv-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.inv-row--child { margin-left: 18px; }
.inv-body { flex: 1 1 240px; min-width: 0; }
.inv-ctl { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; flex: 0 1 auto; }
.inv-qty { display: inline-flex; align-items: center; gap: 2px; }
.inv-qty-in { width: 52px; text-align: center; background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm); font-size: var(--text-xs); padding: 2px; }
.inv-mini { min-width: 24px; height: 24px; padding: 0 4px; background: none; color: var(--text-muted);
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm); font-size: var(--text-xs); cursor: pointer; }
.inv-mini:hover:not(:disabled) { color: var(--accent-gold); border-color: var(--accent-gold); }
.inv-mini:disabled { opacity: 0.4; cursor: not-allowed; }
.inv-mini--text { padding: 0 8px; }
.inv-danger:hover { color: var(--accent-red) !important; border-color: var(--accent-red) !important; }
.inv-w { min-width: 44px; text-align: right; font-size: var(--text-xs); color: var(--text-muted); font-variant-numeric: tabular-nums; }
.inv-custom { display: flex; flex-direction: column; padding: 6px 8px; background: var(--bg-surface);
  border: 1px dashed var(--border-subtle); border-radius: var(--border-radius-sm); }
.inv-custom-name { font-size: var(--text-sm); color: var(--text-primary); font-weight: 600; }
.inv-custom-note { font-size: var(--text-xs); color: var(--text-secondary); white-space: pre-line; }
.inv-empty-box { margin: 0 0 0 18px; font-size: var(--text-xs); }
.inv-none { font-size: var(--text-sm); }
/* Compact: the Dense layout's narrow column — smaller controls, a narrower row body. */
.inv--compact { gap: 4px; }
.inv--compact .inv-bar, .inv--compact .inv-row { gap: 4px; }
.inv--compact .inv-body { flex-basis: 140px; }
.inv--compact .inv-ctl { gap: 2px; }
.inv--compact .inv-search { padding: 2px 6px; font-size: var(--text-2xs); }
.inv--compact .inv-btn { padding: 1px 8px; font-size: var(--text-3xs); }
.inv--compact .inv-chip, .inv--compact .inv-load, .inv--compact .inv-in-lbl, .inv--compact .inv-toggle, .inv--compact .inv-sort { font-size: var(--text-3xs); }
.inv--compact .inv-sort select, .inv--compact .inv-place select { max-width: 110px; font-size: var(--text-3xs); padding: 0 2px; }
.inv--compact .inv-group-title { margin-top: 4px; font-size: var(--text-3xs); }
.inv--compact .inv-mini { min-width: 18px; height: 18px; padding: 0 3px; font-size: var(--text-3xs); }
.inv--compact .inv-qty-in { width: 36px; padding: 0 2px; font-size: var(--text-3xs); }
.inv--compact .inv-w { min-width: 34px; font-size: var(--text-3xs); }
.inv--compact .inv-row--child, .inv--compact .inv-empty-box { margin-left: 12px; }
.inv--compact .inv-custom { padding: 2px 6px; }
.inv--compact .inv-custom-name { font-size: var(--text-2xs); }
.inv--compact .inv-custom-note, .inv--compact .inv-empty-box { font-size: var(--text-3xs); }
@media (pointer: coarse) {
  .inv-mini, .inv--compact .inv-mini { min-width: 34px; height: 34px; }
  .inv-qty-in, .inv--compact .inv-qty-in { height: 34px; }
}
</style>
