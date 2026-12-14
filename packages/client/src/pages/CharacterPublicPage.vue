<script setup lang="ts">
import { EyeOff as NotFoundIcon } from 'lucide-vue-next';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import { ref, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getPublicCharacter, setCharacterGuide } from '../firebase.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useAuthStore } from '../stores/auth.js';
import { useCloudSave } from '../composables/useCloudSave.js';
import { useFooterAvoidance } from '../composables/useFooterAvoidance.js';
import SheetResponsive from './SheetResponsivePage.vue';
import SheetDense from './SheetDensePage.vue';
import SheetClassic from './SheetClassicPage.vue';
import ReportModal from '../components/community/ReportModal.vue';
import { STORAGE_KEYS } from '../constants.js';

const route = useRoute();
const router = useRouter();
const store = useBuilderV3Store();
const auth = useAuthStore();
const { saveToCloud } = useCloudSave();

const charId = route.params.charId as string;

const loading = ref(true);
const notFound = ref(false);
const charName = ref('');
const ownerUid = ref('');
const portraitUrl = ref<string | null>(null);
const powerLayout = ref<{ sections: Array<{ name: string; powerIds: string[] }> } | null>(null);
const portraitShape = ref<'square' | 'circle'>('square');
const saveStatus = ref('');
const showReport = ref(false);
const sidebarOpen = ref(false);
const { footerOverlap: sidebarToggleFooterOverlap } = useFooterAvoidance();

type SheetMode = 'responsive' | 'dense' | 'classic';
const STORAGE_KEY = STORAGE_KEYS.SHEET_MODE;
const mode = ref<SheetMode>('responsive');

function setMode(m: SheetMode) {
  mode.value = m;
  localStorage.setItem(STORAGE_KEY, m);
  // On mobile the sidebar covers the whole sheet — close it so the user
  // sees the mode they just picked take effect.
  sidebarOpen.value = false;
}

const modes: { id: SheetMode; label: string }[] = [
  { id: 'responsive', label: 'Digital' },
  { id: 'dense', label: 'Dense' },
  { id: 'classic', label: 'Classic' },
];

onMounted(async () => {
  const savedMode = localStorage.getItem(STORAGE_KEY) as SheetMode | null;
  if (savedMode === 'dense' || savedMode === 'responsive' || savedMode === 'classic') {
    mode.value = savedMode;
  }

  await store.init();

  // Wait for the session to settle before reading: an owner's own private
  // sheet on a slow phone was read before auth landed and refused. And a
  // refused read (a private character behind a shared link) used to throw
  // out of this hook, leaving "Loading character..." up forever (prod
  // error, 2026-09-02) — it is the not-found state.
  if (!auth.isAuthReady) {
    await new Promise<void>(resolve => {
      const stop = watch(() => auth.isAuthReady, ready => { if (ready) { stop(); resolve(); } }, { immediate: true });
    });
  }
  let char: Awaited<ReturnType<typeof getPublicCharacter>> = null;
  try {
    char = await getPublicCharacter(charId);
  } catch (e) {
    console.warn('[character] read refused:', e);
    char = null;
  }
  if (!char || !char.payload) {
    notFound.value = true;
    loading.value = false;
    return;
  }

  charName.value = char.name;
  ownerUid.value = char.ownerUid;
  const charDoc = char as unknown as { portraitUrl?: string; portraitShape?: string; powerLayout?: { sections: Array<{ name: string; powerIds: string[] }> } | null };
  portraitUrl.value = charDoc.portraitUrl ?? null;
  portraitShape.value = charDoc.portraitShape === 'circle' ? 'circle' : 'square';
  powerLayout.value = charDoc.powerLayout ?? null;

  guideText.value = (char as { guideText?: string | null }).guideText ?? '';
  guideDraft.value = guideText.value;

  const payload = char.payload as Record<string, any>;
  await store.restoreFromPayload(payload, char.name);
  loading.value = false;
});

// ── Build guide (roadmap C2-full) ────────────────────────────
// Long-form owner-written notes — leveling path, tactics, why the picks.
// Plain text with paragraphs; shown collapsed above the sheet.
const guideText = ref('');
const guideDraft = ref('');
const guideOpen = ref(false);
const guideEditing = ref(false);
const guideSaving = ref(false);
const isOwner = () => !!auth.currentUser && auth.currentUser.uid === ownerUid.value;

async function saveGuide(): Promise<void> {
  if (guideSaving.value || !isOwner()) return;
  guideSaving.value = true;
  try {
    await setCharacterGuide(charId, guideDraft.value);
    guideText.value = guideDraft.value.trim() ? guideDraft.value : '';
    guideEditing.value = false;
    if (guideText.value) guideOpen.value = true;
  } finally {
    guideSaving.value = false;
  }
}

async function handleSaveToCloud() {
  if (!auth.isSignedIn) {
    auth.openAuthModal();
    return;
  }
  const result = await saveToCloud();
  if (result) {
    saveStatus.value = 'Saved to your characters!';
    setTimeout(() => { saveStatus.value = ''; }, 3000);
  }
  return result;
}

/** Copy this build to my characters and jump straight into the builder —
 *  the store already holds the restored payload, so editing is seamless. */
async function handleCopyAndEdit() {
  const result = await handleSaveToCloud();
  if (result) {
    store.charId = result.id;
    router.push('/builder');
  }
}
</script>

<template>
  <div v-if="loading" class="page-state"><UiLoading label="Loading character…" /></div>

  <!-- Update 2 (D7): an empty place says what it is and offers the next thing to do. -->
  <UiEmptyState
    v-else-if="notFound" :icon="NotFoundIcon" title="This character is not here"
    text="It is private, or the link is to a character that no longer exists. Its owner can share it from the sheet's Share button."
  >
    <button class="btn btn--primary" @click="router.push({ name: 'community' })">Browse the community</button>
    <button class="btn btn--secondary" @click="router.push('/characters')">My characters</button>
  </UiEmptyState>

  <div v-else class="sheet-layout" :class="{ 'sidebar-open': sidebarOpen }">
    <!-- Mobile toggle -->
    <button
      class="sidebar-toggle"
      :style="{ '--sheet-footer-overlap': `${sidebarToggleFooterOverlap}px` }"
      @click="sidebarOpen = !sidebarOpen"
      aria-label="Toggle sidebar"
    >
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
        <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>
    </button>

    <!-- Sidebar overlay (mobile) -->
    <div v-if="sidebarOpen" class="sheet-sidebar-overlay" @click="sidebarOpen = false" />

    <!-- LEFT SIDEBAR -->
    <aside class="sheet-sidebar" :class="{ open: sidebarOpen }">
      <!-- Close (mobile only — the open sidebar covers the toggle and overlay) -->
      <button class="sidebar-close" @click="sidebarOpen = false" aria-label="Close sidebar">✕</button>

      <div class="sb-char-summary">
        <div class="sb-char-name">{{ charName }}</div>
        <div class="sb-char-detail">{{ store.raceName ?? '' }} {{ store.className ?? '' }} Lv{{ store.level }}</div>
      </div>

      <!-- Sheet mode -->
      <div class="sb-section">
        <div class="sb-section-title">View</div>
        <div class="sb-mode-group">
          <button
            v-for="m in modes" :key="m.id"
            class="sb-mode-btn" :class="{ active: mode === m.id }"
            @click="setMode(m.id)"
          >{{ m.label }}</button>
        </div>
      </div>

      <!-- Save to my chars -->
      <div class="sb-section">
        <div class="sb-section-title">Actions</div>
        <button class="sb-btn sb-btn--cloud" @click="handleSaveToCloud">
          Save to My Characters
        </button>
        <button class="sb-btn" @click="handleCopyAndEdit"
          title="Copies this build to your characters and opens it in the builder">
          <UiGlyph name="hammer" /> Copy &amp; Edit in Builder
        </button>
        <div v-if="saveStatus" class="sb-status">{{ saveStatus }}</div>
        <div v-if="!auth.isSignedIn" class="sb-note">Sign in to save</div>
      </div>

      <!-- Report -->
      <div class="sb-section" v-if="auth.isSignedIn">
        <button class="sb-btn sb-btn--ghost" @click="showReport = true">Report Character</button>
      </div>

      <!-- Back -->
      <div class="sb-section sb-back">
        <button class="sb-btn" @click="router.push({ name: 'community' })">← Back to Community</button>
      </div>
    </aside>

    <!-- MAIN CONTENT -->
    <div class="sheet-main">
      <!-- Build guide (roadmap C2-full) -->
      <div v-if="guideText || isOwner()" class="guide-panel">
        <div class="guide-head">
          <button v-if="guideText" class="guide-toggle" @click="guideOpen = !guideOpen">
            <UiGlyph name="book-open" /> Build Guide {{ guideOpen ? '▾' : '▸' }}
          </button>
          <span v-else class="guide-toggle guide-toggle--empty"><UiGlyph name="book-open" /> No guide yet</span>
          <button
            v-if="isOwner() && !guideEditing"
            class="guide-edit-btn"
            @click="guideEditing = true; guideOpen = true"
          >{{ guideText ? '✎ Edit' : '✎ Write a guide' }}</button>
        </div>
        <div v-if="guideEditing" class="guide-editor">
          <textarea
            v-model="guideDraft" rows="12" maxlength="20000" class="guide-input"
            placeholder="Why these picks, the leveling path, tactics at the table, gear priorities… Plain text; blank lines make paragraphs."
          ></textarea>
          <div class="guide-editor-actions">
            <button class="sb-btn" :disabled="guideSaving" @click="saveGuide">{{ guideSaving ? 'Saving…' : 'Save guide' }}</button>
            <button class="sb-btn sb-btn--ghost" @click="guideEditing = false; guideDraft = guideText">Cancel</button>
          </div>
        </div>
        <div v-else-if="guideOpen && guideText" class="guide-body">{{ guideText }}</div>
      </div>

      <SheetResponsive v-if="mode === 'responsive'" :session-mode="false" :portrait-url="portraitUrl" :portrait-shape="portraitShape" :power-layout="powerLayout" />
      <SheetDense v-else-if="mode === 'dense'" />
      <SheetClassic v-else-if="mode === 'classic'" />
    </div>
  </div>

  <ReportModal
    v-if="showReport"
    target-type="entry"
    :target-id="charId"
    :target-name="charName"
    @close="showReport = false"
  />
</template>

<style scoped>
.page-state {
  text-align: center;
  color: var(--text-muted);
  padding: 60px 20px;
  font-size: var(--text-sm);
  display: flex; flex-direction: column; align-items: center; gap: 16px;
}

.sheet-layout {
  display: grid;
  grid-template-columns: 220px 1fr;
  gap: 0;
  min-height: calc(100vh - var(--header-height) - 48px);
}

/* Build guide (roadmap C2-full) */
.guide-panel {
  margin: var(--space-3) var(--space-3) 0;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-secondary);
}
.guide-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.guide-toggle {
  background: none; border: none; color: var(--text-primary);
  font-size: var(--text-base); font-weight: 700; cursor: pointer; padding: 2px 0;
}
.guide-toggle--empty { color: var(--text-muted, #888); font-weight: 400; cursor: default; }
.guide-edit-btn {
  background: none; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); padding: 2px 10px; font-size: var(--text-xs); cursor: pointer;
}
.guide-body {
  margin-top: var(--space-2);
  white-space: pre-wrap;
  line-height: 1.6;
  font-size: var(--text-base);
  color: var(--text-secondary);
  max-width: 75ch;
}
.guide-editor { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
.guide-input {
  width: 100%; background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); padding: var(--space-2);
  font-size: var(--text-base); line-height: 1.5; font-family: inherit;
}
.guide-editor-actions { display: flex; gap: var(--space-2); }

/* ── Sidebar toggle (mobile only) ── */
.sidebar-toggle {
  display: none;
  position: fixed;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px) + var(--sheet-footer-overlap, 0px));
  left: 16px;
  z-index: 50;
  width: 40px; height: 40px;
  border-radius: 50%;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  color: var(--text-secondary);
  cursor: pointer;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 8px rgba(0,0,0,0.3);
}
.sidebar-toggle:hover { background: var(--bg-hover); color: var(--text-primary); }

/* ── Sidebar ── */
.sheet-sidebar {
  background: var(--bg-secondary);
  border-right: 1px solid var(--border-primary);
  padding: var(--space-3);
  overflow-y: auto;
  height: calc(100vh - var(--header-height) - 48px);
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}
.sheet-sidebar-overlay { display: none; }

/* Close button lives in the sidebar; only needed when the sidebar is an
   overlay drawer (mobile), where it may cover the toggle + backdrop.
   Sticky so it stays reachable while the drawer content scrolls. */
.sidebar-close {
  display: none;
  position: sticky;
  top: 0;
  margin-left: auto;
  margin-bottom: var(--space-2);
  z-index: 2;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  color: var(--text-secondary);
  cursor: pointer;
  align-items: center;
  justify-content: center;
  font-size: var(--text-base);
}
.sidebar-close:hover { background: var(--bg-hover); color: var(--text-primary); }

.sb-char-summary {
  padding: var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  margin-bottom: var(--space-3);
}
.sb-char-name { font-weight: 700; font-size: var(--text-base); }
.sb-char-detail { font-size: var(--text-2xs); color: var(--text-muted); margin-top: 2px; }

.sb-section { margin-bottom: var(--space-3); }
.sb-section-title {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--text-muted); margin-bottom: var(--space-2);
}

.sb-mode-group { display: flex; gap: 2px; }
.sb-mode-btn {
  flex: 1; padding: 4px 0;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-muted);
  font-size: var(--text-2xs); cursor: pointer; text-align: center;
}
.sb-mode-btn:hover { background: var(--bg-hover); color: var(--text-secondary); }
.sb-mode-btn.active { background: var(--bg-active); color: var(--text-primary); border-color: var(--accent-blue); }

.sb-btn {
  display: block; width: 100%; padding: 6px 10px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-secondary);
  font-size: var(--text-xs); cursor: pointer; text-align: center; text-decoration: none;
}
.sb-btn:hover { background: var(--bg-hover); color: var(--text-primary); }

.sb-btn--cloud { background: rgba(91,189,114,0.1); border-color: rgba(91,189,114,0.3); color: var(--accent-green); }
.sb-btn--cloud:hover { background: rgba(91,189,114,0.18); }
.sb-btn--ghost { background: none; color: var(--text-muted); border-color: transparent; }
.sb-btn--ghost:hover { color: var(--text-primary); border-color: var(--border-primary); }

.sb-status { font-size: var(--text-2xs); color: var(--accent-green); text-align: center; padding: 3px 0; }
.sb-note { font-size: var(--text-3xs); color: var(--text-muted); text-align: center; padding: 2px 0; }

.sb-back { margin-top: auto; padding-top: var(--space-3); border-top: 1px solid var(--border-primary); }

/* ── Main content ── */
.sheet-main {
  padding: var(--space-4);
  overflow-y: auto;
  min-width: 0;
}

/* ── Shared btn ── */
/* .btn chrome comes from main.css (global family). */
/* ── Mobile ── */
@media (max-width: 1023px) {
  .sheet-layout { grid-template-columns: 1fr; }
  .sidebar-toggle { display: flex; }

  .sidebar-toggle {
    min-width: 44px;
    min-height: 44px;
    width: 44px;
    height: 44px;
  }

  .sheet-sidebar {
    position: fixed;
    top: var(--header-height);
    left: 0; bottom: 0;
    width: 240px;
    z-index: 1000;
    transform: translateX(-100%);
    transition: transform 0.2s ease;
    height: auto;
  }
  .sheet-sidebar.open { transform: translateX(0); }

  .sidebar-close {
    display: flex;
    min-width: 44px;
    min-height: 44px;
  }

  .sheet-sidebar-overlay {
    display: block;
    position: fixed;
    inset: 0;
    top: var(--header-height);
    background: rgba(0,0,0,0.5);
    z-index: 999;
  }

  .sheet-main { padding: var(--space-2); }
}

/* ── Phone: full-width sidebar ── */
@media (max-width: 767px) {
  .sheet-sidebar.open {
    width: 100vw;
    max-width: 100vw;
  }

  .sheet-main {
    padding: var(--space-1);
  }
}
</style>
