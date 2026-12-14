<script setup lang="ts">
/**
 * Customize Panel — override drawer for manual adjustments.
 *
 * Covers: stat bonuses, bonus entries (powers/feats/items/features),
 * ability score overrides, gold, and freeform notes.
 * Bypasses normal validation — the user knows what they're doing.
 */
import { ref, computed } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { canonicalizeCustomBonusStat, effectStatLabel } from '@heroic4e/shared/rules/itemProperties.js';
import type { BonusType } from '@heroic4e/shared/rules/types.js';
import { useCharacterTemplates } from '../../data/characterTemplates.js';
import { siteContentNotice } from '../../data/siteContent.js';

const emit = defineEmits<{ close: [] }>();
const store = useBuilderV3Store();

// ── Character templates (Ghost, Dragon 420) ─────────────────
// Regression fix: this section shipped in v0.6.088 in the CLASSIC builder's
// panel only and was lost when that builder retired (Discord).
function toggleGhost(on: boolean): void {
  store.characterTemplate = on ? { id: 'ghost' } : null;
  store.recompute();
}
function setGhostCause(id: string): void {
  if (!store.characterTemplate) return;
  store.characterTemplate = { ...store.characterTemplate, causeOfDeath: id || undefined };
  store.recompute();
}
// 0.8.369: the ghost template's text is site content, loaded from the server. The toggle and its mechanics
// (stores/builder-v3.ts) work without it; the descriptions and the cause-of-death list wait for it.
const { data: ghostContent, state: ghostContentState } = useCharacterTemplates();
const ghostNotice = computed(() => siteContentNotice(ghostContentState.value, "The ghost template's text", false));
const ghostCause = computed(() =>
  ghostContent.value?.causesOfDeath.find(c => c.id === store.characterTemplate?.causeOfDeath) ?? null);
function enableInherent(): void {
  store.inherentBonuses = true;
  store.recompute();
}

// ── Floating racial bonuses (Tasha's-style house rule) ───────
const FLOATING_ABILITIES = ['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma'];
function toggleFloatingBonuses(on: boolean): void {
  store.floatingRacialBonuses = on ? { first: 'Strength', second: 'Constitution' } : null;
  store.recompute();
}
function setFloatingBonus(slot: 'first' | 'second', ability: string): void {
  if (!store.floatingRacialBonuses) return;
  const other = slot === 'first' ? store.floatingRacialBonuses.second : store.floatingRacialBonuses.first;
  if (ability === other) return; // two DIFFERENT abilities — options are disabled in the UI too
  store.floatingRacialBonuses = { ...store.floatingRacialBonuses, [slot]: ability };
  store.recompute();
}

// ── Bonus power slots (house rule — RPG.net) ───────
const BONUS_SLOT_USAGES = ['At-Will', 'Encounter', 'Daily', 'Utility'];
function setBonusSlots(usage: string, raw: string): void {
  const n = Math.max(0, Math.min(9, parseInt(raw, 10) || 0));
  store.bonusPowerSlots = { ...store.bonusPowerSlots, [usage]: n };
  store.recompute();
}

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

// ── Stat Bonus Form ─────────────────────────────────────────
const newBonusStat = ref('');
const newBonusValue = ref(0);
const newBonusSource = ref('');
// Bonus type controls stacking (same-type doesn't stack; untyped always does).
const newBonusType = ref<BonusType>('untyped');

const COMMON_STATS = [
  'Attack', 'Damage', 'AC', 'Fortitude', 'Reflex', 'Will',
  'HP', 'Speed', 'Initiative', 'Healing Surges',
  'Resist fire', 'Resist cold', 'Resist lightning', 'Resist thunder',
  'Resist acid', 'Resist poison', 'Resist necrotic', 'Resist radiant',
  'Resist psychic', 'Resist force',
  'Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy',
  'Dungeoneering', 'Endurance', 'Heal', 'History', 'Insight',
  'Intimidate', 'Nature', 'Perception', 'Religion', 'Stealth',
  'Streetwise', 'Thievery',
];

const BONUS_TYPES: BonusType[] = ['untyped', 'item', 'feat', 'power', 'enhancement', 'racial'];

/** Short canonical-target label so the user sees where a bonus actually lands
 *  (e.g. picking 'Fortitude' shows "→ Fort"). Empty when unrecognized. */
function bonusTargetLabel(friendly: string): string {
  const canon = canonicalizeCustomBonusStat(friendly);
  return canon ? effectStatLabel(canon) : '';
}

function addStatBonus() {
  if (!newBonusStat.value || newBonusValue.value === 0) return;
  store.customBonuses.push({
    stat: newBonusStat.value,
    value: newBonusValue.value,
    source: newBonusSource.value || 'Manual',
    type: newBonusType.value,
  });
  newBonusStat.value = '';
  newBonusValue.value = 0;
  newBonusSource.value = '';
  newBonusType.value = 'untyped';
  store.recompute();
}

function removeStatBonus(index: number) {
  store.customBonuses.splice(index, 1);
  store.recompute();
}

// ── Bonus Entry Search ──────────────────────────────────────
const entrySearch = ref('');
const entryResults = ref<Array<{ id: string; internalId: string; name: string; category: string; sourceBook: string }>>([]);
// One-line feedback under the search (item routed to equipment, errors).
const entryStatus = ref('');
const searchLoading = ref(false);
let searchTimeout: ReturnType<typeof setTimeout> | null = null;

function onEntrySearchInput() {
  if (searchTimeout) clearTimeout(searchTimeout);
  if (entrySearch.value.length < 2) { entryResults.value = []; return; }
  searchTimeout = setTimeout(searchEntries, 300);
}

async function searchEntries() {
  const q = entrySearch.value.trim();
  if (q.length < 2) return;
  searchLoading.value = true;
  try {
    const params = new URLSearchParams({ q, limit: '20' });
    const url = BASE ? `${BASE}/api/search?${params}` : `/api/search?${params}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      // /api/search wraps each hit as { entry: {...} } — reading fields off
      // the wrapper rendered every result as a blank "Entry" row (tracker
      // 5LANOMj7: "all it displays is 'Entry' over and over").
      entryResults.value = (data.results || data.items || []).map((r: any) => {
        const e = r.entry ?? r;
        return {
          id: e.id,
          internalId: e.internalId || e.internal_id || e.id,
          name: e.name,
          category: e.category,
          sourceBook: e.sourceBook || e.source_book || '',
        };
      });
    }
  } catch { /* silent */ }
  finally { searchLoading.value = false; }
}

// Equippable categories route into the real equipment pipeline instead —
// slot inference, property effects, enhancement math all live there, and a
// weapon sitting inertly in a bonus-entry list helps nobody.
const EQUIPPABLE_CATS = new Set(['weapon', 'armor', 'gear', 'item', 'magic-item']);

async function addBonusEntry(entry: { id: string; internalId: string; name: string; category: string }) {
  entrySearch.value = '';
  entryResults.value = [];
  if (EQUIPPABLE_CATS.has(entry.category)) {
    const res = await store.addEquipmentByEntryId(entry.id);
    // `warning` says WHY a replacement was forced; without it the panel
    // reported a clean add for a swap the player never agreed to.
    entryStatus.value = res.ok
      ? `${res.name} added to your equipment${res.replaced ? ` (replacing ${res.replaced})` : ''}.${res.warning ? ` ${res.warning}` : ''}`
      : res.error;
    return;
  }
  if (store.bonusEntries.some(e => e.id === entry.id)) return;
  store.bonusEntries.push({ id: entry.id, internalId: entry.internalId, name: entry.name, category: entry.category });
  entryStatus.value = '';
  void store.refreshBonusEntryBundles();
}

function removeBonusEntry(index: number) {
  store.bonusEntries.splice(index, 1);
  void store.refreshBonusEntryBundles();
}

// ── Proficiency overrides ─────────────────────────────────────
const newProfKind = ref<'weapon' | 'armor' | 'category'>('weapon');
const newProfName = ref('');
function addProficiency(): void {
  const name = newProfName.value.trim();
  if (!name) return;
  // Store in the exact shapes granted proficiencies use so every consumer
  // (equipment filter, feat prereqs, power math) matches without special
  // cases.
  const entry = newProfKind.value === 'weapon' ? `Weapon Proficiency (${name})`
    : newProfKind.value === 'armor' ? `Armor Proficiency (${name})`
    : name;
  if (!store.customProficiencies.includes(entry)) {
    store.customProficiencies.push(entry);
    store.recompute();
  }
  newProfName.value = '';
}
function removeProficiency(i: number): void {
  store.customProficiencies.splice(i, 1);
  store.recompute();
}

// ── Ability Overrides ───────────────────────────────────────
const ABILITIES = ['Str', 'Con', 'Dex', 'Int', 'Wis', 'Cha'] as const;

function getAbilityOverride(ability: string): string {
  const val = store.abilityOverrides[ability];
  return val != null ? String(val) : '';
}

function setAbilityOverride(ability: string, raw: string) {
  const val = raw.trim();
  if (val === '') {
    delete store.abilityOverrides[ability];
  } else {
    const num = parseInt(val, 10);
    if (!isNaN(num) && num >= 1 && num <= 40) {
      store.abilityOverrides[ability] = num;
    }
  }
  store.recompute();
}

// ── Gold ────────────────────────────────────────────────────
const goldInput = computed({
  get: () => store.goldOverride != null ? String(store.goldOverride) : '',
  set: (val: string) => {
    if (val.trim() === '') {
      store.goldOverride = null;
    } else {
      const num = parseInt(val, 10);
      if (!isNaN(num) && num >= 0) store.goldOverride = num;
    }
  },
});

// ── Notes ───────────────────────────────────────────────────
const notes = computed({
  get: () => store.characterNotes,
  set: (val: string) => { store.characterNotes = val; },
});

// ── Category labels ─────────────────────────────────────────
// cat may be undefined at runtime: legacy saved characters can carry bonus
// entries without a category (this crashed the render with
// "Cannot read properties of undefined (reading 'includes')").
function categoryLabel(cat: string | undefined): string {
  if (!cat) return 'Entry';
  if (cat === 'power') return 'Power';
  if (cat === 'feat') return 'Feat';
  if (cat.includes('magic-item') || cat.includes('equipment') || cat.includes('gear')) return 'Item';
  if (cat.includes('class-feature')) return 'Feature';
  if (cat.includes('racial-trait')) return 'Trait';
  return cat;
}

function categoryColor(cat: string | undefined): string {
  if (!cat) return 'var(--text-muted)';
  if (cat === 'power') return 'var(--power-at-will)';
  if (cat === 'feat') return 'var(--accent-gold)';
  if (cat.includes('magic-item') || cat.includes('equipment')) return 'var(--accent-purple)';
  return 'var(--text-muted)';
}

// ── Special Conditions ──────────────────────────────────────
const specialConditions = [
  { id: 'spellscarred', name: 'Spellscarred' },
  { id: 'harper', name: 'Member of the Harpers' },
  { id: 'house-vadalis', name: 'Member of House Vadalis' },
  { id: 'circle-smoke-whispers', name: 'Member of Circle of Smoke and Whispers' },
];

function hasCondition(id: string): boolean {
  return store.bonusEntries.some(e => e.id === `condition:${id}`);
}

function toggleCondition(id: string) {
  if (hasCondition(id)) {
    store.bonusEntries = store.bonusEntries.filter(e => e.id !== `condition:${id}`);
  } else {
    const cond = specialConditions.find(c => c.id === id);
    if (cond) {
      store.bonusEntries.push({
        id: `condition:${id}`,
        internalId: `condition:${id}`,
        name: cond.name,
        category: 'condition',
      });
    }
  }
}

const hasOverrides = computed(() =>
  store.customBonuses.length > 0 ||
  store.bonusEntries.length > 0 ||
  Object.keys(store.abilityOverrides).length > 0 ||
  store.goldOverride != null ||
  store.characterNotes.length > 0
);
</script>

<template>
  <div class="customize-backdrop" @click.self="emit('close')">
    <aside class="customize-panel">
      <header class="cp-header">
        <div>
          <h2 class="cp-title">Customize Character</h2>
          <p class="cp-subtitle">Overrides &amp; house rules — bonuses, extra power slots, campaign options</p>
        </div>
        <button class="cp-close" @click="emit('close')">&times;</button>
      </header>

      <div class="cp-body">
        <!-- Stat Bonuses -->
        <section class="cp-section">
          <h3 class="cp-section-title">Stat Modifiers</h3>
          <p class="cp-hint">Add manual bonuses from DM rewards, boons, house rules, or missing effects.</p>

          <div v-if="store.customBonuses.length > 0" class="cp-bonus-list">
            <div v-for="(b, i) in store.customBonuses" :key="i" class="cp-bonus-item">
              <span class="cp-bonus-stat">{{ b.stat }}</span>
              <span class="cp-bonus-value" :class="{ positive: b.value > 0, negative: b.value < 0 }">
                {{ b.value > 0 ? '+' : '' }}{{ b.value }}
              </span>
              <span v-if="b.type && b.type !== 'untyped'" class="cp-bonus-type">{{ b.type }}</span>
              <span class="cp-bonus-source">{{ b.source }}</span>
              <button class="cp-remove" @click="removeStatBonus(i)">&times;</button>
            </div>
          </div>

          <div class="cp-bonus-form">
            <select v-model="newBonusStat" class="cp-input cp-select">
              <option value="">Select stat...</option>
              <option v-for="s in COMMON_STATS" :key="s" :value="s">{{ s }}</option>
            </select>
            <input v-model.number="newBonusValue" type="number" class="cp-input cp-num" placeholder="+/-" />
            <select v-model="newBonusType" class="cp-input cp-select cp-type" title="Bonus type (controls stacking — same-type bonuses don't stack; untyped always does)">
              <option v-for="t in BONUS_TYPES" :key="t" :value="t">{{ t }}</option>
            </select>
            <input v-model="newBonusSource" class="cp-input cp-source" placeholder="Source (optional)" />
            <button class="cp-add-btn" @click="addStatBonus" :disabled="!newBonusStat || newBonusValue === 0">Add</button>
          </div>
          <p v-if="newBonusStat && newBonusValue !== 0" class="cp-bonus-preview">
            <template v-if="bonusTargetLabel(newBonusStat)">
              Applies <strong>{{ newBonusValue > 0 ? '+' : '' }}{{ newBonusValue }}</strong>
              <span v-if="newBonusType !== 'untyped'"> {{ newBonusType }}</span>
              to <strong>{{ bonusTargetLabel(newBonusStat) }}</strong>.
            </template>
            <template v-else>
              “{{ newBonusStat }}” isn’t a recognized stat — this bonus won’t affect the sheet.
            </template>
          </p>
        </section>

        <!-- Proficiency overrides (free-edit escape hatch: text-only
             backgrounds and DM grants the engine can't execute) -->
        <section class="cp-section">
          <h3 class="cp-section-title">Extra Proficiencies</h3>
          <p class="cp-hint">Grant a weapon or armor proficiency the engine missed (text-only background benefits, DM rewards). It counts everywhere — equipment filters, feat prerequisites, and attack math.</p>

          <div v-if="store.customProficiencies.length > 0" class="cp-bonus-list">
            <div v-for="(prof, i) in store.customProficiencies" :key="prof" class="cp-bonus-item">
              <span class="cp-entry-name">{{ prof }}</span>
              <button class="cp-remove" @click="removeProficiency(i)">&times;</button>
            </div>
          </div>

          <div class="cp-bonus-form">
            <select v-model="newProfKind" class="cp-input cp-select">
              <option value="weapon">Weapon</option>
              <option value="armor">Armor</option>
              <option value="category">Category</option>
            </select>
            <input
              v-model="newProfName"
              class="cp-input cp-source"
              :placeholder="newProfKind === 'category' ? 'e.g. Military Melee' : newProfKind === 'armor' ? 'e.g. Chainmail' : 'e.g. Bastard sword'"
              @keydown.enter="addProficiency"
            />
            <button class="cp-add-btn" @click="addProficiency" :disabled="!newProfName.trim()">Add</button>
          </div>
        </section>

        <!-- Bonus Entries -->
        <section class="cp-section">
          <h3 class="cp-section-title">Bonus Entries</h3>
          <p class="cp-hint">Search and add any power, feat, item, or feature. Bypasses slot limits and prerequisites.</p>

          <div v-if="store.bonusEntries.length > 0" class="cp-entry-list">
            <div v-for="(e, i) in store.bonusEntries" :key="e.id" class="cp-entry-item">
              <span class="cp-entry-cat" :style="{ color: categoryColor(e.category) }">{{ categoryLabel(e.category) }}</span>
              <span class="cp-entry-name">{{ e.name }}</span>
              <button class="cp-remove" @click="removeBonusEntry(i)">&times;</button>
            </div>
          </div>

          <div class="cp-search-wrap">
            <input
              v-model="entrySearch"
              @input="onEntrySearchInput"
              class="cp-input cp-search"
              placeholder="Search compendium..."
            />
            <div v-if="searchLoading" class="cp-search-loading">Searching...</div>
            <div v-else-if="entryResults.length > 0" class="cp-search-results">
              <button
                v-for="r in entryResults" :key="r.id"
                class="cp-search-result"
                @click="addBonusEntry(r)"
                :disabled="store.bonusEntries.some(e => e.id === r.id)"
              >
                <span class="cp-result-name">{{ r.name }}</span>
                <span class="cp-result-cat">{{ categoryLabel(r.category) }}</span>
                <span class="cp-result-src">{{ r.sourceBook }}</span>
              </button>
            </div>
          </div>
          <p v-if="entryStatus" class="cp-hint cp-entry-status">{{ entryStatus }}</p>
        </section>

        <!-- Ability Overrides -->
        <section class="cp-section">
          <h3 class="cp-section-title">Ability Score Overrides</h3>
          <p class="cp-hint">Override calculated scores. Leave blank to use the builder's calculated value.</p>
          <div class="cp-ability-grid">
            <div v-for="ab in ABILITIES" :key="ab" class="cp-ability-row">
              <span class="cp-ability-label">{{ ab }}</span>
              <span class="cp-ability-calc">{{ store.totalAbilities[ab] }}</span>
              <input
                class="cp-input cp-ability-input"
                type="number"
                :placeholder="String(store.totalAbilities[ab])"
                :value="getAbilityOverride(ab)"
                @input="setAbilityOverride(ab, ($event.target as HTMLInputElement).value)"
                min="1" max="40"
              />
            </div>
          </div>
        </section>

        <!-- Gold -->
        <section class="cp-section">
          <h3 class="cp-section-title">Gold</h3>
          <div class="cp-gold-row">
            <input v-model="goldInput" type="number" class="cp-input cp-gold" placeholder="Auto" min="0" />
            <span class="cp-gold-label">gp</span>
          </div>
        </section>

        <!-- Campaign Options -->
        <section class="cp-section">
          <h3 class="cp-section-title">Campaign Options</h3>
          <label class="cp-toggle">
            <input type="checkbox" v-model="store.inherentBonuses" @change="store.recompute()" />
            <span class="cp-toggle-label">Inherent Bonuses</span>
            <span class="cp-toggle-hint">Enhancement bonuses to attack, damage, and defenses without magic items</span>
          </label>
          <label class="cp-toggle">
            <input type="checkbox" v-model="store.skillTrainingOverride" @change="store.recompute()" />
            <span class="cp-toggle-label">Skill Training Override</span>
            <span class="cp-toggle-hint">Train any skill on the Skills step, ignoring class list and skill count — the character may not be strictly legal</span>
          </label>
          <label class="cp-toggle">
            <input type="checkbox" v-model="store.featPrereqOverride" @change="store.recompute()" />
            <span class="cp-toggle-label">Feat Prerequisite Override</span>
            <span class="cp-toggle-hint">Take any feat on the Feats step, ignoring prerequisites — the character may not be strictly legal</span>
          </label>
          <label class="cp-toggle">
            <input type="checkbox" v-model="store.hybridPairingOverride" />
            <span class="cp-toggle-label">Hybrid Pairing Override</span>
            <span class="cp-toggle-hint">Allow same-class power picks on hybrids, ignoring the PHB3 one-from-each-class rule — the character may not be strictly legal</span>
          </label>
          <label class="cp-toggle">
            <input type="checkbox" :checked="!!store.floatingRacialBonuses" @change="toggleFloatingBonuses(($event.target as HTMLInputElement).checked)" />
            <span class="cp-toggle-label">Floating Racial Bonuses</span>
            <span class="cp-toggle-hint">House rule (5e Tasha's style): replace your race's ability bonuses — including its own +2 choices — with two +2s you assign to any two different abilities</span>
          </label>
          <div class="cp-bonus-slots">
            <span class="cp-toggle-label">Bonus Feat Slots</span>
            <span class="cp-toggle-hint">House rule: extra feat picks beyond the normal schedule (a common one hands out Versatile Expertise or Improved Defenses free). Extra slots appear on the Feats step.</span>
            <div class="cp-bonus-slot-grid">
              <label class="cp-bonus-slot-cell">
                <span>Feats</span>
                <input
                  type="number" min="0" max="9" class="cp-input cp-bonus-slot-input"
                  :value="store.bonusFeatSlots ?? 0"
                  @change="store.bonusFeatSlots = Math.max(0, Math.min(9, parseInt(($event.target as HTMLInputElement).value, 10) || 0)); "
                />
              </label>
            </div>
          </div>
          <div class="cp-bonus-slots">
            <span class="cp-toggle-label">Bonus Power Slots</span>
            <span class="cp-toggle-hint">House rule: extra power picks beyond your class's normal allotment (a common one gives everyone a bonus encounter power at level 1). Extra slots appear on the Powers step marked "House Rule".</span>
            <div class="cp-bonus-slot-grid">
              <label v-for="u in BONUS_SLOT_USAGES" :key="u" class="cp-bonus-slot-cell">
                <span>{{ u }}</span>
                <input
                  type="number" min="0" max="9" class="cp-input cp-bonus-slot-input"
                  :value="store.bonusPowerSlots[u] ?? 0"
                  @change="setBonusSlots(u, ($event.target as HTMLInputElement).value)"
                />
              </label>
            </div>
          </div>
          <template v-if="store.floatingRacialBonuses">
            <div class="cp-floating-row">
              <select
                class="cp-input"
                :value="store.floatingRacialBonuses.first"
                @change="setFloatingBonus('first', ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="a in FLOATING_ABILITIES" :key="a" :value="a" :disabled="a === store.floatingRacialBonuses.second">+2 {{ a }}</option>
              </select>
              <select
                class="cp-input"
                :value="store.floatingRacialBonuses.second"
                @change="setFloatingBonus('second', ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="a in FLOATING_ABILITIES" :key="a" :value="a" :disabled="a === store.floatingRacialBonuses.first">+2 {{ a }}</option>
              </select>
            </div>
          </template>
        </section>

        <!-- Character Templates (optional rules layers) -->
        <section class="cp-section">
          <h3 class="cp-section-title">Character Templates</h3>
          <p class="cp-hint">Optional rules layers from Dragon magazine. Off by default — leave off for standard rules.</p>
          <label class="cp-toggle">
            <input type="checkbox" :checked="store.isGhost" @change="toggleGhost(($event.target as HTMLInputElement).checked)" />
            <span class="cp-toggle-label">Ghost</span>
            <span v-if="ghostContent" class="cp-toggle-hint">{{ ghostContent.meta.summary }}</span>
          </label>
          <p v-if="ghostNotice && (store.isGhost || ghostContentState !== 'loading')" class="cp-hint" data-testid="ghost-notice">{{ ghostNotice }}</p>
          <template v-if="store.isGhost">
            <p v-if="ghostContent" class="cp-hint cp-ghost-src">{{ ghostContent.meta.source }}. {{ ghostContent.meta.note }}</p>
            <p class="cp-hint"><b>Applies:</b> max HP becomes your bloodied value · healing surges become 2 · darkvision · +4 racial Stealth · full ghost traits and powers appear on the character sheet.</p>
            <label v-if="ghostContent" class="cp-toggle-label cp-ghost-cause-label">Cause of Death (choose one)</label>
            <select
              v-if="ghostContent"
              class="cp-input"
              :value="store.characterTemplate?.causeOfDeath ?? ''"
              @change="setGhostCause(($event.target as HTMLSelectElement).value)"
            >
              <option value="">— choose —</option>
              <option v-for="c in ghostContent.causesOfDeath" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <p v-if="ghostCause" class="cp-hint"><b>{{ ghostCause.name }}:</b> {{ ghostCause.requirement }} {{ ghostCause.benefit }}</p>
            <p v-if="!store.inherentBonuses" class="cp-hint cp-ghost-warn">
              The article uses the inherent bonus system — ghosts can't benefit from physical equipment.
              <button class="cp-ghost-inherent-btn" @click="enableInherent">Enable inherent bonuses</button>
            </p>
          </template>
        </section>

        <!-- Special Conditions -->
        <section class="cp-section">
          <h3 class="cp-section-title">Special Conditions</h3>
          <p class="cp-hint">Campaign-specific prerequisites that affect feat eligibility.</p>
          <div class="cp-conditions">
            <label v-for="cond in specialConditions" :key="cond.id" class="cp-toggle">
              <input type="checkbox" :checked="hasCondition(cond.id)" @change="toggleCondition(cond.id)" />
              <span class="cp-toggle-label">{{ cond.name }}</span>
            </label>
          </div>
        </section>

        <!-- Notes -->
        <section class="cp-section">
          <h3 class="cp-section-title">Notes</h3>
          <textarea v-model="notes" class="cp-textarea" placeholder="DM rulings, house rules, session notes..." rows="4"></textarea>
        </section>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.customize-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(0,0,0,0.5);
  display: flex;
  justify-content: flex-end;
}

.customize-panel {
  width: 420px;
  max-width: 90vw;
  height: 100%;
  background: var(--bg-secondary);
  border-left: 1px solid var(--border-primary);
  display: flex;
  flex-direction: column;
  box-shadow: -4px 0 20px rgba(0,0,0,0.3);
}

.cp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
  flex-shrink: 0;
}

.cp-title {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}
.cp-subtitle {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin: 2px 0 0;
}

.cp-close {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-2xl);
  cursor: pointer;
  padding: 0 var(--space-1);
  line-height: 1;
}
.cp-close:hover { color: var(--text-primary); }

.cp-body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-3) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

/* ── Section ─────────────────────────────────────────────── */
.cp-section {}

.cp-section-title {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--accent-gold);
  margin: 0 0 var(--space-1);
}

.cp-hint {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin: 0 0 var(--space-2);
  line-height: 1.4;
}

.cp-entry-status {
  margin-top: var(--space-2);
  color: var(--text-secondary);
}

/* ── Inputs ──────────────────────────────────────────────── */
.cp-input {
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-xs);
  padding: var(--space-1) var(--space-2);
  font-family: inherit;
  min-height: 32px;
}
@media (pointer: coarse) { .cp-input { min-height: 38px; } }
.cp-floating-row { display: flex; gap: var(--space-2); margin: var(--space-1) 0 var(--space-2); }
.cp-floating-row .cp-input { flex: 1; }
.cp-input:focus { border-color: var(--accent-gold); }
.cp-input::placeholder { color: var(--text-muted); }

.cp-select { min-width: 130px; }
.cp-type { min-width: 90px; }
.cp-num { width: 60px; text-align: center; }
/* flex-basis 160px: when the row can't give it real room it wraps to its
 * own full-width line instead of pinning at a truncated 80px sliver. */
.cp-source { flex: 1 1 160px; min-width: 0; }

.cp-bonus-preview {
  margin: var(--space-1) 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
}
.cp-bonus-preview strong { color: var(--text-secondary); }

.cp-bonus-type {
  font-size: var(--text-3xs);
  font-weight: 600;
  text-transform: capitalize;
  padding: 0 6px;
  border-radius: var(--border-radius-md);
  background: rgba(196,163,90,0.15);
  border: 1px solid rgba(196,163,90,0.35);
  color: var(--accent-gold);
}

/* ── Stat Bonus Form ─────────────────────────────────────── */
.cp-bonus-form {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  flex-wrap: wrap;
}

.cp-add-btn {
  padding: var(--space-1) var(--space-3);
  background: rgba(196,163,90,0.15);
  border: 1px solid rgba(196,163,90,0.4);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
}
.cp-add-btn:hover { background: rgba(196,163,90,0.25); }
.cp-add-btn:disabled { opacity: 0.4; cursor: default; }

.cp-bonus-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: var(--space-2);
}

.cp-bonus-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  background: var(--bg-surface);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
}

.cp-bonus-stat { font-weight: 600; color: var(--text-primary); min-width: 80px; }
.cp-bonus-value { font-weight: 700; min-width: 30px; }
.cp-bonus-value.positive { color: var(--power-at-will); }
.cp-bonus-value.negative { color: var(--power-encounter); }
.cp-bonus-source { color: var(--text-muted); flex: 1; }

.cp-remove {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: var(--text-lg);
  padding: 0 2px;
  line-height: 1;
}
.cp-remove:hover { color: var(--power-encounter); }

/* ── Bonus Entries ───────────────────────────────────────── */
.cp-entry-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: var(--space-2);
}

.cp-entry-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  background: var(--bg-surface);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
}

.cp-entry-cat {
  font-weight: 600;
  font-size: var(--text-3xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  flex-shrink: 0;
}

.cp-entry-name { font-weight: 500; color: var(--text-primary); flex: 1; }

/* ── Search ──────────────────────────────────────────────── */
.cp-search-wrap { position: relative; }
.cp-search { width: 100%; }
.cp-search-loading { font-size: var(--text-xs); color: var(--text-muted); padding: var(--space-1) 0; }

.cp-search-results {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  max-height: 240px;
  overflow-y: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  z-index: 10;
  box-shadow: 0 4px 12px rgba(0,0,0,0.3);
}

.cp-search-result {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: none;
  background: none;
  color: var(--text-primary);
  font-size: var(--text-xs);
  cursor: pointer;
  text-align: left;
  border-bottom: 1px solid var(--border-subtle);
}
.cp-search-result:hover { background: var(--bg-hover); }
.cp-search-result:disabled { opacity: 0.4; cursor: default; }

.cp-result-name { font-weight: 600; flex: 1; }
.cp-result-cat { color: var(--text-muted); font-size: var(--text-3xs); text-transform: uppercase; }
.cp-result-src { color: var(--text-muted); font-size: var(--text-3xs); max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ── Ability Overrides ───────────────────────────────────── */
.cp-ability-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
}

.cp-ability-row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.cp-ability-label {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--text-secondary);
  width: 28px;
}

.cp-ability-calc {
  font-size: var(--text-xs);
  color: var(--text-muted);
  width: 20px;
  text-align: right;
}

.cp-ability-input {
  width: 50px;
  text-align: center;
}

/* ── Gold ────────────────────────────────────────────────── */
.cp-gold-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.cp-gold { width: 120px; }
.cp-gold-label { font-size: var(--text-sm); color: var(--text-muted); }

/* ── Campaign Options ────────────────────────────────────── */
.cp-toggle {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
}
.cp-toggle input { cursor: pointer; }
.cp-ghost-src { font-style: italic; }
.cp-ghost-cause-label { display: block; margin-top: var(--space-2); font-weight: 600; }
.cp-ghost-warn { color: var(--accent-gold); }
.cp-ghost-inherent-btn {
  background: none; border: 1px solid var(--accent-gold); border-radius: var(--border-radius-sm);
  color: var(--accent-gold); font-size: var(--text-xs); padding: 2px 8px;
  cursor: pointer; margin-left: 4px;
  min-height: 32px;
}
.cp-ghost-inherent-btn:hover { background: rgba(196,163,90,0.12); }
/* flex + min-width 0: long names ("Member of Circle of Smoke and Whispers")
 * used to wrap onto their own line below the checkbox — the row's wrap is
 * only for the full-width hint. This keeps the text beside the box and
 * wraps it internally instead. */
.cp-toggle-label { flex: 1; min-width: 0; font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.cp-toggle-hint { font-size: var(--text-xs); color: var(--text-muted); width: 100%; }
.cp-bonus-slots { display: flex; flex-direction: column; gap: var(--space-1); }
.cp-bonus-slot-grid {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-2); margin-top: var(--space-1);
}
.cp-bonus-slot-cell {
  display: flex; flex-direction: column; gap: 2px;
  font-size: var(--text-xs); color: var(--text-secondary);
}
.cp-bonus-slot-input { width: 100%; min-height: 34px; text-align: center; }
@media (max-width: 480px) {
  .cp-bonus-slot-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

/* ── Notes ───────────────────────────────────────────────── */
.cp-textarea {
  width: 100%;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-xs);
  font-family: inherit;
  padding: var(--space-2);
  resize: vertical;
  min-height: 60px;
}
.cp-textarea:focus { border-color: var(--accent-gold); }
.cp-textarea::placeholder { color: var(--text-muted); }

@media (max-width: 767px) {
  .customize-panel { width: 100vw; }
  .cp-ability-grid { grid-template-columns: repeat(2, 1fr); }
}
</style>
