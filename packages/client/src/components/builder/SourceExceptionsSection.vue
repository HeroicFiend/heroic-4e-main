<script setup lang="ts">
/**
 * This character's per-entry source exceptions, in one place (t408qZfh: "Allow cherry-picking source
 * material"). Shown inside the Sources modal while the builder is open: the entries allowed though their book is off,
 * the ones banned though it is on, each with a remove button, and a search to allow or ban one more. The same switch
 * sits on an entry's preview in the builder (EntryDetailDrawer). Kept with the character (store `sourceExceptions`).
 */
import { ref, computed, watch, onUnmounted } from 'vue';
import { api, type ListItem } from '../../api/client.js';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { useBuilderSourceFilter } from '../../composables/useBuilderSourceFilter.js';
import { exceptionOf, exceptionCount, type SourceExceptionKind, type SourceExceptionEntry } from '../../utils/sourceExceptions.js';

const store = useBuilderV3Store();
const { isSourceBookExcluded } = useBuilderSourceFilter();

const allowed = computed(() => store.sourceExceptions.allow);
const banned = computed(() => store.sourceExceptions.ban);
const total = computed(() => exceptionCount(store.sourceExceptions));
const who = computed(() => (store.characterName?.trim() ? store.characterName.trim() : 'this character'));

const query = ref('');
const results = ref<ListItem[]>([]);
const searching = ref(false);
const searchError = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

watch(query, (q) => {
  if (timer) clearTimeout(timer);
  const text = q.trim();
  if (text.length < 2) { results.value = []; searching.value = false; return; }
  searching.value = true;
  timer = setTimeout(async () => {
    const mine = ++seq;
    try {
      const data = await api.search(text, { limit: 8 });
      if (mine !== seq) return;
      results.value = data.items.map(r => r.entry).filter(e => !String(e.id).startsWith('homebrew:'));
      searchError.value = false;
    } catch {
      if (mine === seq) { results.value = []; searchError.value = true; }
    } finally {
      if (mine === seq) searching.value = false;
    }
  }, 300);
});
onUnmounted(() => { if (timer) clearTimeout(timer); });

function kindOf(e: ListItem): SourceExceptionKind | null {
  return exceptionOf(store.sourceExceptions, { id: e.id, internalId: e.internalId });
}
function setKind(e: ListItem, kind: SourceExceptionKind): void {
  store.setSourceException(
    { id: e.id, internalId: e.internalId || null, name: e.name, category: e.category, sourceBook: e.sourceBook || null },
    kind === kindOf(e) ? null : kind,
  );
}
function remove(e: SourceExceptionEntry): void {
  store.setSourceException({ id: e.id, internalId: e.internalId }, null);
}
function catLabel(cat: string): string {
  return cat ? cat.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : '';
}
</script>

<template>
  <section class="sxs" data-testid="source-exceptions">
    <h3 class="sxs-title">
      Exceptions for {{ who }}
      <span v-if="total" class="sxs-count">{{ total }}</span>
    </h3>
    <p class="sxs-hint">
      Allow one entry from a book that is off, or ban one from a book that is on. Kept with the character; the book
      switches below are yours and apply everywhere.
    </p>

    <div v-if="allowed.length" class="sxs-list" data-testid="source-exceptions-allowed">
      <div class="sxs-list-head"><UiGlyph name="check" /> Allowed</div>
      <div v-for="e in allowed" :key="'a' + e.id" class="sxs-row">
        <span class="sxs-name">{{ e.name }}</span>
        <span class="sxs-meta">{{ catLabel(e.category) }}<template v-if="e.sourceBook"> · {{ e.sourceBook }}</template></span>
        <span v-if="e.sourceBook && !isSourceBookExcluded(e.sourceBook)" class="sxs-note" title="Its book is on, so this exception changes nothing right now">book is on</span>
        <button type="button" class="sxs-remove" :aria-label="`Remove the exception for ${e.name}`" title="Remove" @click="remove(e)"><UiGlyph name="x" /></button>
      </div>
    </div>
    <div v-if="banned.length" class="sxs-list" data-testid="source-exceptions-banned">
      <div class="sxs-list-head sxs-list-head--ban"><UiGlyph name="ban" /> Banned</div>
      <div v-for="e in banned" :key="'b' + e.id" class="sxs-row">
        <span class="sxs-name">{{ e.name }}</span>
        <span class="sxs-meta">{{ catLabel(e.category) }}<template v-if="e.sourceBook"> · {{ e.sourceBook }}</template></span>
        <button type="button" class="sxs-remove" :aria-label="`Remove the exception for ${e.name}`" title="Remove" @click="remove(e)"><UiGlyph name="x" /></button>
      </div>
    </div>
    <p v-if="!total" class="sxs-empty">No exceptions yet.</p>

    <input
      v-model="query"
      class="sxs-search"
      type="search"
      placeholder="Find an entry to allow or ban…"
      aria-label="Find an entry to allow or ban"
      data-testid="source-exceptions-search"
    />
    <div v-if="query.trim().length >= 2" class="sxs-results">
      <p v-if="searching && !results.length" class="sxs-empty">Searching…</p>
      <p v-else-if="searchError" class="sxs-empty">The search did not answer. Try again.</p>
      <p v-else-if="!results.length" class="sxs-empty">Nothing found.</p>
      <div v-for="e in results" :key="e.id" class="sxs-row">
        <span class="sxs-name">{{ e.name }}</span>
        <span class="sxs-meta">{{ catLabel(e.category) }}<template v-if="e.sourceBook"> · {{ e.sourceBook }}</template><template v-if="isSourceBookExcluded(e.sourceBook)"> (off)</template></span>
        <button type="button" class="sxs-btn" :class="{ 'is-on': kindOf(e) === 'allow' }" :aria-pressed="kindOf(e) === 'allow'" @click="setKind(e, 'allow')"><UiGlyph name="check" /> Allow</button>
        <button type="button" class="sxs-btn sxs-btn--ban" :class="{ 'is-on': kindOf(e) === 'ban' }" :aria-pressed="kindOf(e) === 'ban'" @click="setKind(e, 'ban')"><UiGlyph name="ban" /> Ban</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sxs {
  margin-bottom: var(--space-3); padding: var(--space-3); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md, var(--border-radius-sm)); background: var(--bg-surface);
}
.sxs-title { display: flex; align-items: center; gap: 8px; font-size: var(--text-sm); font-weight: 700; color: var(--text-primary); }
.sxs-count { color: var(--accent-blue); font-size: var(--text-xs); }
.sxs-hint { margin: 4px 0 var(--space-2); font-size: var(--text-xs); color: var(--text-muted); line-height: 1.5; }
.sxs-list { margin-bottom: var(--space-2); }
.sxs-list-head {
  display: flex; align-items: center; gap: 4px; font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--accent-green); padding-bottom: 2px; border-bottom: 1px solid var(--border-subtle);
}
.sxs-list-head--ban { color: var(--accent-red); }
.sxs-row { display: flex; align-items: center; gap: var(--space-2); min-height: 34px; font-size: var(--text-sm); }
@media (pointer: coarse) { .sxs-row { min-height: 44px; } }
.sxs-name { color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.sxs-meta { flex: 1; min-width: 0; color: var(--text-muted); font-size: var(--text-xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sxs-note { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }
.sxs-remove {
  display: flex; align-items: center; justify-content: center; width: 30px; height: 30px; flex-shrink: 0;
  background: none; border: none; border-radius: var(--border-radius-sm); color: var(--text-muted); cursor: pointer;
}
.sxs-remove:hover { color: var(--accent-red); background: var(--bg-hover); }
@media (pointer: coarse) { .sxs-remove { width: 44px; height: 44px; } }
.sxs-empty { font-size: var(--text-xs); color: var(--text-muted); margin: 2px 0 var(--space-2); }
.sxs-search {
  width: 100%; background: var(--bg-primary); border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm);
  color: var(--text-primary); font-size: var(--text-sm); padding: 6px 8px;
}
.sxs-results { margin-top: var(--space-1); }
.sxs-btn {
  display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; min-height: 28px; padding: 2px 8px;
  background: var(--bg-secondary); border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); font-size: var(--text-xs); cursor: pointer;
}
@media (pointer: coarse) { .sxs-btn { min-height: 40px; } }
.sxs-btn:hover { color: var(--text-primary); border-color: var(--accent-blue); }
.sxs-btn.is-on { color: var(--accent-green); border-color: var(--accent-green); }
.sxs-btn--ban.is-on { color: var(--accent-red); border-color: var(--accent-red); }
</style>
