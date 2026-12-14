<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { UserPlus, SearchX } from 'lucide-vue-next';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useCloudSave, type CloudCharacter } from '../composables/useCloudSave.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { formatDateShort, formatDateRelative } from '../utils/formatDate.js';
import { updateCharacterVisibility, getDb } from '../firebase.js';
import { doc, getDoc } from 'firebase/firestore';
import { confirmDialog } from '../composables/useConfirmDialog.js';

const router = useRouter();
const authStore = useAuthStore();
const v3Store = useBuilderV3Store();
const { cloudChars, loading, listCloudCharacters, loadFromCloud, deleteFromCloud } = useCloudSave();

const loadingChar = ref<string | null>(null);
const deletingChar = ref<string | null>(null);
const confirmDelete = ref<string | null>(null);

onMounted(async () => {
  document.addEventListener('click', closeMenu);
  if (authStore.isSignedIn) {
    await listCloudCharacters();
  }
});
onUnmounted(() => document.removeEventListener('click', closeMenu));

// On a hard page load, Firebase auth resolves AFTER mount — without this
// watcher the list stayed permanently empty ("No cloud saves yet") until
// the user navigated away and back.
watch(() => authStore.isSignedIn, (signedIn) => {
  if (signedIn && cloudChars.value.length === 0) void listCloudCharacters();
});

function classBadge(char: CloudCharacter): string {
  const cls = char.className;
  if (!cls) return '';
  const race = char.raceName;
  return race ? `${race} ${cls}` : cls;
}

// ── Display name / avatar ────────────────────────────────────

function isUnnamed(char: CloudCharacter): boolean {
  const n = (char.name ?? '').trim();
  return !n || /^unnamed( character)?$/i.test(n);
}

function displayName(char: CloudCharacter): string {
  if (!isUnnamed(char)) return char.name;
  const badge = classBadge(char);
  return badge ? `${badge} (unnamed)` : 'Unnamed Character';
}

function initials(char: CloudCharacter): string {
  const words = displayName(char).replace(/\(unnamed\)/i, '').trim().split(/\s+/);
  return words.slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?';
}

/** Stable per-character hue so initial avatars are tellable apart. */
function avatarHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

// ── Sort + search ────────────────────────────────────────────

const sortBy = ref<'recent' | 'name' | 'level'>('recent');
const searchQuery = ref('');
const showListControls = computed(() => cloudChars.value.length > 5);

const visibleChars = computed(() => {
  let list = cloudChars.value.slice();
  const q = searchQuery.value.trim().toLowerCase();
  if (q) {
    list = list.filter(c =>
      displayName(c).toLowerCase().includes(q)
      || classBadge(c).toLowerCase().includes(q));
  }
  if (sortBy.value === 'name') {
    list.sort((a, b) => displayName(a).localeCompare(displayName(b)));
  } else if (sortBy.value === 'level') {
    list.sort((a, b) => (b.level ?? 0) - (a.level ?? 0));
  }
  // 'recent' keeps the Firestore order (updatedAt desc)
  return list;
});

// ── Row actions ──────────────────────────────────────────────

const menuOpen = ref<string | null>(null);

function toggleMenu(id: string) {
  confirmDelete.value = null;
  menuOpen.value = menuOpen.value === id ? null : id;
}

function closeMenu() {
  menuOpen.value = null;
  confirmDelete.value = null;
}

function newCharacter() {
  v3Store.reset();
  router.push('/builder');
}

async function viewCloudSheet(char: CloudCharacter) {
  if (loadingChar.value) return;
  loadingChar.value = char.id + '-sheet';
  try {
    await v3Store.init();
    const loaded = await v3Store.load(char.id);
    if (loaded) {
      router.push('/sheet');
    }
  } finally { loadingChar.value = null; }
}

async function editCloudChar(char: CloudCharacter) {
  closeMenu();
  loadingChar.value = char.id;
  try {
    await v3Store.init();
    const loaded = await v3Store.load(char.id);
    if (loaded) {
      router.push('/builder');
    }
  } finally {
    loadingChar.value = null;
  }
}

async function levelUpCloudChar(char: CloudCharacter) {
  closeMenu();
  if ((char.level ?? 1) >= 30) return;
  loadingChar.value = char.id + '-levelup';
  try {
    await v3Store.init();
    const loaded = await v3Store.load(char.id);
    if (loaded) {
      v3Store.setLevel(v3Store.level + 1);
      router.push('/builder/powers');
    }
  } finally {
    loadingChar.value = null;
  }
}

async function duplicateCloudChar(char: CloudCharacter) {
  closeMenu();
  loadingChar.value = char.id + '-dup';
  try {
    await v3Store.init();
    const loaded = await v3Store.load(char.id);
    if (loaded) {
      v3Store.characterName = `${char.name} (copy)`;
      // Clear charId so save creates a new document
      v3Store.charId = null;
      router.push('/builder');
    }
  } finally {
    loadingChar.value = null;
  }
}

const togglingVisibility = ref<string | null>(null);

async function toggleCharVisibility(char: CloudCharacter) {
  closeMenu();
  if (togglingVisibility.value) return;
  const newVis: 'private' | 'public' = char.visibility === 'public' ? 'private' : 'public';
  // Publishing gate (Wave 3): first publish confirms the content policy.
  // Conservative by design — publishing is opt-in, informed, revocable.
  if (newVis === 'public') {
    const ok = await confirmDialog({
      title: `Share "${char.name}" publicly?`,
      message: 'It appears in the Community gallery and anyone with the link can view it. By publishing you confirm it follows the content policy (no offensive content, no impersonation, no ripped text). You can make it private again anytime.',
      confirmLabel: 'Publish',
    });
    if (!ok) return;
  }
  togglingVisibility.value = char.id;
  try {
    await updateCharacterVisibility(char.id, newVis);
    await listCloudCharacters();
  } finally {
    togglingVisibility.value = null;
  }
}

/** Print-optimized sheet: load the character, land on /sheet/print. */
async function printCloudSheet(char: CloudCharacter) {
  closeMenu();
  if (loadingChar.value) return;
  loadingChar.value = char.id + '-print';
  try {
    await v3Store.init();
    const loaded = await v3Store.load(char.id);
    if (loaded) router.push('/sheet/print');
  } finally { loadingChar.value = null; }
}

/** Character travels as JSON (open doors): the full cloud save, download. */
async function exportCloudChar(char: CloudCharacter) {
  closeMenu();
  try {
    const snap = await getDoc(doc(getDb(), 'characters', char.id));
    if (!snap.exists()) return;
    const data = snap.data();
    const out = JSON.stringify({ format: 'heroic4e-character', version: 1, id: char.id, ...data }, null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([out], { type: 'application/json' }));
    a.download = `${(displayName(char) || 'character').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch { /* transient read failure — menu simply closes */ }
}

const VISIBILITY_LABEL: Record<string, string> = {
  public: 'Public', campaign: 'Campaign', unlisted: 'Unlisted',
};

async function removeCloudChar(id: string) {
  // First tap arms the confirm (menu stays open); second tap deletes.
  if (confirmDelete.value !== id) { confirmDelete.value = id; return; }
  closeMenu();
  deletingChar.value = id;
  await deleteFromCloud(id);
  await listCloudCharacters();
  deletingChar.value = null;
}

function rowBusy(char: CloudCharacter): boolean {
  return !!loadingChar.value?.startsWith(char.id) || deletingChar.value === char.id;
}
</script>

<template>
  <div class="chars-page">
    <div class="chars-header">
      <h1 class="chars-title">My Characters</h1>
      <button class="btn btn--primary" @click="newCharacter">+ New Character</button>
    </div>

    <!-- Cloud characters -->
    <template v-if="authStore.isSignedIn">
      <div v-if="showListControls" class="chars-controls">
        <input
          v-model="searchQuery"
          type="search"
          class="chars-search"
          placeholder="Filter characters…"
          aria-label="Filter characters"
        />
        <select v-model="sortBy" class="chars-sort" aria-label="Sort characters">
          <option value="recent">Recently updated</option>
          <option value="name">Name A–Z</option>
          <option value="level">Highest level</option>
        </select>
      </div>

      <section class="chars-section">
        <div class="chars-section-header">
          <h2 class="chars-section-title">Cloud Saves</h2>
          <span class="chars-section-count">{{ cloudChars.length }}</span>
        </div>

        <div v-if="loading" class="chars-loading"><UiLoading :rows="6" /></div>

        <!-- 0.8.357 (P4): the kit's empty state — what this place is for, and the one next thing to do. -->
        <UiEmptyState
          v-else-if="cloudChars.length === 0"
          class="chars-empty"
          :icon="UserPlus"
          title="No characters yet"
          text="A character you save in the builder lives here — ready for a sheet, a campaign or a delve."
        >
          <router-link to="/builder" class="btn btn--primary">Build a character</router-link>
        </UiEmptyState>

        <UiEmptyState
          v-else-if="visibleChars.length === 0"
          class="chars-empty"
          compact
          :icon="SearchX"
          :title="`No character matches “${searchQuery}”`"
          text="The filter looks at names, classes and races."
        >
          <button type="button" class="btn btn--secondary btn--sm" @click="searchQuery = ''">Clear the filter</button>
        </UiEmptyState>

        <div v-else class="chars-list">
          <div
            v-for="char in visibleChars"
            :key="char.id"
            class="char-card"
            :class="{ 'char-card--busy': rowBusy(char) }"
            role="button"
            tabindex="0"
            :aria-label="`View ${displayName(char)}`"
            @click="viewCloudSheet(char)"
            @keydown.enter.prevent="viewCloudSheet(char)"
            @keydown.space.prevent="viewCloudSheet(char)"
          >
            <div class="char-avatar" :style="char.portraitUrl ? undefined : { background: `hsl(${avatarHue(char.id)} 32% 26%)`, color: `hsl(${avatarHue(char.id)} 55% 78%)` }">
              <img v-if="char.portraitUrl" :src="char.portraitUrl" alt="" loading="lazy" />
              <span v-else>{{ initials(char) }}</span>
            </div>

            <div class="char-card-info">
              <div class="char-name" :class="{ 'char-name--unnamed': isUnnamed(char) }">{{ displayName(char) }}</div>
              <div class="char-meta">
                <span v-if="char.level" class="char-level">Level {{ char.level }}</span>
                <span v-if="classBadge(char) && !isUnnamed(char)" class="char-class">{{ classBadge(char) }}</span>
                <span v-if="VISIBILITY_LABEL[char.visibility]" class="char-public" :class="`char-vis--${char.visibility}`">{{ VISIBILITY_LABEL[char.visibility] }}</span>
                <span
                  v-if="char.campaignIds?.length"
                  class="char-campaign"
                  :title="`In ${char.campaignIds.length} campaign${char.campaignIds.length === 1 ? '' : 's'}`"
                ><UiGlyph name="swords" /> Campaign</span>
                <span
                  v-if="char.usedHomebrewPacks?.length"
                  class="char-homebrew"
                  :title="`Uses homebrew: ${char.usedHomebrewPacks.map(p => p.name).join(', ')}`"
                ><UiGlyph name="flask-conical" /> Homebrew</span>
                <span class="char-date" :title="formatDateShort(char.updatedAt)">{{ formatDateRelative(char.updatedAt) }}</span>
              </div>
            </div>

            <div class="char-card-actions" @click.stop @keydown.enter.stop @keydown.space.stop>
              <span v-if="rowBusy(char)" class="char-busy" aria-hidden="true">…</span>
              <button class="char-quick-btn" :disabled="rowBusy(char)" @click="viewCloudSheet(char)">Sheet</button>
              <button class="char-quick-btn" :disabled="rowBusy(char)" @click="editCloudChar(char)">Edit</button>
              <button
                class="char-menu-btn"
                :aria-expanded="menuOpen === char.id"
                :aria-label="`Actions for ${displayName(char)}`"
                @click="toggleMenu(char.id)"
              >⋯</button>

              <div v-if="menuOpen === char.id" class="char-menu" role="menu">
                <button class="char-menu-item" role="menuitem" :disabled="rowBusy(char)" @click="editCloudChar(char)">Edit</button>
                <button
                  class="char-menu-item"
                  role="menuitem"
                  :disabled="rowBusy(char) || (char.level ?? 1) >= 30"
                  :title="(char.level ?? 1) >= 30 ? 'Already at max level' : undefined"
                  @click="levelUpCloudChar(char)"
                >Level Up</button>
                <button class="char-menu-item" role="menuitem" :disabled="rowBusy(char)" @click="duplicateCloudChar(char)">Duplicate</button>
                <button class="char-menu-item" role="menuitem" :disabled="rowBusy(char)" @click="printCloudSheet(char)">Print Sheet</button>
                <button class="char-menu-item" role="menuitem" @click="exportCloudChar(char)">Export JSON</button>
                <button
                  class="char-menu-item"
                  role="menuitem"
                  :disabled="togglingVisibility === char.id"
                  @click="toggleCharVisibility(char)"
                >{{ char.visibility === 'public' ? 'Make Private' : 'Make Public' }}</button>
                <button
                  class="char-menu-item char-menu-item--danger"
                  role="menuitem"
                  :disabled="deletingChar === char.id"
                  @click="removeCloudChar(char.id)"
                >{{ confirmDelete === char.id ? 'Confirm delete?' : 'Delete' }}</button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>

    <template v-else>
      <div class="chars-signin-prompt">
        <p>Sign in to save characters to the cloud and access them anywhere.</p>
        <button class="btn btn--primary" @click="authStore.openAuthModal()">Sign In</button>
      </div>
    </template>

    <!-- Local saves removed — V3 uses Firestore only -->
  </div>
</template>

<style scoped>
.chars-page {
  max-width: 860px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.chars-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.chars-title {
  font-size: var(--text-2xl);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}

.chars-controls {
  display: flex;
  gap: var(--space-2);
}

.chars-search {
  flex: 1;
  min-width: 0;
  padding: 7px 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
}
.chars-search:focus { outline: none; border-color: var(--accent-gold); }

.chars-sort {
  flex-shrink: 0;
  padding: 7px 10px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  cursor: pointer;
}

.chars-section {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  overflow: visible;
}

.chars-section-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 12px 20px;
  border-bottom: 1px solid var(--border-primary);
}

.chars-section-title {
  font-size: var(--text-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin: 0;
}

.chars-section-count {
  font-size: var(--text-xs);
  color: var(--text-muted);
  background: var(--bg-active);
  border-radius: var(--border-radius-md);
  padding: 1px 7px;
}

.chars-loading, .chars-empty {
  padding: 24px 20px;
  color: var(--text-muted);
  font-size: var(--text-sm);
  text-align: center;
}
.chars-empty p { margin: 0 0 10px; }

.chars-list { display: flex; flex-direction: column; }

.char-card {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 12px 16px 12px 20px;
  border-bottom: 1px solid var(--border-subtle);
  cursor: pointer;
}
.char-card:last-child { border-bottom: none; border-radius: 0 0 var(--border-radius-md, 8px) var(--border-radius-md, 8px); }
.char-card:hover, .char-card:focus-visible { background: var(--bg-hover); }
.char-card:focus-visible { outline: 2px solid var(--accent-gold); outline-offset: -2px; }
.char-card--busy { pointer-events: none; opacity: 0.7; }
/* Keep the action cluster interactive while the row itself is busy-locked */
.char-card--busy .char-card-actions { pointer-events: auto; }

.char-avatar {
  width: 40px;
  height: 40px;
  border-radius: var(--border-radius-md);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--text-sm);
  font-weight: 700;
  overflow: hidden;
  user-select: none;
}
.char-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }

.char-card-info { flex: 1; min-width: 0; }

.char-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.char-name--unnamed { font-style: italic; color: var(--text-secondary); }

.char-meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 3px;
  flex-wrap: wrap;
}

.char-level {
  font-size: var(--text-2xs);
  color: var(--accent-gold);
  font-weight: 600;
}

.char-class {
  font-size: var(--text-2xs);
  color: var(--text-secondary);
}

.char-public {
  font-size: var(--text-3xs);
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent-green) 45%, transparent);
  color: var(--accent-green);
}

.char-homebrew {
  font-size: var(--text-3xs);
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent-gold) 45%, transparent);
  color: var(--accent-gold);
  cursor: help;
}

.char-vis--campaign { border-color: color-mix(in srgb, var(--accent-blue) 45%, transparent); color: var(--accent-blue); }
.char-vis--unlisted { border-color: color-mix(in srgb, #9d6fd0 45%, transparent); color: #9d6fd0; }

.char-campaign {
  font-size: var(--text-3xs);
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent-blue) 45%, transparent);
  color: var(--accent-blue);
  cursor: help;
}

.char-quick-btn {
  padding: 5px 12px;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
}
.char-quick-btn:hover:not(:disabled) { border-color: var(--accent-gold); color: var(--text-primary); }
.char-quick-btn:disabled { opacity: 0.4; cursor: default; }
@media (max-width: 640px) { .char-quick-btn { display: none; } }

.char-date {
  font-size: var(--text-2xs);
  color: var(--text-muted);
}

.char-card-actions {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
  cursor: default;
}

.char-busy { color: var(--text-muted); font-weight: 700; }

.char-menu-btn {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: 1px solid transparent;
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}
.char-menu-btn:hover, .char-menu-btn[aria-expanded="true"] {
  background: var(--bg-active);
  border-color: var(--border-primary);
  color: var(--text-primary);
}

.char-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  min-width: 160px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  padding: 4px;
  z-index: 30;
  display: flex;
  flex-direction: column;
}

.char-menu-item {
  padding: 9px 12px;
  background: none;
  border: none;
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.char-menu-item:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.char-menu-item:disabled { opacity: 0.4; cursor: not-allowed; }
.char-menu-item--danger { color: var(--accent-red); }
.char-menu-item--danger:hover:not(:disabled) { background: rgba(200, 50, 50, 0.12); color: var(--accent-red); }

.chars-signin-prompt {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: 28px 24px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.chars-signin-prompt p { color: var(--text-secondary); font-size: var(--text-sm); margin: 0; }

/* ── Mobile ── */
@media (max-width: 767px) {
  .chars-page {
    padding: var(--space-2);
  }

  .char-card {
    padding: 12px 10px 12px 14px;
  }

  .char-menu-btn {
    width: 42px;
    height: 42px;
  }
}
</style>
