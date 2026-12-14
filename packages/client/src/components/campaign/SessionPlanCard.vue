<script setup lang="ts">
/**
 * SessionPlanCard — the DM scripts the night (roadmap B1 MVP).
 * Ordered scenes, each holding a read-aloud plus REFS to things that
 * already exist: a map, a saved encounter, a skill challenge, a trap.
 * The VTT's Plan panel walks this list on game night. DM-only
 * (scenePlan rules deny players — scenes are spoilers).
 */
import { ref, onMounted } from 'vue';
import type { FirestorePlannedScene, PlannedScene } from '@heroic4e/shared';
import { listScenePlan, saveScene, deleteScene, setSceneStatus } from '../../firebaseCampaigns.js';
import { listPrepDocs, getPrepDoc, savePrepDoc, useFirebaseAuth, type SavedPrepDoc } from '../../firebase.js';
import { listEditorMaps, loadEditorMap, createEditorMap } from '../../api/editorMaps.js';
import {
  buildAdventurePack, isAdventurePack, describePack, remapScenes,
} from '../../utils/adventurePack.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';

const props = defineProps<{ campaignId: string }>();
const toast = useToast();

const scenes = ref<FirestorePlannedScene[]>([]);
const loading = ref(true);

// Pickers (lazy-loaded when the editor first opens)
const maps = ref<Array<{ id: string; name: string }>>([]);
const encounters = ref<SavedPrepDoc[]>([]);
const challenges = ref<SavedPrepDoc[]>([]);
const traps = ref<SavedPrepDoc[]>([]);
let pickersLoaded = false;

const editingId = ref<string | null>(null); // scene id, or 'new'
const draft = ref<Omit<PlannedScene, 'updatedAt'> | null>(null);
const saving = ref(false);

onMounted(refresh);

async function refresh(): Promise<void> {
  loading.value = true;
  try {
    scenes.value = await listScenePlan(props.campaignId);
  } catch { /* non-DM never mounts this; transient errors leave the list */ }
  loading.value = false;
}

async function loadPickers(): Promise<void> {
  if (pickersLoaded) return;
  pickersLoaded = true;
  const uid = useFirebaseAuth().currentUser.value?.uid;
  if (!uid) return;
  try {
    [maps.value, encounters.value, challenges.value, traps.value] = await Promise.all([
      listEditorMaps().then(ms => ms.map(m => ({ id: m.id!, name: m.name ?? 'Untitled Map' }))),
      listPrepDocs(uid, 'encounter'),
      listPrepDocs(uid, 'skillChallenge'),
      listPrepDocs(uid, 'trap'),
    ]);
  } catch { /* pickers degrade to empty selects */ }
}

function blankScene(): Omit<PlannedScene, 'updatedAt'> {
  const last = scenes.value[scenes.value.length - 1];
  return {
    order: (last?.order ?? 0) + 10,
    title: '', notes: '', readAloud: '',
    mapId: null, mapName: null,
    encounterId: null, encounterName: null,
    challengeId: null, challengeName: null,
    trapId: null, trapName: null,
    status: 'pending',
  };
}

function startAdd(): void {
  void loadPickers();
  draft.value = blankScene();
  editingId.value = 'new';
}

function startEdit(s: FirestorePlannedScene): void {
  void loadPickers();
  const { id: _id, updatedAt: _u, ...rest } = s;
  draft.value = { ...rest };
  editingId.value = s.id;
}

/** Ref pickers write id+name together so display never needs a lookup. */
function pickRef(kind: 'map' | 'encounter' | 'challenge' | 'trap', id: string): void {
  if (!draft.value) return;
  const src = kind === 'map' ? maps.value
    : kind === 'encounter' ? encounters.value
      : kind === 'challenge' ? challenges.value : traps.value;
  const hit = (src as Array<{ id: string; name: string }>).find(x => x.id === id) ?? null;
  draft.value[`${kind}Id`] = hit?.id ?? null;
  draft.value[`${kind}Name`] = hit?.name ?? null;
}

async function saveDraft(): Promise<void> {
  if (!draft.value || saving.value) return;
  if (!draft.value.title.trim()) { toast.warn('Give the scene a title.'); return; }
  saving.value = true;
  try {
    await saveScene(props.campaignId, editingId.value === 'new' ? null : editingId.value, {
      ...draft.value, title: draft.value.title.trim(),
    });
    editingId.value = null;
    draft.value = null;
    await refresh();
  } catch (err) {
    toast.error(`Save failed: ${(err as Error).message}`);
  } finally {
    saving.value = false;
  }
}

async function removeScene(s: FirestorePlannedScene): Promise<void> {
  if (!(await confirmDialog({ title: `Delete "${s.title}"?`, message: 'The linked map/encounter/challenge stay — only the scene entry goes.', confirmLabel: 'Delete' }))) return;
  await deleteScene(props.campaignId, s.id);
  await refresh();
}

async function move(s: FirestorePlannedScene, dir: -1 | 1): Promise<void> {
  const idx = scenes.value.findIndex(x => x.id === s.id);
  const other = scenes.value[idx + dir];
  if (!other) return;
  // Swap orders — two tiny writes, list re-sorts on refresh.
  await Promise.all([
    saveScene(props.campaignId, s.id, { ...stripMeta(s), order: other.order }),
    saveScene(props.campaignId, other.id, { ...stripMeta(other), order: s.order }),
  ]);
  await refresh();
}

function stripMeta(s: FirestorePlannedScene): Omit<PlannedScene, 'updatedAt'> {
  const { id: _id, updatedAt: _u, ...rest } = s;
  return rest;
}

async function toggleDone(s: FirestorePlannedScene): Promise<void> {
  await setSceneStatus(props.campaignId, s.id, s.status === 'done' ? 'pending' : 'done');
  await refresh();
}

async function resetAll(): Promise<void> {
  if (!(await confirmDialog({ title: 'Reset all scenes to pending?', message: 'Ready for the next run of the same script.', confirmLabel: 'Reset' }))) return;
  await Promise.all(scenes.value.filter(s => s.status === 'done')
    .map(s => setSceneStatus(props.campaignId, s.id, 'pending')));
  await refresh();
}

// ── Adventure Packs (roadmap B7): the whole plan + everything it
// references, as one portable file — and back. ─────────────────────────
const packBusy = ref(false);
const packInput = ref<HTMLInputElement | null>(null);

async function exportAdventure(): Promise<void> {
  if (packBusy.value || scenes.value.length === 0) return;
  packBusy.value = true;
  try {
    const mapIds = [...new Set(scenes.value.map(s => s.mapId).filter((x): x is string => !!x))];
    const mapData = new Map<string, Awaited<ReturnType<typeof loadEditorMap>>>();
    for (const id of mapIds) {
      try { mapData.set(id, await loadEditorMap(id)); } catch { /* dangling — pack builder drops the ref */ }
    }
    const prepDocs = new Map<string, { kind: 'encounter' | 'skillChallenge' | 'trap'; name: string; payload: Record<string, unknown> }>();
    const want: Array<[string | null, 'encounter' | 'skillChallenge' | 'trap']> = scenes.value.flatMap(s => [
      [s.encounterId, 'encounter'], [s.challengeId, 'skillChallenge'], [s.trapId, 'trap'],
    ] as Array<[string | null, 'encounter' | 'skillChallenge' | 'trap']>);
    for (const [id, kind] of want) {
      if (!id || prepDocs.has(id)) continue;
      try {
        const d = await getPrepDoc(kind, id);
        if (d) prepDocs.set(id, { kind, name: d.name, payload: d.payload });
      } catch { /* dangling */ }
    }
    const author = useFirebaseAuth().currentUser.value?.displayName ?? 'a heroic4e DM';
    const pack = buildAdventurePack({
      meta: { name: 'Adventure export', author, description: '' },
      scenes: scenes.value,
      maps: mapData,
      prepDocs,
      exportedAt: new Date().toISOString(),
    });
    const blob = new Blob([JSON.stringify(pack)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'adventure.heroic4e-adventure.json';
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success(`Exported ${scenes.value.length} scene${scenes.value.length === 1 ? '' : 's'} with ${mapData.size} map${mapData.size === 1 ? '' : 's'}.`);
  } catch (err) {
    toast.error(`Export failed: ${(err as Error).message}`);
  } finally {
    packBusy.value = false;
  }
}

function onPackPicked(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void importAdventure(file);
}

async function importAdventure(file: File): Promise<void> {
  if (packBusy.value) return;
  packBusy.value = true;
  try {
    let json: unknown;
    try { json = JSON.parse(await file.text()); }
    catch { toast.warn(`${file.name} isn't valid JSON.`); return; }
    if (!isAdventurePack(json)) {
      toast.warn(`${file.name} isn't a Heroic4e adventure pack.`);
      return;
    }
    const d = describePack(json);
    const ok = await confirmDialog({
      title: `Import "${d.name}"?`,
      message: `Creates ${d.maps} map(s), ${d.encounters} encounter(s), ${d.challenges} skill challenge(s), ${d.traps} trap(s) in your library, and appends ${d.scenes} scene(s) to this campaign's plan.`,
      confirmLabel: 'Import adventure',
    });
    if (!ok) return;
    const uid = useFirebaseAuth().currentUser.value?.uid;
    if (!uid) { toast.warn('Sign in first.'); return; }

    const createdMaps = new Map<string, { id: string; name: string }>();
    for (const m of json.maps) {
      const data = { ...m.data, meta: { ...m.data.meta, createdBy: uid, createdAt: Date.now(), updatedAt: Date.now() } };
      delete (data.meta as { id?: string }).id;
      const id = await createEditorMap(data);
      createdMaps.set(m.localId, { id, name: data.meta.name ?? 'Imported map' });
    }
    const createdPrep = new Map<string, { id: string; name: string }>();
    for (const pd of json.prep) {
      const id = await savePrepDoc(uid, pd.kind, null, { name: pd.name, payload: pd.payload });
      createdPrep.set(pd.localId, { id, name: pd.name });
    }
    const orderBase = scenes.value.length ? Math.max(...scenes.value.map(s => s.order)) : 0;
    for (const sc of remapScenes(json, { maps: createdMaps, prep: createdPrep }, orderBase)) {
      await saveScene(props.campaignId, null, sc);
    }
    await refresh();
    toast.success(`"${d.name}" imported — ${d.scenes} scenes ready to run.`);
  } catch (err) {
    toast.error(`Import failed: ${(err as Error).message}`);
  } finally {
    packBusy.value = false;
  }
}

function refChips(s: FirestorePlannedScene): string[] {
  return [
    s.mapName ? `🗺 ${s.mapName}` : null,
    s.encounterName ? `⚔ ${s.encounterName}` : null,
    s.challengeName ? `🎲 ${s.challengeName}` : null,
    s.trapName ? `☠ ${s.trapName}` : null,
    s.readAloud ? '📜 read-aloud' : null,
  ].filter((x): x is string => !!x);
}
</script>

<template>
  <div class="splan">
    <div class="sp-head">
      <h3 class="section-title">Session Plan</h3>
      <div class="sp-head-actions">
        <button v-if="scenes.some(s => s.status === 'done')" class="sp-btn" @click="resetAll">Reset</button>
        <button
          v-if="scenes.length" class="sp-btn" :disabled="packBusy"
          title="Download this plan + its maps, encounters, challenges, and traps as one adventure file"
          @click="exportAdventure"
        ><UiGlyph v-if="!(packBusy)" name="arrow-down" /> {{ packBusy ? '…' : 'Export' }}</button>
        <button
          class="sp-btn" :disabled="packBusy"
          title="Import a .heroic4e-adventure.json — recreates its maps and prep in your library and appends its scenes here"
          @click="packInput?.click()"
        ><UiGlyph name="arrow-up" /> Import</button>
        <button class="sp-btn sp-btn--primary" @click="startAdd">+ Scene</button>
        <input ref="packInput" type="file" accept=".json" style="display: none" @change="onPackPicked" />
      </div>
    </div>

    <p v-if="!loading && scenes.length === 0 && editingId !== 'new'" class="sp-empty">
      Script the night as scenes — a read-aloud, a map, an encounter, a skill
      challenge — then run them in order from the VTT's Plan panel.
    </p>

    <ol class="sp-list">
      <li v-for="(s, i) in scenes" :key="s.id" class="sp-scene" :class="{ 'sp-scene--done': s.status === 'done' }">
        <template v-if="editingId !== s.id">
          <div class="sp-row">
            <button class="sp-check" :title="s.status === 'done' ? 'Mark pending' : 'Mark done'" @click="toggleDone(s)">
              <UiGlyph :name="s.status === 'done' ? 'circle-check' : 'square'" />
            </button>
            <span class="sp-title">{{ i + 1 }}. {{ s.title }}</span>
            <span class="sp-actions">
              <button class="sp-mini" :disabled="i === 0" title="Move up" @click="move(s, -1)">↑</button>
              <button class="sp-mini" :disabled="i === scenes.length - 1" title="Move down" @click="move(s, 1)">↓</button>
              <button class="sp-mini" title="Edit" @click="startEdit(s)"><UiGlyph name="pencil" /></button>
              <button class="sp-mini" title="Delete" @click="removeScene(s)">✕</button>
            </span>
          </div>
          <div v-if="refChips(s).length" class="sp-chips">
            <span v-for="c in refChips(s)" :key="c" class="sp-chip">{{ c }}</span>
          </div>
          <p v-if="s.notes" class="sp-notes">{{ s.notes }}</p>
        </template>

        <div v-else-if="draft" class="sp-editor">
          <input v-model="draft.title" class="sp-input" placeholder="Scene title — The kobold ambush at the ford" maxlength="80" />
          <textarea v-model="draft.readAloud" rows="2" class="sp-input" placeholder="Read-aloud (broadcast to the table when you run the scene)…"></textarea>
          <textarea v-model="draft.notes" rows="2" class="sp-input" placeholder="DM notes — tactics, secrets, what the players don't know…"></textarea>
          <div class="sp-pickers">
            <label>Map
              <select :value="draft.mapId ?? ''" @change="pickRef('map', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="m in maps" :key="m.id" :value="m.id">{{ m.name }}</option>
              </select>
            </label>
            <label>Encounter
              <select :value="draft.encounterId ?? ''" @change="pickRef('encounter', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="d in encounters" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </label>
            <label>Skill challenge
              <select :value="draft.challengeId ?? ''" @change="pickRef('challenge', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="d in challenges" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </label>
            <label>Trap
              <select :value="draft.trapId ?? ''" @change="pickRef('trap', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="d in traps" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </label>
          </div>
          <div class="sp-editor-actions">
            <button class="sp-btn sp-btn--primary" :disabled="saving" @click="saveDraft">{{ saving ? 'Saving…' : 'Save scene' }}</button>
            <button class="sp-btn" :disabled="saving" @click="editingId = null; draft = null">Cancel</button>
          </div>
        </div>
      </li>

      <li v-if="editingId === 'new' && draft" class="sp-scene">
        <div class="sp-editor">
          <input v-model="draft.title" class="sp-input" placeholder="Scene title — The kobold ambush at the ford" maxlength="80" />
          <textarea v-model="draft.readAloud" rows="2" class="sp-input" placeholder="Read-aloud (broadcast to the table when you run the scene)…"></textarea>
          <textarea v-model="draft.notes" rows="2" class="sp-input" placeholder="DM notes — tactics, secrets, what the players don't know…"></textarea>
          <div class="sp-pickers">
            <label>Map
              <select :value="draft.mapId ?? ''" @change="pickRef('map', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="m in maps" :key="m.id" :value="m.id">{{ m.name }}</option>
              </select>
            </label>
            <label>Encounter
              <select :value="draft.encounterId ?? ''" @change="pickRef('encounter', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="d in encounters" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </label>
            <label>Skill challenge
              <select :value="draft.challengeId ?? ''" @change="pickRef('challenge', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="d in challenges" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </label>
            <label>Trap
              <select :value="draft.trapId ?? ''" @change="pickRef('trap', ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="d in traps" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </label>
          </div>
          <div class="sp-editor-actions">
            <button class="sp-btn sp-btn--primary" :disabled="saving" @click="saveDraft">{{ saving ? 'Saving…' : 'Save scene' }}</button>
            <button class="sp-btn" :disabled="saving" @click="editingId = null; draft = null">Cancel</button>
          </div>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.splan { margin-top: var(--space-4); }

.sp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.sp-head-actions { display: flex; gap: var(--space-2); }

.sp-btn {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  cursor: pointer;
}

.sp-btn--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
}

.sp-btn:disabled { opacity: 0.6; cursor: default; }

.sp-empty { color: var(--text-muted, #a2a2a0); font-size: var(--text-base); }

.sp-list {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.sp-scene {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent);
  border-radius: var(--border-radius);
  padding: var(--space-2) var(--space-3);
}

.sp-scene--done { opacity: 0.55; border-left-color: var(--accent-green); }

.sp-row { display: flex; align-items: center; gap: var(--space-2); }

.sp-check { background: none; border: none; cursor: pointer; font-size: var(--text-base); padding: 0; }

.sp-title { flex: 1; font-weight: 600; font-size: var(--text-base); }

.sp-actions { display: flex; gap: 2px; }

.sp-mini {
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  padding: 0 6px;
  cursor: pointer;
  font-size: var(--text-xs);
}

.sp-mini:disabled { opacity: 0.35; cursor: default; }

.sp-chips { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-top: var(--space-1); }

.sp-chip {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  padding: 0 8px;
  font-size: var(--text-2xs);
  color: var(--text-secondary);
}

.sp-notes { margin: var(--space-1) 0 0; font-size: var(--text-xs); color: var(--text-muted, #a2a2a0); white-space: pre-wrap; }

.sp-editor { display: flex; flex-direction: column; gap: var(--space-2); }

.sp-input {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2);
  font-size: var(--text-base);
  width: 100%;
}

.sp-pickers { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: var(--space-2); }

.sp-pickers label { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-xs); color: var(--text-secondary); }

.sp-pickers select {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-1);
  font-size: var(--text-sm);
}

.sp-editor-actions { display: flex; gap: var(--space-2); }
</style>
