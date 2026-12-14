<script setup lang="ts">
/**
 * Character Sheet — wrapper with sidebar for save/load/export + mode switching.
 * V3: Uses Firestore for cloud saves, localStorage autosave for crash recovery.
 */
import { ref, computed, onMounted, watch } from 'vue';
import SheetResponsive from './SheetResponsivePage.vue';
import SheetDense from './SheetDensePage.vue';
import SheetClassic from './SheetClassicPage.vue';
import ExportModal from '../components/ExportModal.vue';
import { STORAGE_KEYS } from '../constants.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useAuthStore } from '../stores/auth.js';
import { useCloudSave, type CloudCharacter } from '../composables/useCloudSave.js';
import { useFooterAvoidance } from '../composables/useFooterAvoidance.js';
import { useLiveState } from '../composables/useLiveState.js';
import { loadCharacter, saveCharacterPortrait, updateCharacterPortraitShape, updateCharacterVisibility, updateCharacterPowerLayout, updateCharacterSheetNotes, updateCharacterPreparedPoisons, type PowerLayout } from '../firebase.js';
import PreparedPoisonsPanel from '../components/sheet/PreparedPoisonsPanel.vue';
import type { PoisonUseStamp, DetailRowLite } from '../utils/poisonUseStamp.js';
import { makeTokenPng, downloadDataUrl, storageProxyUrl } from '../utils/tokenMaker.js';
import PortraitFramer from '../components/PortraitFramer.vue';
import { parseFrame, type PortraitFrame } from '../utils/portraitFrame.js';
import { buildDiscordStatblock, characterShareLink } from '../utils/shareCharacter.js';
import { copyText } from '../utils/clipboard.js';
import { useToast } from '../composables/useToast.js';
import { sheetLoadFailureMessage } from '../utils/requestFailure.js';
import { useCampaignSourceRules } from '../composables/useCampaignSourceRules.js';
import { takenCampaignBans } from '../utils/campaignSourceRules.js';

const store = useBuilderV3Store();
// 0.8.365: the source rules of the campaigns this character is linked to (allowed books, allow/ban entries).
useCampaignSourceRules();
/** 0.8.365: entries this character has taken that its campaign bans (the DM's campaign settings). */
const campaignBannedTaken = computed(() => {
  const linked = store.campaignSourceRules;
  if (!linked) return [];
  const nm = (id: string | null) => (id ? store.nameMap[id] ?? null : null);
  const taken = [
    { internalId: store.raceInternalId, name: nm(store.raceInternalId), category: 'race' },
    { internalId: store.classInternalId, name: nm(store.classInternalId), category: 'class' },
    { internalId: store.paragonPathInternalId, name: nm(store.paragonPathInternalId), category: 'paragon path' },
    { internalId: store.epicDestinyInternalId, name: nm(store.epicDestinyInternalId), category: 'epic destiny' },
    ...Object.values(store.selectedPowerMap).map(p => ({ id: p.id, internalId: p.internalId, name: p.name, category: 'power' })),
    ...store.selectedFeatList.map(f => ({ id: f.id, internalId: f.internalId, name: f.name, category: 'feat' })),
    ...store.selectedEquipmentList.map(e => ({ id: e.id, internalId: e.internalId, name: e.name, category: 'item' })),
  ];
  return takenCampaignBans(linked.rules, taken);
});
const toast = useToast();
const authStore = useAuthStore();
const { cloudChars, listCloudCharacters, saveToCloud } = useCloudSave();
const live = useLiveState();

const showExportModal = ref(false);
const sidebarOpen = ref(false);
const saveStatus = ref('');
const loadingBuild = ref(false);
const sessionMode = ref(false);
const sessionStatus = ref('');
const { footerOverlap: sidebarToggleFooterOverlap } = useFooterAvoidance();

// ── Sheet mode ──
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

const modes: { id: SheetMode; label: string; desc: string }[] = [
  { id: 'responsive', label: 'Digital', desc: 'Spacious two-column layout' },
  { id: 'dense', label: 'Dense', desc: 'Compact tactical layout' },
  { id: 'classic', label: 'Classic', desc: 'Familiar reference layout' },
];

// ── Character name for sidebar display ──
const charSummary = computed(() => {
  if (!store.raceName && !store.className) return null;
  return {
    name: store.characterName,
    detail: `${store.raceName ?? '?'} ${store.className ?? '?'} Lv${store.level}`,
  };
});

// ── Restore autosave & sheet mode on mount ──
onMounted(async () => {
  // Restore sheet mode
  const savedMode = localStorage.getItem(STORAGE_KEY) as SheetMode | null;
  if (savedMode === 'dense' || savedMode === 'responsive' || savedMode === 'classic') {
    mode.value = savedMode;
  }

  // Ensure V3 store scaffolding is loaded
  await store.init();

  if (authStore.isSignedIn) listCloudCharacters();

  // Deep link: /sheet?load=<charId> opens a specific character (used by the
  // VTT's "Sheet" button and shareable links).
  const loadId = new URLSearchParams(window.location.search).get('load');
  if (loadId) {
    loadingBuild.value = true;
    // lane V (telemetry): a failed restore is said, not thrown into Vue's error handler (utils/requestFailure.ts).
    try { await store.load(loadId); } catch (err) { console.warn('[sheet] load failed:', err); toast.error(sheetLoadFailureMessage(err)); } finally { loadingBuild.value = false; }
    // 0.8.351 (H-GIFT2): the sheet saves the payload too, so it puts back a gift another tab's save dropped.
    if (!store.viewingReadOnly) void import('../composables/useGiftInbox.js').then(m => m.reconcileAcceptedGifts()).catch(() => {});
    // Read-only view of someone else's character: charId stays null (all
    // write paths inert), so the charId-driven portrait watcher never
    // fires — fetch the portrait directly off the viewed doc instead.
    if (store.viewingReadOnly) {
      try {
        const c = await loadCharacter(loadId);
        const doc = c as unknown as { portraitUrl?: string; portraitShape?: string };
        portraitUrl.value = doc?.portraitUrl ?? null;
        portraitShape.value = doc?.portraitShape === 'circle' ? 'circle' : 'square';
      } catch { /* unreadable — placeholder stays */ }
    }
  }
});

// Refresh recovery: a hard reload on /sheet used to land on "No Character"
// even seconds after saving (the builder restores its draft; the sheet
// didn't — persona audit). Unsaved builder work wins; otherwise reload the
// last-viewed cloud character once auth resolves.
watch(() => [authStore.isAuthReady, authStore.isSignedIn] as const, async ([ready, signedIn]) => {
  if (!ready || loadingBuild.value) return;
  if (store.classInternalId || store.raceInternalId) return; // already loaded
  if (new URLSearchParams(window.location.search).get('load')) return; // deep link owns it
  const draft = store.getAutosave();
  if (draft) {
    loadingBuild.value = true;
    // Third arg re-attaches the draft to its cloud doc (the autosave
    // stamps _charId) — restoring without it made a later Save CREATE a
    // duplicate character every session.
    try { await store.restoreFromPayload(draft, (draft.characterName as string) ?? '', (draft._charId as string) ?? null); }
    catch (err) { console.warn('[sheet] draft restore failed:', err); toast.error(sheetLoadFailureMessage(err)); }
    finally { loadingBuild.value = false; }
    return;
  }
  if (!signedIn) return;
  let lastId: string | null = null;
  try { lastId = localStorage.getItem('heroic4e_last_char_id'); } catch { /* fine */ }
  if (lastId) {
    loadingBuild.value = true;
    try { await store.load(lastId); } catch (err) { console.warn('[sheet] reload recovery failed:', err); toast.error(sheetLoadFailureMessage(err)); } finally { loadingBuild.value = false; }
    void import('../composables/useGiftInbox.js').then(m => m.reconcileAcceptedGifts()).catch(() => {});
  }
}, { immediate: true });

// ── Save / Load ──
async function handleCloudSave() {
  const result = await saveToCloud(store.charId ?? undefined);
  if (result) {
    store.charId = result.id;
    saveStatus.value = 'Saved!';
    setTimeout(() => { saveStatus.value = ''; }, 2000);
    if (authStore.isSignedIn) listCloudCharacters();
  }
}

async function handleCloudLoad(char: CloudCharacter) {
  loadingBuild.value = true;
  try {
    await store.init();
    const loaded = await store.load(char.id);
    if (loaded) {
      sidebarOpen.value = false;
    }
  } finally {
    loadingBuild.value = false;
  }
}

// ── Session Mode ──
async function toggleSessionMode() {
  if (sessionMode.value) {
    live.stopSession();
    sessionMode.value = false;
    sessionStatus.value = '';
    return;
  }

  if (!authStore.isSignedIn) {
    sessionStatus.value = 'Sign in to use Session Mode';
    setTimeout(() => { sessionStatus.value = ''; }, 3000);
    return;
  }

  if (!charSummary.value) {
    sessionStatus.value = 'Load a character first';
    setTimeout(() => { sessionStatus.value = ''; }, 3000);
    return;
  }

  // Auto-save to cloud to ensure we have a charId
  if (!store.charId) {
    sessionStatus.value = 'Saving to cloud...';
    const saved = await saveToCloud();
    if (!saved) {
      sessionStatus.value = 'Save failed';
      setTimeout(() => { sessionStatus.value = ''; }, 3000);
      return;
    }
    store.charId = saved.id;
    if (authStore.isSignedIn) listCloudCharacters();
  }

  sessionStatus.value = 'Starting session...';
  await live.startSession(store.charId!);
  sessionMode.value = true;
  sessionStatus.value = '';
  sidebarOpen.value = false;
}

// Watch for auth changes to refresh cloud characters
watch(() => authStore.isSignedIn, (signedIn) => {
  if (signedIn) listCloudCharacters();
});

// ── Character portrait ──
const portraitUrl = ref<string | null>(null);
const portraitShape = ref<'square' | 'circle'>('square');
const portraitStatus = ref('');
// The original behind a framed portrait and its frame (0.8.319), for re-framing without a new upload.
const portraitSourceUrl = ref<string | null>(null);
const portraitFrame = ref<PortraitFrame | null>(null);
// The framing dialog: a freshly picked file, or the stored image being re-framed.
const framer = ref<{ file: File | null; src: string | null; frame: PortraitFrame | null } | null>(null);
const framerBusy = ref(false);
const framerError = ref('');

// ── Custom power-card arrangement (persisted on the character doc) ──
const powerLayout = ref<PowerLayout | null>(null);
const sheetNotes = ref('');

async function onSaveNotes(notes: string): Promise<void> {
  sheetNotes.value = notes;
  if (!store.charId) return;
  try {
    await updateCharacterSheetNotes(store.charId, notes);
  } catch { /* stays local-only until connectivity returns */ }
}

// ── 0.8.353 (B-HYB3): the assassin poisons prepared at an extended rest (persisted on the character doc) ──
const preparedPoisons = ref<string[] | null>(null);
const poisonStamp = ref<PoisonUseStamp | null>(null);
const poisonItemFields = ref<Record<string, Record<string, string>>>({});
const poisonSaving = ref(false);
let poisonStampRead = 0;
// 0.8.353 (U-VERIFY-BUILDER): the key also follows the store's bundles. Opened by link (/sheet?load=<id>, the
// Characters page's Sheet button) the choices land before the class and choice bundles do, the stamp read then finds
// no recipe, and nothing re-ran it once the bundles arrived — the Poisons prepared panel never showed there.
watch(() => `${store.level}#${JSON.stringify(Object.entries(store.resolvedChoices ?? {}).filter(([k]) => k.startsWith('Class Feature:')))}#${Object.values(store.activePowerSelections).map(p => p.internalId || p.id).join('|')}#${store.classBundle.length}#${store.choiceBundles.length}`, async () => {
  const read = ++poisonStampRead;
  try {
    const { poisonUseStamp } = await import('../utils/poisonUseStamp.js');
    const { fetchEntryDetails } = await import('../proving/heroSetup.js');
    const fields: Record<string, Record<string, string>> = {};
    const fetchRows = async (ids: string[]): Promise<DetailRowLite[]> => {
      const rows = await fetchEntryDetails(ids);
      for (const r of rows) if (r.internalId && r.fields) fields[r.internalId] = r.fields;
      return rows as unknown as DetailRowLite[];
    };
    const selected = new Set(Object.values(store.activePowerSelections).map(p => p.internalId || p.id).filter(id => /^ID_/.test(id)));
    const stamp = await poisonUseStamp({ bundle: [...store.choiceBundles, ...store.classBundle], resolvedChoices: store.resolvedChoices, selectedPowerIds: selected, heldIds: store.grantedIds, level: store.level, fetchRows });
    if (read !== poisonStampRead) return;
    poisonStamp.value = stamp;
    poisonItemFields.value = fields;
  } catch { if (read === poisonStampRead) poisonStamp.value = null; }
}, { immediate: true });

async function onSavePoisons(ids: string[]): Promise<void> {
  if (!store.charId) return;
  poisonSaving.value = true;
  try {
    await updateCharacterPreparedPoisons(store.charId, ids);
    preparedPoisons.value = ids;
  } catch { /* stays unsaved; the panel keeps the picks on screen */ }
  finally { poisonSaving.value = false; }
}

async function onSaveLayout(layout: PowerLayout | null): Promise<void> {
  powerLayout.value = layout;
  if (!store.charId) return;
  try {
    await updateCharacterPowerLayout(store.charId, layout);
  } catch { /* stays local-only until the next successful save */ }
}

watch(() => store.charId, async (id) => {
  portraitUrl.value = null;
  portraitShape.value = 'square';
  portraitSourceUrl.value = null;
  portraitFrame.value = null;
  framer.value = null;
  powerLayout.value = null;
  sheetNotes.value = '';
  preparedPoisons.value = null;
  if (!id) return;
  try {
    const c = await loadCharacter(id);
    const doc = c as unknown as { portraitUrl?: string; portraitShape?: string; portraitSourceUrl?: string; portraitFrame?: unknown; powerLayout?: PowerLayout | null; sheetNotes?: string };
    portraitUrl.value = doc?.portraitUrl ?? null;
    portraitShape.value = doc?.portraitShape === 'circle' ? 'circle' : 'square';
    portraitSourceUrl.value = doc?.portraitSourceUrl ?? null;
    portraitFrame.value = parseFrame(doc?.portraitFrame);
    powerLayout.value = doc?.powerLayout ?? null;
    sheetNotes.value = doc?.sheetNotes ?? '';
    preparedPoisons.value = Array.isArray(c?.preparedPoisons) ? c!.preparedPoisons : null;
  } catch { /* signed out or unreadable — placeholder stays */ }
}, { immediate: true });

async function togglePortraitShape(): Promise<void> {
  if (!store.charId) return;
  const next = portraitShape.value === 'circle' ? 'square' : 'circle';
  portraitShape.value = next;
  try {
    await updateCharacterPortraitShape(store.charId, next);
  } catch { /* stays local-only until the next successful save */ }
}

// ── Sharing ──
const shareStatus = ref('');

function flashShare(msg: string): void {
  shareStatus.value = msg;
  setTimeout(() => { if (shareStatus.value === msg) shareStatus.value = ''; }, 2500);
}

/** Cloud-save if needed and lift private → unlisted so the link works. */
async function ensureShareable(): Promise<string | null> {
  if (!authStore.isSignedIn) {
    flashShare('Sign in to share');
    return null;
  }
  if (!store.charId) {
    const saved = await saveToCloud();
    if (!saved) { flashShare('Save failed'); return null; }
    store.charId = saved.id;
  }
  try {
    const docChar = await loadCharacter(store.charId);
    const vis = (docChar as unknown as { visibility?: string } | null)?.visibility ?? 'private';
    if (vis === 'private') await updateCharacterVisibility(store.charId, 'unlisted');
  } catch { /* visibility bump is best-effort */ }
  return store.charId;
}

async function copyShareLink(): Promise<void> {
  const id = await ensureShareable();
  if (!id) return;
  // 0.8.351 (telemetry: "writeText … Document is not focused"): utils/clipboard — a failure is a toast, never a throw.
  if (await copyText(characterShareLink(id))) flashShare('Link copied!');
}

async function copyForDiscord(): Promise<void> {
  const id = await ensureShareable();
  if (!id) return;
  if (await copyText(buildDiscordStatblock(store as unknown as Parameters<typeof buildDiscordStatblock>[0], id))) {
    flashShare('Statblock copied!');
  }
}

// The sheet header's portrait affordance reuses the sidebar's hidden file
// input so both paths share the same upload flow. With a portrait already
// set, both open the framing dialog on it (re-frame, or pick another image
// from inside the dialog); without one, the file picker opens first.
const portraitInput = ref<HTMLInputElement | null>(null);
function triggerPortraitPick(): void {
  if (!store.charId) return;
  const src = portraitSourceUrl.value ?? portraitUrl.value;
  if (!src) { portraitInput.value?.click(); return; }
  // An older portrait has no stored frame: it opens as the uploaded file, fresh.
  framerError.value = '';
  framer.value = { file: null, src, frame: portraitSourceUrl.value ? portraitFrame.value : null };
}

// Direct Storage loads fail on networks/extensions that block
// firebasestorage.googleapis.com — swap the display img to the same-origin
// proxy once, mirroring the token maker's fallback (a user's 403).
function onPortraitImgError(e: Event): void {
  const el = e.target as HTMLImageElement | null;
  if (!el || !portraitUrl.value) return;
  const proxied = storageProxyUrl(portraitUrl.value);
  if (proxied && el.src !== new URL(proxied, location.origin).href) el.src = proxied;
}

// G1: portrait → ringed 512px token PNG, downloadable for ANY VTT
// (ours renders portraits natively — this is for Foundry/Roll20 tables).
const tokenBusy = ref(false);
async function downloadToken(): Promise<void> {
  if (!portraitUrl.value || tokenBusy.value) return;
  tokenBusy.value = true;
  try {
    const png = await makeTokenPng(portraitUrl.value);
    const name = (charSummary.value?.name ?? 'character').replace(/[^\w-]+/g, '_').toLowerCase();
    downloadDataUrl(png, `${name}-token.png`);
  } catch {
    portraitStatus.value = 'Token render failed';
    setTimeout(() => { portraitStatus.value = ''; }, 3000);
  } finally {
    tokenBusy.value = false;
  }
}

async function onPortraitPicked(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !store.charId) return;
  if (file.size > 4 * 1024 * 1024) {
    portraitStatus.value = 'Image too large (4 MB max)';
    setTimeout(() => { portraitStatus.value = ''; }, 3000);
    return;
  }
  // (BrcMoFC2vhvJuqhNZXtn): frame it before anything uploads.
  framerError.value = '';
  framer.value = { file, src: null, frame: null };
}

async function onFramerSave(result: { blob: Blob; frame: PortraitFrame; file: File | null }): Promise<void> {
  const id = store.charId;
  const open = framer.value;
  if (!id || !open || framerBusy.value) return;
  framerBusy.value = true;
  framerError.value = '';
  try {
    const saved = await saveCharacterPortrait(id, {
      framed: result.blob,
      frame: result.frame,
      sourceFile: result.file,
      // Re-framing the stored image: it stays the source (an older portrait becomes one here).
      sourceUrl: result.file ? null : open.src,
    });
    if (store.charId !== id) return;
    portraitUrl.value = saved.portraitUrl;
    portraitSourceUrl.value = saved.portraitSourceUrl;
    portraitFrame.value = result.frame;
    framer.value = null;
  } catch {
    framerError.value = 'Upload failed. Check your connection and try again.';
  } finally {
    framerBusy.value = false;
  }
}
</script>

<template>
  <div class="sheet-layout" :class="{ 'sidebar-open': sidebarOpen }">
    <!-- Mobile toggle (only when a character is loaded — on the empty
         state it floated over nothing and opened an empty sidebar) -->
    <button
      v-if="charSummary"
      class="sidebar-toggle"
      :style="{ '--sheet-footer-overlap': `${sidebarToggleFooterOverlap}px` }"
      @click="sidebarOpen = !sidebarOpen"
      aria-label="Toggle sheet sidebar"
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

      <!-- Character summary -->
      <div v-if="charSummary" class="sb-char-summary">
        <button
          type="button"
          class="sb-portrait"
          :class="{ 'sb-portrait--disabled': !store.charId }"
          :style="portraitUrl && portraitShape === 'square' ? { borderRadius: '6px' } : {}"
          :disabled="!store.charId"
          :title="store.charId ? (portraitUrl ? 'Frame or change the character image' : 'Upload a character image') : 'Save to cloud first to add an image'"
          :aria-label="portraitUrl ? 'Frame or change the character image' : 'Upload a character image'"
          @click="triggerPortraitPick"
        >
          <img v-if="portraitUrl" :src="portraitUrl" alt="Character portrait" class="sb-portrait-img" @error="onPortraitImgError" />
          <span v-else class="sb-portrait-placeholder"><UiGlyph name="drama" /></span>
          <span class="sb-portrait-edit" aria-hidden="true"><UiGlyph name="pencil" /></span>
        </button>
        <input ref="portraitInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" :disabled="!store.charId" hidden @change="onPortraitPicked" />
        <div>
          <div class="sb-char-name">{{ charSummary.name }}</div>
          <div class="sb-char-detail">{{ charSummary.detail }}</div>
          <div v-if="portraitStatus" class="sb-portrait-status">{{ portraitStatus }}</div>
          <button
            v-if="portraitUrl && store.charId"
            class="sb-token-btn"
            title="Move and zoom the image inside its token and card frames"
            @click="triggerPortraitPick"
          >Frame image</button>
          <button
            v-if="portraitUrl"
            class="sb-token-btn"
            :disabled="tokenBusy"
            title="Download a ringed 512px token PNG of this portrait — drop it into any VTT"
            @click="downloadToken"
          ><UiGlyph v-if="!(tokenBusy)" name="arrow-down" /> {{ tokenBusy ? 'Rendering…' : 'VTT token' }}</button>
        </div>
      </div>
      <div v-else class="sb-char-empty">No character loaded</div>

      <!-- Sheet mode -->
      <div class="sb-section">
        <div class="sb-section-title">View</div>
        <div class="sb-mode-group">
          <button
            v-for="m in modes" :key="m.id"
            class="sb-mode-btn" :class="{ active: mode === m.id && !sessionMode }"
            @click="setMode(m.id)"
            :title="m.desc"
          >{{ m.label }}</button>
        </div>
      </div>

      <!-- Session Mode -->
      <div class="sb-section">
        <div class="sb-section-title">Play Session</div>
        <button
          class="sb-btn sb-btn--session"
          :class="{ 'sb-btn--session-active': sessionMode }"
          @click="toggleSessionMode"
          :disabled="!charSummary"
          :title="sessionMode ? 'End session' : 'Track HP, conditions, and power usage at the table'"
        >
          <UiGlyph name="swords" /> {{ sessionMode ? 'End Session' : 'Start Session' }}
        </button>
        <div v-if="sessionStatus" class="sb-status">{{ sessionStatus }}</div>
        <div v-if="!authStore.isSignedIn" class="sb-session-note">Requires sign-in</div>
      </div>

      <!-- Share -->
      <div class="sb-section">
        <div class="sb-section-title">Share</div>
        <div class="sb-actions">
          <button class="sb-btn" :disabled="!charSummary" @click="copyShareLink"
            title="Copies a link anyone can open — the character becomes visible to people with the link">
            <UiGlyph name="link" /> Copy Share Link
          </button>
          <button class="sb-btn" :disabled="!charSummary" @click="copyForDiscord"
            title="Copies a compact statblock formatted for Discord, with the share link attached">
            <UiGlyph name="message-circle" /> Copy for Discord
          </button>
        </div>
        <div v-if="shareStatus" class="sb-status">{{ shareStatus }}</div>
      </div>

      <!-- Save actions (hidden while viewing someone else's character —
           Save here would quietly create the viewer's own copy) -->
      <div v-if="!store.viewingReadOnly" class="sb-section">
        <div class="sb-section-title">Save</div>
        <div class="sb-actions">
          <button
            v-if="authStore.isSignedIn"
            class="sb-btn sb-btn--cloud"
            @click="handleCloudSave"
            :disabled="!charSummary"
          >
            Save
          </button>
          <div v-if="!authStore.isSignedIn" class="sb-auth-prompt">
            <button class="sb-btn sb-btn--signin" @click="authStore.openAuthModal()">Sign in to save</button>
          </div>
          <div v-if="saveStatus" class="sb-status">{{ saveStatus }}</div>
        </div>
      </div>

      <!-- Export -->
      <div class="sb-section">
        <div class="sb-section-title">Export</div>
        <button
          class="sb-btn sb-btn--export"
          @click="showExportModal = true"
          :disabled="!charSummary"
          title="PDF and print, .dnd4e, Roll20 macros (all powers + one dropdown per action type), Foundry, plain text"
        >
          Export / Print
        </button>
        <!-- A user could not find the Roll20 macros at all — the button said
             nothing about what is behind it. -->
        <div class="sb-export-hint">PDF · .dnd4e · Roll20 macros · Foundry</div>
      </div>

      <!-- Load -->
      <div class="sb-section">
        <div class="sb-section-title">Load Character</div>
        <div v-if="loadingBuild" class="sb-loading"><UiLoading /></div>
        <template v-else-if="authStore.isSignedIn">
          <div v-if="cloudChars.length > 0" class="sb-save-list">
            <button
              v-for="c in cloudChars" :key="c.id"
              class="sb-save-item"
              @click="handleCloudLoad(c)"
            >
              <span class="sb-save-name">{{ c.name }}</span>
              <span class="sb-save-meta">{{ c.raceName || '' }} {{ c.className || '' }} Lv{{ c.level }}</span>
            </button>
          </div>
          <div v-else class="sb-empty">No saved characters yet.</div>
        </template>
        <template v-else>
          <div class="sb-empty">Sign in to access saved characters.</div>
        </template>
      </div>

      <!-- Edit link -->
      <div class="sb-section sb-edit">
        <router-link to="/builder" class="sb-btn sb-btn--edit">Edit in Builder</router-link>
      </div>
    </aside>

    <!-- MAIN CONTENT -->
    <div class="sheet-main">
      <!-- DM/party view of a linked character (campaign page "View sheet") -->
      <div v-if="store.viewingReadOnly" class="readonly-banner">
        Viewing another player's character — read-only. Their own saves keep it up to date.
        <div v-if="store.foreignStampNote" class="readonly-stamp-note" data-testid="foreign-stamp-note">{{ store.foreignStampNote }}</div>
      </div>
      <!-- 0.8.365: something this character took is banned by its campaign (the DM's campaign settings) -->
      <div v-if="campaignBannedTaken.length" class="campaign-ban-banner" role="status" data-testid="campaign-ban-flag">
        <UiGlyph name="ban" />
        <span>Banned by the campaign ({{ store.campaignSourceRules?.names.join(', ') }}):
          {{ campaignBannedTaken.map(b => `${b.name} (${b.category})`).join(', ') }}. Talk to your DM, or change it in the builder.</span>
      </div>
      <ExportModal v-if="showExportModal" @close="showExportModal = false" />
      <PortraitFramer
        v-if="framer"
        :file="framer.file"
        :src="framer.src"
        :initial-frame="framer.frame"
        :busy="framerBusy"
        :error="framerError"
        @save="onFramerSave"
        @cancel="framer = null"
      />

      <div v-if="loadingBuild" class="sheet-loading">Loading character...</div>
      <template v-else>
        <PreparedPoisonsPanel
          v-if="poisonStamp"
          :stamp="poisonStamp"
          :saved="preparedPoisons"
          :editable="!!store.charId && !store.viewingReadOnly"
          :item-fields="poisonItemFields"
          :busy="poisonSaving"
          variant="sheet"
          @save="onSavePoisons"
        />
        <SheetResponsive
          v-if="mode === 'responsive'"
          :session-mode="sessionMode"
          :portrait-url="portraitUrl"
          :portrait-shape="portraitShape"
          :portrait-editable="!!store.charId"
          :power-layout="powerLayout"
          :layout-editable="!!store.charId"
          :sheet-notes="sheetNotes"
          :notes-editable="!!store.charId"
          @edit-portrait="triggerPortraitPick"
          @toggle-portrait-shape="togglePortraitShape"
          @save-layout="onSaveLayout"
          @save-notes="onSaveNotes"
          @toggle-session="toggleSessionMode"
        />
        <SheetDense v-else-if="mode === 'dense'" />
        <SheetClassic v-else-if="mode === 'classic'" />
      </template>
    </div>
  </div>
</template>

<style scoped>
.sheet-layout {
  display: grid;
  grid-template-columns: 220px 1fr;
  gap: 0;
  min-height: calc(100vh - var(--header-height) - 48px);
}

/* ── Sidebar toggle (mobile only) ── */
.sidebar-toggle {
  display: none;
  position: fixed;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px) + var(--sheet-footer-overlap, 0px));
  /* Bottom-RIGHT: on the left it sat over section titles and the thumb
     side is the right for most users (persona audit). */
  right: 16px;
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

/* ── Sidebar content ── */
.sb-char-summary {
  padding: var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  margin-bottom: var(--space-3);
  display: flex;
  align-items: center;
  gap: 10px;
}
.sb-portrait {
  position: relative;
  width: 48px; height: 48px;
  border-radius: 50%;
  border: 1px solid var(--border-primary);
  background: var(--bg-primary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  overflow: hidden;
  flex-shrink: 0;
  padding: 0;
  color: inherit;
  font: inherit;
}
.sb-portrait:focus-visible { outline: 2px solid var(--accent-gold, #c9a227); outline-offset: 2px; }
.sb-portrait--disabled { cursor: default; opacity: 0.6; }
.sb-portrait-img { width: 100%; height: 100%; object-fit: cover; }
.sb-portrait-placeholder { font-size: var(--text-xl); opacity: 0.7; }
.sb-portrait-edit {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.55);
  color: #fff; font-size: var(--text-base);
  opacity: 0;
  transition: opacity 0.12s;
}
.sb-portrait:hover:not(.sb-portrait--disabled) .sb-portrait-edit { opacity: 1; }
.sb-portrait-status { font-size: var(--text-3xs); color: var(--accent-gold, #c9a227); margin-top: 2px; }
.sb-token-btn {
  margin-top: 4px;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  font-size: var(--text-3xs);
  padding: 1px 6px;
  cursor: pointer;
}
.sb-token-btn:hover { color: var(--text-primary); border-color: var(--accent-gold, #c9a227); }
.sb-token-btn:disabled { opacity: 0.6; cursor: default; }
.sb-char-name { font-weight: 700; font-size: var(--text-base); }
.sb-char-detail { font-size: var(--text-2xs); color: var(--text-muted); margin-top: 2px; }
.sb-char-empty { font-size: var(--text-xs); color: var(--text-muted); padding: var(--space-2); margin-bottom: var(--space-3); }

.sb-section {
  margin-bottom: var(--space-3);
}
.sb-section-title {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--text-muted); margin-bottom: var(--space-2);
}

/* Mode buttons */
.sb-mode-group { display: flex; gap: 2px; }
.sb-mode-btn {
  flex: 1; padding: 4px 0;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-muted);
  font-size: var(--text-2xs); cursor: pointer; text-align: center;
}
.sb-mode-btn:hover { background: var(--bg-hover); color: var(--text-secondary); }
.sb-mode-btn.active { background: var(--bg-active); color: var(--accent-gold); border-color: var(--accent-gold); }

/* Action buttons. 0.8.357 (K5): the kit's two looks. This column had five — a purple, a green, a gold, a blue and a
   grey button one under the other, each a different way of saying "a button". One of them is the thing to do (Save:
   the brand gold); the rest are the quiet secondary; a switch that is on wears the gold outline. */
.sb-actions { display: flex; flex-direction: column; gap: 4px; }
.sb-btn {
  display: flex; align-items: center; justify-content: center; gap: 6px;
  width: 100%; min-height: 34px; padding: 4px 10px;
  background: var(--bg-active); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-secondary);
  font-size: var(--text-sm); font-weight: 600; line-height: 1.2;
  cursor: pointer; text-align: center; text-decoration: none;
}
.sb-btn:hover { background: var(--bg-hover); color: var(--text-primary); text-decoration: none; }
.sb-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.sb-btn:disabled { opacity: 0.45; cursor: not-allowed; }

.sb-btn--cloud, .sb-btn--cloud:hover { background: var(--accent-gold); border-color: var(--accent-gold); color: var(--accent-ink); }
.sb-btn--cloud:hover { filter: brightness(1.08); }
.sb-export-hint {
  margin-top: var(--space-1);
  font-size: var(--text-2xs);
  line-height: 1.3;
  color: var(--text-muted);
}

.sb-btn--session-active, .sb-btn--session-active:hover {
  background: rgba(196, 163, 90, 0.12);
  border-color: var(--accent-gold);
  color: var(--accent-gold);
}
.sb-session-note { font-size: var(--text-2xs); color: var(--text-muted); padding: 2px 0; text-align: center; }

.sb-status { font-size: var(--text-2xs); color: var(--accent-green); text-align: center; padding: 2px 0; }

/* Load list */
.sb-list-label { font-size: var(--text-3xs); color: var(--text-muted); font-weight: 600; margin-bottom: 2px; margin-top: var(--space-2); }
.sb-save-list { display: flex; flex-direction: column; gap: 2px; }
.sb-save-item {
  display: flex; flex-direction: column; padding: 6px 8px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); cursor: pointer;
  text-align: left; width: 100%;
}
.sb-save-item:hover { background: var(--bg-hover); border-color: var(--accent-blue); }
.sb-save-name { font-size: var(--text-xs); font-weight: 600; color: var(--text-primary); }
.sb-save-meta { font-size: var(--text-3xs); color: var(--text-muted); }

.sb-auth-prompt { margin-top: var(--space-2); }
.sb-empty { font-size: var(--text-2xs); color: var(--text-muted); padding: var(--space-2) 0; }
.sb-loading { font-size: var(--text-2xs); color: var(--text-muted); padding: var(--space-2) 0; }
.sb-edit { margin-top: auto; padding-top: var(--space-3); border-top: 1px solid var(--border-primary); }

/* ── Main content area ── */
.sheet-main {
  padding: var(--space-4);
  overflow-y: auto;
  min-width: 0;
}
.readonly-banner {
  background: color-mix(in srgb, var(--accent-gold, #c9a45c) 14%, transparent);
  border: 1px solid var(--accent-gold, #c9a45c);
  border-radius: var(--border-radius-md);
  padding: 8px 14px;
  margin-bottom: 12px;
  font-size: var(--text-sm);
}
.campaign-ban-banner {
  display: flex; align-items: flex-start; gap: var(--space-2); margin-bottom: var(--space-3); padding: var(--space-2) var(--space-3);
  border: 1px solid var(--accent-red); border-radius: var(--border-radius); background: var(--bg-surface);
  color: var(--text-primary); font-size: var(--text-sm);
}
.campaign-ban-banner :deep(svg) { color: var(--accent-red); flex-shrink: 0; margin-top: 2px; }
.readonly-stamp-note { margin-top: 4px; font-size: var(--text-xs); color: var(--text-muted); }
.sheet-loading { text-align: center; padding: var(--space-8); color: var(--text-muted); }

/* ── Tablet & below: sidebar becomes overlay ── */
@media (max-width: 1023px) {
  .sheet-layout {
    grid-template-columns: 1fr;
  }

  .sidebar-toggle {
    display: flex;
    min-width: 44px;
    min-height: 44px;
    width: 44px;
    height: 44px;
  }

  .sheet-sidebar {
    position: fixed;
    top: var(--header-height);
    left: 0;
    bottom: 0;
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

  .sb-mode-btn {
    min-height: 44px;
  }
}

/* ── Phone: full-width sidebar ── */
@media (max-width: 767px) {
  .sheet-sidebar.open {
    width: 100vw;
    max-width: 100vw;
  }
  /* overflow:visible so the sheet jump bar's position:sticky anchors to
     the real page scroller (app-main) instead of this non-scrolling
     wrapper — with overflow:auto here the bar never stuck. */
  .sheet-main { overflow: visible; }
}

/* ── Print: hide sidebar ── */
@media print {
  .sheet-layout { grid-template-columns: 1fr; }
  .sheet-sidebar, .sidebar-toggle, .sheet-sidebar-overlay { display: none !important; }
  .sheet-main { padding: 0; }
}
</style>
