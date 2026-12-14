<script setup lang="ts">
/**
 * Visual rule-node editor (Wave 3 ③, v1 scope: stat bonuses + grants).
 *
 * Authored rules are real interpreter nodes — homebrewEntryToBundle prefers
 * them over text synthesis, so bonuses/grants written here evaluate in the
 * builder exactly like official data. Rows validate live; the parent blocks
 * save while any row is invalid (`invalidCount` is exposed).
 */
import { ref, computed, watch } from 'vue';
import type { RuleNode } from '@heroic4e/shared';
import {
  STAT_SUGGESTIONS, BONUS_TYPE_OPTIONS, REQUIRES_PRESETS, VALUE_PRESETS,
  validateAuthoredRule, summarizeAuthoredRule, grantTypeForCategory,
} from '../../utils/ruleNodeAuthoring.js';
import { POWER_TEXT_FIELD, isPowerTextAddition } from '@heroic4e/shared/rules/powerTextAdditions.js';
import { useBuilderHomebrew, ensureHomebrewPacksLoaded } from '../../composables/useBuilderHomebrew.js';

const props = defineProps<{ modelValue: RuleNode[] }>();
const emit = defineEmits<{ (e: 'update:modelValue', rules: RuleNode[]): void }>();

const { searchHomebrewByName } = useBuilderHomebrew();
void ensureHomebrewPacksLoaded();

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

// Local editable rows (attrs copied so we never mutate the prop).
interface Row { tag: 'statadd' | 'grant' | 'modify'; attrs: Record<string, string>; grantLabel?: string }
const rows = ref<Row[]>([]);

/** The editor owns statadd, grant, and the ONE modify shape it authors (an
 *  extra line on a power's card). Every other rule an import left on the entry
 *  is passed through untouched — filtering it here would silently delete it on
 *  the next save. */
const passthrough = ref<RuleNode[]>([]);
const isEditable = (r: RuleNode): boolean =>
  r.tag === 'statadd' || r.tag === 'grant' || isPowerTextAddition(r);

watch(() => props.modelValue, (rules) => {
  // Re-seed only when the incoming array differs from what we last emitted —
  // avoids clobbering in-progress edits on our own round-trip.
  if (JSON.stringify(serialize(rows.value)) === JSON.stringify(rules)) return;
  passthrough.value = (rules ?? []).filter(r => !isEditable(r));
  rows.value = (rules ?? [])
    .filter(isEditable)
    .map(r => ({ tag: r.tag as Row['tag'], attrs: { ...(r.attrs ?? {}) } }));
}, { immediate: true, deep: true });

function serialize(rs: Row[]): RuleNode[] {
  return [
    ...rs.map(r => {
      const attrs: Record<string, string> = {};
      for (const [k, v] of Object.entries(r.attrs)) {
        if (v != null && String(v).trim() !== '') attrs[k] = String(v).trim();
      }
      return { tag: r.tag, attrs } as RuleNode;
    }),
    ...passthrough.value,
  ];
}

function emitUp() { emit('update:modelValue', serialize(rows.value)); }

function addRow(tag: Row['tag']) {
  rows.value.push(
    tag === 'statadd' ? { tag, attrs: { name: '', value: '+1', type: '' } }
      : tag === 'grant' ? { tag, attrs: { name: '', type: 'Power' } }
        : { tag, attrs: { type: 'Power', Field: POWER_TEXT_FIELD, name: '', value: '' } },
  );
  emitUp();
}
function removeRow(i: number) { rows.value.splice(i, 1); emitUp(); }

// Only the EDITED rows are validated — the passthrough rules serialize()
// appends are import-authored and none of the editor's business.
const errors = computed(() =>
  serialize(rows.value).slice(0, rows.value.length).map(validateAuthoredRule));
const invalidCount = computed(() => errors.value.filter(Boolean).length);
defineExpose({ invalidCount });

function summary(i: number): string {
  return summarizeAuthoredRule(serialize(rows.value)[i], rows.value[i].grantLabel);
}

// ── Grant target search (compendium + own homebrew via /api/search) ─────────
const searchOpenFor = ref<number | null>(null);
const grantQuery = ref('');
const grantResults = ref<Array<{ id: string; internalId: string; name: string; category: string }>>([]);
let grantTimer: ReturnType<typeof setTimeout>;

function openGrantSearch(i: number) {
  searchOpenFor.value = searchOpenFor.value === i ? null : i;
  grantQuery.value = '';
  grantResults.value = [];
}
function onGrantQuery() {
  clearTimeout(grantTimer);
  grantTimer = setTimeout(runGrantSearch, 300);
}
/** An "Add text to power" row can only target a POWER; a grant row takes
 *  anything. Same search, narrowed. */
const searchPowersOnly = computed(() =>
  searchOpenFor.value != null && rows.value[searchOpenFor.value]?.tag === 'modify');

async function runGrantSearch() {
  const q = grantQuery.value.trim();
  if (q.length < 2) { grantResults.value = []; return; }
  const powersOnly = searchPowersOnly.value;
  // The placeholder promises "official or homebrew", but /api/search only
  // knows official entries — a homebrew racial power could never be granted
  // by name (tracker 7B5PnJxB). Homebrew matches come from the client cache.
  const hb = searchHomebrewByName(q, powersOnly ? 'power' : undefined).map(it => ({
    id: String(it.internalId ?? it.id ?? ''),
    internalId: String(it.internalId ?? ''),
    name: String(it.name ?? ''),
    category: String(it.category ?? ''),
  })).filter(r => r.internalId);
  try {
    const params = new URLSearchParams({ q, mode: 'typeahead', limit: '15' });
    const res = await fetch(`${BASE}/api/search?${params}`);
    if (!res.ok) { grantResults.value = hb; return; }
    const data = await res.json();
    grantResults.value = [
      ...hb,
      ...(data.items || []).map((it: { entry?: Record<string, unknown> } & Record<string, unknown>) => {
        const e = (it.entry ?? it) as Record<string, unknown>;
        return {
          id: String(e.id ?? ''),
          internalId: String(e.internalId ?? e.internal_id ?? ''),
          name: String(e.name ?? ''),
          category: String(e.category ?? ''),
        };
      }).filter((r: { internalId: string; category: string }) =>
        r.internalId && (!powersOnly || /^(power|skillpower)$/i.test(r.category))),
    ];
  } catch { grantResults.value = hb; }
}
function pickGrant(i: number, r: { internalId: string; name: string; category: string }) {
  rows.value[i].attrs.name = r.internalId;
  // An "Add text to power" row's type/Field are fixed — only the grant row
  // takes its type from the picked entry's category.
  if (rows.value[i].tag === 'grant') rows.value[i].attrs.type = grantTypeForCategory(r.category);
  rows.value[i].grantLabel = r.name;
  searchOpenFor.value = null;
  emitUp();
}
</script>

<template>
  <div class="rne">
    <div v-for="(row, i) in rows" :key="i" class="rne-row" :class="{ invalid: !!errors[i] }">
      <div class="rne-row-head">
        <span class="rne-kind">{{ row.tag === 'statadd' ? 'Stat bonus' : row.tag === 'grant' ? 'Grant' : 'Power text' }}</span>
        <span class="rne-summary">{{ summary(i) }}</span>
        <button type="button" class="rne-x" aria-label="Remove rule" @click="removeRow(i)">×</button>
      </div>

      <!-- Stat bonus fields -->
      <div v-if="row.tag === 'statadd'" class="rne-fields">
        <input
          v-model="row.attrs.name" class="rne-input rne-stat" list="rne-stat-suggestions"
          placeholder="Stat (e.g. Fortitude Defense)" @change="emitUp" @blur="emitUp"
        />
        <input
          v-model="row.attrs.value" class="rne-input rne-val" list="rne-value-suggestions"
          placeholder="+2" @change="emitUp" @blur="emitUp"
        />
        <select v-model="row.attrs.type" class="rne-input rne-type" @change="emitUp">
          <option v-for="t in BONUS_TYPE_OPTIONS" :key="t.value" :value="t.value">{{ t.label }}</option>
        </select>
        <select v-model="row.attrs.requires" class="rne-input rne-req" @change="emitUp">
          <option v-for="r in REQUIRES_PRESETS" :key="r.value" :value="r.value">{{ r.label }}</option>
        </select>
      </div>

      <!-- Add text to power: pick the power, then type the line -->
      <div v-else-if="row.tag === 'modify'" class="rne-fields">
        <button type="button" class="rne-grant-pick" @click="openGrantSearch(i)">
          {{ row.grantLabel || row.attrs.name || 'Pick the power…' }}
        </button>
        <input
          v-model="row.attrs.value" class="rne-input rne-text"
          placeholder="The line to add under this entry's name"
          @change="emitUp" @blur="emitUp"
        />
        <div v-if="searchOpenFor === i" class="rne-search">
          <input
            v-model="grantQuery" class="rne-input" placeholder="Search a power, official or homebrew…"
            @input="onGrantQuery"
          />
          <div v-if="grantResults.length" class="rne-results">
            <button
              v-for="r in grantResults" :key="r.internalId"
              type="button" class="rne-result" @click="pickGrant(i, r)"
            >{{ r.name }} <span class="rne-result-cat">{{ r.category }}</span></button>
          </div>
        </div>
      </div>

      <!-- Grant fields -->
      <div v-else class="rne-fields">
        <button type="button" class="rne-grant-pick" @click="openGrantSearch(i)">
          {{ row.grantLabel || row.attrs.name || 'Pick a power / feat / feature…' }}
        </button>
        <select v-model="row.attrs.type" class="rne-input rne-type" @change="emitUp">
          <option>Power</option><option>Feat</option><option>Class Feature</option>
          <option>Racial Trait</option><option>Ritual</option>
        </select>
        <div v-if="searchOpenFor === i" class="rne-search">
          <input
            v-model="grantQuery" class="rne-input" placeholder="Search anything official or homebrew…"
            @input="onGrantQuery"
          />
          <div v-if="grantResults.length" class="rne-results">
            <button
              v-for="r in grantResults" :key="r.internalId"
              type="button" class="rne-result" @click="pickGrant(i, r)"
            >{{ r.name }} <span class="rne-result-cat">{{ r.category }}</span></button>
          </div>
        </div>
      </div>

      <div v-if="errors[i]" class="rne-error">{{ errors[i] }}</div>
    </div>

    <datalist id="rne-stat-suggestions">
      <option v-for="s in STAT_SUGGESTIONS" :key="s" :value="s" />
    </datalist>
    <datalist id="rne-value-suggestions">
      <option v-for="v in VALUE_PRESETS" :key="v.value" :value="v.value">{{ v.label }}</option>
    </datalist>

    <div class="rne-add-row">
      <button type="button" class="rne-add" @click="addRow('statadd')">+ Stat bonus</button>
      <button type="button" class="rne-add" @click="addRow('grant')">+ Grant</button>
      <button type="button" class="rne-add" @click="addRow('modify')">+ Add text to power</button>
    </div>
    <p class="rne-hint">
      Rules written here apply in the builder exactly like official data —
      bonuses use real stacking (typed bonuses don't stack; untyped always
      does) and grants attach powers/feats/features automatically.
    </p>
    <p class="rne-hint">
      A value can be <code>+2</code>, <code>+HALF-LEVEL</code>, <code>+LEVEL</code>
      or <code>+ABILITYMOD(Con)</code>. There is no arithmetic in a single value,
      so <em>5 + one-half your level</em> is two rows on the same stat — one
      <code>+5</code> and one <code>+HALF-LEVEL</code>. For a damage resistance
      the stat is <code>resist:radiant</code>.
    </p>
    <p class="rne-hint">
      Resistances do not add up: a character has the highest one that any single
      entry gives. Give the row a type (<code>resist</code>) for <em>you gain
      resist 5 fire</em>, and leave the type empty for <em>if you already have
      fire resistance, it increases by 5</em> — an untyped row adds to the
      resistance the character has.
    </p>
    <p class="rne-hint">
      <strong>Add text to power</strong> puts one extra line on that power's
      card, labelled with this entry's name — the builder's cards, the sheet,
      the Power Card Studio and the delve all show it. It is a reminder, not a
      mechanic: the delve hands it to the rules compiler, which reads it if the
      grammar covers the sentence and otherwise reports it as not automated.
    </p>
  </div>
</template>

<style scoped>
.rne { display: flex; flex-direction: column; gap: var(--space-2); }
.rne-row {
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px 10px; border-radius: var(--border-radius-md);
  background: var(--bg-surface); border: 1px solid var(--border-subtle);
}
.rne-row.invalid { border-color: rgba(217,91,91,0.5); }
.rne-row-head { display: flex; align-items: center; gap: 8px; }
.rne-kind {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  padding: 1px 7px; border-radius: var(--border-radius-md);
  background: rgba(196,163,90,0.12); border: 1px solid rgba(196,163,90,0.4); color: var(--accent-gold);
  flex-shrink: 0;
}
.rne-summary { flex: 1; font-size: var(--text-xs); color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rne-x { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-lg); padding: 0 4px; }
.rne-x:hover { color: var(--accent-red, #d95b5b); }
.rne-fields { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.rne-input {
  min-height: 34px; padding: 4px 8px; background: var(--bg-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); font-size: var(--text-sm);
}
.rne-input:focus { border-color: var(--accent-gold); outline: none; }
.rne-stat { flex: 2; min-width: 180px; }
.rne-text { flex: 3; min-width: 200px; }
.rne-val { width: 64px; text-align: center; }
.rne-type, .rne-req { min-width: 120px; }
.rne-grant-pick {
  flex: 2; min-width: 200px; min-height: 34px; padding: 4px 10px; text-align: left;
  background: var(--bg-primary); border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-secondary); font-size: var(--text-sm); cursor: pointer;
}
.rne-grant-pick:hover { border-color: var(--accent-gold); color: var(--text-primary); }
.rne-search { flex-basis: 100%; display: flex; flex-direction: column; gap: 4px; }
.rne-results {
  display: flex; flex-direction: column; gap: 1px; max-height: 200px; overflow-y: auto;
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius);
}
.rne-result {
  text-align: left; padding: 6px 10px; background: var(--bg-primary);
  border: none; cursor: pointer; color: var(--text-primary); font-size: var(--text-sm);
}
.rne-result:hover { background: var(--bg-hover); color: var(--accent-gold); }
.rne-result-cat { font-size: var(--text-3xs); color: var(--text-muted); margin-left: 6px; }
.rne-error { font-size: var(--text-xs); color: var(--accent-red, #d95b5b); }
.rne-add-row { display: flex; gap: var(--space-2); }
.rne-add {
  padding: 5px 12px; border-radius: var(--border-radius); cursor: pointer;
  background: rgba(196,163,90,0.1); border: 1px solid rgba(196,163,90,0.35);
  color: var(--accent-gold); font-size: var(--text-xs); font-weight: 600;
}
.rne-add:hover { background: rgba(196,163,90,0.2); }
.rne-hint { font-size: var(--text-xs); color: var(--text-muted); margin: 0; font-style: italic; }
</style>
