<script setup lang="ts">
/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2 — sMrkz4pD43ACU10q7P00): the run's loot list on the room card.
 *
 * Every find the party made (`lootRows`, proving/delveLoot.ts): who has it, worn or carried, kept or not. A party seat
 * gives an item to a hero ("Give to …" — worn at once when its slot is free), the holder's seat puts it on (Equip) or
 * takes it off, and the holder's OWNER may press "Keep on sheet": the only button that writes the saved character.
 * Purely presentational — every control is an emit the page handles.
 */
import { ref } from 'vue';
import type { LootRow } from '../../proving/delveLoot.js';

defineProps<{
  rows: LootRow[];
  /** The find a control is working on (its buttons wait). */
  busyId?: string | null;
  /** The run's end: the list is a summary, and Give/Equip are gone (Keep stays). */
  ended?: boolean;
  /** The end summary's lines (found, kept). */
  summary?: string[];
}>();
const emit = defineEmits<{
  (e: 'give', lootId: string, toId: string): void;
  (e: 'equip', lootId: string): void;
  (e: 'take-off', lootId: string): void;
  (e: 'keep', lootId: string): void;
}>();

const giveTo = ref<Record<string, string>>({});
function give(row: LootRow): void {
  const to = giveTo.value[row.id] || (row.giveTo.length === 1 ? row.giveTo[0].id : '');
  if (to) emit('give', row.id, to);
}
</script>

<template>
  <section class="plp" data-testid="delve-loot" aria-label="Loot found this run">
    <p class="plp-head">Loot</p>
    <p v-for="(l, i) in summary ?? []" :key="`s${i}`" class="plp-sum">{{ l }}</p>
    <ul class="plp-list">
      <li v-for="r in rows" :key="r.id" class="plp-row" :data-loot-id="r.id">
        <div class="plp-name">
          <strong>{{ r.name }}</strong>
          <span v-if="r.detail" class="plp-dim"> · {{ r.detail }}</span>
        </div>
        <div class="plp-state" :class="{ 'plp-state--kept': r.kept }">{{ r.state }}</div>
        <p v-for="(n, i) in r.notes ?? []" :key="`n${i}`" class="plp-note">{{ n }}</p>
        <div v-if="!r.coin" class="plp-ctl">
          <template v-if="r.giveTo.length && !ended">
            <select
              v-if="r.giveTo.length > 1"
              :value="giveTo[r.id] ?? ''"
              @change="giveTo[r.id] = ($event.target as HTMLSelectElement).value"
              class="plp-sel"
              :aria-label="`Give ${r.name} to`"
              data-testid="delve-loot-to"
            >
              <option value="" disabled>Give to…</option>
              <option v-for="h in r.giveTo" :key="h.id" :value="h.id">{{ h.name }}</option>
            </select>
            <button
              type="button" class="plp-btn plp-btn--go" data-testid="delve-loot-give"
              :disabled="busyId === r.id || (r.giveTo.length > 1 && !giveTo[r.id])"
              :title="'It goes in that hero\'s pack for the rest of the run — worn at once when its slot is free. Nothing is written to a saved character.'"
              @click="give(r)"
            >{{ r.giveTo.length === 1 ? `Give to ${r.giveTo[0].name}` : 'Give' }}</button>
          </template>
          <button
            v-if="r.canEquip && !ended" type="button" class="plp-btn" data-testid="delve-loot-equip" :disabled="busyId === r.id"
            title="Wear it for the rest of the run — it replaces what the hero wears in that slot."
            @click="emit('equip', r.id)"
          >Equip</button>
          <button
            v-if="r.canTakeOff && !ended" type="button" class="plp-btn" data-testid="delve-loot-takeoff" :disabled="busyId === r.id"
            @click="emit('take-off', r.id)"
          >Take off</button>
          <button
            v-if="r.canKeep" type="button" class="plp-btn plp-btn--keep" data-testid="delve-loot-keep" :disabled="busyId === r.id"
            title="Add it to your saved character's inventory (carried and free, with a note of this run). This is the only button that changes your character."
            @click="emit('keep', r.id)"
          >{{ busyId === r.id ? 'Working…' : 'Keep on sheet' }}</button>
          <span v-else-if="r.keepHint" class="plp-dim plp-hint">{{ r.keepHint }}</span>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.plp { margin: 6px 0 2px; border-top: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12)); padding-top: 6px; }
.plp-head { margin: 0 0 4px; font-weight: 600; font-size: var(--text-sm); }
.plp-sum { margin: 2px 0; font-size: var(--text-xs); }
.plp-list { list-style: none; margin: 0; padding: 0; }
.plp-row { padding: 4px 0; border-bottom: 1px dashed var(--border-subtle, rgba(255, 255, 255, 0.08)); }
.plp-row:last-child { border-bottom: 0; }
.plp-name { font-size: var(--text-sm); }
.plp-dim { color: var(--text-secondary, #aab); font-size: var(--text-xs); }
.plp-state { font-size: var(--text-xs); color: var(--text-secondary, #aab); }
.plp-state--kept { color: var(--accent-green); }
.plp-note { margin: 2px 0; font-size: var(--text-xs); color: var(--accent-amber); }
.plp-ctl { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: 3px; }
.plp-sel { font-size: var(--text-xs); min-height: 28px; max-width: 180px; background: var(--bg-secondary, #1f2026); color: inherit; border: 1px solid var(--border-primary); border-radius: var(--border-radius); padding: 2px 6px; }
.plp-btn { font-size: var(--text-xs); min-height: 28px; padding: 2px 8px; border-radius: var(--border-radius); border: 1px solid var(--border-primary); background: transparent; color: inherit; cursor: pointer; }
.plp-btn:disabled { opacity: 0.5; cursor: default; }
.plp-btn--go { border-color: var(--accent, #c9a54a); }
.plp-btn--keep { border-color: var(--accent-green); }
.plp-hint { flex-basis: 100%; }
</style>
