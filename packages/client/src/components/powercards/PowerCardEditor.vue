<script setup lang="ts">
/**
 * Editor form for a single power card. Mutates the passed reactive card
 * object directly (the studio owns the cards array), so the live preview
 * updates as you type. Keywords are edited as a comma-separated string.
 */
import { computed } from 'vue';
import type { PowerCard, PowerUsage } from './types.js';

const props = defineProps<{ card: PowerCard }>();

const usages: PowerUsage[] = ['At-Will', 'Encounter', 'Daily', 'Utility'];

const keywordsText = computed({
  get: () => (props.card.keywords || []).join(', '),
  set: (v: string) => { props.card.keywords = v.split(',').map(s => s.trim()).filter(Boolean); },
});

// Quick-pick keywords: power sources, implement/weapon, and the 4e damage
// (element) types. Click to toggle. Free typing in the field still works.
const KEYWORD_GROUPS: Array<{ label: string; words: string[] }> = [
  { label: 'Source', words: ['Arcane', 'Divine', 'Martial', 'Primal', 'Psionic', 'Shadow', 'Elemental', 'Ki'] },
  { label: 'Type', words: ['Weapon', 'Implement'] },
  { label: 'Damage', words: ['Acid', 'Cold', 'Fire', 'Force', 'Lightning', 'Necrotic', 'Poison', 'Psychic', 'Radiant', 'Thunder'] },
  { label: 'Other', words: ['Healing', 'Teleportation', 'Zone', 'Conjuration', 'Charm', 'Fear', 'Illusion', 'Polymorph', 'Rattling', 'Stance'] },
];

let customLineSeq = 0;
function addExtraLine(header: boolean): void {
  if (!props.card.extraLines) props.card.extraLines = [];
  props.card.extraLines.push({
    key: `custom-${Date.now()}-${customLineSeq++}`,
    label: header ? 'Section' : '',
    text: '',
    ...(header ? { header: true } : {}),
  });
}
function removeExtraLine(i: number): void {
  props.card.extraLines?.splice(i, 1);
}

function hasKeyword(w: string): boolean {
  return (props.card.keywords || []).some(k => k.toLowerCase() === w.toLowerCase());
}
function toggleKeyword(w: string): void {
  const kw = props.card.keywords || [];
  const i = kw.findIndex(k => k.toLowerCase() === w.toLowerCase());
  if (i >= 0) kw.splice(i, 1);
  else kw.push(w);
  props.card.keywords = [...kw];
}

// Text fields rendered from a spec so the template stays flat.
const longFields: Array<[keyof PowerCard, string, string]> = [
  ['flavor', 'Flavor text', 'A short italic description or quote'],
  ['requirement', 'Requirement', 'e.g. You must be wielding two weapons'],
  ['trigger', 'Trigger', 'For immediate/reaction powers'],
  ['prerequisite', 'Prerequisite', ''],
  ['target', 'Target', 'e.g. One creature'],
  ['attack', 'Attack', 'e.g. Strength vs. AC'],
  ['hit', 'Hit', 'On-hit effect and damage'],
  ['miss', 'Miss', ''],
  ['effect', 'Effect', ''],
  ['sustain', 'Sustain', ''],
  ['special', 'Special', ''],
];
</script>

<template>
  <div class="pce">
    <div class="pce-row">
      <label class="pce-field pce-grow">
        <span>Power name</span>
        <input v-model="card.name" type="text" placeholder="e.g. Twin Strike" />
      </label>
      <label class="pce-field">
        <span>Usage</span>
        <select v-model="card.usage">
          <option v-for="u in usages" :key="u" :value="u">{{ u }}</option>
        </select>
      </label>
    </div>

    <div class="pce-row">
      <label class="pce-field pce-grow">
        <span>Type line</span>
        <input v-model="card.typeLine" type="text" placeholder="e.g. Ranger Attack 1" />
      </label>
      <label class="pce-field">
        <span>Power type</span>
        <select v-model="card.powerType">
          <option value="Attack">Attack</option>
          <option value="Utility">Utility</option>
        </select>
      </label>
    </div>

    <label class="pce-field">
      <span>Keywords <em>(comma-separated)</em></span>
      <input v-model="keywordsText" type="text" placeholder="e.g. Martial, Weapon" />
    </label>
    <div class="pce-chips">
      <template v-for="group in KEYWORD_GROUPS" :key="group.label">
        <span class="pce-chip-label">{{ group.label }}</span>
        <button
          v-for="w in group.words"
          :key="w"
          type="button"
          class="pce-chip"
          :class="{ on: hasKeyword(w) }"
          @click="toggleKeyword(w)"
        >{{ w }}</button>
      </template>
    </div>

    <div class="pce-row">
      <label class="pce-field pce-grow">
        <span>Action type</span>
        <input v-model="card.actionType" type="text" placeholder="e.g. Standard Action" />
      </label>
      <label class="pce-field pce-grow">
        <span>Attack type</span>
        <input v-model="card.attackType" type="text" placeholder="e.g. Melee weapon" />
      </label>
    </div>

    <label v-for="[key, label, ph] in longFields" :key="key" class="pce-field">
      <span>{{ label }}</span>
      <textarea v-model="(card as any)[key]" rows="2" :placeholder="ph" />
    </label>

    <!-- Additional stat lines (secondary attacks, class-feature riders like
         Insightful Presence, feat reminders). The eye toggle hides a line
         that doesn't apply to this character without deleting its text
         ("turn off the riders that don't currently apply").
         Titles are editable and lines can be added/removed — imported
         powers aren't the only ones that need an Aftereffect or a
         Secondary Attack. -->
    <div class="pce-extra">
      <span class="pce-extra-title">Additional lines <em>(hide the ones that don't apply; titles are editable)</em></span>
      <div v-for="(ln, i) in card.extraLines ?? []" :key="i" class="pce-extra-row" :class="{ off: ln.hidden }">
        <button
          type="button"
          class="pce-extra-toggle"
          :title="ln.hidden ? 'Show this line on the card' : 'Hide this line from the card'"
          :aria-label="(ln.hidden ? 'Show ' : 'Hide ') + ln.label"
          @click="ln.hidden = !ln.hidden"
        ><UiGlyph :name="ln.hidden ? 'square' : 'square'" /></button>
        <div class="pce-field pce-grow">
          <input
            v-model="ln.label"
            type="text"
            class="pce-extra-label"
            :placeholder="ln.header ? 'Section header' : 'Line title (e.g. Aftereffect)'"
            :disabled="ln.hidden"
            :aria-label="`Title for additional line ${i + 1}`"
          />
          <textarea v-if="!ln.header" v-model="ln.text" rows="2" :disabled="ln.hidden" />
        </div>
        <button
          type="button"
          class="pce-extra-remove"
          title="Remove this line"
          :aria-label="`Remove ${ln.label || 'line'}`"
          @click="removeExtraLine(i)"
        >✕</button>
      </div>
      <div class="pce-extra-add">
        <button type="button" class="pce-add-btn" @click="addExtraLine(false)">+ Add line</button>
        <button type="button" class="pce-add-btn" @click="addExtraLine(true)" title="A bold section band like 'Augment 2'">+ Add section header</button>
      </div>
    </div>

    <label class="pce-field">
      <span>Source</span>
      <input v-model="card.sourceBook" type="text" placeholder="e.g. Player's Handbook" />
    </label>
  </div>
</template>

<style scoped>
.pce { display: flex; flex-direction: column; gap: var(--space-3); }
.pce-row { display: flex; gap: var(--space-3); }
.pce-field { display: flex; flex-direction: column; gap: 4px; flex-shrink: 0; }
.pce-grow { flex: 1; min-width: 0; }
.pce-field > span { font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary); }
.pce-field em { font-weight: 400; color: var(--text-muted); font-style: normal; }
.pce-field input, .pce-field select, .pce-field textarea {
  width: 100%;
  padding: var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
}
.pce-field textarea { resize: vertical; line-height: 1.4; }
.pce-field input:focus, .pce-field select:focus, .pce-field textarea:focus {
  outline: none; border-color: var(--accent-gold);
}
.pce-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: -4px; }
.pce-chip-label { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); margin: 0 2px 0 6px; }
.pce-chip-label:first-child { margin-left: 0; }
.pce-chip {
  padding: 2px 8px; font-size: 11px; border-radius: 999px; cursor: pointer;
  background: var(--bg-surface); border: 1px solid var(--border-primary); color: var(--text-secondary);
}
.pce-chip:hover { border-color: var(--accent-gold); }
.pce-chip.on { background: var(--accent-gold); color: #1a1209; border-color: var(--accent-gold); font-weight: 600; }

.pce-extra { display: flex; flex-direction: column; gap: var(--space-2); }
.pce-extra-title { font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary); }
.pce-extra-title em { font-weight: 400; color: var(--text-muted); font-style: normal; }
.pce-extra-row { display: flex; gap: var(--space-2); align-items: flex-start; }
.pce-extra-row.off { opacity: 0.55; }
.pce-extra-label {
  font-weight: 600;
  margin-bottom: 4px;
}
.pce-extra-remove {
  background: none;
  border: 1px solid transparent;
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  cursor: pointer;
  padding: 6px 8px;
  flex-shrink: 0;
}
.pce-extra-remove:hover { color: var(--accent-red, #d95b5b); background: var(--bg-hover); }
.pce-extra-add { display: flex; gap: var(--space-2); }
.pce-add-btn {
  background: none;
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  padding: 5px 10px;
  cursor: pointer;
}
.pce-add-btn:hover { border-color: var(--accent-gold); color: var(--text-primary); }
.pce-extra-toggle {
  margin-top: 18px;
  width: 26px; height: 26px; flex-shrink: 0;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--accent-gold);
  cursor: pointer; font-size: 12px; line-height: 1;
}
.pce-extra-toggle:hover { border-color: var(--accent-gold); }
</style>
