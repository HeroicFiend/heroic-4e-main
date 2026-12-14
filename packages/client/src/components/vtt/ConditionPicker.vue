<script setup lang="ts">
/**
 * ConditionPicker — the one way a condition is added at the campaign table (0.8.363, lane C).
 *
 * (6xzbnASO): "The panel for adding conditions is hard to navigate … alphabetize them, divide them into
 * categories, or add a search feature. Also, there is no option for a custom effect." And (JzXmCCTn): "it automatically
 * appends it with 'save ends'. There is no option to give it a duration, assign it to a PC or enemy for timing, or
 * simply have it *there*."
 *
 * Step one: a search box over three groups, each alphabetical — the printed conditions; marks, curses and quarry; other
 * states — and "Custom effect…". Step two: how long it lasts (no set end, save ends, until the end / start of a named
 * creature's next turn, the encounter), whose turn (from the initiative order, the creature whose turn it is first), and
 * who laid it. The suggestion is shown and can be changed; nothing is written "save ends" unless the step says so.
 * The token panel and the initiative list both mount this — one list, one set of choices.
 */
import { computed, nextTick, ref } from 'vue';
import { CONDITIONS_4E } from '../../data/conditions4e.js';
import {
  DURATION_CHOICES, buildDuration, conditionName, defaultDurationKind, newCustomConditionId, pickerGroups,
  type DurationKind, type PickedCondition, type PickerCreature,
} from '../../utils/conditionTiming.js';

const props = defineProps<{
  /** The creatures a turn duration can be tied to — the initiative order when a fight runs, else the map's. */
  creatures: PickerCreature[];
  /** Whose turn it is now (a token id) — the first suggestion for "whose turn" and for who laid it. */
  currentTurnTokenId?: string | null;
  /** Condition ids already on the target(s) — marked in the list. */
  activeIds?: string[];
  /** Names the target(s), for the heading ("Add to Goblin Cutter"). */
  targetLabel?: string | null;
}>();

const emit = defineEmits<{
  (e: 'add', picked: PickedCondition): void;
  (e: 'cancel'): void;
}>();

const query = ref('');
const groups = computed(() => pickerGroups(query.value));
const active = computed(() => new Set(props.activeIds ?? []));

/** Step two's state; null while choosing. */
const chosen = ref<null | { id: string; custom: boolean }>(null);
const customName = ref('');
const customNote = ref('');
const kind = ref<DurationKind>('none');
const whoseId = ref<string>('');
const source = ref('');
const nameInput = ref<HTMLInputElement | null>(null);
/** The "laid by" suggestions' list id — its own per picker, as the token panel and the initiative list can both be open. */
const sourcesId = `cpk-sources-${Math.random().toString(36).slice(2, 8)}`;

const currentName = computed(() => props.creatures.find(c => c.tokenId === props.currentTurnTokenId)?.name ?? '');
const needsCreature = computed(() => DURATION_CHOICES.find(c => c.kind === kind.value)?.needsCreature ?? false);

function choose(id: string | null): void {
  const custom = id == null;
  chosen.value = { id: id ?? newCustomConditionId(), custom };
  customName.value = '';
  customNote.value = '';
  kind.value = custom ? 'none' : defaultDurationKind(id!);
  whoseId.value = props.currentTurnTokenId && props.creatures.some(c => c.tokenId === props.currentTurnTokenId)
    ? props.currentTurnTokenId : (props.creatures[0]?.tokenId ?? '');
  source.value = currentName.value;
  if (custom) void nextTick(() => nameInput.value?.focus());
}

/** The first match, on Enter in the search box. */
function chooseFirst(): void {
  const first = groups.value[0]?.ids[0];
  if (first) choose(first);
}

const canAdd = computed(() => !!chosen.value && (!chosen.value.custom || customName.value.trim().length > 0)
  && (!needsCreature.value || !!whoseId.value));

function add(): void {
  const c = chosen.value;
  if (!c || !canAdd.value) return;
  const who = props.creatures.find(x => x.tokenId === whoseId.value) ?? null;
  const duration = buildDuration(kind.value, needsCreature.value && who ? { tokenId: who.tokenId, name: who.name } : null);
  const picked: PickedCondition = { conditionId: c.id, duration, source: source.value.trim() };
  if (c.custom) {
    picked.label = customName.value.trim().slice(0, 40);
    const note = customNote.value.trim().slice(0, 140);
    if (note) picked.note = note;
  }
  emit('add', picked);
  chosen.value = null;
  query.value = '';
}

const chosenTitle = computed(() => (chosen.value?.custom ? 'Custom effect' : chosen.value ? conditionName(chosen.value.id) : ''));
</script>

<template>
  <div class="cpk" data-testid="condition-picker">
    <!-- Step one: what -->
    <template v-if="!chosen">
      <div class="cpk-search">
        <span class="cpk-search-icon" aria-hidden="true"><UiGlyph name="search" /></span>
        <input
          v-model="query" type="search" class="cpk-search-input" placeholder="Search conditions"
          aria-label="Search conditions" data-testid="condition-search" @keydown.enter.prevent="chooseFirst"
        />
      </div>
      <button type="button" class="cpk-custom" data-testid="condition-custom" @click="choose(null)">
        <UiGlyph name="pencil" /> Custom effect…
      </button>
      <div v-for="g in groups" :key="g.id" class="cpk-group">
        <div class="cpk-group-title">{{ g.title }}</div>
        <div class="cpk-grid">
          <button
            v-for="id in g.ids" :key="id" type="button" class="cpk-item"
            :class="{ 'cpk-item--on': active.has(id) }"
            :style="{ borderLeftColor: CONDITIONS_4E[id]?.color ?? '#888' }"
            :title="CONDITIONS_4E[id]?.effect ?? ''"
            :data-condition="id"
            @click="choose(id)"
          >
            <span class="cpk-item-label">{{ conditionName(id) }}</span>
            <span v-if="active.has(id)" class="cpk-item-on" aria-label="already on"><UiGlyph name="check" /></span>
          </button>
        </div>
      </div>
      <p v-if="groups.length === 0" class="cpk-none">Nothing matches "{{ query }}". Add it as a custom effect.</p>
      <div class="cpk-actions">
        <button type="button" class="cpk-btn cpk-btn--ghost" @click="emit('cancel')">Cancel</button>
      </div>
    </template>

    <!-- Step two: how long -->
    <template v-else>
      <div class="cpk-head">
        <span class="cpk-head-name">{{ chosenTitle }}</span>
        <span v-if="targetLabel" class="cpk-head-target">on {{ targetLabel }}</span>
      </div>
      <p v-if="!chosen.custom && CONDITIONS_4E[chosen.id]" class="cpk-effect">{{ CONDITIONS_4E[chosen.id].effect }}</p>
      <template v-if="chosen.custom">
        <label class="cpk-field">
          <span>Name</span>
          <input ref="nameInput" v-model="customName" type="text" maxlength="40" placeholder="Hunter's Mark, –2 to hit…" data-testid="custom-name" @keydown.enter.prevent="add" />
        </label>
        <label class="cpk-field">
          <span>Note <em>(optional)</em></span>
          <input v-model="customNote" type="text" maxlength="140" placeholder="What it does" data-testid="custom-note" />
        </label>
      </template>
      <fieldset class="cpk-durations">
        <legend>How long it lasts</legend>
        <label v-for="d in DURATION_CHOICES" :key="d.kind" class="cpk-radio">
          <input v-model="kind" type="radio" name="cpk-duration" :value="d.kind" :data-duration="d.kind" />
          <span>{{ d.label }}</span>
        </label>
      </fieldset>
      <label v-if="needsCreature" class="cpk-field">
        <span>Whose turn</span>
        <select v-model="whoseId" data-testid="condition-whose">
          <option v-if="creatures.length === 0" value="" disabled>No creatures on the map</option>
          <option v-for="c in creatures" :key="c.tokenId" :value="c.tokenId">
            {{ c.name }}{{ c.tokenId === currentTurnTokenId ? ' (turn now)' : '' }}
          </option>
        </select>
      </label>
      <label class="cpk-field">
        <span>Laid by <em>(optional)</em></span>
        <input v-model="source" type="text" maxlength="60" :list="sourcesId" placeholder="Who or what laid it" data-testid="condition-source" />
        <datalist :id="sourcesId">
          <option v-for="c in creatures" :key="c.tokenId" :value="c.name" />
        </datalist>
      </label>
      <div class="cpk-actions">
        <button type="button" class="cpk-btn cpk-btn--ghost" @click="chosen = null">Back</button>
        <button type="button" class="cpk-btn cpk-btn--go" :disabled="!canAdd" data-testid="condition-add" @click="add">Add</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.cpk { display: flex; flex-direction: column; gap: 6px; }
.cpk-search { position: relative; display: flex; align-items: center; }
.cpk-search-icon { position: absolute; left: 8px; color: var(--text-muted, #999); pointer-events: none; display: flex; }
.cpk-search-input {
  flex: 1; min-width: 0; padding: 6px 8px 6px 28px; font-size: var(--text-sm);
  background: var(--bg-primary); border: 1px solid var(--border-color, #3a3d45);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); min-height: 34px;
}
.cpk-custom {
  display: flex; align-items: center; gap: 6px; padding: 6px 8px; min-height: 34px; cursor: pointer;
  background: none; border: 1px dashed var(--border-color, #555); border-radius: var(--border-radius);
  color: var(--text-secondary, #ccc); font-size: var(--text-xs); text-align: left;
}
.cpk-custom:hover { border-color: var(--accent, #7b5ea7); color: var(--text-primary, #e8e8e8); }
.cpk-group-title {
  font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--text-muted, #a2a2a0); margin: 2px 0 3px;
}
.cpk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 3px; }
.cpk-item {
  display: flex; align-items: center; justify-content: space-between; gap: 4px; min-height: 32px; padding: 4px 7px;
  border: 1px solid var(--border-color, #444); border-left-width: 3px; border-radius: var(--border-radius-sm);
  background: var(--bg-hover, #2a2d35); color: var(--text-secondary, #ccc); font-size: var(--text-2xs);
  cursor: pointer; text-align: left;
}
.cpk-item:hover { background: var(--bg-active, #333); color: var(--text-primary, #e8e8e8); }
.cpk-item--on { color: var(--text-primary, #e8e8e8); font-weight: 700; }
.cpk-item-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cpk-item-on { color: var(--accent-green, #5bbd72); display: flex; }
.cpk-none { font-size: var(--text-2xs); color: var(--text-muted, #999); margin: 0; }
.cpk-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.cpk-head-name { font-weight: 700; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); }
.cpk-head-target { font-size: var(--text-2xs); color: var(--text-muted, #999); }
.cpk-effect { margin: 0; font-size: var(--text-2xs); color: var(--text-muted, #aaa); line-height: 1.35; }
.cpk-field { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-2xs); color: var(--text-secondary, #ccc); }
.cpk-field em { font-style: normal; color: var(--text-muted, #888); }
.cpk-field input, .cpk-field select {
  padding: 5px 7px; font-size: var(--text-sm); min-height: 32px; background: var(--bg-primary);
  border: 1px solid var(--border-color, #3a3d45); border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8);
}
.cpk-durations { border: 1px solid var(--border-color, #3a3d45); border-radius: var(--border-radius); padding: 4px 8px 6px; margin: 0; }
.cpk-durations legend { font-size: var(--text-2xs); color: var(--text-secondary, #ccc); padding: 0 4px; }
.cpk-radio { display: flex; align-items: center; gap: 6px; min-height: 28px; font-size: var(--text-xs); color: var(--text-primary, #e8e8e8); cursor: pointer; }
.cpk-actions { display: flex; gap: 6px; justify-content: flex-end; }
.cpk-btn {
  min-height: 34px; padding: 6px 14px; border-radius: var(--border-radius); cursor: pointer; font-size: var(--text-xs);
  border: 1px solid var(--border-color, #3a3d45); background: var(--bg-surface, #22252d); color: var(--text-primary, #e8e8e8);
}
.cpk-btn--ghost { background: none; }
.cpk-btn--go { border-color: var(--accent, #7b5ea7); background: rgba(123, 94, 167, 0.3); font-weight: 600; }
.cpk-btn:disabled { opacity: 0.45; cursor: not-allowed; }
@media (max-width: 767px), (pointer: coarse) {
  .cpk-item, .cpk-btn, .cpk-custom, .cpk-search-input, .cpk-field input, .cpk-field select { min-height: 44px; }
  .cpk-radio { min-height: 40px; }
}
</style>
