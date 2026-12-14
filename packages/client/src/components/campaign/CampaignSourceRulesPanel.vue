<script setup lang="ts">
/**
 * 0.8.365 (t408qZfh — "allow or ban things for the campaign"): the campaign's allowed sources and its
 * per-entry exceptions. Kept at campaigns/{cid}/settings/sources (the DM team writes, members read); every character
 * linked to the campaign reads them in the builder (offered / not offered, with a note that it is the campaign's
 * rule) and the sheet flags a taken entry the campaign bans. utils/campaignSourceRules.ts has the merge rule.
 */
import { ref, computed, onMounted } from 'vue';
import { api, type SourceBook } from '../../api/client.js';
import { BOOK_TYPE_GROUPS } from '../../composables/useSourceFilter.js';
import { loadCampaignSourceRules, saveCampaignSourceRules } from '../../firebaseCampaigns.js';
import { emptyCampaignSourceRules, type CampaignSourceRules } from '../../utils/campaignSourceRules.js';
import { setException, exceptionOf, type SourceExceptionKind } from '../../utils/sourceExceptions.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{ campaignId: string }>();
const emit = defineEmits<{ (e: 'saved'): void }>();
const auth = useAuthStore();

const rules = ref<CampaignSourceRules>(emptyCampaignSourceRules());
const books = ref<SourceBook[]>([]);
const loading = ref(true);
const saving = ref(false);
const failed = ref(false);
const bookQuery = ref('');
const showBooks = ref(false);

onMounted(async () => {
  try {
    const [r, list] = await Promise.all([
      loadCampaignSourceRules(props.campaignId),
      api.getSources().catch(() => [] as SourceBook[]),
    ]);
    rules.value = r;
    books.value = list.filter(b => !b.isHomebrew);
  } finally {
    loading.value = false;
  }
});

const off = computed(() => new Set(rules.value.excludedBooks));
const groups = computed(() => {
  const q = bookQuery.value.trim().toLowerCase();
  return BOOK_TYPE_GROUPS.map(g => ({
    ...g,
    books: books.value
      .filter(b => (b.bookType?.toLowerCase() ?? 'other') === g.key || (g.key === 'other' && !BOOK_TYPE_GROUPS.some(x => x.key === (b.bookType?.toLowerCase() ?? 'other'))))
      .filter(b => !q || b.name.toLowerCase().includes(q) || (b.abbreviation ?? '').toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name)),
  })).filter(g => g.books.length);
});

async function write(next: CampaignSourceRules): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const before = rules.value;
  rules.value = next;
  saving.value = true;
  failed.value = false;
  try {
    await saveCampaignSourceRules(props.campaignId, next, uid);
    emit('saved');
  } catch {
    rules.value = before;
    failed.value = true;
  } finally {
    saving.value = false;
  }
}

function toggleBook(name: string): void {
  const s = new Set(rules.value.excludedBooks);
  if (s.has(name)) s.delete(name); else s.add(name);
  void write({ ...rules.value, excludedBooks: [...s] });
}
function setGroup(names: string[], allowed: boolean): void {
  const s = new Set(rules.value.excludedBooks);
  for (const n of names) { if (allowed) s.delete(n); else s.add(n); }
  void write({ ...rules.value, excludedBooks: [...s] });
}

// ── Exceptions: find an entry, allow or ban it ──
interface Hit { id: string; internalId: string | null; name: string; category: string; sourceBook: string | null }
const entryQuery = ref('');
const hits = ref<Hit[]>([]);
const searching = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
function onEntryInput(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { void runSearch(); }, 300);
}
async function runSearch(): Promise<void> {
  const q = entryQuery.value.trim();
  if (q.length < 2) { hits.value = []; return; }
  searching.value = true;
  try {
    const res = await api.search(q, { mode: 'typeahead', limit: 10 });
    if (q !== entryQuery.value.trim()) return;
    hits.value = res.items.map(r => ({
      id: r.entry.id, internalId: r.entry.internalId ?? null, name: r.entry.name,
      category: r.entry.category, sourceBook: r.entry.sourceBook || null,
    }));
  } catch {
    hits.value = [];
  } finally {
    searching.value = false;
  }
}
function kindOf(h: Hit): SourceExceptionKind | null {
  return exceptionOf({ allow: rules.value.allow, ban: rules.value.ban }, h);
}
function setKind(h: Hit, kind: SourceExceptionKind | null): void {
  const ex = setException({ allow: rules.value.allow, ban: rules.value.ban }, h, kind);
  void write({ ...rules.value, allow: ex.allow, ban: ex.ban });
}
const exceptionRows = computed(() => [
  ...rules.value.ban.map(e => ({ e, kind: 'ban' as const })),
  ...rules.value.allow.map(e => ({ e, kind: 'allow' as const })),
].sort((a, b) => a.e.name.localeCompare(b.e.name)));
</script>

<template>
  <div class="csr" data-testid="campaign-source-rules">
    <div class="group-header">
      <h4>Sources and exceptions</h4>
      <p class="group-desc">
        Which books this campaign uses, and single entries you allow or ban. Every character linked to the campaign
        reads these in the builder (with a note that it is the campaign's rule), and a sheet says when something it
        took is banned. A player's own Sources choices and exceptions still apply on top; they cannot lift your bans
        or your switched-off books.
      </p>
      <span v-if="saving" class="csr-status">Saving…</span>
      <span v-else-if="failed" class="csr-status csr-status--bad">Couldn't save. Check your connection and that you still run this campaign.</span>
    </div>

    <p v-if="loading" class="group-desc">Loading…</p>
    <template v-else>
      <div class="csr-books">
        <button type="button" class="csr-link" :aria-expanded="showBooks" data-testid="campaign-books-toggle" @click="showBooks = !showBooks">
          <UiGlyph :name="showBooks ? 'chevron-down' : 'chevron-right'" />
          Allowed books: {{ off.size ? `${books.length - [...off].filter(n => books.some(b => b.name === n)).length} of ${books.length}` : 'all' }}
        </button>
        <div v-if="showBooks" class="csr-book-list">
          <input v-model="bookQuery" type="search" class="csr-input" placeholder="Find a book" aria-label="Find a book" />
          <div v-for="g in groups" :key="g.key" class="csr-book-group">
            <div class="csr-book-group-head">
              <span>{{ g.label }}</span>
              <button type="button" class="csr-mini" @click="setGroup(g.books.map(b => b.name), true)">Allow all</button>
              <button type="button" class="csr-mini" @click="setGroup(g.books.map(b => b.name), false)">Allow none</button>
            </div>
            <label v-for="b in g.books" :key="b.id" class="csr-book">
              <input type="checkbox" :checked="!off.has(b.name)" :data-testid="`campaign-book-${b.name}`" @change="toggleBook(b.name)" />
              <span>{{ b.name }}</span>
            </label>
          </div>
        </div>
      </div>

      <div class="csr-ex">
        <input v-model="entryQuery" type="search" class="csr-input" placeholder="Find an entry to allow or ban (a feat, power, item…)"
               aria-label="Find an entry to allow or ban" data-testid="campaign-exception-search" @input="onEntryInput" />
        <ul v-if="hits.length" class="csr-hits">
          <li v-for="h in hits" :key="h.id" class="csr-row">
            <span class="csr-name">{{ h.name }} <span class="csr-meta">{{ h.category }}<template v-if="h.sourceBook"> · {{ h.sourceBook }}</template></span></span>
            <button type="button" class="csr-btn" :class="{ 'is-on': kindOf(h) === 'allow' }" :aria-pressed="kindOf(h) === 'allow'"
                    data-testid="campaign-exception-allow" @click="setKind(h, kindOf(h) === 'allow' ? null : 'allow')"><UiGlyph name="check" /> Allow</button>
            <button type="button" class="csr-btn csr-btn--ban" :class="{ 'is-on': kindOf(h) === 'ban' }" :aria-pressed="kindOf(h) === 'ban'"
                    data-testid="campaign-exception-ban" @click="setKind(h, kindOf(h) === 'ban' ? null : 'ban')"><UiGlyph name="ban" /> Ban</button>
          </li>
        </ul>
        <p v-else-if="searching" class="group-desc">Searching…</p>
        <ul v-if="exceptionRows.length" class="csr-list" data-testid="campaign-exception-list">
          <li v-for="r in exceptionRows" :key="r.kind + r.e.id" class="csr-row">
            <span class="csr-kind" :class="`csr-kind--${r.kind}`">{{ r.kind === 'ban' ? 'Banned' : 'Allowed' }}</span>
            <span class="csr-name">{{ r.e.name }} <span class="csr-meta">{{ r.e.category }}<template v-if="r.e.sourceBook"> · {{ r.e.sourceBook }}</template></span></span>
            <button type="button" class="csr-btn" :aria-label="`Remove the exception for ${r.e.name}`" @click="setKind(r.e, null)"><UiGlyph name="x" /> Remove</button>
          </li>
        </ul>
        <p v-else class="group-desc">No exceptions yet.</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.csr { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border-primary, #2a2d35); display: flex; flex-direction: column; gap: 10px; }
.group-header h4 { margin: 0; font-size: var(--text-base); font-weight: 700; color: var(--text-primary); }
.group-desc { margin: 2px 0 0; font-size: var(--text-xs); color: var(--text-muted); }
.csr-status { font-size: var(--text-xs); color: var(--text-muted); }
.csr-status--bad { color: var(--accent-red); }
.csr-link { display: inline-flex; align-items: center; gap: 4px; min-height: 28px; background: none; border: none; padding: 0; color: var(--text-primary); font-size: var(--text-sm); font-weight: 600; cursor: pointer; }
.csr-book-list { display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto; padding: 8px; border: 1px solid var(--border-subtle); border-radius: var(--border-radius); }
.csr-book-group-head { display: flex; align-items: center; gap: 8px; font-size: var(--text-xs); font-weight: 700; color: var(--text-secondary); margin-bottom: 4px; }
.csr-book { display: flex; align-items: center; gap: 6px; min-height: 28px; font-size: var(--text-sm); color: var(--text-primary); cursor: pointer; }
.csr-input { width: 100%; padding: 6px 8px; min-height: 32px; background: var(--bg-surface); border: 1px solid var(--border-color, #444); border-radius: var(--border-radius); color: var(--text-primary); font-size: var(--text-sm); }
.csr-hits, .csr-list { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.csr-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: var(--text-sm); }
.csr-name { flex: 1; min-width: 160px; color: var(--text-primary); }
.csr-meta { color: var(--text-muted); font-size: var(--text-xs); }
.csr-kind { font-size: var(--text-xs); font-weight: 700; border: 1px solid currentColor; border-radius: var(--border-radius-sm); padding: 0 6px; }
.csr-kind--ban { color: var(--accent-red); }
.csr-kind--allow { color: var(--accent-green); }
.csr-btn, .csr-mini {
  display: inline-flex; align-items: center; gap: 4px; min-height: 28px; padding: 2px 8px;
  background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); font-size: var(--text-xs); cursor: pointer;
}
.csr-mini { min-height: 24px; }
@media (pointer: coarse) { .csr-btn, .csr-mini { min-height: 40px; padding: 4px 12px; } }
.csr-btn:hover, .csr-mini:hover { color: var(--text-primary); border-color: var(--accent-blue); }
.csr-btn.is-on { color: var(--accent-green); border-color: var(--accent-green); }
.csr-btn--ban.is-on { color: var(--accent-red); border-color: var(--accent-red); }
</style>
