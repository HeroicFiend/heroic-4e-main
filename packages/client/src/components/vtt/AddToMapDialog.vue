<script setup lang="ts">
/**
 * Update 2 (W1-ADD): one "Add to the map" dialog in place of the Add Token form. Three things a DM adds:
 *   Monster    a compendium search (name, level, role) — it arrives with its stat block, so its panel, its attacks
 *              and the engine all work; the DM's own saved monsters are listed before any search;
 *   Character  the campaign's characters, each one press;
 *   Marker     a plain token (a statue, a homebrew thing, a point of interest) with a name, a colour and a size.
 * Whatever is added lands where the DM is looking (the table page places it; this dialog has no X and Y).
 */
import { computed, ref, watch } from 'vue';
import { Search, Skull, UserRound, MapPin, Plus, Minus, Check } from 'lucide-vue-next';
import type { Monster } from '@heroic4e/shared';
import ModalBase from '../ui/ModalBase.vue';
import UiButton from '../ui/UiButton.vue';
import UiEmptyState from '../ui/UiEmptyState.vue';
import UiSkeleton from '../ui/UiSkeleton.vue';
import type { TokenCharacter } from './tokenCharacter.js';
import { monsterLine, filterMonsters, clampCount, type MonsterRoleFilter } from '../../utils/addToMap.js';
import { readPlaceHidden, writePlaceHidden, placesHidden } from '../../utils/placeHidden.js';

const props = defineProps<{
  open: boolean;
  partyCharacters: TokenCharacter[];
  /** Characters already on the map (by character id). */
  placedCharacterIds: string[];
  /** The DM's own saved monsters — offered before a search. */
  campaignMonsters: Monster[];
  /** 0.8.363 (Discord Dec 1): where the DM's choice to place monsters hidden is remembered (per campaign).
   *  Absent = not remembered, placed visible as before. */
  hiddenKey?: string | null;
  /** 0.8.366 (ohCi0atm): the DM is setting up a map the players are not on — everything placed starts hidden. */
  settingUpAhead?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'add-monster', v: { monster: Monster; count: number; ally: boolean; hidden: boolean }): void;
  (e: 'add-character', charId: string): void;
  (e: 'add-marker', v: { name: string; color: string; size: 1 | 2 | 3 | 4; hidden: boolean; hp: number | null }): void;
}>();

type Tab = 'monster' | 'character' | 'marker';
const tab = ref<Tab>('monster');
const TABS: Array<{ id: Tab; label: string; icon: typeof Skull }> = [
  { id: 'monster', label: 'Monster', icon: Skull },
  { id: 'character', label: 'Character', icon: UserRound },
  { id: 'marker', label: 'Marker', icon: MapPin },
];

// ── Monster ──────────────────────────────────────────────────
const query = ref('');
const levelMin = ref<number | null>(null);
const levelMax = ref<number | null>(null);
const role = ref<MonsterRoleFilter>('any');
const asAlly = ref(false);
// 0.8.363 (Discord Dec 1 — "there is no way to place enemies hidden"): monsters placed during a session start hidden from
// the players by default (they see nothing — no token, no row, no log line — until the DM shows them); the DM's choice
// is remembered for the campaign.
// 0.8.366 (DQ84dGWq): the same remembered choice as the Encounter panel's (utils/placeHidden).
const placeHidden = ref(readPlaceHidden(props.hiddenKey));
watch(placeHidden, (on) => writePlaceHidden(props.hiddenKey, on));
const searching = ref(false);
const searched = ref(false);
const failed = ref(false);
const results = ref<Monster[]>([]);
const counts = ref<Record<string, number>>({});
const added = ref<Record<string, number>>({});
let searchSeq = 0;
let debounce: ReturnType<typeof setTimeout> | null = null;

const ROLES: Array<{ id: MonsterRoleFilter; label: string }> = [
  { id: 'any', label: 'Any kind' }, { id: 'minion', label: 'Minion' }, { id: 'standard', label: 'Standard' },
  { id: 'elite', label: 'Elite' }, { id: 'solo', label: 'Solo' },
];

const keyOf = (m: Monster): string => `${m.name}|${m.level}`;
const shown = computed(() => filterMonsters(query.value.trim().length >= 2 ? results.value : props.campaignMonsters, { levelMin: levelMin.value, levelMax: levelMax.value, role: role.value }));
const showingOwn = computed(() => query.value.trim().length < 2);

async function runSearch(): Promise<void> {
  const q = query.value.trim();
  if (q.length < 2) { results.value = []; searched.value = false; searching.value = false; return; }
  const seq = ++searchSeq;
  searching.value = true; failed.value = false;
  try {
    const { searchCompendiumMonsters } = await import('../../utils/compendiumMonster.js');
    const found = await searchCompendiumMonsters(q, 24, { levelMin: levelMin.value, levelMax: levelMax.value });
    if (seq !== searchSeq) return;
    results.value = found;
  } catch {
    if (seq !== searchSeq) return;
    results.value = []; failed.value = true;
  } finally {
    if (seq === searchSeq) { searching.value = false; searched.value = true; }
  }
}
watch([query, levelMin, levelMax], () => {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => { void runSearch(); }, 280);
});

function step(m: Monster, by: number): void {
  const k = keyOf(m);
  counts.value = { ...counts.value, [k]: clampCount((counts.value[k] ?? 1) + by) };
}
function addMonster(m: Monster): void {
  const k = keyOf(m);
  const count = clampCount(counts.value[k] ?? 1);
  emit('add-monster', { monster: m, count, ally: asAlly.value, hidden: placesHidden({ ally: asAlly.value, chosen: placeHidden.value, settingUpAhead: props.settingUpAhead }) });
  added.value = { ...added.value, [k]: (added.value[k] ?? 0) + count };
}

// ── Character ────────────────────────────────────────────────
const placed = computed(() => new Set(props.placedCharacterIds));

// ── Marker ───────────────────────────────────────────────────
const MARKER_COLORS = ['#e05050', '#e08030', '#c8b840', '#50a050', '#5080c8', '#8050c8', '#c05090', '#60c8c8', '#c88050', '#888888'];
const MARKER_SIZES: Array<{ id: 1 | 2 | 3 | 4; label: string }> = [
  { id: 1, label: 'Medium' }, { id: 2, label: 'Large' }, { id: 3, label: 'Huge' }, { id: 4, label: 'Gargantuan' },
];
const markerName = ref('');
const markerColor = ref(MARKER_COLORS[0]);
const markerSize = ref<1 | 2 | 3 | 4>(1);
const markerHidden = ref(false);
const markerHp = ref<number | null>(null);
const markerAdded = ref(0);
function addMarker(): void {
  const name = markerName.value.trim();
  if (!name) return;
  const hp = typeof markerHp.value === 'number' && markerHp.value > 0 ? Math.floor(markerHp.value) : null;
  emit('add-marker', { name, color: markerColor.value, size: markerSize.value, hidden: placesHidden({ chosen: markerHidden.value, settingUpAhead: props.settingUpAhead }), hp });
  markerAdded.value += 1;
  markerName.value = '';
}

// A fresh dialog each time it opens: the tab stays, the tallies do not.
watch(() => props.open, (on) => {
  if (!on) return;
  added.value = {}; markerAdded.value = 0;
  placeHidden.value = readPlaceHidden(props.hiddenKey);
});
</script>

<template>
  <ModalBase :open="open" title="Add to the map" description="It lands where you are looking." size="lg" @update:open="emit('update:open', $event)">
    <div class="atm" data-testid="add-to-map">
      <div class="atm__tabs" role="tablist" aria-label="What to add">
        <button
          v-for="t in TABS" :key="t.id" type="button" role="tab" class="atm__tab"
          :class="{ 'atm__tab--on': tab === t.id }" :aria-selected="tab === t.id" :data-testid="`atm-tab-${t.id}`"
          @click="tab = t.id"
        ><component :is="t.icon" :size="16" :stroke-width="2" aria-hidden="true" /> {{ t.label }}</button>
      </div>

      <!-- Monster -->
      <div v-if="tab === 'monster'" class="atm__pane" role="tabpanel">
        <div class="atm__search">
          <label class="atm__field atm__field--grow">
            <span class="atm__label">Name</span>
            <span class="atm__input-wrap">
              <Search class="atm__input-icon" :size="16" :stroke-width="2" aria-hidden="true" />
              <input v-model="query" class="atm__input atm__input--icon" type="search" placeholder="Search the compendium — goblin, ooze, dragon…" autocomplete="off" data-testid="atm-search" />
            </span>
          </label>
          <label class="atm__field">
            <span class="atm__label">Level from</span>
            <input v-model.number="levelMin" class="atm__input atm__input--num" type="number" min="1" max="40" inputmode="numeric" placeholder="any" />
          </label>
          <label class="atm__field">
            <span class="atm__label">to</span>
            <input v-model.number="levelMax" class="atm__input atm__input--num" type="number" min="1" max="40" inputmode="numeric" placeholder="any" />
          </label>
          <label class="atm__field">
            <span class="atm__label">Kind</span>
            <select v-model="role" class="atm__input">
              <option v-for="r in ROLES" :key="r.id" :value="r.id">{{ r.label }}</option>
            </select>
          </label>
        </div>
        <label class="atm__check"><input v-model="asAlly" type="checkbox" /> Add as an ally of the party (green, a player can be given control)</label>
        <label v-if="hiddenKey && settingUpAhead" class="atm__check"><input type="checkbox" checked disabled data-testid="atm-place-hidden" /> Placed hidden — this map is being set up ahead; show each creature when the players should see it</label>
        <label v-else-if="hiddenKey" class="atm__check"><input v-model="placeHidden" type="checkbox" :disabled="asAlly" data-testid="atm-place-hidden" /> Place hidden from the players until you show them (your choice is kept)</label>

        <div class="atm__results" :aria-busy="searching" data-testid="atm-results">
          <div v-if="searching" class="atm__loading"><UiSkeleton :lines="5" /></div>
          <UiEmptyState
            v-else-if="failed" compact :icon="Search" title="The search did not come back"
            text="Check your connection and type the name again."
          />
          <UiEmptyState
            v-else-if="shown.length === 0 && showingOwn" compact :icon="Search" title="Type a monster's name"
            text="Two letters are enough. Every monster in the compendium is here, with its stat block. Monsters you saved for this campaign are listed here before you search."
          />
          <UiEmptyState
            v-else-if="shown.length === 0 && searched" compact :icon="Search" :title="`Nothing matches “${query.trim()}”`"
            text="Try a shorter name, or widen the levels and the kind."
          />
          <template v-else>
            <p v-if="showingOwn" class="atm__hint">Your saved monsters</p>
            <ul class="atm__list">
              <li v-for="m in shown" :key="keyOf(m)" class="atm__row" data-testid="atm-row">
                <div class="atm__who">
                  <span class="atm__name">{{ m.name }}</span>
                  <span class="atm__meta">{{ monsterLine(m) }}</span>
                </div>
                <div class="atm__count" role="group" :aria-label="`How many ${m.name}`">
                  <button type="button" class="atm__step" :aria-label="`One fewer ${m.name}`" :disabled="(counts[keyOf(m)] ?? 1) <= 1" @click="step(m, -1)"><Minus :size="14" aria-hidden="true" /></button>
                  <span class="atm__n" aria-live="polite">{{ counts[keyOf(m)] ?? 1 }}</span>
                  <button type="button" class="atm__step" :aria-label="`One more ${m.name}`" @click="step(m, 1)"><Plus :size="14" aria-hidden="true" /></button>
                </div>
                <UiButton variant="primary" size="sm" :icon="Plus" data-testid="atm-add-monster" @click="addMonster(m)">Add</UiButton>
                <span v-if="added[keyOf(m)]" class="atm__added" role="status"><Check :size="14" aria-hidden="true" /> {{ added[keyOf(m)] }} on the map</span>
              </li>
            </ul>
          </template>
        </div>
      </div>

      <!-- Character -->
      <div v-else-if="tab === 'character'" class="atm__pane" role="tabpanel">
        <UiEmptyState
          v-if="partyCharacters.length === 0" compact :icon="UserRound" title="No characters in this campaign yet"
          text="Players add theirs from the campaign page. You can add your own there too, and run them from the Cards panel."
        />
        <ul v-else class="atm__list">
          <li v-for="c in partyCharacters" :key="c.id" class="atm__row" data-testid="atm-char-row">
            <div class="atm__who">
              <span class="atm__name">{{ c.name }}</span>
              <span class="atm__meta">Level {{ c.level }}<template v-if="c.raceName || c.className"> · {{ [c.raceName, c.className].filter(Boolean).join(' ') }}</template></span>
            </div>
            <span v-if="placed.has(c.id)" class="atm__added"><Check :size="14" aria-hidden="true" /> On the map</span>
            <UiButton v-else variant="primary" size="sm" :icon="Plus" data-testid="atm-add-character" @click="emit('add-character', c.id)">Place</UiButton>
          </li>
        </ul>
      </div>

      <!-- Marker -->
      <form v-else class="atm__pane atm__marker" role="tabpanel" @submit.prevent="addMarker">
        <p class="atm__hint">A plain token with no stat block: a statue, a villager, a homebrew creature you run from paper.</p>
        <label class="atm__field atm__field--grow">
          <span class="atm__label">Name</span>
          <input v-model="markerName" class="atm__input" type="text" maxlength="60" placeholder="Altar, Old Maren, Cart…" data-testid="atm-marker-name" />
        </label>
        <div class="atm__field">
          <span id="atm-color" class="atm__label">Colour</span>
          <div class="atm__swatches" role="radiogroup" aria-labelledby="atm-color">
            <button
              v-for="c in MARKER_COLORS" :key="c" type="button" role="radio" class="atm__swatch"
              :class="{ 'atm__swatch--on': markerColor === c }" :aria-checked="markerColor === c" :aria-label="`Colour ${c}`"
              :style="{ background: c }" @click="markerColor = c"
            ></button>
          </div>
        </div>
        <div class="atm__marker-row">
          <label class="atm__field">
            <span class="atm__label">Size</span>
            <select v-model.number="markerSize" class="atm__input">
              <option v-for="s in MARKER_SIZES" :key="s.id" :value="s.id">{{ s.label }}</option>
            </select>
          </label>
          <label class="atm__field">
            <span class="atm__label">Hit points (optional)</span>
            <input v-model.number="markerHp" class="atm__input atm__input--num" type="number" min="1" inputmode="numeric" placeholder="none" />
          </label>
        </div>
        <label class="atm__check"><input v-model="markerHidden" type="checkbox" /> Hidden from the players until you show it</label>
        <div class="atm__marker-go">
          <UiButton variant="primary" type="submit" :icon="Plus" :disabled="!markerName.trim()" data-testid="atm-add-marker">Add the marker</UiButton>
          <span v-if="markerAdded" class="atm__added" role="status"><Check :size="14" aria-hidden="true" /> {{ markerAdded }} added</span>
        </div>
      </form>
    </div>

    <template #footer>
      <UiButton variant="secondary" data-testid="atm-done" @click="emit('update:open', false)">Done</UiButton>
    </template>
  </ModalBase>
</template>

<style scoped>
.atm { display: flex; flex-direction: column; gap: var(--space-3); min-height: 320px; }
.atm__tabs { display: flex; gap: var(--space-1); border-bottom: 1px solid var(--border-primary); }
.atm__tab {
  display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 var(--space-4);
  font-family: inherit; font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  background: none; border: none; border-bottom: 2px solid transparent; color: var(--text-secondary);
  margin-bottom: -1px; transition: color var(--motion-base), border-color var(--motion-base);
  -webkit-tap-highlight-color: transparent;
}
.atm__tab:hover { color: var(--text-primary); }
.atm__tab:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--accent-gold); border-radius: var(--border-radius-sm); }
.atm__tab--on { color: var(--accent-gold); border-bottom-color: var(--accent-gold); }
.atm__pane { display: flex; flex-direction: column; gap: var(--space-3); min-height: 0; }
.atm__search { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; }
.atm__field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.atm__field--grow { flex: 1 1 220px; }
.atm__label { font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary); }
.atm__input-wrap { position: relative; display: block; }
.atm__input-icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted); pointer-events: none; }
.atm__input {
  width: 100%; min-height: 36px; padding: 0 var(--space-3);
  font-family: inherit; font-size: var(--text-sm);
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
}
.atm__input--icon { padding-left: 34px; }
.atm__input--num { width: 5.5rem; }
.atm__input:focus-visible { outline: none; border-color: var(--accent-gold); box-shadow: var(--focus-ring); }
.atm__check { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-sm); color: var(--text-secondary); cursor: pointer; }
.atm__hint { margin: 0; font-size: var(--text-sm); color: var(--text-secondary); }
.atm__results { min-height: 200px; max-height: min(46vh, 420px); overflow-y: auto; border: 1px solid var(--border-subtle); border-radius: var(--border-radius); padding: var(--space-2); background: var(--bg-secondary); }
.atm__loading { padding: var(--space-3); }
.atm__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.atm__row {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3);
  padding: var(--space-2) var(--space-2); border-bottom: 1px solid var(--border-subtle);
}
.atm__row:last-child { border-bottom: none; }
.atm__who { flex: 1 1 200px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.atm__name { font-size: var(--text-base); font-weight: 600; color: var(--text-primary); overflow-wrap: anywhere; }
.atm__meta { font-size: var(--text-xs); color: var(--text-secondary); }
.atm__count { display: inline-flex; align-items: center; border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden; }
.atm__step {
  display: inline-flex; align-items: center; justify-content: center; width: 32px; min-height: 28px;
  background: var(--bg-surface); color: var(--text-primary); border: none; cursor: pointer;
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.atm__step:hover:not(:disabled) { background: var(--bg-hover); }
.atm__step:disabled { opacity: 0.4; cursor: not-allowed; }
.atm__step:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--accent-gold); }
.atm__n { min-width: 2ch; padding: 0 var(--space-2); text-align: center; font-size: var(--text-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
.atm__added { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-xs); font-weight: 600; color: var(--accent-green); }
.atm__swatches { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.atm__swatch { width: 28px; height: 28px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; padding: 0; }
.atm__swatch--on { border-color: var(--text-primary); box-shadow: 0 0 0 2px var(--bg-primary) inset; }
.atm__swatch:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.atm__marker-row { display: flex; flex-wrap: wrap; gap: var(--space-4); }
.atm__marker-go { display: flex; align-items: center; gap: var(--space-3); }
@media (pointer: coarse) {
  .atm__input { min-height: 44px; font-size: var(--text-lg); }
  .atm__step { width: 44px; min-height: 44px; }
  .atm__swatch { width: 36px; height: 36px; }
  .atm__tab { min-height: 44px; }
}
@media (max-width: 767px) {
  .atm__tabs { overflow-x: auto; }
  .atm__tab { flex: 1 0 auto; justify-content: center; padding: 0 var(--space-3); }
  .atm__results { max-height: none; }
  /* The name takes the first row; the two levels and the kind share the second. */
  .atm__search { gap: var(--space-2) var(--space-3); }
  .atm__field--grow { flex: 1 1 100%; }
  .atm__search .atm__field:not(.atm__field--grow) { flex: 1 1 0; }
  .atm__input--num { width: 100%; }
}
@media (prefers-reduced-motion: reduce) { .atm__tab { transition: none; } }
</style>
