<script setup lang="ts">
/**
 * MaterialsPanel — campaign handouts (PDFs, images, documents).
 *
 * DM: upload files, share each with the whole group or specific players,
 * rename, delete. Players: see only what's been shared with them.
 * Used on the campaign dashboard (Materials tab) and in the VTT sidebar.
 */
import { ref, onMounted, onUnmounted } from 'vue';
import {
  watchCampaignMaterials, uploadCampaignMaterial, updateMaterialSharing,
  renameMaterial, deleteCampaignMaterial, MATERIAL_MAX_BYTES,
  type CampaignMaterial,
} from '../../firebaseCampaigns.js';
import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog.js';
import { httpUrlOrNull } from '../../utils/safeUrl.js';

const props = defineProps<{
  campaignId: string;
  isDm: boolean;
  currentUid: string;
  /** Campaign players (for individual sharing). DM view only. */
  members?: Array<{ uid: string; username: string }>;
  /** Compact layout for the VTT sidebar. */
  compact?: boolean;
}>();

const emit = defineEmits<{
  (e: 'log', message: string): void;
}>();

const materials = ref<CampaignMaterial[]>([]);
const status = ref('');
const uploading = ref(false);
const shareOpen = ref<string | null>(null);

let unsub: (() => void) | null = null;
onMounted(() => {
  unsub = watchCampaignMaterials(props.campaignId, { isDm: props.isDm, uid: props.currentUid }, (list) => {
    materials.value = list;
  });
});
onUnmounted(() => unsub?.());

function flash(msg: string): void {
  status.value = msg;
  setTimeout(() => { if (status.value === msg) status.value = ''; }, 3000);
}

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.doc,.docx,.rtf';

async function onFilesPicked(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  if (files.length === 0) return;
  uploading.value = true;
  for (const file of files) {
    if (file.size > MATERIAL_MAX_BYTES) { flash(`${file.name}: over the 20 MB limit`); continue; }
    try {
      await uploadCampaignMaterial(props.campaignId, file);
    } catch (err) {
      flash(`Upload failed: ${(err as Error).message}`);
    }
  }
  uploading.value = false;
}

function icon(m: CampaignMaterial): string {
  if (m.contentType.startsWith('image/')) return '🖼';
  if (m.contentType === 'application/pdf') return '📄';
  return '📃';
}

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function shareSummary(m: CampaignMaterial): string {
  if (m.sharedWith === 'all') return 'Everyone';
  if (m.sharedWith.length === 0) return 'Only you';
  const names = m.sharedWith
    .map(uid => props.members?.find(p => p.uid === uid)?.username ?? '?');
  return names.join(', ');
}

async function setShareAll(m: CampaignMaterial, all: boolean): Promise<void> {
  await updateMaterialSharing(props.campaignId, m.id, all ? 'all' : []);
  if (all) emit('log', `The DM shares a handout with the party: ${m.name}`);
}

async function togglePlayer(m: CampaignMaterial, uid: string): Promise<void> {
  const current = m.sharedWith === 'all' ? (props.members?.map(p => p.uid) ?? []) : [...m.sharedWith];
  const idx = current.indexOf(uid);
  if (idx >= 0) current.splice(idx, 1); else current.push(uid);
  await updateMaterialSharing(props.campaignId, m.id, current);
  if (idx < 0) {
    const name = props.members?.find(p => p.uid === uid)?.username;
    if (name) emit('log', `The DM shares a handout with ${name}: ${m.name}`);
  }
}

async function onRename(m: CampaignMaterial): Promise<void> {
  const name = await promptDialog({ title: 'Rename handout', message: `A new name for ${m.name}.`, input: { initial: m.name }, confirmLabel: 'Rename' });
  if (name?.trim() && name.trim() !== m.name) await renameMaterial(props.campaignId, m.id, name.trim());
}

async function onDelete(m: CampaignMaterial): Promise<void> {
  if (!(await confirmDialog({ title: `Delete "${m.name}"?`, message: 'Players lose access immediately.', confirmLabel: 'Delete' }))) return;
  await deleteCampaignMaterial(props.campaignId, m);
}
</script>

<template>
  <div class="materials" :class="{ 'materials--compact': compact }">
    <div class="mat-header">
      <span class="mat-title">Handouts</span>
      <label v-if="isDm" class="mat-upload-btn" :class="{ disabled: uploading }" title="Upload PDFs, images, or documents (20 MB max each)">
        {{ uploading ? 'Uploading…' : '+ Upload' }}
        <input type="file" :accept="ACCEPT" multiple hidden :disabled="uploading" @change="onFilesPicked" />
      </label>
    </div>

    <p v-if="status" class="mat-status">{{ status }}</p>

    <div v-if="materials.length === 0" class="mat-empty">
      {{ isDm ? 'No handouts yet. Upload maps, letters, portraits, or lore for the table.' : 'The DM hasn\'t shared any handouts with you yet.' }}
    </div>

    <div v-for="m in materials" :key="m.id" class="mat-row">
      <component :is="httpUrlOrNull(m.url) ? 'a' : 'span'" class="mat-main" :href="httpUrlOrNull(m.url) ?? undefined"
        :target="httpUrlOrNull(m.url) ? '_blank' : undefined" :rel="httpUrlOrNull(m.url) ? 'noopener noreferrer' : undefined"
        :title="`Open ${m.fileName} (${sizeLabel(m.size)})`">
        <span class="mat-icon"><UiGlyph :glyph="icon(m)" /></span>
        <span class="mat-name">{{ m.name }}</span>
        <span class="mat-meta">{{ sizeLabel(m.size) }}</span>
      </component>

      <template v-if="isDm">
        <button class="mat-share-btn" :class="{ 'mat-share-btn--open': m.sharedWith === 'all' }"
          :title="`Shared with: ${shareSummary(m)}`"
          @click="shareOpen = shareOpen === m.id ? null : m.id">
          {{ m.sharedWith === 'all' ? '👥 All' : m.sharedWith.length > 0 ? `👤 ${m.sharedWith.length}` : '🔒 DM' }}
        </button>
        <button class="mat-icon-btn" title="Rename" @click="onRename(m)"><UiGlyph name="pencil" /></button>
        <button class="mat-icon-btn mat-icon-btn--danger" title="Delete" @click="onDelete(m)"><UiGlyph name="trash-2" /></button>
      </template>

      <div v-if="isDm && shareOpen === m.id" class="mat-share-menu">
        <label class="mat-share-opt">
          <input type="checkbox" :checked="m.sharedWith === 'all'" @change="setShareAll(m, ($event.target as HTMLInputElement).checked)" />
          <strong>Whole group</strong>
        </label>
        <div v-if="m.sharedWith !== 'all'" class="mat-share-players">
          <label v-for="p in (members ?? [])" :key="p.uid" class="mat-share-opt">
            <input type="checkbox" :checked="m.sharedWith.includes(p.uid)" @change="togglePlayer(m, p.uid)" />
            {{ p.username }}
          </label>
          <div v-if="(members ?? []).length === 0" class="mat-share-none">No players yet</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.materials { display: flex; flex-direction: column; gap: 4px; min-height: 0; overflow-y: auto; }
.materials--compact { font-size: var(--text-sm); padding: 8px; flex: 1; }

.mat-header { display: flex; align-items: center; justify-content: space-between; padding: 2px 0 6px; }
.mat-title {
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #888);
}
.mat-upload-btn {
  padding: 3px 10px; border: 1px solid var(--accent, #c4a35a); border-radius: var(--border-radius-sm);
  color: var(--accent, #c4a35a); font-size: var(--text-xs); cursor: pointer; user-select: none;
}
.mat-upload-btn:hover { background: color-mix(in srgb, var(--accent, #c4a35a) 14%, transparent); }
.mat-upload-btn.disabled { opacity: 0.5; cursor: default; }

.mat-status { font-size: var(--text-xs); color: var(--accent-amber); margin: 0 0 4px; }
.mat-empty { font-size: var(--text-xs); color: var(--text-muted, #888); padding: 10px 2px; }

.mat-row {
  display: flex; align-items: center; gap: 4px; position: relative;
  padding: 4px 2px; border-bottom: 1px solid var(--border-color, #26262a);
  flex-wrap: wrap;
}
.mat-main {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px;
  color: var(--text-primary, #e8e6e1); text-decoration: none;
}
.mat-main:hover .mat-name { color: var(--accent, #c4a35a); text-decoration: underline; }
.mat-icon { flex-shrink: 0; }
.mat-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mat-meta { font-size: var(--text-2xs); color: var(--text-muted, #777); flex-shrink: 0; }

.mat-share-btn {
  padding: 2px 8px; border: 1px solid var(--border-color, #333); border-radius: 999px;
  background: none; color: var(--text-muted, #999); font-size: var(--text-2xs); cursor: pointer;
  flex-shrink: 0;
}
.mat-share-btn--open { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); }
.mat-icon-btn {
  width: 24px; height: 24px; border: none; background: none; cursor: pointer;
  color: var(--text-muted, #888); font-size: var(--text-sm); border-radius: var(--border-radius-sm); flex-shrink: 0;
}
.mat-icon-btn:hover { background: var(--bg-hover, #26262a); color: var(--text-primary, #eee); }
.mat-icon-btn--danger:hover { color: var(--accent-red); }

.mat-share-menu {
  flex-basis: 100%;
  background: var(--bg-primary, #141414);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius); padding: 6px 8px; margin: 4px 0 2px;
  display: flex; flex-direction: column; gap: 4px;
}
.mat-share-opt { display: flex; align-items: center; gap: 6px; font-size: var(--text-xs); cursor: pointer; }
.mat-share-opt input { accent-color: var(--accent, #c4a35a); }
.mat-share-players { display: flex; flex-direction: column; gap: 3px; padding-left: 12px; }
.mat-share-none { font-size: var(--text-2xs); color: var(--text-muted, #777); }
</style>
