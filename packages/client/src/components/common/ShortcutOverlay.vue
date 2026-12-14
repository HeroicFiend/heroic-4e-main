<script setup lang="ts">
/**
 * ShortcutOverlay — site-wide "?" cheat sheet.
 *
 * Lists the keyboard shortcuts that exist across surfaces; the map editor
 * and VTT keep their own richer modals (this one points at them). Mounted
 * once in AppLayout; the layout owns the "?" listener.
 */
defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();

const GROUPS: Array<{ title: string; rows: Array<{ keys: string[]; what: string }> }> = [
  {
    title: 'Everywhere',
    rows: [
      { keys: ['?'], what: 'Show this overlay' },
    ],
  },
  {
    title: 'Compendium',
    rows: [
      { keys: ['/'], what: 'Focus the search box' },
      { keys: ['←', '→'], what: 'Previous / next entry while browsing a result set' },
    ],
  },
  {
    title: 'Character builder',
    rows: [
      { keys: ['['], what: 'Previous step' },
      { keys: [']'], what: 'Next step' },
    ],
  },
  {
    title: 'Map editor',
    rows: [
      { keys: ['?'], what: 'Full shortcut list (tools, floors, undo) — press it in the editor' },
    ],
  },
  {
    title: 'VTT',
    rows: [
      { keys: ['⌨'], what: 'Shortcuts are customizable — the ⌨ button in the VTT topbar' },
    ],
  },
];
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="sc-backdrop" @click.self="emit('update:modelValue', false)">
      <div class="sc-modal" role="dialog" aria-label="Keyboard shortcuts">
        <div class="sc-header">
          <h3>Keyboard Shortcuts</h3>
          <button class="sc-close" aria-label="Close" @click="emit('update:modelValue', false)">✕</button>
        </div>
        <div class="sc-body">
          <div v-for="g in GROUPS" :key="g.title" class="sc-group">
            <div class="sc-group-title">{{ g.title }}</div>
            <div v-for="r in g.rows" :key="r.what" class="sc-row">
              <span class="sc-keys">
                <kbd v-for="k in r.keys" :key="k">{{ k }}</kbd>
              </span>
              <span class="sc-what">{{ r.what }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.sc-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}

.sc-modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: min(440px, 100%);
  max-height: min(80vh, 640px);
  display: flex;
  flex-direction: column;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}

.sc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-primary);
}
.sc-header h3 { margin: 0; font-size: var(--text-base); color: var(--text-primary); }
.sc-close {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-base);
  cursor: pointer;
  padding: 4px 8px;
}
.sc-close:hover { color: var(--text-primary); }

.sc-body { overflow-y: auto; padding: 10px 16px 16px; }

.sc-group + .sc-group { margin-top: 14px; }
.sc-group-title {
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin-bottom: 6px;
}

.sc-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 3px 0;
}
.sc-keys { flex-shrink: 0; min-width: 64px; display: flex; gap: 4px; }
.sc-keys kbd {
  padding: 1px 7px;
  background: var(--bg-active);
  border: 1px solid var(--border-primary);
  border-bottom-width: 2px;
  border-radius: var(--border-radius);
  font-size: var(--text-xs);
  color: var(--text-primary);
  font-family: inherit;
}
.sc-what { font-size: var(--text-sm); color: var(--text-secondary); }
</style>
