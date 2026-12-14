<script setup lang="ts">
import { promptDialog } from '../../composables/useConfirmDialog.js';
/**
 * EncounterSetup — DM encounter preparation panel.
 *
 * Party info, XP budget calculator, monster picker, difficulty indicator,
 * and "Place on Map" token placement. Shown during "preparing" session state.
 * Mobile: single-column stacked. Desktop/Tablet: two-column layout.
 */
import { ref, computed, reactive, watch } from 'vue';
import { readPlaceHidden, writePlaceHidden, placesHidden } from '../../utils/placeHidden.js';
import { readRoster, writeRoster } from '../../utils/encounterRosterMemory.js';
import { readEncounterMap } from '../../utils/encounterMap.js';
import type { Monster, MonsterRole, MonsterGroupRole } from '@heroic4e/shared';
import {
  MONSTER_ROLE_LABELS, MONSTER_GROUP_ROLE_LABELS,
} from '@heroic4e/shared';
import { calculateXP } from '../../engine/monsterMath.js';
import {
  calculateEncounterBudget,
  getEncounterDifficulty,
  DIFFICULTY_COLORS,
  DIFFICULTY_LABELS,
  type EncounterDifficulty,
} from '../../data/encounterBudgets.js';

const props = defineProps<{
  /** Available monsters from campaign's shared packs. */
  availableMonsters: Monster[];
  /** Number of PCs in the party. */
  partySize: number;
  /** Average party level. */
  partyLevel: number;
  /** Saved encounter templates for this campaign. */
  savedTemplates?: Array<{ id: string; name: string; monsterCount: number; totalXp: number }>;
  /** 0.8.363 (D-1): the picture each monster will wear on the map (the campaign's choice, else its own
   *  portrait). Given = the roster offers "Token image" per monster. */
  tokenImageOf?: (monster: Monster) => string | null;
  /** 0.8.366 (DQ84dGWq): where the DM's "place hidden" choice is kept — the same key as Add to the map's
   *  (utils/placeHidden). Absent = no choice offered, placed visible (a delve). */
  hiddenKey?: string | null;
  /** 0.8.366 (ohCi0atm): the DM is setting up a map the players are not on — everything placed starts hidden. */
  settingUpAhead?: boolean;
  /** 0.8.366 (ohCi0atm): where this panel keeps its roster (the encounter picked from the list, the monsters, the party)
   *  so it is still there when the panel or the table is opened again. Absent = not kept. */
  rosterKey?: string | null;
  /** 0.8.367 (ohCi0atm): a saved encounter that carries its own map can be set up from here (a campaign table's DM). */
  canSetUp?: boolean;
}>();

const emit = defineEmits<{
  (e: 'place-monsters', monsters: EncounterMonster[], traps: EncounterTrap[], opts: { hidden: boolean }): void;
  (e: 'start-encounter', monsters: EncounterMonster[], traps: EncounterTrap[], opts: { hidden: boolean }): void;
  (e: 'update-party', partySize: number, partyLevel: number): void;
  (e: 'save-template', name: string, monsters: EncounterMonster[], partySize: number, partyLevel: number): void;
  (e: 'load-template', templateId: string): void;
  (e: 'choose-token-image', monster: Monster): void;
  /** 0.8.367 (ohCi0atm): set the loaded saved encounter up — its map, its creatures at their squares, its notes. */
  (e: 'set-up-encounter', enc: { id: string; name: string }): void;
}>();

// ── Party settings ───────────────────────────────────────────

// 0.8.366 (ohCi0atm): the roster this panel had (kept per campaign on this device), restored as it opens.
const kept = readRoster(props.rosterKey);
const localPartySize = ref(kept?.partySize || props.partySize || 4);
const localPartyLevel = ref(kept?.partyLevel || props.partyLevel || 1);

function updateParty(): void {
  emit('update-party', localPartySize.value, localPartyLevel.value);
}

// ── Budget ───────────────────────────────────────────────────

const budget = computed(() =>
  calculateEncounterBudget(localPartySize.value, localPartyLevel.value),
);

// ── Monster list (encounter roster) ──────────────────────────

export interface EncounterMonster {
  monster: Monster;
  count: number;
  xpEach: number;
  /** A companion/NPC on the party's side: spawns player-controlled and ally-aligned, worth no XP. */
  ally?: boolean;
}

const encounterMonsters = ref<EncounterMonster[]>((kept?.monsters as EncounterMonster[] | undefined) ?? []);
/** 0.8.366 (ohCi0atm): the saved encounter last loaded from the list (its name), kept with the roster. */
const loadedEncounterName = ref<string | null>(kept?.loadedName ?? null);
/** 0.8.367 (ohCi0atm): its id, and what its own map holds (null = no map). */
const loadedEncounterId = ref<string | null>(kept?.loadedId ?? null);
const loadedMap = ref<{ mapName: string; places: number; pins: number } | null>(kept?.loadedMap ?? null);

/** A trap/hazard in the encounter roster (roadmap B4). Traps award XP
 *  like a monster of their level (DMG p.85) — counted in the budget. */
export interface EncounterTrap {
  name: string;
  level: number;
  type: 'trap' | 'hazard';
  xp: number;
  /** Full trap-designer payload — rides onto the spawned token. */
  payload: Record<string, unknown>;
}

const encounterTraps = ref<EncounterTrap[]>((kept?.traps as EncounterTrap[] | undefined) ?? []);
if (kept && (kept.partySize || kept.partyLevel)) updateParty();
watch([encounterMonsters, encounterTraps, localPartySize, localPartyLevel, loadedEncounterName, loadedEncounterId, loadedMap], () => {
  writeRoster(props.rosterKey, {
    monsters: encounterMonsters.value, traps: encounterTraps.value,
    partySize: localPartySize.value, partyLevel: localPartyLevel.value, loadedName: loadedEncounterName.value,
    loadedId: loadedEncounterId.value, loadedMap: loadedMap.value,
  });
}, { deep: true });

// 0.8.366 (DQ84dGWq): Place on Map and Start Encounter offer the Add to the map window's "hidden" choice
// (one remembered choice for both; a creature on the party's side is never hidden).
const placeHidden = ref(readPlaceHidden(props.hiddenKey));
watch(placeHidden, (on) => writePlaceHidden(props.hiddenKey, on));
const placeOpts = () => ({ hidden: placesHidden({ chosen: placeHidden.value, settingUpAhead: props.settingUpAhead }) });

const totalXp = computed(() =>
  encounterMonsters.value.reduce((sum, em) => sum + em.xpEach * em.count, 0)
  + encounterTraps.value.reduce((sum, t) => sum + t.xp, 0),
);

const difficulty = computed((): EncounterDifficulty =>
  getEncounterDifficulty(totalXp.value, budget.value),
);

const difficultyColor = computed(() => DIFFICULTY_COLORS[difficulty.value]);
const difficultyLabel = computed(() => DIFFICULTY_LABELS[difficulty.value]);

const budgetPercent = computed(() =>
  budget.value.standard > 0 ? Math.round((totalXp.value / budget.value.standard) * 100) : 0,
);

// ── Monster search / filter ──────────────────────────────────

const searchQuery = ref('');
const filterRole = ref<MonsterRole | ''>('');
const filterLevel = ref<number | ''>('');

// Pre-built monsters pulled from the compendium on demand (session-cached).
const compendiumResults = ref<Monster[]>([]);
const compendiumSearching = ref(false);
const compendiumSearched = ref('');

async function searchCompendium(): Promise<void> {
  const q = searchQuery.value.trim();
  if (!q || compendiumSearching.value) return;
  compendiumSearching.value = true;
  try {
    const { searchCompendiumMonsters } = await import('../../utils/compendiumMonster.js');
    compendiumResults.value = await searchCompendiumMonsters(q, 12);
    compendiumSearched.value = q;
  } catch (e) {
    console.warn('Compendium monster search failed:', e);
  } finally {
    compendiumSearching.value = false;
  }
}

const filteredMonsters = computed(() => {
  let list = [...props.availableMonsters, ...compendiumResults.value];
  const q = searchQuery.value.toLowerCase().trim();
  if (q) list = list.filter(m => m.name.toLowerCase().includes(q));
  if (filterRole.value) list = list.filter(m => m.role === filterRole.value);
  if (filterLevel.value !== '') list = list.filter(m => m.level === filterLevel.value);
  return list.slice(0, 50); // Cap for performance
});

// ── Add / remove from encounter ──────────────────────────────

function addMonster(monster: Monster): void {
  const existing = encounterMonsters.value.find(em => em.monster.id === monster.id);
  if (existing) {
    existing.count++;
  } else {
    encounterMonsters.value.push({
      monster,
      count: 1,
      xpEach: calculateXP(monster.level, monster.groupRole),
    });
  }
}

/** 0.8.349: any roster row can fight with the party (a compendium monster as a hired guard) — no XP, placed on the
 *  party's side, rolled into initiative as it lands. */
function toggleAlly(em: EncounterMonster): void {
  em.ally = !em.ally;
  em.xpEach = em.ally ? 0 : calculateXP(em.monster.level, em.monster.groupRole);
}

function removeMonster(monsterId: string): void {
  const idx = encounterMonsters.value.findIndex(em => em.monster.id === monsterId);
  if (idx < 0) return;
  if (encounterMonsters.value[idx].count > 1) {
    encounterMonsters.value[idx].count--;
  } else {
    encounterMonsters.value.splice(idx, 1);
  }
}

function clearEncounter(): void {
  encounterMonsters.value = [];
  encounterTraps.value = [];
  loadedEncounterName.value = null;
  loadedEncounterId.value = null;
  loadedMap.value = null;
}

// ── Saved encounters (standalone Encounter Builder docs) ─────
// Loads the DM's saved encounters (Firestore `encounters` collection) and
// resolves each roster row back to a full Monster: campaign library by
// name → compendium by name → synthesized stat block from level/role
// (custom rows carry only the DMG math inputs, which is all the
// generator needs).

interface SavedRosterRow {
  name: string; level: number; groupRole?: MonsterGroupRole;
  role?: string; xp?: number; qty?: number;
}

const showSaved = ref(false);
const savedEncounters = ref<Array<{ id: string; name: string; payload: Record<string, unknown> }>>([]);
const savedLoading = ref(false);
const savedError = ref('');
const loadingSavedId = ref<string | null>(null);

async function toggleSavedList(): Promise<void> {
  showSaved.value = !showSaved.value;
  if (!showSaved.value || savedEncounters.value.length > 0) return;
  savedLoading.value = true;
  savedError.value = '';
  try {
    const { listPrepDocs, useFirebaseAuth } = await import('../../firebase.js');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    if (!uid) throw new Error('Sign in to load saved encounters.');
    savedEncounters.value = (await listPrepDocs(uid, 'encounter'))
      .map(d => ({ id: d.id, name: d.name, payload: d.payload }));
  } catch (e) {
    savedError.value = e instanceof Error ? e.message : 'Could not load saved encounters.';
  } finally {
    savedLoading.value = false;
  }
}

async function loadSavedEncounter(docItem: { id: string; name: string; payload: Record<string, unknown> }): Promise<void> {
  loadingSavedId.value = docItem.id;
  savedError.value = '';
  try {
    const rows = (docItem.payload.roster ?? []) as SavedRosterRow[];
    // Shared resolver — the scene planner's Run Scene uses the same one.
    const { resolveEncounterRoster } = await import('../../utils/resolveEncounterRoster.js');
    encounterMonsters.value = await resolveEncounterRoster(rows, props.availableMonsters);
    loadedEncounterName.value = docItem.name || null;
    loadedEncounterId.value = docItem.id;
    const plan = readEncounterMap(docItem.payload);
    loadedMap.value = plan ? { mapName: plan.mapName, places: plan.places.length, pins: plan.pins.length } : null;
    if (typeof docItem.payload.partySize === 'number') localPartySize.value = docItem.payload.partySize;
    if (typeof docItem.payload.partyLevel === 'number') localPartyLevel.value = docItem.payload.partyLevel;
    updateParty();
    showSaved.value = false;
  } catch (e) {
    savedError.value = e instanceof Error ? e.message : 'Could not load that encounter.';
  } finally {
    loadingSavedId.value = null;
  }
}

// ── Traps & hazards (roadmap B4) ─────────────────────────────
// Saved trap-designer docs join the roster: their XP counts against the
// budget like a monster of their level, and placement spawns a HIDDEN
// hazard token carrying the trap card.

const showTraps = ref(false);
const savedTraps = ref<Array<{ id: string; name: string; payload: Record<string, unknown> }>>([]);
const trapsLoading = ref(false);
const trapsError = ref('');

async function toggleTrapList(): Promise<void> {
  showTraps.value = !showTraps.value;
  if (!showTraps.value || savedTraps.value.length > 0) return;
  trapsLoading.value = true;
  trapsError.value = '';
  try {
    const { listPrepDocs, useFirebaseAuth } = await import('../../firebase.js');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    if (!uid) throw new Error('Sign in to load saved traps.');
    savedTraps.value = (await listPrepDocs(uid, 'trap'))
      .map(d => ({ id: d.id, name: d.name, payload: d.payload }));
    if (savedTraps.value.length === 0) trapsError.value = 'No saved traps yet — design one in the Encounter Builder\'s Traps tab.';
  } catch (e) {
    trapsError.value = e instanceof Error ? e.message : 'Could not load saved traps.';
  } finally {
    trapsLoading.value = false;
  }
}

function addTrap(docItem: { name: string; payload: Record<string, unknown> }): void {
  const level = Math.max(1, Math.min(40, Number(docItem.payload.level) || 1));
  encounterTraps.value.push({
    name: (docItem.payload.name as string) || docItem.name,
    level,
    type: docItem.payload.type === 'hazard' ? 'hazard' : 'trap',
    xp: calculateXP(level, 'standard'),
    payload: docItem.payload,
  });
}

function removeTrap(index: number): void {
  encounterTraps.value.splice(index, 1);
}

// ── Actions ──────────────────────────────────────────────────

async function onSaveTemplate(): Promise<void> {
  const name = await promptDialog({ title: 'Save as a template', message: 'A name for this encounter.', input: {}, confirmLabel: 'Save' });
  if (!name?.trim()) return;
  emit('save-template', name.trim(), encounterMonsters.value, localPartySize.value, localPartyLevel.value);
}

function onPlaceOnMap(): void {
  emit('place-monsters', encounterMonsters.value, encounterTraps.value, placeOpts());
}

function onSetUpEncounter(): void {
  if (loadedEncounterId.value) emit('set-up-encounter', { id: loadedEncounterId.value, name: loadedEncounterName.value ?? 'Encounter' });
}
/** "3 starting squares · 2 notes" for a saved encounter's own map. */
function mapSummary(payload: Record<string, unknown>): string | null {
  const plan = readEncounterMap(payload);
  if (!plan) return null;
  return `${plan.mapName}: ${plan.places.length} starting square${plan.places.length === 1 ? '' : 's'}${plan.pins.length ? ` · ${plan.pins.length} note${plan.pins.length === 1 ? '' : 's'}` : ''}`;
}

function onStartEncounter(): void {
  emit('start-encounter', encounterMonsters.value, encounterTraps.value, placeOpts());
}

const ROLE_OPTIONS: { value: MonsterRole | ''; label: string }[] = [
  { value: '', label: 'All Roles' },
  ...Object.entries(MONSTER_ROLE_LABELS).map(([k, v]) => ({ value: k as MonsterRole, label: v })),
];

// ── Flavor name prefixes (QoL) ──
import { prefixesEnabled, setPrefixesEnabled, customPrefixes, setCustomPrefixes } from '../../data/monsterPrefixes.js';
import { safeImageUrl } from '../../utils/safeUrl.js';
const flavorOn = ref(prefixesEnabled());
const showFlavorEditor = ref(false);
const flavorCustomText = ref(customPrefixes().join('\n'));

function onFlavorToggle(e: Event): void {
  flavorOn.value = (e.target as HTMLInputElement).checked;
  setPrefixesEnabled(flavorOn.value);
}

function onFlavorCustom(text: string): void {
  flavorCustomText.value = text;
  setCustomPrefixes(text.split('\n'));
}
</script>

<template>
  <div class="encounter-setup">
    <!-- Budget header (sticky) -->
    <div class="budget-header">
      <div class="budget-bar-wrap">
        <div
          class="budget-bar"
          :style="{ width: Math.min(150, budgetPercent) + '%', background: difficultyColor }"
        ></div>
        <!-- Threshold markers -->
        <div class="budget-marker budget-marker--easy" :style="{ left: '75%' }"></div>
        <div class="budget-marker budget-marker--standard" :style="{ left: '100%' }"></div>
        <div class="budget-marker budget-marker--hard" :style="{ left: '125%' }"></div>
      </div>
      <div class="budget-info">
        <span class="budget-xp">{{ totalXp }} XP</span>
        <span class="budget-sep">/</span>
        <span class="budget-target">{{ budget.standard }} XP</span>
        <span class="budget-diff" :style="{ color: difficultyColor }">{{ difficultyLabel }}</span>
      </div>
      <div class="budget-thresholds">
        <span>Easy: {{ budget.easy }}</span>
        <span>Standard: {{ budget.standard }}</span>
        <span>Hard: {{ budget.hard }}</span>
      </div>
    </div>

    <div class="setup-body">
      <!-- Party settings -->
      <div class="setup-section">
        <div class="section-label">Party</div>
        <div class="party-row">
          <div class="party-field">
            <label>PCs</label>
            <input v-model.number="localPartySize" type="number" min="1" max="8" class="party-input" @change="updateParty" />
          </div>
          <div class="party-field">
            <label>Level</label>
            <input v-model.number="localPartyLevel" type="number" min="1" max="30" class="party-input" @change="updateParty" />
          </div>
        </div>
      </div>

      <!-- Saved encounters (from the Encounter Builder) -->
      <div class="setup-section">
        <button class="saved-toggle" @click="toggleSavedList">
          <UiGlyph name="folder-open" /> Load saved encounter {{ showSaved ? '▾' : '▸' }}
        </button>
        <div v-if="showSaved" class="saved-list">
          <div v-if="savedLoading" class="saved-note"><UiLoading /></div>
          <div v-else-if="savedError" class="saved-note saved-note--err">{{ savedError }}</div>
          <div v-else-if="savedEncounters.length === 0" class="saved-note">
            No saved encounters yet — build one in DM Tools → Encounter Builder and it shows up here.
          </div>
          <button
            v-for="enc in savedEncounters" :key="enc.id"
            class="saved-item"
            :disabled="loadingSavedId !== null"
            @click="loadSavedEncounter(enc)"
          >
            <span class="saved-name">{{ enc.name }}</span>
            <span class="saved-meta">
              {{ ((enc.payload.roster as unknown[]) ?? []).length }} monster type{{ ((enc.payload.roster as unknown[]) ?? []).length === 1 ? '' : 's' }}
              {{ loadingSavedId === enc.id ? '· loading…' : '' }}
            </span>
            <span v-if="mapSummary(enc.payload)" class="saved-meta saved-meta--map"><UiGlyph name="map" /> {{ mapSummary(enc.payload) }}</span>
          </button>
        </div>
      </div>

      <!-- Traps & hazards (roadmap B4) -->
      <div class="setup-section">
        <button class="saved-toggle" @click="toggleTrapList">
          <UiGlyph name="triangle-alert" /> Add trap or hazard {{ showTraps ? '▾' : '▸' }}
        </button>
        <div v-if="showTraps" class="saved-list">
          <div v-if="trapsLoading" class="saved-note"><UiLoading /></div>
          <div v-else-if="trapsError" class="saved-note saved-note--err">{{ trapsError }}</div>
          <button
            v-for="t in savedTraps" :key="t.id"
            class="saved-item"
            @click="addTrap(t)"
          >
            <span class="saved-name">{{ t.name }}</span>
            <span class="saved-meta">L{{ Number(t.payload.level) || 1 }} {{ t.payload.type === 'hazard' ? 'hazard' : 'trap' }} · {{ calculateXP(Math.max(1, Math.min(40, Number(t.payload.level) || 1)), 'standard') }} XP</span>
          </button>
        </div>
      </div>

      <!-- Encounter roster -->
      <div class="setup-section">
        <div class="section-label">
          Encounter Roster
          <span class="roster-count">{{ encounterMonsters.reduce((s, m) => s + m.count, 0) }}</span>
        </div>
        <div v-if="loadedEncounterName && (encounterMonsters.length > 0 || encounterTraps.length > 0)" class="roster-loaded" data-testid="roster-loaded">From your list: <b>{{ loadedEncounterName }}</b></div>
        <!-- 0.8.367 (ohCi0atm): the encounter's own map, starting squares and notes, set up in one press. -->
        <div v-if="canSetUp && loadedEncounterId && loadedMap" class="roster-map" data-testid="enc-own-map">
          <div class="roster-map__text">
            <UiGlyph name="map" /> It has its own map: <b>{{ loadedMap.mapName }}</b> —
            {{ loadedMap.places }} starting square{{ loadedMap.places === 1 ? '' : 's' }}<template v-if="loadedMap.pins">, {{ loadedMap.pins }} note{{ loadedMap.pins === 1 ? '' : 's' }}</template>.
          </div>
          <button type="button" class="action-btn action-btn--setup" data-testid="enc-set-up" @click="onSetUpEncounter">Set this encounter up</button>
          <div class="roster-map__hint">Opens that map for you only (the players stay where they are, unless it is the map they are on), places each creature on its square — hidden as you chose below — and pins its notes for you. Setting it up again replaces the creatures it placed.</div>
        </div>
        <div v-if="encounterMonsters.length === 0 && encounterTraps.length === 0" class="roster-empty">
          Add monsters from the picker below.
        </div>
        <div v-else class="roster-list">
          <div v-for="em in encounterMonsters" :key="em.monster.id" class="roster-item">
            <button
              v-if="tokenImageOf"
              type="button"
              class="roster-image"
              :title="`Token image for every ${em.monster.name} in this campaign`"
              :aria-label="`Token image for ${em.monster.name}`"
              data-testid="roster-token-image"
              @click="emit('choose-token-image', em.monster)"
            >
              <img v-if="tokenImageOf(em.monster)" :src="safeImageUrl(tokenImageOf(em.monster)) ?? undefined" alt="" />
              <UiGlyph v-else name="image" />
            </button>
            <div class="roster-info">
              <span class="roster-name">{{ em.monster.name }}</span>
              <span class="roster-meta">L{{ em.monster.level }} {{ em.monster.role }}</span>
            </div>
            <div class="roster-controls">
              <button class="roster-btn" @click="removeMonster(em.monster.id)">−</button>
              <span class="roster-count-val">{{ em.count }}</span>
              <button class="roster-btn" @click="addMonster(em.monster)">+</button>
              <button
                class="roster-btn roster-ally"
                :class="{ on: em.ally }"
                :title="em.ally ? 'Fights WITH the party (no XP) — click to make it an enemy again' : 'Make this an ally: placed on the party side and rolled into initiative as it lands'"
                @click="toggleAlly(em)"
              >{{ em.ally ? 'Ally ✓' : 'Ally' }}</button>
              <span class="roster-xp">{{ em.ally ? 'ally' : `${em.xpEach * em.count} XP` }}</span>
            </div>
          </div>
          <div v-for="(t, i) in encounterTraps" :key="'trap-' + i" class="roster-item roster-item--trap">
            <div class="roster-info">
              <span class="roster-name"><UiGlyph name="triangle-alert" /> {{ t.name }}</span>
              <span class="roster-meta">L{{ t.level }} {{ t.type }}</span>
            </div>
            <div class="roster-controls">
              <button class="roster-btn" @click="removeTrap(i)">−</button>
              <span class="roster-xp">{{ t.xp }} XP</span>
            </div>
          </div>
        </div>
        <label v-if="hiddenKey && (encounterMonsters.length > 0 || encounterTraps.length > 0)" class="roster-hidden" data-testid="enc-place-hidden">
          <input v-if="settingUpAhead" type="checkbox" checked disabled />
          <input v-else v-model="placeHidden" type="checkbox" />
          {{ settingUpAhead ? 'Placed hidden — this map is being set up ahead' : 'Place hidden from the players until you show them (allies are always shown; your choice is kept)' }}
        </label>
        <div v-if="encounterMonsters.length > 0 || encounterTraps.length > 0" class="roster-actions">
          <button class="action-btn action-btn--place" @click="onPlaceOnMap">Place on Map</button>
          <button class="action-btn action-btn--start" @click="onStartEncounter">Start Encounter</button>
          <button class="action-btn action-btn--save" @click="onSaveTemplate">Save Template</button>
          <button class="action-btn action-btn--clear" @click="clearEncounter">Clear</button>
        </div>
        <div v-if="encounterMonsters.length > 0" class="flavor-names">
          <label class="flavor-toggle" title="Name duplicate monsters with flavor prefixes (Angry Kobold, Drunk Kobold) instead of numbers">
            <input type="checkbox" :checked="flavorOn" @change="onFlavorToggle" />
            Flavor names <span class="flavor-hint">("Angry Kobold" instead of "Kobold 3")</span>
          </label>
          <button class="flavor-edit" @click="showFlavorEditor = !showFlavorEditor">{{ showFlavorEditor ? 'done' : 'customize…' }}</button>
          <textarea
            v-if="showFlavorEditor"
            class="flavor-editor"
            rows="3"
            :value="flavorCustomText"
            placeholder="One prefix per line (blank = use the built-in list of ~100)"
            @change="onFlavorCustom(($event.target as HTMLTextAreaElement).value)"
          />
        </div>
      </div>

      <!-- Saved templates -->
      <div v-if="savedTemplates && savedTemplates.length > 0" class="setup-section">
        <div class="section-label">Saved Encounters</div>
        <div class="template-list">
          <button
            v-for="t in savedTemplates"
            :key="t.id"
            class="template-item"
            @click="emit('load-template', t.id)"
          >
            <span class="template-name">{{ t.name }}</span>
            <span class="template-meta">{{ t.monsterCount }} monsters · {{ t.totalXp }} XP</span>
          </button>
        </div>
      </div>

      <!-- Monster picker -->
      <div class="setup-section">
        <div class="section-label">Add Monsters</div>
        <div class="picker-filters">
          <input v-model="searchQuery" class="picker-search" placeholder="Search monsters..." />
          <select v-model="filterRole" class="picker-select">
            <option v-for="opt in ROLE_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <input v-model.number="filterLevel" type="number" min="1" max="40" class="picker-level" placeholder="Lvl" />
        </div>
        <button
          v-if="searchQuery.trim() && compendiumSearched !== searchQuery.trim()"
          class="compendium-search-btn"
          :disabled="compendiumSearching"
          title="Search the full monster compendium and add matches to this list"
          @click="searchCompendium"
        >
          <UiGlyph v-if="!compendiumSearching" name="search" /> {{ compendiumSearching ? 'Searching compendium…' : `Search compendium for “${searchQuery.trim()}”` }}
        </button>
        <div v-if="availableMonsters.length === 0 && compendiumResults.length === 0 && !searchQuery.trim()" class="picker-empty">
          No monsters yet — type a name above and search the compendium, or share a monster pack to this campaign.
        </div>
        <div v-else-if="filteredMonsters.length === 0" class="picker-empty">
          No monsters match your filters.
        </div>
        <div v-else class="picker-list">
          <button
            v-for="m in filteredMonsters"
            :key="m.id"
            class="picker-item"
            @click="addMonster(m)"
          >
            <span class="picker-name">{{ m.name }}</span>
            <span class="picker-meta">
              L{{ m.level }} {{ m.role }} {{ m.groupRole !== 'standard' ? `(${m.groupRole})` : '' }}
            </span>
            <span class="picker-xp">{{ calculateXP(m.level, m.groupRole) }} XP</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.encounter-setup { display: flex; flex-direction: column; height: 100%; overflow: hidden; }

/* Budget header (sticky) */
.budget-header {
  padding: 8px 10px; border-bottom: 1px solid var(--border-color, #333);
  background: var(--bg-card, #1a1d24); flex-shrink: 0;
}
.budget-bar-wrap {
  position: relative; height: 12px; background: var(--bg-active, #333);
  border-radius: var(--border-radius); overflow: visible; margin-bottom: 4px;
}
.budget-bar { height: 100%; border-radius: var(--border-radius); transition: width 0.3s, background 0.3s; max-width: 100%; }
.budget-marker {
  position: absolute; top: -2px; width: 2px; height: 16px; background: var(--text-muted, #666);
  transform: translateX(-1px);
}
.budget-info { display: flex; align-items: baseline; gap: 4px; font-size: var(--text-sm); }
.budget-xp { font-weight: 700; color: var(--text-primary, #e8e8e8); }
.budget-sep { color: var(--text-muted, #888); }
.budget-target { color: var(--text-muted, #888); }
.budget-diff { font-weight: 700; font-size: var(--text-xs); margin-left: auto; }
.budget-thresholds { display: flex; gap: 10px; font-size: var(--text-3xs); color: var(--text-muted, #666); margin-top: 2px; }

.setup-body { overflow-y: auto; flex: 1; padding: 8px 10px; display: flex; flex-direction: column; gap: 10px; }

.setup-section { display: flex; flex-direction: column; gap: 4px; }

/* ── Saved encounters ── */
.saved-toggle {
  align-self: flex-start;
  background: none; border: none; cursor: pointer;
  font-size: var(--text-sm); font-weight: 600; color: var(--accent-gold, #c9a227);
  padding: 2px 0;
}
.saved-list { display: flex; flex-direction: column; gap: 3px; }
.saved-note { font-size: var(--text-xs); color: var(--text-muted); padding: 2px 0; }
.saved-note--err { color: var(--power-encounter, #d95b5b); }
.saved-item {
  display: flex; justify-content: space-between; align-items: center; gap: 8px;
  padding: 5px 8px;
  background: var(--bg-surface); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius); cursor: pointer; text-align: left;
}
.saved-item:hover:not(:disabled) { border-color: var(--accent-gold, #c9a227); }
.saved-item:disabled { opacity: 0.6; cursor: default; }
.saved-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.saved-meta { font-size: var(--text-2xs); color: var(--text-muted); white-space: nowrap; }
.section-label {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  color: var(--text-muted, #888); display: flex; align-items: center; gap: 6px;
}

/* Party */
.party-row { display: flex; gap: 8px; }
.party-field { display: flex; flex-direction: column; gap: 2px; flex: 1; }
.party-field label { font-size: var(--text-3xs); color: var(--text-muted, #888); }
.party-input {
  padding: 5px 8px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-base); text-align: center;
  width: 100%;
}
.party-input:focus { border-color: var(--accent, #7b5ea7); }

/* Roster */
.roster-count {
  font-size: var(--text-3xs); padding: 0 5px; border-radius: var(--border-radius-md);
  background: var(--bg-hover, #2a2d35); color: var(--text-secondary, #bbb);
}
.roster-empty { font-size: var(--text-xs); color: var(--text-muted, #888); padding: 8px 0; font-style: italic; }
.roster-list { display: flex; flex-direction: column; gap: 3px; }
.roster-item--trap .roster-name { color: var(--accent-gold, #c9a227); }

.roster-item {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 6px 8px; background: var(--bg-hover, #22252f); border-radius: var(--border-radius);
  border: 1px solid var(--border-color, #333);
}
.roster-info { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1; }
.roster-image {
  width: 28px; height: 28px; flex-shrink: 0; padding: 0; border-radius: 50%; overflow: hidden; cursor: pointer;
  border: 1px dashed var(--border-color, #555); background: var(--bg-surface, #1a1d24); color: var(--text-muted, #888);
  display: flex; align-items: center; justify-content: center;
}
.roster-image img { width: 100%; height: 100%; object-fit: cover; }
.roster-image:hover { border-color: var(--accent-gold, #c9a227); color: var(--text-primary, #e8e8e8); }
.roster-name { font-weight: 600; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.roster-meta { font-size: var(--text-3xs); color: var(--text-muted, #888); }
.roster-controls { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.roster-btn {
  width: 24px; height: 24px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-color, #444);
  background: var(--bg-surface, #1a1d24); color: var(--text-primary, #e8e8e8);
  font-size: var(--text-lg); font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center;
}
.roster-btn:hover { background: var(--bg-active, #333); }
.roster-count-val { font-weight: 700; font-size: var(--text-base); min-width: 18px; text-align: center; }
.roster-ally { width: auto !important; padding: 0 6px; font-size: var(--text-2xs); }
.roster-ally.on { border-color: rgba(91, 189, 114, 0.6); color: var(--accent-green); }
.roster-xp { font-size: var(--text-2xs); color: var(--text-muted, #888); min-width: 46px; text-align: right; }

/* lane F2 (the verifier's item 8, "the Encounter panel is cramped"): the four actions take two to a row in a narrow
   panel instead of squeezing to three-line words with Clear cut off; the flavor-names row wraps under its words. */
.roster-actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.roster-actions .action-btn { flex: 1 1 calc(50% - 4px); min-width: 96px; white-space: nowrap; }
.flavor-names { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 6px; font-size: var(--text-xs); }
.flavor-toggle { display: flex; align-items: flex-start; gap: 6px; flex: 1 1 180px; min-width: 0; color: var(--text-secondary, #bbb); cursor: pointer; }
.flavor-hint { color: var(--text-muted, #a2a2a0); }
.flavor-edit { flex: none; padding: 2px 8px; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-sm); background: none; color: var(--text-secondary, #bbb); font-size: var(--text-2xs); cursor: pointer; }
.flavor-editor { flex: 1 1 100%; box-sizing: border-box; width: 100%; }
.roster-loaded { font-size: var(--text-xs); color: var(--text-muted, #a2a2a0); margin: 2px 0 4px; }
.roster-map { border: 1px solid var(--border-color, #3a3a40); border-radius: 6px; padding: 8px; margin: 4px 0 8px; display: flex; flex-direction: column; gap: 6px; }
.roster-map__text { font-size: var(--text-sm, 0.85rem); }
.roster-map__hint { font-size: var(--text-xs); color: var(--text-muted, #a2a2a0); }
.saved-meta--map { display: block; }
.roster-hidden { display: flex; align-items: flex-start; gap: 6px; margin-top: 6px; font-size: var(--text-xs); color: var(--text-secondary, #bbb); cursor: pointer; }
.roster-hidden input { margin-top: 2px; }
.action-btn {
  flex: 1; padding: 6px 10px; border-radius: var(--border-radius); font-size: var(--text-xs); font-weight: 600;
  cursor: pointer; border: 1px solid; min-height: 34px;
}
.action-btn--place { background: rgba(123,94,167,0.1); border-color: rgba(123,94,167,0.3); color: var(--accent, #7b5ea7); }
.action-btn--place:hover { background: rgba(123,94,167,0.2); }
/* 0.8.367: "Set this encounter up" looks like Place on Map, under its own class (probes find Place on Map by its class). */
.action-btn--setup { background: rgba(123,94,167,0.1); border-color: rgba(123,94,167,0.3); color: var(--accent, #7b5ea7); }
.action-btn--setup:hover { background: rgba(123,94,167,0.2); }
.action-btn--start { background: rgba(91,189,114,0.1); border-color: rgba(91,189,114,0.3); color: var(--accent-green); }
.action-btn--start:hover { background: rgba(91,189,114,0.2); }
.action-btn--save { background: rgba(91,141,217,0.1); border-color: rgba(91,141,217,0.3); color: var(--accent-blue); }
.action-btn--save:hover { background: rgba(91,141,217,0.2); }
.action-btn--clear { background: none; border-color: var(--border-color, #444); color: var(--text-muted, #888); }
.action-btn--clear:hover { color: var(--accent-red); border-color: rgba(200,50,50,0.3); }

.template-list { display: flex; flex-direction: column; gap: 2px; }
.template-item {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 6px 8px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-color, #333);
  background: none; color: var(--text-primary, #e8e8e8); cursor: pointer;
  font-size: var(--text-xs); text-align: left; min-height: 36px;
}
.template-item:hover { background: var(--bg-hover, #22252f); border-color: var(--accent, #7b5ea7); }
.template-name { font-weight: 600; }
.template-meta { font-size: var(--text-3xs); color: var(--text-muted, #888); white-space: nowrap; }

/* Monster picker */
.picker-filters { display: flex; gap: 4px; margin-bottom: 4px; }
.picker-search {
  flex: 1; padding: 5px 8px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm);
}
.picker-search:focus { border-color: var(--accent, #7b5ea7); }
.picker-select {
  padding: 5px 6px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-xs);
}
.picker-level {
  width: 48px; padding: 5px 4px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm); text-align: center;
}

.compendium-search-btn {
  display: block; width: 100%;
  margin: 4px 0; padding: 6px 8px;
  background: none;
  border: 1px dashed var(--accent, #c4a35a);
  border-radius: var(--border-radius);
  color: var(--accent, #c4a35a);
  font-size: var(--text-xs); cursor: pointer;
}
.compendium-search-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--accent, #c4a35a) 10%, transparent); }
.compendium-search-btn:disabled { opacity: 0.6; cursor: default; }

.picker-empty { font-size: var(--text-xs); color: var(--text-muted, #888); padding: 8px 0; font-style: italic; text-align: center; }

.picker-list { display: flex; flex-direction: column; gap: 2px; max-height: 250px; overflow-y: auto; }
.picker-item {
  display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-color, #333); background: none; color: var(--text-primary, #e8e8e8);
  cursor: pointer; font-size: var(--text-xs); text-align: left; min-height: 36px;
}
.picker-item:hover { background: var(--bg-hover, #22252f); border-color: var(--accent, #7b5ea7); }
.picker-name { font-weight: 600; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.picker-meta { font-size: var(--text-3xs); color: var(--text-muted, #888); white-space: nowrap; }
.picker-xp { font-size: var(--text-3xs); color: var(--text-muted, #888); white-space: nowrap; }

@media (max-width: 767px) {
  .picker-filters { flex-wrap: wrap; }
  .picker-search { min-width: 100%; }
  .roster-btn { width: 36px; height: 36px; }
  .action-btn { min-height: 44px; }
  .picker-item { min-height: 44px; }
}
</style>
