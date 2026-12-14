<script setup lang="ts">
/** Session recaps — DM-authored "previously on…" entries; members get
 *  notified. Rendered as wiki text: [[NPC]] links jump to the journal,
 *  [[Compendium Thing]] opens the stat block. */
import { ref, onMounted } from 'vue';
import { addRecap, updateRecap, deleteRecap, listRecaps, fetchRecentLog, type SessionRecap } from '../../firebaseCampaigns.js';
import { buildRecapDraft } from '../../utils/recapDraft.js';
import { useCampaignWiki } from '../../composables/useCampaignWiki.js';
import { api } from '../../api/client.js';
import WikiText from '../common/WikiText.vue';
import EntryDetailModal from '../common/EntryDetailModal.vue';
import type { WikiLinkResolution } from '../../utils/wikiText.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';

const props = defineProps<{ campaignId: string; isDm: boolean }>();
const emit = defineEmits<{
  /** [[NPC]] clicked in a recap — the dashboard switches to the Journal
   *  tab with that entry expanded. */
  'open-journal': [entryId: string];
}>();

const recaps = ref<SessionRecap[]>([]);
const composing = ref(false);
const title = ref('');
const text = ref('');
const saving = ref(false);
const expandedId = ref<string | null>(null);

const wiki = useCampaignWiki(props.campaignId, props.isDm);

// A6: template a draft from the session log — counts and notable events
// only, nothing invented. The DM trims and adds the story.
const drafting = ref(false);
async function draftFromLog(): Promise<void> {
  if (drafting.value) return;
  drafting.value = true;
  try {
    const entries = await fetchRecentLog(props.campaignId);
    const draft = buildRecapDraft(entries);
    if (!draft.eventCount) return;
    if (text.value.trim() && !(await confirmDialog({ title: 'Replace the draft?', message: 'The text in the box is replaced by a new draft from the log.', confirmLabel: 'Replace' }))) return;
    text.value = draft.text;
    if (!title.value.trim()) {
      title.value = draft.fromSession ? 'Session recap' : 'Recap — recent adventures';
    }
    composing.value = true;
  } finally {
    drafting.value = false;
  }
}
const compendiumEntryId = ref<string | null>(null);

async function onWikiOpen(target: string, res: WikiLinkResolution) {
  if (res.kind === 'journal') {
    emit('open-journal', res.id);
    return;
  }
  if (res.kind === 'compendium') {
    compendiumEntryId.value = res.id;
    return;
  }
  if (res.kind === 'homebrew') {
    window.open(`/homebrew/${encodeURIComponent(res.packId)}/entry/${encodeURIComponent(res.entryId)}`, '_blank');
    return;
  }
  try {
    const data = await api.search(target, { mode: 'typeahead', limit: 5 });
    const hit = (data.items ?? []).map(i => i.entry)
      .find(e => e.name.toLowerCase() === target.toLowerCase());
    if (hit) compendiumEntryId.value = hit.id;
  } catch { /* offline */ }
}

/** Wiki names + this recap's own save-time compendium detections. */
function rulesFor(r: SessionRecap) {
  return [
    ...wiki.autoRules.value,
    ...(r.links ?? []).map(l => ({
      name: l.name, caseSensitive: true, fixed: { kind: 'compendium' as const, id: l.id },
    })),
  ];
}

onMounted(async () => {
  recaps.value = await listRecaps(props.campaignId).catch(() => []);
  void wiki.ensureLoaded();
});

const editingId = ref<string | null>(null);

async function save() {
  if (!text.value.trim()) return;
  saving.value = true;
  try {
    // Save-time compendium detection (fail-open when offline).
    let links: Array<{ name: string; id: string }> = [];
    try { links = (await api.detectEntryMentions(text.value)).links; } catch { /* plain save */ }
    const t = title.value.trim() || 'Session recap';
    if (editingId.value) {
      await updateRecap(props.campaignId, editingId.value, t, text.value.trim(), links);
    } else {
      await addRecap(props.campaignId, t, text.value.trim(), links);
    }
    title.value = ''; text.value = ''; composing.value = false; editingId.value = null;
    recaps.value = await listRecaps(props.campaignId);
  } finally { saving.value = false; }
}

function startEditRecap(r: SessionRecap) {
  editingId.value = r.id;
  title.value = r.title;
  text.value = r.text;
  composing.value = true;
}

async function removeRecap(id: string) {
  if (!(await confirmDialog({ title: 'Delete recap?', message: 'This permanently deletes the session recap.', confirmLabel: 'Delete' }))) return;
  await deleteRecap(props.campaignId, id);
  recaps.value = await listRecaps(props.campaignId);
}

function fmtDate(ts: unknown): string {
  const s = (ts as { seconds?: number })?.seconds;
  return s ? new Date(s * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}
</script>

<template>
  <div class="recaps">
    <div class="r-head">
      <h3>Session Recaps</h3>
      <button v-if="isDm && !composing" class="r-new" @click="composing = true">+ Write recap</button>
    </div>

    <div v-if="composing" class="r-composer">
      <input v-model="title" class="r-input" placeholder="Title — e.g. 'Session 12: The Iron Key turns'" maxlength="120" />
      <textarea v-model="text" class="r-textarea" rows="5" placeholder="Previously, on your campaign… (players get a notification)"></textarea>
      <div class="r-row">
        <button class="r-btn r-btn--primary" :disabled="saving || !text.trim()" @click="save">{{ saving ? 'Posting…' : 'Post recap' }}</button>
        <button class="r-btn" :disabled="drafting" title="Pre-fill from the session log: fights, close calls, XP, level ups" @click="draftFromLog"><UiGlyph v-if="!(drafting)" name="scroll-text" /> {{ drafting ? 'Reading log…' : 'Draft from log' }}</button>
        <button class="r-btn" @click="composing = false">Cancel</button>
      </div>
    </div>

    <p v-if="recaps.length === 0 && !composing" class="r-empty">
      {{ isDm ? 'No recaps yet — post a "previously on…" after each session.' : 'No session recaps yet.' }}
    </p>

    <div v-for="r in recaps" :key="r.id" class="r-entry">
      <button class="r-entry-head" @click="expandedId = expandedId === r.id ? null : r.id">
        <span class="r-title">{{ r.title }}</span>
        <span class="r-date">{{ fmtDate(r.createdAt) }}</span>
        <span class="r-arrow">{{ expandedId === r.id ? '▾' : '▸' }}</span>
      </button>
      <div v-if="expandedId === r.id" class="r-text">
        <WikiText :text="r.text" :resolver="wiki.resolverFor(r)" :auto-rules="rulesFor(r)" @open="onWikiOpen" />
        <div v-if="isDm" class="r-actions">
          <button class="r-btn" @click="startEditRecap(r)">Edit</button>
          <button class="r-btn r-btn--danger" @click="removeRecap(r.id)">Delete</button>
        </div>
      </div>
    </div>

    <EntryDetailModal
      v-if="compendiumEntryId"
      :entry-id="compendiumEntryId"
      @close="compendiumEntryId = null"
      @navigate="id => compendiumEntryId = id"
    />
  </div>
</template>

<style scoped>
.recaps { display: flex; flex-direction: column; gap: 8px; margin-bottom: 18px; }
.r-head { display: flex; align-items: center; justify-content: space-between; }
.r-head h3 { margin: 0; }
.r-new {
  padding: 4px 12px; background: none;
  border: 1px solid var(--accent-gold, #c9a227); border-radius: var(--border-radius);
  color: var(--accent-gold, #c9a227); font-size: var(--text-sm); cursor: pointer;
}
.r-composer { display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 1px solid var(--accent-gold, #c9a227); border-radius: var(--border-radius-md); }
.r-input, .r-textarea {
  background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  padding: 6px 8px; font-size: var(--text-sm); font-family: inherit;
}
.r-textarea { resize: vertical; }
.r-row { display: flex; gap: 6px; }
.r-btn { padding: 4px 12px; background: none; border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius); color: var(--text-muted, #999); font-size: var(--text-sm); cursor: pointer; }
.r-btn--primary { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.r-btn--danger:hover { border-color: var(--accent-red); color: var(--accent-red); }
.r-actions { display: flex; gap: 6px; margin-top: 8px; }
.r-empty { color: var(--text-muted, #999); font-size: var(--text-sm); margin: 0; }
.r-entry { border: 1px solid var(--border-primary, #2a2a2e); border-radius: var(--border-radius-md); overflow: hidden; }
.r-entry-head {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 8px 12px; background: none; border: none;
  color: var(--text-primary, #e8e6e1); font-size: var(--text-base); cursor: pointer; text-align: left;
}
.r-entry-head:hover { background: var(--bg-hover, #222226); }
.r-title { flex: 1; font-weight: 600; }
.r-date { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.r-arrow { color: var(--text-muted, #777); }
.r-text { white-space: pre-wrap; font-size: var(--text-sm); color: var(--text-secondary, #cbcbc9); margin: 0; padding: 0 12px 10px; }
</style>
