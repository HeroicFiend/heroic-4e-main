<script setup lang="ts">
/**
 * Roll20PagePickerDialog — a campaign zip holds many pages (KotS: 43) and
 * hundreds of journal handouts; pick what to bring over. Pages import ONE
 * at a time through the normal map-import confirm flow; handouts import in
 * bulk into the campaign journal as DM-only entries (the DM shares each
 * one when ready — imported text never leaks to players by default).
 */
import { ref, computed } from 'vue';
import type { Roll20PageRef, Roll20HandoutRef } from '../../utils/roll20Import.js';

const props = defineProps<{
  pages: Roll20PageRef[];
  handouts: Roll20HandoutRef[];
  campaignTitle: string;
  busy: boolean;
  busyPage: string | null;
  /** Non-null while a handout import runs: "12/40". */
  handoutProgress: string | null;
}>();
const emit = defineEmits<{
  (e: 'pick', page: Roll20PageRef): void;
  (e: 'import-handouts', handouts: Roll20HandoutRef[]): void;
  (e: 'cancel'): void;
}>();

const tab = ref<'pages' | 'handouts'>('pages');
const handoutFilter = ref('');
const checked = ref(new Set<string>());

const filteredHandouts = computed(() => {
  const q = handoutFilter.value.trim().toLowerCase();
  if (!q) return props.handouts;
  return props.handouts.filter(h =>
    h.name.toLowerCase().includes(q) || h.path.toLowerCase().includes(q));
});

function toggle(folder: string): void {
  const next = new Set(checked.value);
  if (next.has(folder)) next.delete(folder);
  else next.add(folder);
  checked.value = next;
}

const allFilteredChecked = computed(() =>
  filteredHandouts.value.length > 0
  && filteredHandouts.value.every(h => checked.value.has(h.folder)));

function toggleAllFiltered(): void {
  const next = new Set(checked.value);
  if (allFilteredChecked.value) {
    for (const h of filteredHandouts.value) next.delete(h.folder);
  } else {
    for (const h of filteredHandouts.value) next.add(h.folder);
  }
  checked.value = next;
}

function importChecked(): void {
  const selected = props.handouts.filter(h => checked.value.has(h.folder));
  if (selected.length > 0) emit('import-handouts', selected);
}
</script>

<template>
  <Teleport to="body">
    <div class="r20-backdrop" @click.self="emit('cancel')">
      <div class="r20-modal" role="dialog" aria-label="Import from Roll20">
        <div class="r20-header">
          <h3>Import from Roll20</h3>
          <button class="r20-close" aria-label="Close" @click="emit('cancel')">✕</button>
        </div>
        <div class="r20-tabs" role="tablist">
          <button class="r20-tab" :class="{ active: tab === 'pages' }" role="tab" :aria-selected="tab === 'pages'" @click="tab = 'pages'">
            Maps ({{ pages.length }})
          </button>
          <button class="r20-tab" :class="{ active: tab === 'handouts' }" role="tab" :aria-selected="tab === 'handouts'" @click="tab = 'handouts'">
            Handouts ({{ handouts.length }})
          </button>
        </div>

        <template v-if="tab === 'pages'">
          <div class="r20-sub">
            {{ campaignTitle || 'Roll20 campaign export' }} — pick a page to import as a map (art, grid, tokens, walls, doors).
            You can come back for the rest anytime.
          </div>
          <div class="r20-list" role="listbox">
            <button
              v-for="p in pages"
              :key="p.folder"
              class="r20-page"
              :disabled="busy"
              @click="emit('pick', p)"
            >
              <span class="r20-page-name">{{ p.name }}</span>
              <span class="r20-page-meta">{{ busyPage === p.folder ? 'Reading…' : `#${p.ordinal}` }}</span>
            </button>
          </div>
        </template>

        <template v-else>
          <div class="r20-sub">
            Handouts import into the campaign journal as <strong>DM-only</strong> entries —
            share each with players when you're ready. Text plus each handout's main illustration.
          </div>
          <div class="r20-handout-bar">
            <input
              v-model="handoutFilter"
              type="search"
              class="r20-filter"
              placeholder="Filter handouts…"
              aria-label="Filter handouts"
            />
            <button class="r20-btn r20-btn--sm" @click="toggleAllFiltered">
              {{ allFilteredChecked ? 'None' : 'All' }}
            </button>
          </div>
          <div class="r20-list">
            <label v-for="h in filteredHandouts" :key="h.folder" class="r20-handout">
              <input type="checkbox" :checked="checked.has(h.folder)" @change="toggle(h.folder)" />
              <span class="r20-handout-name">{{ h.name }}</span>
              <span v-if="h.path" class="r20-page-meta">{{ h.path }}</span>
            </label>
            <div v-if="filteredHandouts.length === 0" class="r20-sub">No handouts match.</div>
          </div>
        </template>

        <div class="r20-actions">
          <span v-if="handoutProgress" class="r20-progress">Importing… {{ handoutProgress }}</span>
          <button
            v-if="tab === 'handouts'"
            class="r20-btn r20-btn--primary"
            :disabled="busy || checked.size === 0 || !!handoutProgress"
            @click="importChecked"
          >
            Import {{ checked.size || '' }} to journal
          </button>
          <button class="r20-btn" :disabled="busy" @click="emit('cancel')">Close</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.r20-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}
.r20-modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: min(480px, 100%);
  max-height: min(82vh, 680px);
  display: flex;
  flex-direction: column;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}
.r20-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}
.r20-header h3 { margin: 0; font-size: var(--text-lg); }
.r20-close {
  background: none; border: none; color: var(--text-secondary);
  font-size: var(--text-lg); cursor: pointer; padding: var(--space-1);
}
.r20-tabs {
  display: flex;
  gap: 2px;
  padding: var(--space-2) var(--space-4) 0;
}
.r20-tab {
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  color: var(--text-secondary);
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-base);
  cursor: pointer;
}
.r20-tab.active {
  color: var(--accent-gold, #c4a35a);
  border-bottom-color: var(--accent-gold, #c4a35a);
}
.r20-sub {
  padding: var(--space-2) var(--space-4);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.r20-handout-bar {
  display: flex;
  gap: var(--space-2);
  padding: 0 var(--space-4) var(--space-2);
}
.r20-filter {
  flex: 1;
  min-width: 0;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-base);
  min-height: 34px;
}
.r20-list {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 0 var(--space-3) var(--space-2);
  gap: 2px;
}
.r20-page {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2) var(--space-3);
  min-height: 42px;
  cursor: pointer;
  text-align: left;
  font-size: var(--text-base);
}
.r20-page:hover:not(:disabled) { border-color: var(--accent-gold, #c4a35a); }
.r20-page:disabled { opacity: 0.6; cursor: default; }
.r20-page-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.r20-page-meta { font-size: var(--text-2xs); color: var(--text-secondary); flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.r20-handout {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  font-size: var(--text-base);
  color: var(--text-primary);
  min-height: 36px;
}
.r20-handout:hover { background: var(--bg-primary); }
.r20-handout-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.r20-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border-primary);
}
.r20-progress { font-size: var(--text-sm); color: var(--text-secondary); margin-right: auto; }
.r20-btn {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2) var(--space-3);
  cursor: pointer;
  font-size: var(--text-base);
}
.r20-btn--sm { padding: var(--space-1) var(--space-2); min-height: 34px; }
.r20-btn--primary {
  background: var(--accent-gold, #c4a35a);
  border-color: var(--accent-gold, #c4a35a);
  color: var(--accent-ink);
  font-weight: 600;
}
.r20-btn:disabled { opacity: 0.6; cursor: default; }
</style>
