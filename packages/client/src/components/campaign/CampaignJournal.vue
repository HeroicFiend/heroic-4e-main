<script setup lang="ts">
/**
 * Campaign journal — NPCs, locations, quests, lore — now a WIKI:
 * [[links]] between entries with autocomplete, backlinks ("mentioned in"),
 * red stub links that create pages, aliases, and compendium fallback —
 * a stub that matches a real power/item/monster opens its stat block.
 */
import { ref, computed, onMounted, nextTick } from 'vue';
import {
  saveJournalEntry, deleteJournalEntry,
  type JournalEntry, type JournalCategory,
} from '../../firebaseCampaigns.js';
import { useCampaignWiki } from '../../composables/useCampaignWiki.js';
import { api } from '../../api/client.js';
import WikiText from '../common/WikiText.vue';
import EntryDetailModal from '../common/EntryDetailModal.vue';
import { extractWikiLinks, type WikiLinkResolution } from '../../utils/wikiText.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  campaignId: string;
  isDm: boolean;
  /** Expand + scroll to this entry on mount (recap link → journal tab). */
  focusEntryId?: string | null;
}>();

const CATEGORIES: Array<{ id: JournalCategory; label: string; icon: string }> = [
  { id: 'npc', label: 'NPCs', icon: '🧙' },
  { id: 'location', label: 'Places', icon: '🏰' },
  { id: 'quest', label: 'Quests', icon: '📜' },
  { id: 'lore', label: 'Lore', icon: '📖' },
  { id: 'other', label: 'Other', icon: '🗂' },
];

const wiki = useCampaignWiki(props.campaignId, props.isDm);
const { entries, loading, resolver } = wiki;
const filter = ref<JournalCategory | ''>('');
const expandedId = ref<string | null>(null);

// Editor
const editing = ref(false);
const editId = ref<string | undefined>(undefined);
const editTitle = ref('');
const editCategory = ref<JournalCategory>('npc');
const editText = ref('');
const editAliases = ref('');
const editVisible = ref(true);
const editAutoLink = ref(true);
const saving = ref(false);
const textareaRef = ref<HTMLTextAreaElement | null>(null);

const filtered = computed(() =>
  filter.value ? entries.value.filter(e => e.category === filter.value) : entries.value);

onMounted(async () => {
  await wiki.reload();
  if (props.focusEntryId) {
    filter.value = '';
    expandedId.value = props.focusEntryId;
    await nextTick();
    document.querySelector(`[data-journal-id="${props.focusEntryId}"]`)?.scrollIntoView({ block: 'nearest' });
  }
});

function startNew(prefillTitle = '') {
  editId.value = undefined;
  editTitle.value = prefillTitle;
  editCategory.value = filter.value || 'npc';
  editText.value = '';
  editAliases.value = '';
  editVisible.value = true;
  editAutoLink.value = true;
  editing.value = true;
}

function startEdit(e: JournalEntry) {
  editId.value = e.id;
  editTitle.value = e.title;
  editCategory.value = e.category;
  editText.value = e.text;
  editAliases.value = (e.aliases ?? []).join(', ');
  editVisible.value = e.visibleToPlayers;
  editAutoLink.value = !e.noAutoLink;
  editing.value = true;
}

async function save() {
  if (!editTitle.value.trim()) return;
  saving.value = true;
  try {
    // Compendium mention detection at save time — the server scans the
    // text for real entry names ("Deathcut Armor" links itself, no
    // brackets needed). Fail-open: offline just means no term links.
    let links: Array<{ name: string; id: string }> = [];
    try {
      const detected = await api.detectEntryMentions(editText.value);
      links = detected.links;
    } catch { /* offline / API down — plain save */ }
    await saveJournalEntry(props.campaignId, {
      id: editId.value,
      title: editTitle.value.trim(),
      category: editCategory.value,
      text: editText.value,
      visibleToPlayers: editVisible.value,
      aliases: editAliases.value.split(',').map(a => a.trim()).filter(Boolean),
      links,
      noAutoLink: !editAutoLink.value,
    });
    editing.value = false;
    await wiki.reload();
  } finally { saving.value = false; }
}

async function remove(id: string) {
  if (!(await confirmDialog({ title: 'Delete journal entry?', message: 'This permanently deletes the entry and its links.', confirmLabel: 'Delete' }))) return;
  await deleteJournalEntry(props.campaignId, id);
  await wiki.reload();
}

// Homebrew suggestions carry compendium-ish categories ('power', 'race',
// …), not journal categories — give the common ones their own icons so
// the autocomplete reads at a glance.
const HOMEBREW_CAT_ICONS: Record<string, string> = {
  power: '⚡', feat: '🎖', race: '🧬', class: '🛡', item: '💎', weapon: '⚔',
  armor: '🛡', gear: '🎒', monster: '👹', ritual: '🕯', theme: '🎭',
  'paragon-path': '⭐', 'epic-destiny': '🌟', background: '📜',
};
const catMeta = (c: JournalCategory | string) =>
  CATEGORIES.find(x => x.id === c)
  ?? (HOMEBREW_CAT_ICONS[c] ? { id: 'other' as JournalCategory, label: c, icon: HOMEBREW_CAT_ICONS[c] } : CATEGORIES[4]);

/** Wanted pages (DM): [[targets]] no page or compendium entry answers —
 *  the wiki telling you what to write next. Click creates the page. */
const wantedPages = computed(() => {
  if (!props.isDm) return [];
  const known = new Set(wiki.suggestions.value.map(s => s.name.toLowerCase()));
  const wanted = new Map<string, string>();
  for (const e of entries.value) {
    const terms = new Set((e.links ?? []).map(l => l.name.toLowerCase()));
    for (const t of extractWikiLinks(e.text)) {
      const k = t.toLowerCase();
      if (!known.has(k) && !terms.has(k) && !wanted.has(k)) wanted.set(k, t);
    }
  }
  return [...wanted.values()].slice(0, 12);
});

// ── Wiki link handling ───────────────────────────────────────
const compendiumEntryId = ref<string | null>(null);

async function onWikiOpen(target: string, res: WikiLinkResolution) {
  if (res.kind === 'journal') {
    filter.value = '';
    expandedId.value = res.id;
    await nextTick();
    document.querySelector(`[data-journal-id="${res.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return;
  }
  if (res.kind === 'compendium') {
    // Pre-resolved at save time — straight to the stat block.
    compendiumEntryId.value = res.id;
    return;
  }
  if (res.kind === 'homebrew') {
    // Subscribed pack content — its entry view page has the full write-up.
    window.open(`/homebrew/${encodeURIComponent(res.packId)}/entry/${encodeURIComponent(res.entryId)}`, '_blank');
    return;
  }
  // Stub: maybe it's a real compendium thing — [[Deathcut Armor]] in a
  // note should open the actual stat block.
  try {
    const data = await api.search(target, { mode: 'typeahead', limit: 5 });
    const hit = (data.items ?? []).map(i => i.entry)
      .find(e => e.name.toLowerCase() === target.toLowerCase());
    if (hit) { compendiumEntryId.value = hit.id; return; }
  } catch { /* offline — fall through */ }
  // Not compendium either: the Obsidian loop — DM click creates the page.
  if (props.isDm) startNew(target);
}

// ── [[ autocomplete in the editor ────────────────────────────
const acOpen = ref(false);
const acFragment = ref('');
const acStart = ref(0); // index just after '[['

const acMatches = computed(() => {
  if (!acOpen.value) return [];
  const frag = acFragment.value.toLowerCase();
  return wiki.suggestions.value
    .filter(s => s.name.toLowerCase().includes(frag))
    .slice(0, 8);
});

function onEditorInput() {
  const el = textareaRef.value;
  if (!el) return;
  const caret = el.selectionStart ?? 0;
  const before = editText.value.slice(0, caret);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx === -1 || before.slice(openIdx).includes(']]')) {
    acOpen.value = false;
    return;
  }
  const frag = before.slice(openIdx + 2);
  if (frag.includes('\n') || frag.length > 60) { acOpen.value = false; return; }
  acStart.value = openIdx + 2;
  acFragment.value = frag;
  acOpen.value = true;
}

function acPick(name: string) {
  const el = textareaRef.value;
  const caret = el?.selectionStart ?? acStart.value + acFragment.value.length;
  editText.value = editText.value.slice(0, acStart.value) + name + ']]' + editText.value.slice(caret);
  acOpen.value = false;
  void nextTick(() => {
    el?.focus();
    const pos = acStart.value + name.length + 2;
    el?.setSelectionRange(pos, pos);
  });
}
</script>

<template>
  <div class="journal">
    <div class="j-toolbar">
      <div class="j-filters">
        <button class="j-chip" :class="{ active: filter === '' }" @click="filter = ''">All</button>
        <button
          v-for="c in CATEGORIES" :key="c.id"
          class="j-chip" :class="{ active: filter === c.id }"
          @click="filter = filter === c.id ? '' : c.id"
        ><UiGlyph :glyph="c.icon" /> {{ c.label }}</button>
      </div>
      <button v-if="isDm" class="j-new" @click="startNew()">+ New Entry</button>
    </div>

    <!-- Wanted pages: links waiting for their page to exist -->
    <div v-if="wantedPages.length > 0" class="j-wanted">
      <span class="j-wanted-label">Wanted pages:</span>
      <button
        v-for="w in wantedPages" :key="w"
        class="j-wanted-chip" type="button"
        :title="`Linked somewhere but doesn't exist yet — create '${w}'`"
        @click="startNew(w)"
      >{{ w }}</button>
    </div>

    <!-- Editor -->
    <div v-if="editing" class="j-editor">
      <div class="j-editor-row">
        <input v-model="editTitle" class="j-input" placeholder="Title — e.g. 'Sarissa the Fence'" maxlength="120" />
        <select v-model="editCategory" class="j-select">
          <option v-for="c in CATEGORIES" :key="c.id" :value="c.id">{{ c.label }}</option>
        </select>
      </div>
      <div class="j-textarea-wrap">
        <textarea
          ref="textareaRef" v-model="editText" class="j-textarea" rows="6"
          placeholder="What the table knows… Link with [[Name]] — other entries, or anything in the compendium. **bold**, *italic*, # headings, - bullets."
          @input="onEditorInput"
          @keydown.escape="acOpen = false"
        ></textarea>
        <div v-if="acOpen && acMatches.length > 0" class="j-ac">
          <button
            v-for="s in acMatches" :key="s.id + s.name"
            class="j-ac-item" type="button"
            @mousedown.prevent="acPick(s.name)"
          ><UiGlyph :glyph="catMeta(s.category).icon" /> {{ s.name }}</button>
        </div>
      </div>
      <input
        v-model="editAliases" class="j-input" maxlength="240"
        placeholder="Aliases (comma-separated) — other names that link here, e.g. 'The Broker, Old Kav'"
      />
      <div class="j-editor-row">
        <label class="j-visible">
          <input type="checkbox" v-model="editVisible" />
          Visible to players
        </label>
        <label class="j-visible" title="Plain mentions of known names (wiki pages, compendium entries) become links automatically">
          <input type="checkbox" v-model="editAutoLink" />
          Auto-link names
        </label>
        <span class="j-spacer"></span>
        <button class="j-btn j-btn--primary" :disabled="saving || !editTitle.trim()" @click="save">{{ saving ? 'Saving…' : 'Save entry' }}</button>
        <button class="j-btn" @click="editing = false">Cancel</button>
      </div>
    </div>

    <div v-if="loading" class="j-empty">Loading journal…</div>
    <div v-else-if="filtered.length === 0" class="j-empty">
      {{ isDm ? 'Nothing here yet — record the NPCs, places, and quests your table meets.' : 'The DM hasn\'t shared any journal entries yet.' }}
    </div>

    <div v-for="e in filtered" :key="e.id" class="j-entry" :class="{ 'j-entry--hidden': !e.visibleToPlayers }" :data-journal-id="e.id">
      <button class="j-entry-head" @click="expandedId = expandedId === e.id ? null : e.id">
        <span class="j-entry-icon"><UiGlyph :glyph="catMeta(e.category).icon" /></span>
        <span class="j-entry-title">{{ e.title }}</span>
        <span v-if="e.aliases?.length" class="j-aliases" :title="`Also links as: ${e.aliases.join(', ')}`">aka {{ e.aliases[0] }}{{ e.aliases.length > 1 ? ` +${e.aliases.length - 1}` : '' }}</span>
        <span v-if="isDm && !e.visibleToPlayers" class="j-secret" title="Players can't see this"><UiGlyph name="eye-off" /> DM only</span>
        <span class="j-arrow">{{ expandedId === e.id ? '▾' : '▸' }}</span>
      </button>
      <div v-if="expandedId === e.id" class="j-entry-body">
        <img v-if="e.imageDataUrl" :src="safeImageUrl(e.imageDataUrl) ?? undefined" class="j-entry-image" alt="" loading="lazy" />
        <WikiText v-if="e.text" :text="e.text" :resolver="wiki.resolverFor(e)" :auto-rules="wiki.rulesFor(e)" @open="onWikiOpen" />
        <p v-else class="j-text">(no notes yet)</p>
        <div v-if="wiki.backlinksFor(e).length > 0" class="j-backlinks">
          <span class="j-backlinks-label">Mentioned in:</span>
          <button
            v-for="b in wiki.backlinksFor(e)" :key="b.id"
            class="j-backlink" type="button"
            @click="onWikiOpen(b.title, { kind: 'journal', id: b.id })"
          ><UiGlyph :glyph="catMeta(b.category).icon" /> {{ b.title }}</button>
        </div>
        <div v-if="isDm" class="j-entry-actions">
          <button class="j-btn" @click="startEdit(e)">Edit</button>
          <button class="j-btn j-btn--danger" @click="remove(e.id)">Delete</button>
        </div>
      </div>
    </div>

    <!-- [[Compendium Thing]] in a note → the real stat block -->
    <EntryDetailModal
      v-if="compendiumEntryId"
      :entry-id="compendiumEntryId"
      @close="compendiumEntryId = null"
      @navigate="id => compendiumEntryId = id"
    />
  </div>
</template>

<style scoped>
.journal { display: flex; flex-direction: column; gap: 8px; }
.j-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.j-filters { display: flex; gap: 4px; flex-wrap: wrap; }
.j-chip {
  padding: 3px 10px; background: none;
  border: 1px solid var(--border-primary, #333); border-radius: 999px;
  color: var(--text-muted, #999); font-size: var(--text-xs); cursor: pointer;
}
.j-chip.active { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.j-new {
  padding: 4px 12px; background: none;
  border: 1px solid var(--accent-gold, #c9a227); border-radius: var(--border-radius);
  color: var(--accent-gold, #c9a227); font-size: var(--text-sm); cursor: pointer;
}
.j-editor {
  display: flex; flex-direction: column; gap: 6px;
  padding: 10px; border: 1px solid var(--accent-gold, #c9a227); border-radius: var(--border-radius-md);
}
.j-editor-row { display: flex; gap: 6px; align-items: center; }
.j-input, .j-select, .j-textarea {
  background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  padding: 6px 8px; font-size: var(--text-sm); font-family: inherit;
}
.j-input { flex: 1; }
.j-textarea { resize: vertical; }
.j-visible { display: flex; gap: 6px; align-items: center; font-size: var(--text-sm); color: var(--text-muted, #999); }
.j-visible input { accent-color: var(--accent-gold, #c9a227); }
.j-spacer { flex: 1; }
.j-btn {
  padding: 4px 12px; background: none;
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  color: var(--text-muted, #999); font-size: var(--text-sm); cursor: pointer;
}
.j-btn--primary { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.j-btn--danger:hover { border-color: var(--accent-red); color: var(--accent-red); }
.j-empty { color: var(--text-muted, #999); font-size: var(--text-sm); padding: 12px 4px; }
.j-entry { border: 1px solid var(--border-primary, #2a2a2e); border-radius: var(--border-radius-md); overflow: hidden; }
.j-entry--hidden { opacity: 0.85; border-style: dashed; }
.j-entry-head {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 8px 12px; background: none; border: none;
  color: var(--text-primary, #e8e6e1); font-size: var(--text-base); cursor: pointer; text-align: left;
}
.j-entry-head:hover { background: var(--bg-hover, #222226); }
.j-entry-title { flex: 1; font-weight: 600; }
.j-secret { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.j-arrow { color: var(--text-muted, #777); }
.j-entry-body { padding: 0 12px 10px; }
.j-text { white-space: pre-wrap; font-size: var(--text-sm); color: var(--text-secondary, #cbcbc9); margin: 0 0 8px; }
.j-entry-actions { display: flex; gap: 6px; margin-top: 8px; }

.j-aliases { font-size: var(--text-2xs); color: var(--text-muted, #888); font-style: italic; }

.j-wanted { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.j-wanted-label { font-size: var(--text-2xs); color: var(--text-muted, #888); text-transform: uppercase; letter-spacing: 0.04em; }
.j-wanted-chip {
  padding: 2px 8px; background: none;
  border: 1px dashed var(--accent-red, #d95b5b); border-radius: 999px;
  color: var(--accent-red, #d95b5b); font-size: var(--text-xs); cursor: pointer;
}
.j-wanted-chip:hover { background: color-mix(in srgb, var(--accent-red, #d95b5b) 10%, transparent); }

.j-textarea-wrap { position: relative; display: flex; flex-direction: column; }
.j-textarea-wrap .j-textarea { width: 100%; }
.j-ac {
  position: absolute; left: 8px; bottom: 6px; z-index: 20;
  display: flex; flex-direction: column;
  background: var(--bg-secondary, #1b1b1e);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
  max-height: 220px; overflow-y: auto; min-width: 220px;
}
.j-ac-item {
  padding: 6px 10px; background: none; border: none; text-align: left;
  color: var(--text-primary, #e8e6e1); font-size: var(--text-sm); cursor: pointer;
}
.j-ac-item:hover { background: var(--bg-hover, #222226); }
@media (pointer: coarse) { .j-ac-item { min-height: 40px; } }

.j-backlinks {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  margin: 8px 0 0; padding-top: 8px;
  border-top: 1px solid var(--border-subtle, #2a2a2e);
}
.j-backlinks-label { font-size: var(--text-2xs); color: var(--text-muted, #888); text-transform: uppercase; letter-spacing: 0.04em; }
.j-backlink {
  padding: 2px 8px; background: none;
  border: 1px solid var(--border-primary, #333); border-radius: 999px;
  color: var(--text-secondary, #cbcbc9); font-size: var(--text-xs); cursor: pointer;
}
.j-backlink:hover { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.j-entry-image { max-width: min(100%, 420px); border-radius: var(--border-radius); border: 1px solid var(--border-primary); display: block; margin-bottom: var(--space-2); }
</style>
