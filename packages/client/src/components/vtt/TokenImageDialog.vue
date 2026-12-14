<script setup lang="ts">
/**
 * 0.8.363 (Discord D-1: "I just can't find a way to give *enemies* images").
 *
 * The DM picks a picture for a token, or for a monster in the encounter before it is placed: one of the campaign's
 * uploaded images (Materials), or a new upload framed in the same framer the character and Monster Builder portraits
 * use. A new upload is stored as a campaign material (DM-only until shared, so it can be picked again later); a co-DM,
 * who cannot add materials, uploads to their own monster-portrait folder instead. "Every <monster> in this campaign"
 * remembers the choice for that monster (utils/tokenImages.ts), so every copy placed later wears it too.
 * Nothing is bundled and nothing is generated: the DM brings the art.
 */
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import ModalBase from '../ui/ModalBase.vue';
import UiButton from '../ui/UiButton.vue';
import PortraitFramer from '../PortraitFramer.vue';
import {
  MONSTER_PORTRAIT_LIMITS, MONSTER_PORTRAIT_ACCEPT, monsterPortraitLimitsText,
  monsterPortraitPickError, monsterPortraitUploadError,
} from '../../utils/portraitLimits.js';
import { isImageMaterial } from '../../utils/tokenImages.js';
import type { CampaignMaterial } from '../../firebaseCampaigns.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  open: boolean;
  campaignId: string;
  /** What the picture is for: "Hobgoblin Grunt 2", or the monster's name before it is placed. */
  targetName: string;
  /** The monster it is, for "Every … in this campaign"; null for a marker or a character (no such choice). */
  monsterName: string | null;
  /** The picture it wears now. */
  currentUrl: string | null;
  /** "Every …" starts ticked (the roster, where the choice is for the monster); a single token starts unticked. */
  everyOneDefault: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'choose', v: { url: string | null; everyOne: boolean }): void;
}>();

const everyOne = ref(props.everyOneDefault);
const picked = ref<string | null>(props.currentUrl);
const materials = ref<CampaignMaterial[]>([]);
const images = computed(() => materials.value.filter(isImageMaterial));
const fileInput = ref<HTMLInputElement | null>(null);
const framingFile = shallowRef<File | null>(null);
const uploading = ref(false);
const error = ref('');
const limits = monsterPortraitLimitsText();
let unwatch: (() => void) | null = null;

async function startWatch(): Promise<void> {
  stopWatch();
  const { useFirebaseAuth } = await import('../../firebase.js');
  const uid = useFirebaseAuth().currentUser.value?.uid;
  if (!uid || !props.campaignId) return;
  const { watchCampaignMaterials } = await import('../../firebaseCampaigns.js');
  if (!props.open) return;
  unwatch = watchCampaignMaterials(props.campaignId, { isDm: true, uid }, (list) => { materials.value = list; });
}
function stopWatch(): void { unwatch?.(); unwatch = null; }

watch(() => props.open, (on) => {
  if (on) {
    everyOne.value = props.everyOneDefault && !!props.monsterName;
    picked.value = props.currentUrl;
    error.value = '';
    void startWatch();
  } else stopWatch();
}, { immediate: true });
onBeforeUnmount(stopWatch);

function onPick(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  error.value = monsterPortraitPickError(file) ?? '';
  if (!error.value) framingFile.value = file;
}

async function onFramed(result: { blob: Blob }): Promise<void> {
  uploading.value = true;
  error.value = '';
  try {
    const tooBig = monsterPortraitUploadError(result.blob);
    if (tooBig) throw new Error(tooBig);
    const type = result.blob.type || 'image/png';
    const slug = (props.monsterName || props.targetName || 'token').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'token';
    const file = new File([result.blob], `token-${slug}.${type === 'image/webp' ? 'webp' : 'png'}`, { type });
    let url: string;
    try {
      const { uploadCampaignMaterial } = await import('../../firebaseCampaigns.js');
      url = (await uploadCampaignMaterial(props.campaignId, file)).url;
    } catch {
      // Only the campaign's DM may add materials: a co-DM's picture goes to their own monster-portrait folder.
      const { useFirebaseAuth, uploadMonsterPortrait } = await import('../../firebase.js');
      const uid = useFirebaseAuth().currentUser.value?.uid;
      if (!uid) throw new Error('Sign in to upload an image.');
      url = await uploadMonsterPortrait(uid, `token-${slug}-${Date.now()}`, file);
    }
    picked.value = url;
    framingFile.value = null;
  } catch (err) {
    error.value = `Upload failed: ${(err as Error).message}`;
  } finally {
    uploading.value = false;
  }
}

function apply(): void {
  emit('choose', { url: picked.value, everyOne: everyOne.value && !!props.monsterName });
  emit('update:open', false);
}
</script>

<template>
  <ModalBase
    :open="open && !framingFile"
    :title="`Token image — ${targetName}`"
    description="Pick one of the campaign's images or upload one. Every seat sees it on the token."
    size="md"
    @update:open="emit('update:open', $event)"
  >
    <div class="tid" data-testid="token-image-dialog">
      <div class="tid-now">
        <div class="tid-preview" :class="{ 'tid-preview--empty': !picked }">
          <img v-if="picked" :src="picked" alt="" />
          <UiGlyph v-else name="image" />
        </div>
        <div class="tid-now-actions">
          <UiButton size="sm" data-testid="token-image-upload" @click="fileInput?.click()"><UiGlyph name="image" /> Upload an image</UiButton>
          <UiButton v-if="picked" size="sm" variant="quiet" data-testid="token-image-clear" @click="picked = null"><UiGlyph name="x" /> No image</UiButton>
          <p class="tid-limits">{{ limits }}</p>
        </div>
        <input ref="fileInput" type="file" :accept="MONSTER_PORTRAIT_ACCEPT" class="tid-file" data-testid="token-image-file" @change="onPick" />
      </div>
      <p v-if="error" class="tid-error" role="alert">{{ error }}</p>

      <h4 class="tid-head">Campaign images</h4>
      <p v-if="images.length === 0" class="tid-empty">No images in this campaign's Materials yet — an upload here is added to them (only you see it there until you share it).</p>
      <div v-else class="tid-grid">
        <button
          v-for="m in images" :key="m.id" type="button" class="tid-cell"
          :class="{ 'tid-cell--on': picked === m.url }" :title="m.name" :aria-pressed="picked === m.url"
          data-testid="token-image-material" @click="picked = m.url"
        >
          <img :src="safeImageUrl(m.url) ?? undefined" :alt="m.name" loading="lazy" />
          <span class="tid-cell-name">{{ m.name }}</span>
        </button>
      </div>

      <label v-if="monsterName" class="tid-every">
        <input v-model="everyOne" type="checkbox" data-testid="token-image-every" />
        Every {{ monsterName }} in this campaign — on the map now and placed later
      </label>
    </div>
    <template #footer>
      <UiButton variant="secondary" @click="emit('update:open', false)">Cancel</UiButton>
      <UiButton variant="primary" data-testid="token-image-apply" :disabled="uploading" @click="apply">Use this</UiButton>
    </template>
  </ModalBase>
  <PortraitFramer
    v-if="open && framingFile"
    :file="framingFile"
    :title="`Frame the token image — ${targetName}`"
    :max-bytes="MONSTER_PORTRAIT_LIMITS.pickMaxBytes"
    :accept="MONSTER_PORTRAIT_ACCEPT"
    :limits-note="limits"
    :busy="uploading"
    :error="error"
    @save="onFramed"
    @cancel="framingFile = null"
  />
</template>

<style scoped>
.tid { display: flex; flex-direction: column; gap: var(--space-3, 12px); }
.tid-now { display: flex; gap: var(--space-3, 12px); align-items: flex-start; }
.tid-preview {
  width: 96px; height: 96px; border-radius: 50%; overflow: hidden; flex-shrink: 0;
  border: 2px solid var(--border-color, #444); background: var(--bg-hover, #22252f);
  display: flex; align-items: center; justify-content: center; color: var(--text-muted, #888); font-size: var(--text-xl);
}
.tid-preview img { width: 100%; height: 100%; object-fit: cover; }
.tid-now-actions { display: flex; flex-direction: column; gap: var(--space-2, 8px); align-items: flex-start; }
.tid-limits, .tid-empty { margin: 0; font-size: var(--text-xs); color: var(--text-muted, #888); }
.tid-file { display: none; }
.tid-error { margin: 0; color: var(--accent-red); font-size: var(--text-sm); }
.tid-head { margin: 0; font-size: var(--text-sm); color: var(--text-secondary, #bbb); }
.tid-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: var(--space-2, 8px); max-height: 260px; overflow-y: auto; }
.tid-cell {
  display: flex; flex-direction: column; gap: 4px; padding: 4px; cursor: pointer;
  border: 2px solid var(--border-color, #333); border-radius: var(--border-radius); background: var(--bg-surface, #1a1d24);
  color: var(--text-primary, #e8e8e8);
}
.tid-cell img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: var(--border-radius-sm); }
.tid-cell--on { border-color: var(--accent-gold, #c9a227); }
.tid-cell-name { font-size: var(--text-3xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tid-every { display: flex; gap: var(--space-2, 8px); align-items: center; font-size: var(--text-sm); }
</style>
