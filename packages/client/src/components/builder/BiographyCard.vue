<script setup lang="ts">
/**
 * The Details step's Biography card (qfGa8GHw; a user's comment): gender, age, size (the race's),
 * height and weight with the race's printed ranges and a random pick inside them, personality traits, mannerisms and
 * appearance, companions and allies, a long backstory, and the chosen background elements listed. Kept with the
 * character (store `biography`); the same block shows on every sheet view and in print (components/sheet/SheetBiography).
 */
import { computed } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { useRaceBiography } from '../../composables/useRaceBiography.js';
import { BIOGRAPHY_LIMITS, type BiographyKey } from '../../utils/biography.js';
import { formatHeight, formatWeight, randomInRange } from '../../utils/raceBiography.js';

const props = defineProps<{
  /** The chosen background elements, as the Details step names them. */
  backgroundElements: Array<{ label: string; value: string }>;
}>();

const store = useBuilderV3Store();
const { data: race } = useRaceBiography();

const bio = computed(() => store.biography);
function set(key: BiographyKey, ev: Event): void {
  store.setBiographyField(key, (ev.target as HTMLInputElement | HTMLTextAreaElement).value);
}

const heightRange = computed(() => race.value?.height ?? null);
const weightRange = computed(() => race.value?.weight ?? null);
const heightHint = computed(() => (heightRange.value
  ? `${store.raceName ?? 'Race'}: ${formatHeight(heightRange.value.min)} to ${formatHeight(heightRange.value.max)}` : ''));
const weightHint = computed(() => (weightRange.value
  ? `${store.raceName ?? 'Race'}: ${formatWeight(weightRange.value.min)} to ${formatWeight(weightRange.value.max)}` : ''));
function rollHeight(): void {
  if (heightRange.value) store.setBiographyField('height', formatHeight(randomInRange(heightRange.value)));
}
function rollWeight(): void {
  if (weightRange.value) store.setBiographyField('weight', formatWeight(randomInRange(weightRange.value)));
}

const LONG: Array<{ key: BiographyKey; label: string; rows: number; placeholder: string }> = [
  { key: 'traits', label: 'Personality traits', rows: 3, placeholder: 'How they think and act: two or three traits are plenty…' },
  { key: 'appearance', label: 'Mannerisms and appearance', rows: 3, placeholder: 'What people notice first, habits, voice, scars, dress…' },
  { key: 'companions', label: 'Companions and allies', rows: 3, placeholder: 'Friends, mentors, patrons, rivals, the party…' },
];
</script>

<template>
  <section class="details-card bio-card" data-focus-type="Biography" data-testid="biography-card">
    <h3 class="details-card-title">Biography</h3>

    <div class="bio-grid">
      <label class="bio-field">
        <span class="bio-label">Gender</span>
        <input class="bio-input" list="bio-gender-list" :value="bio.gender" :maxlength="BIOGRAPHY_LIMITS.gender"
               placeholder="Any" data-testid="bio-gender" @input="set('gender', $event)" />
        <datalist id="bio-gender-list"><option value="Male" /><option value="Female" /></datalist>
      </label>
      <label class="bio-field">
        <span class="bio-label">Age</span>
        <input class="bio-input" :value="bio.age" :maxlength="BIOGRAPHY_LIMITS.age" placeholder="e.g. 27"
               data-testid="bio-age" @input="set('age', $event)" />
      </label>
      <div class="bio-field">
        <span class="bio-label">Size</span>
        <span class="bio-static" :title="store.raceName ? `From the ${store.raceName} entry` : undefined">{{ store.size || '—' }}</span>
      </div>
      <label class="bio-field">
        <span class="bio-label">Height</span>
        <span class="bio-with-roll">
          <input class="bio-input" :value="bio.height" :maxlength="BIOGRAPHY_LIMITS.height" placeholder="e.g. 5'10&quot;"
                 data-testid="bio-height" @input="set('height', $event)" />
          <button v-if="heightRange" type="button" class="bio-roll" title="A random height inside the race's range"
                  aria-label="Random height" data-testid="bio-roll-height" @click="rollHeight"><UiGlyph name="dices" /></button>
        </span>
        <span v-if="heightHint" class="bio-hint">{{ heightHint }}</span>
      </label>
      <label class="bio-field">
        <span class="bio-label">Weight</span>
        <span class="bio-with-roll">
          <input class="bio-input" :value="bio.weight" :maxlength="BIOGRAPHY_LIMITS.weight" placeholder="e.g. 180 lb."
                 data-testid="bio-weight" @input="set('weight', $event)" />
          <button v-if="weightRange" type="button" class="bio-roll" title="A random weight inside the race's range"
                  aria-label="Random weight" data-testid="bio-roll-weight" @click="rollWeight"><UiGlyph name="dices" /></button>
        </span>
        <span v-if="weightHint" class="bio-hint">{{ weightHint }}</span>
      </label>
    </div>

    <label v-for="f in LONG" :key="f.key" class="bio-field">
      <span class="bio-label">{{ f.label }}</span>
      <textarea class="bio-input bio-area" :rows="f.rows" :value="bio[f.key]" :maxlength="BIOGRAPHY_LIMITS[f.key]"
                :placeholder="f.placeholder" :data-testid="`bio-${f.key}`" @input="set(f.key, $event)"></textarea>
    </label>

    <label class="bio-field">
      <span class="bio-label">Backstory</span>
      <textarea class="bio-input bio-area bio-backstory" rows="10" :value="bio.backstory" :maxlength="BIOGRAPHY_LIMITS.backstory"
                placeholder="Where they come from, what drives them, what they left behind…" data-testid="bio-backstory"
                @input="set('backstory', $event)"></textarea>
    </label>

    <div class="bio-field" data-testid="bio-background-elements">
      <span class="bio-label">Background elements</span>
      <ul v-if="props.backgroundElements.length" class="bio-elements">
        <li v-for="(e, i) in props.backgroundElements" :key="i"><span class="bio-el-label">{{ e.label }}:</span> {{ e.value }}</li>
      </ul>
      <span v-else class="bio-hint">None chosen yet: pick a background and a theme in Story and Theme.</span>
    </div>
  </section>
</template>

<style scoped>
.bio-card { grid-column: 1 / -1; }
/* The Details step's card title (its own rule is scoped to the step). */
.details-card-title {
  margin: 0; font-size: var(--text-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--accent-gold);
}
.bio-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--space-3); }
.bio-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.bio-label { font-size: var(--text-sm); font-weight: 600; color: var(--text-accent); }
.bio-input {
  width: 100%; min-width: 0; padding: var(--space-2) var(--space-3);
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); font-size: var(--text-sm); font-family: inherit;
}
.bio-input:focus { border-color: var(--accent-gold); outline: none; }
.bio-input::placeholder { color: var(--text-muted); }
.bio-area { resize: vertical; line-height: 1.5; }
.bio-backstory { min-height: 200px; }
.bio-static {
  display: flex; align-items: center; min-height: 36px; padding: 0 var(--space-3);
  border: 1px dashed var(--border-subtle); border-radius: var(--border-radius); color: var(--text-secondary); font-size: var(--text-sm);
}
.bio-with-roll { display: flex; gap: 4px; }
.bio-roll {
  display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 36px;
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-secondary); cursor: pointer;
}
.bio-roll:hover { color: var(--accent-gold); border-color: var(--accent-gold); }
@media (pointer: coarse) { .bio-roll { width: 44px; } }
.bio-hint { font-size: var(--text-xs); color: var(--text-muted); }
.bio-elements { margin: 0; padding-left: var(--space-4); font-size: var(--text-sm); color: var(--text-primary); line-height: 1.6; }
.bio-el-label { color: var(--text-muted); }
</style>
