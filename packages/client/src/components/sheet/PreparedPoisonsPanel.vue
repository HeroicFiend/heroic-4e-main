<script setup lang="ts">
/**
 * 0.8.353 (B-HYB3 — OWED-0.8.351-after B-HYB2): "Which poisons an Executioner prepares at an extended rest is not asked;
 * the seat carries the first N recipes" and "An executioner's own recipes do not show as cards on the sheet".
 *
 * One panel, two places: the character sheet (the build is in the builder store, so the recipes and the vials a day are
 * read live) and the delve lobby (the build is not loaded there, so it reads the builder's saved stamp,
 * `cachedStats.poisonUse`). Each vial is a pick among the recipes it may hold ("one of them can be up to 15th level");
 * Save writes the character's top-level `preparedPoisons` (firebase.updateCharacterPreparedPoisons), which the delve seat
 * and the campaign table read. Each known recipe shows as a card: the poison item's weapon application.
 */
import { computed, ref, watch } from 'vue';
import type { PoisonUseStamp } from '../../utils/poisonUseStamp.js';
import { picksOfStamp, preparedFromStamp } from '../../utils/poisonUseStamp.js';
import { poisonRecipeCard } from '../../utils/poisonSheetCards.js';

const props = defineProps<{
  /** The build's recipes and vials a day (the sheet computes it live; the lobby reads the saved stamp). */
  stamp: PoisonUseStamp | null;
  /** The saved choice (the character doc's `preparedPoisons`), null = none saved. */
  saved: string[] | null;
  editable: boolean;
  /** Card text for each poison item, by item id (fields as the compendium prints them). */
  itemFields?: Record<string, Record<string, string>>;
  /** 'sheet' (with cards) or 'lobby' (the prompt only). */
  variant?: 'sheet' | 'lobby';
  busy?: boolean;
}>();
const emit = defineEmits<{ (e: 'save', recipeIds: string[]): void }>();

const levelOf = (id: string) => props.stamp?.recipes.find(r => r.recipeId === id)?.level ?? 1;
const recipes = computed(() => {
  const seen = new Set<string>();
  return (props.stamp?.recipes ?? []).filter(r => (seen.has(r.recipeId) ? false : (seen.add(r.recipeId), true)));
});
const label = (name: string) => name.replace(/\s+Recipe$/i, '');

/** The vials as one pick each, highest cap first, seeded from the saved choice (or the default). */
const picks = ref<string[]>([]);
function seed(): void {
  if (!props.stamp) { picks.value = []; return; }
  const prepared = preparedFromStamp(props.stamp, { preparedPoisons: props.saved ?? undefined });
  const ids = prepared.vials.flatMap(v => Array.from({ length: v.count }, () => v.recipeId)).sort((a, b) => levelOf(b) - levelOf(a));
  picks.value = props.stamp.slots.map((_, i) => ids[i] ?? '');
}
watch(() => [props.stamp, props.saved], seed, { immediate: true, deep: true });

const dirty = computed(() => {
  const now = picks.value.filter(Boolean).slice().sort().join('|');
  const was = (props.saved ?? []).slice().sort().join('|');
  return now !== was;
});
const capLabel = (cap: number) => (cap <= 1 ? '1st-level poison' : `up to ${cap}th level`);
const hybridOnly = computed(() => !!props.stamp && props.stamp.recipes.every(r => r.inPlaceOfDaily));

const cards = computed(() => props.variant === 'lobby' || !props.stamp ? [] : recipes.value.flatMap(r => {
  const pick = picksOfStamp(props.stamp!).find(p => p.recipeId === r.recipeId)!;
  const card = poisonRecipeCard(pick, r.itemName, props.itemFields?.[r.itemId]);
  return card ? [{ id: r.recipeId, name: card.name, action: card.fields['Action Type'] ?? 'Minor Action', effect: card.fields['Effect'] ?? '', level: r.level }] : [];
}));

function save(): void { emit('save', picks.value.filter(Boolean)); }
</script>

<template>
  <section v-if="stamp && stamp.slots.length" class="ppp" :class="`ppp--${variant ?? 'sheet'}`" data-testid="prepared-poisons">
    <header class="ppp-head">
      <h3 class="ppp-title">Poisons prepared</h3>
      <span class="ppp-sub">{{ stamp.slots.length }} vial{{ stamp.slots.length === 1 ? '' : 's' }} a day, chosen at an extended rest{{ hybridOnly ? ' (one per daily attack power you gave up)' : '' }}</span>
    </header>
    <p v-if="!saved" class="ppp-note" data-testid="prepared-poisons-unsaved">No choice saved yet: a delve carries {{ recipes.length > stamp.slots.length ? 'a default pick' : 'every recipe you know' }} until you save one.</p>
    <ol class="ppp-vials">
      <li v-for="(cap, i) in stamp.slots" :key="i" class="ppp-vial">
        <label :for="`ppp-vial-${variant ?? 'sheet'}-${i}`">Vial {{ i + 1 }} <span class="ppp-cap">({{ capLabel(cap) }})</span></label>
        <select :id="`ppp-vial-${variant ?? 'sheet'}-${i}`" v-model="picks[i]" :disabled="!editable || busy">
          <option value="">— none —</option>
          <option v-for="r in recipes" :key="r.recipeId" :value="r.recipeId" :disabled="(r.level ?? 1) > cap">{{ label(r.recipeName) }}{{ (r.level ?? 1) > 1 ? ` (level ${r.level})` : '' }}</option>
        </select>
      </li>
    </ol>
    <div v-if="editable" class="ppp-actions">
      <button type="button" class="ppp-save" :disabled="busy || (!dirty && !!saved)" @click="save">{{ saved && !dirty ? 'Saved' : 'Save prepared poisons' }}</button>
    </div>
    <ul v-if="cards.length" class="ppp-cards">
      <li v-for="c in cards" :key="c.id" class="ppp-card">
        <div class="ppp-card-head"><strong>{{ c.name }}</strong><span class="ppp-card-meta">Assassin poison · {{ c.action }}</span></div>
        <p class="ppp-card-text">{{ c.effect }}</p>
      </li>
    </ul>
    <p v-if="variant !== 'lobby'" class="ppp-foot">Only you can use your assassin poisons, and an item can benefit from only one at a time. A vial is spent when you apply it and expires at your next extended rest.</p>
  </section>
</template>

<style scoped>
.ppp { background: var(--bg-card, var(--bg-secondary)); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); padding: 10px 12px; margin: 8px 0; color: var(--text-primary); }
.ppp-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
.ppp-title { margin: 0; font-size: var(--text-sm); text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); }
.ppp-sub, .ppp-note, .ppp-foot, .ppp-cap, .ppp-card-meta { font-size: var(--text-xs); color: var(--text-muted); }
.ppp-note { margin: 6px 0 0; }
.ppp-vials { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
.ppp-vial { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.ppp-vial label { min-width: 150px; font-size: var(--text-sm); }
.ppp-vial select { min-width: 0; max-width: 100%; flex: 1 1 180px; padding: 4px 6px; background: var(--bg-primary); color: var(--text-primary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); }
.ppp-actions { margin-top: 8px; }
.ppp-save { padding: 5px 12px; border-radius: var(--border-radius-sm); border: 1px solid var(--accent); background: var(--accent); color: var(--accent-ink); cursor: pointer; }
.ppp-save:disabled { opacity: 0.6; cursor: default; }
.ppp-cards { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 6px; }
.ppp-card { border-top: 1px solid var(--border-primary); padding-top: 6px; }
.ppp-card-head { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.ppp-card-text { margin: 2px 0 0; font-size: var(--text-sm); line-height: 1.35; }
.ppp-foot { margin: 8px 0 0; }
@media print { .ppp-actions, .ppp-note { display: none; } .ppp-vial select { border: none; appearance: none; } }
</style>
