<script lang="ts">
// Module-scoped: only ONE flag popover open across every instance —
// per-instance state left two open simultaneously (0.8.171 sweep).
let closeOpenMenu: (() => void) | null = null;
</script>

<script setup lang="ts">
/**
 * "File into collections" popover: the ⚑ next to the pin ★.
 * Checkboxes toggle membership across the user's collections; a new
 * collection can be created inline without leaving the list you're
 * browsing. Teleported to body so entry-card overflow can't clip it.
 */
import { ref, computed, nextTick, onBeforeUnmount } from 'vue';
import { useCollections } from '../composables/useCollections.js';
import { useAuthStore } from '../stores/auth.js';
import type { CollectionEntry } from '../firebaseCollections.js';

const props = defineProps<{
  entry: { id: string; name: string; category: string; level?: number | null };
  /** Compact trigger for dense rows (28px, like card-pin). */
  compact?: boolean;
}>();

const collections = useCollections();
const auth = useAuthStore();

const open = ref(false);
const panelPos = ref({ top: 0, left: 0, maxHeight: 300 });
const triggerEl = ref<HTMLElement | null>(null);
const newName = ref('');
const creating = ref(false);

const entryPayload = computed<CollectionEntry>(() => ({
  id: props.entry.id,
  name: props.entry.name,
  category: props.entry.category,
  level: props.entry.level ?? null,
}));

const memberOf = computed(() => collections.collectionsOf(props.entry.id));
const filedAnywhere = computed(() => memberOf.value.size > 0);

function place() {
  const r = triggerEl.value?.getBoundingClientRect();
  if (!r) return;
  const panelWidth = 260;
  const left = Math.min(Math.max(8, r.right - panelWidth), window.innerWidth - panelWidth - 8);
  // Fit wherever there's more room (short landscape viewports have room
  // NOWHERE for the full 300px — shrink and clamp so the panel is always
  // entirely on-screen; its body scrolls internally).
  const spaceBelow = window.innerHeight - r.bottom - 14;
  const spaceAbove = r.top - 14;
  const wantBelow = spaceBelow >= Math.min(300, spaceAbove) || spaceBelow >= 200;
  const maxHeight = Math.max(120, Math.min(300, wantBelow ? spaceBelow : spaceAbove));
  const top = wantBelow
    ? Math.min(r.bottom + 6, window.innerHeight - maxHeight - 8)
    : Math.max(8, r.top - maxHeight - 6);
  panelPos.value = { top, left, maxHeight };
}

function toggleOpen() {
  if (!open.value) {
    closeOpenMenu?.();
    closeOpenMenu = close;
    open.value = true;
    void nextTick(place);
  } else {
    close();
  }
}

function close() {
  open.value = false;
  if (closeOpenMenu === close) closeOpenMenu = null;
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') close();
}
window.addEventListener('keydown', onKeydown);
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  close(); // a stale teleported panel must not outlive its card
});

async function createAndAdd() {
  const name = newName.value.trim();
  if (!name || creating.value) return;
  creating.value = true;
  try {
    const id = await collections.create(name, [entryPayload.value]);
    if (id) newName.value = '';
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <button
    ref="triggerEl"
    class="coll-trigger"
    :class="{ 'coll-trigger--on': filedAnywhere, 'coll-trigger--compact': compact }"
    :aria-label="`File ${entry.name} into collections`"
    :title="filedAnywhere ? 'In your collections' : 'File into a collection'"
    @click.prevent.stop="toggleOpen"
    @mousedown.stop
    @pointerdown.stop
  >{{ filedAnywhere ? '⚑' : '⚐' }}</button>

  <Teleport to="body">
    <div v-if="open" class="coll-backdrop" @click.prevent.stop="close">
      <div
        class="coll-panel"
        :style="{ top: panelPos.top + 'px', left: panelPos.left + 'px', maxHeight: panelPos.maxHeight + 'px' }"
        @click.stop
      >
        <div class="coll-panel-title">{{ entry.name }}</div>

        <template v-if="collections.signedIn.value">
          <p v-if="collections.myCollections.value.length === 0" class="coll-empty">
            No collections yet — name your first one below.
          </p>
          <ul v-else class="coll-list">
            <li v-for="c in collections.myCollections.value" :key="c.id">
              <label class="coll-row">
                <input
                  type="checkbox"
                  :checked="memberOf.has(c.id)"
                  @change="collections.toggleEntry(c.id, entryPayload)"
                />
                <span class="coll-row-name">{{ c.name }}</span>
                <span class="coll-row-count">{{ c.entryCount }}</span>
              </label>
            </li>
          </ul>

          <form class="coll-new" @submit.prevent="createAndAdd">
            <input
              v-model="newName"
              class="coll-new-input"
              type="text"
              maxlength="80"
              placeholder="New collection…"
            />
            <button class="coll-new-btn" type="submit" :disabled="!newName.trim() || creating">Add</button>
          </form>

          <router-link class="coll-manage" to="/collections" @click="close">Manage collections →</router-link>
        </template>

        <template v-else>
          <p class="coll-empty">Collections need an account — they sync everywhere and can be shared with your table.</p>
          <button class="coll-new-btn coll-signin" @click="auth.openAuthModal(); close()">Sign in</button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.coll-trigger {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: none;
  border: none;
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  font-size: var(--text-base);
  cursor: pointer;
}
.coll-trigger:hover { color: var(--accent-gold); background: var(--bg-active); }
.coll-trigger--on { color: var(--accent-gold); }
.coll-trigger--compact { margin: -4px 0 -4px -4px; }
@media (pointer: coarse) { .coll-trigger { width: 40px; height: 40px; } }

.coll-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
}

.coll-panel {
  position: fixed;
  width: 260px;
  max-height: 300px;
  overflow-y: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-md);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  padding: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.coll-panel-title {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.coll-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.coll-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 6px 4px;
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  font-size: var(--text-sm);
  color: var(--text-primary);
}
.coll-row:hover { background: var(--bg-hover); }
.coll-row input { accent-color: var(--accent-gold); }
.coll-row-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.coll-row-count { font-size: var(--text-xs); color: var(--text-muted); }

.coll-empty {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  margin: 0;
}

.coll-new {
  display: flex;
  gap: var(--space-2);
}
.coll-new-input {
  flex: 1;
  min-width: 0;
  background: var(--bg-primary);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 6px 8px;
}
.coll-new-btn {
  background: var(--bg-active);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 6px 10px;
  cursor: pointer;
}
.coll-new-btn:hover:not(:disabled) { border-color: var(--accent-gold); }
.coll-new-btn:disabled { opacity: 0.5; cursor: default; }
.coll-signin { align-self: flex-start; }

.coll-manage {
  font-size: var(--text-xs);
  color: var(--text-secondary);
  text-decoration: none;
}
.coll-manage:hover { color: var(--accent-gold); }
</style>
