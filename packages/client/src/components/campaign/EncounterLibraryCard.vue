<script setup lang="ts">
/**
 * Encounter Library — the DM's prep library (encounter templates + skill
 * challenges) surfaced on the campaign dashboard.
 *
 * Prep docs are PER-USER (SavedPrepDoc, owner-only): this lists the CURRENT
 * user's library, so the owner and a co-DM each see their own prep here.
 * Instantiation stays where it already works — the VTT's Encounter panel
 * ("Load saved…") and the session skill-challenge panel — this card is
 * management + visibility: see, rename, duplicate, delete, and jump to the
 * builder or the VTT to run one.
 */
import { ref, computed, onMounted } from 'vue';
import {
  listPrepDocs, savePrepDoc, deletePrepDoc,
  useFirebaseAuth, type SavedPrepDoc,
} from '../../firebase.js';
import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog.js';
import { prepOpenQuery, olderCopyIds, duplicateGroups, prepDocMillis } from '../../utils/prepDocIdentity.js';

const props = defineProps<{
  campaignId: string;
  /** Owner or co-DM — players don't see the card. */
  canDm: boolean;
}>();

const { currentUser } = useFirebaseAuth();
const encounters = ref<SavedPrepDoc[]>([]);
const challenges = ref<SavedPrepDoc[]>([]);
const loading = ref(false);
const error = ref('');
const busyId = ref<string | null>(null);

async function load() {
  const uid = currentUser.value?.uid;
  if (!uid || !props.canDm) return;
  loading.value = true;
  error.value = '';
  try {
    [encounters.value, challenges.value] = await Promise.all([
      listPrepDocs(uid, 'encounter'),
      listPrepDocs(uid, 'skillChallenge'),
    ]);
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load your library.';
  } finally {
    loading.value = false;
  }
}
onMounted(load);

/** Encounter meta from the payload roster: monster count + total XP. */
function encounterMeta(d: SavedPrepDoc): string {
  const roster = (d.payload?.roster ?? []) as Array<{ qty?: number; xp?: number; level?: number }>;
  const count = roster.reduce((s, r) => s + (r.qty ?? 1), 0);
  const xp = roster.reduce((s, r) => s + (r.xp ?? 0) * (r.qty ?? 1), 0);
  const bits = [`${count} monster${count === 1 ? '' : 's'}`];
  if (xp > 0) bits.push(`${xp} XP`);
  const pl = d.payload?.partyLevel;
  if (typeof pl === 'number') bits.push(`party L${pl}`);
  return bits.join(' · ');
}

function challengeMeta(d: SavedPrepDoc): string {
  const cx = Number(d.payload?.complexity);
  const lvl = d.payload?.level;
  const bits: string[] = [];
  if (cx >= 1) bits.push(`complexity ${cx}`);
  if (typeof lvl === 'number') bits.push(`L${lvl}`);
  return bits.join(' · ');
}

async function rename(d: SavedPrepDoc) {
  const name = (await promptDialog({ title: 'Rename encounter', message: `A new name for ${d.name}.`, input: { initial: d.name }, confirmLabel: 'Rename' }))?.trim();
  if (!name || name === d.name || !currentUser.value) return;
  busyId.value = d.id;
  try {
    await savePrepDoc(currentUser.value.uid, d.kind, d.id, { name, payload: d.payload });
    await load();
  } finally { busyId.value = null; }
}

async function duplicate(d: SavedPrepDoc) {
  if (!currentUser.value) return;
  busyId.value = d.id;
  try {
    await savePrepDoc(currentUser.value.uid, d.kind, null, { name: `${d.name} (copy)`, payload: d.payload });
    await load();
  } finally { busyId.value = null; }
}

/** Open one saved doc in the builder WITH its id, so its Save updates this one (B6DEiPSb). */
function openTo(d: SavedPrepDoc) {
  return { path: '/dm-tools/encounter-builder', query: { open: prepOpenQuery(d.kind, d.id) } };
}

/** Copies a re-save made before 0.8.363 (same name). Marked, never removed without asking. */
const olderIds = computed(() => new Set([...olderCopyIds(encounters.value), ...olderCopyIds(challenges.value)]));
const hasDuplicates = computed(() => olderIds.value.size > 0);

function savedWhen(d: SavedPrepDoc): string {
  const ms = prepDocMillis(d.updatedAt);
  return ms ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
}

async function removeOlderCopies() {
  const groups = [...duplicateGroups(encounters.value), ...duplicateGroups(challenges.value)];
  if (!groups.length) return;
  const lines = groups.map(g => `"${g[0].name}" keeps the copy saved ${savedWhen(g[0]) || 'last'} and loses ${g.length - 1} older`);
  const ok = await confirmDialog({
    title: 'Remove the older copies?',
    message: `Saving an encounter again used to make a second copy. For each name saved more than once, the newest copy is kept and the older ones are deleted: ${lines.join('; ')}. This can't be undone.`,
    confirmLabel: 'Remove older copies',
  });
  if (!ok) return;
  for (const g of groups) {
    for (const d of g.slice(1)) {
      busyId.value = d.id;
      try { await deletePrepDoc(d.kind, d.id); } catch { /* the rest still go */ }
    }
  }
  busyId.value = null;
  await load();
}

async function remove(d: SavedPrepDoc) {
  if (!(await confirmDialog({ title: `Delete "${d.name}"?`, message: 'This can\'t be undone.', confirmLabel: 'Delete' }))) return;
  busyId.value = d.id;
  try {
    await deletePrepDoc(d.kind, d.id);
    await load();
  } finally { busyId.value = null; }
}
</script>

<template>
  <div v-if="canDm" class="info-card enc-lib">
    <div class="card-label">
      Encounter Library
      <router-link class="lib-new" to="/dm-tools/encounter-builder">+ New</router-link>
    </div>

    <p v-if="loading" class="lib-empty"><UiLoading :rows="3" /></p>
    <p v-else-if="error" class="lib-empty lib-err">{{ error }}</p>
    <template v-else>
      <p v-if="encounters.length === 0 && challenges.length === 0" class="lib-empty">
        No saved encounters or skill challenges yet — build them in the
        <router-link to="/dm-tools/encounter-builder">Encounter Builder</router-link>,
        then load them mid-session from the VTT.
      </p>

      <template v-if="encounters.length">
        <div class="lib-group">Encounters</div>
        <div v-for="d in encounters" :key="d.id" class="lib-row" :class="{ busy: busyId === d.id }">
          <div class="lib-main">
            <span class="lib-name">{{ d.name }}</span>
            <span class="lib-meta">{{ encounterMeta(d) }}<template v-if="olderIds.has(d.id)"> · <span class="lib-dup">older copy · saved {{ savedWhen(d) }}</span></template></span>
          </div>
          <div class="lib-actions">
            <router-link class="lib-btn" :to="openTo(d)" title="Open in the Encounter Builder (Save updates this one)" aria-label="Open in the Encounter Builder"><UiGlyph name="external-link" /></router-link>
            <button class="lib-btn" title="Rename" @click="rename(d)"><UiGlyph name="pencil" /></button>
            <button class="lib-btn" title="Duplicate" @click="duplicate(d)">⧉</button>
            <button class="lib-btn lib-btn--danger" title="Delete" @click="remove(d)">×</button>
          </div>
        </div>
      </template>

      <template v-if="challenges.length">
        <div class="lib-group">Skill Challenges</div>
        <div v-for="d in challenges" :key="d.id" class="lib-row" :class="{ busy: busyId === d.id }">
          <div class="lib-main">
            <span class="lib-name">{{ d.name }}</span>
            <span class="lib-meta">{{ challengeMeta(d) }}<template v-if="olderIds.has(d.id)"> · <span class="lib-dup">older copy · saved {{ savedWhen(d) }}</span></template></span>
          </div>
          <div class="lib-actions">
            <router-link class="lib-btn" :to="openTo(d)" title="Open in the Skill Challenge Builder (Save updates this one)" aria-label="Open in the Skill Challenge Builder"><UiGlyph name="external-link" /></router-link>
            <button class="lib-btn" title="Rename" @click="rename(d)"><UiGlyph name="pencil" /></button>
            <button class="lib-btn" title="Duplicate" @click="duplicate(d)">⧉</button>
            <button class="lib-btn lib-btn--danger" title="Delete" @click="remove(d)">×</button>
          </div>
        </div>
      </template>

      <div v-if="hasDuplicates" class="lib-dup-note">
        <span>Some names are saved more than once (a re-save used to make a copy).</span>
        <button class="lib-dup-btn" @click="removeOlderCopies">Remove older copies…</button>
      </div>

      <p v-if="encounters.length || challenges.length" class="card-hint">
        Run them at the table: Encounter panel → “Load saved”, or the skill-challenge
        panel → “Load a saved challenge”.
        <router-link :to="`/campaign/${campaignId}/vtt`">Open the table →</router-link>
      </p>
    </template>
  </div>
</template>

<style scoped>
.enc-lib { display: flex; flex-direction: column; gap: 8px; }
.card-label { display: flex; align-items: center; justify-content: space-between; }
.lib-new { font-size: var(--text-xs); font-weight: 700; color: var(--accent-gold); text-decoration: none; }
.lib-new:hover { text-decoration: underline; }
.lib-empty { font-size: var(--text-sm); color: var(--text-muted); margin: 0; }
.lib-err { color: var(--accent-red, #d95b5b); }
.lib-group {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-muted); margin-top: 2px;
}
.lib-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border-radius: var(--border-radius); background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}
.lib-row.busy { opacity: 0.5; pointer-events: none; }
.lib-main { display: flex; flex-direction: column; min-width: 0; }
.lib-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lib-meta { font-size: var(--text-xs); color: var(--text-muted); }
.lib-actions { display: flex; gap: 2px; flex-shrink: 0; }
.lib-btn {
  min-width: 26px; min-height: 26px; border-radius: var(--border-radius); cursor: pointer;
  background: none; border: 1px solid var(--border-subtle); color: var(--text-muted);
  font-size: var(--text-xs);
}
.lib-btn:hover { border-color: var(--accent-gold); color: var(--accent-gold); }
a.lib-btn { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; }
.lib-dup { color: var(--accent-gold); }
.lib-dup-note {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
  font-size: var(--text-xs); color: var(--text-muted);
}
.lib-dup-btn {
  background: none; border: 1px solid var(--border-subtle); border-radius: var(--border-radius);
  color: var(--accent-gold); font-size: var(--text-xs); font-weight: 700; padding: 3px 8px; cursor: pointer;
}
.lib-dup-btn:hover { border-color: var(--accent-gold); }
.lib-btn--danger:hover { border-color: var(--accent-red, #d95b5b); color: var(--accent-red, #d95b5b); }
</style>
