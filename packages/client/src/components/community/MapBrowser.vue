<script setup lang="ts">
/**
 * MapBrowser — public battle maps from the community.
 * Cards show the editor-generated thumbnail; "Save a copy" clones the map
 * into your own library (private), ready to open in the Map Builder.
 */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { listPublicMaps, duplicatePublicMap, type PublicMapListing } from '../../api/editorMaps.js';
import { useAuthStore } from '../../stores/auth.js';
import { useToast } from '../../composables/useToast.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const router = useRouter();
const auth = useAuthStore();
const toast = useToast();

const maps = ref<PublicMapListing[]>([]);
const loading = ref(true);
const copying = ref<string | null>(null);

onMounted(async () => {
  try {
    maps.value = await listPublicMaps(30);
  } catch (e) {
    console.error('Failed to load public maps:', e);
  } finally {
    loading.value = false;
  }
});

async function saveCopy(m: PublicMapListing) {
  if (!auth.isSignedIn) { toast.warn('Sign in to save maps'); return; }
  copying.value = m.id;
  try {
    await duplicatePublicMap(m.ownerUid, m.id);
    toast.success(`Saved "${m.name}" to your maps`);
    router.push('/dm-tools/map-editor');
  } catch {
    toast.warn('Could not copy this map — it may have been removed');
  } finally {
    copying.value = null;
  }
}

function fmtDate(ms: number): string {
  return ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}
</script>

<template>
  <div class="map-browser">
    <p v-if="loading" class="mb-status">Loading public maps…</p>

    <div v-else-if="maps.length === 0" class="mb-empty">
      <div class="mb-empty-icon"><UiGlyph name="map" /></div>
      <h3>No public maps yet</h3>
      <p>Build a map in the Map Builder, then set it to Public in <strong>My Content → Maps</strong> to share it here.</p>
    </div>

    <div v-else class="mb-grid">
      <div v-for="m in maps" :key="`${m.ownerUid}:${m.id}`" class="mb-card">
        <div class="mb-thumb">
          <img v-if="m.thumbnailDataUrl" :src="safeImageUrl(m.thumbnailDataUrl) ?? undefined" :alt="m.name" loading="lazy" />
          <div v-else class="mb-thumb-placeholder"><UiGlyph name="map" /></div>
        </div>
        <div class="mb-info">
          <div class="mb-name">{{ m.name }}</div>
          <div class="mb-meta">
            <span v-if="m.gridSize">{{ m.gridSize }}</span>
            <span>{{ fmtDate(m.updatedAt) }}</span>
          </div>
          <div v-if="m.tags?.length" class="mb-tags">
            <span v-for="t in m.tags.slice(0, 4)" :key="t" class="mb-tag">{{ t }}</span>
          </div>
          <button class="mb-copy" :disabled="copying === m.id" @click="saveCopy(m)">
            {{ copying === m.id ? 'Copying…' : '⤓ Save a copy' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.map-browser { display: flex; flex-direction: column; gap: 12px; }
.mb-status { color: var(--text-muted, #999); font-size: var(--text-base); }
.mb-empty {
  text-align: center; padding: 40px 20px;
  background: var(--bg-secondary, #19191c);
  border: 1px dashed var(--border-primary, #2a2a2e); border-radius: var(--border-radius-md);
}
.mb-empty-icon { font-size: 2.5rem; opacity: 0.5; margin-bottom: 8px; }
.mb-empty h3 { margin: 0 0 8px; font-size: var(--text-lg2); color: var(--text-primary, #e8e6e1); }
.mb-empty p { margin: 0; font-size: var(--text-base); color: var(--text-secondary, #bbb); }

.mb-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 14px;
}
.mb-card {
  border: 1px solid var(--border-primary, #2a2a2e); border-radius: var(--border-radius-md);
  overflow: hidden; background: var(--bg-secondary, #19191c);
  display: flex; flex-direction: column;
}
.mb-thumb { aspect-ratio: 4 / 3; background: #101013; }
.mb-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mb-thumb-placeholder {
  width: 100%; height: 100%;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-3xl); opacity: 0.35;
}
.mb-info { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
.mb-name { font-weight: 700; font-size: var(--text-base); color: var(--text-primary, #e8e6e1); }
.mb-meta { display: flex; gap: 10px; font-size: var(--text-2xs); color: var(--text-muted, #999); }
.mb-tags { display: flex; gap: 4px; flex-wrap: wrap; }
.mb-tag {
  font-size: var(--text-3xs); padding: 1px 7px; border-radius: 999px;
  border: 1px solid var(--border-primary, #3a3a40); color: var(--text-muted, #a2a2a0);
}
.mb-copy {
  margin-top: 4px; align-self: flex-start;
  padding: 4px 12px; cursor: pointer; font-size: var(--text-xs); font-weight: 600;
  background: none; border: 1px solid var(--accent-gold, #c9a227);
  border-radius: var(--border-radius); color: var(--accent-gold, #c9a227);
}
.mb-copy:disabled { opacity: 0.6; }
</style>
