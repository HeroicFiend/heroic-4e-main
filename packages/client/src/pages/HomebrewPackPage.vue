<script setup lang="ts">
import { canViewHomebrewEntry, entryIsDmOnly } from '../utils/homebrewVisibility.js';
import { homebrewVisibilityContext } from '../composables/homebrewVisibilityState.js';
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useHomebrew } from '../composables/useHomebrew.js';
import type { HomebrewPack, FirestoreHomebrewEntry, HomebrewCategory } from '@heroic4e/shared';
import { HOMEBREW_CATEGORY_LABELS } from '@heroic4e/shared';
import { listCharacters } from '../firebase.js';
import { listMyPacks, copyHomebrewEntry, moveHomebrewEntry, setHomebrewEntriesVisibility } from '../firebaseHomebrew.js';
import { useToast } from '../composables/useToast.js';
import { describeOverlay, isDestructiveOverlay } from '../utils/overlayAuthoring.js';
import { copyText as copyToClipboard } from '../utils/clipboard.js';
import { siteOrigin } from '../site.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const homebrew = useHomebrew();
const toast = useToast();

const packId = computed(() => route.params.packId as string);
const isOwner = computed(
  () => auth.currentUser?.uid === homebrew.currentPack.value?.ownerUid,
);
const isEditMode = ref(route.query.edit === '1');

// Pack edit form state
const editForm = ref({
  name: '',
  description: '',
  visibility: 'private' as HomebrewPack['visibility'],
  tagsInput: '',
  /** 0.8.349: the pack's items are DM-only unless an item says otherwise. */
  hiddenFromPlayers: false,
});
const editError = ref('');
const confirmDeletePack = ref(false);

const linkCopied = ref(false);
async function copyShareLink() {
  const packId = route.params.packId as string;
  // 0.8.351: utils/clipboard (timeout + fallback; a failure is a toast, never an unhandled rejection).
  if (!(await copyToClipboard(`${siteOrigin()}/pack/${packId}`))) return;
  linkCopied.value = true;
  setTimeout(() => { linkCopied.value = false; }, 2000);
}

const exporting = ref(false);
async function exportPack() {
  if (!homebrew.currentPack.value) return;
  exporting.value = true;
  try {
    const { buildPackExport, downloadPackExport } = await import('../utils/homebrewPackTransfer.js');
    const { listHomebrewEntries } = await import('../firebaseHomebrew.js');
    const entries = await listHomebrewEntries(route.params.packId as string);
    downloadPackExport(buildPackExport(homebrew.currentPack.value, entries));
  } finally {
    exporting.value = false;
  }
}

/** CBLoader .part export — the round-trip trust play (corpus goodwill
 *  ask): homebrew authored here loads in the old offline builder. */
async function exportPart() {
  if (!homebrew.currentPack.value) return;
  exporting.value = true;
  try {
    const { buildPartExport, downloadPartExport } = await import('../utils/homebrewPackTransfer.js');
    const { listHomebrewEntries } = await import('../firebaseHomebrew.js');
    // 0.8.353 (E-EXPORT3): a plain weapon saved before its tie was stored is tied now, so the file carries its Category.
    const { entriesWithWeaponTies } = await import('../utils/weaponTieSave.js');
    const entries = await entriesWithWeaponTies(await listHomebrewEntries(route.params.packId as string));
    const { xml, exported, skipped } = buildPartExport(homebrew.currentPack.value, entries);
    downloadPartExport(homebrew.currentPack.value, xml);
    toast.info(`Exported ${exported} entr${exported === 1 ? 'y' : 'ies'} as a .part file${skipped ? ` (${skipped} monster/companion entr${skipped === 1 ? 'y' : 'ies'} skipped — CBLoader is character-side only)` : ''}.`);
  } finally {
    exporting.value = false;
  }
}
const confirmDeleteEntryId = ref<string | null>(null);

// "Used by N of your characters" — deleting in-use homebrew silently
// breaks those characters, so surface usage before the Del button. Scan
// is client-side: each character's payload JSON searched for the entry's
// Firestore id and internalId (homebrew picks store one or the other).
const entryUsage = ref<Map<string, string[]>>(new Map());

async function scanEntryUsage() {
  const uid = auth.currentUser?.uid;
  if (!uid || !isOwner.value || homebrew.currentEntries.value.length === 0) return;
  try {
    const chars = await listCharacters(uid);
    const blobs = chars.map(c => ({ name: c.name || 'Unnamed', json: JSON.stringify(c.payload ?? {}) }));
    const map = new Map<string, string[]>();
    for (const e of homebrew.currentEntries.value) {
      const ids = [e.id, (e as { internalId?: string }).internalId].filter(Boolean) as string[];
      const users = blobs.filter(b => ids.some(id => b.json.includes(id))).map(b => b.name);
      if (users.length > 0) map.set(e.id, users);
    }
    entryUsage.value = map;
  } catch { /* usage hints are best-effort */ }
}

// Subscribe state
const subscribed = ref(false);
const subLoading = ref(false);

// Category filter
const activeCategory = ref<HomebrewCategory | 'all'>('all');

// Partial: only the six creatable categories — catLabel falls back to shared labels.
const CATEGORY_LABELS: Partial<Record<HomebrewCategory, string>> = {
  power: 'Powers',
  feat: 'Feats',
  item: 'Items',
  monster: 'Monsters',
  race: 'Races',
  class: 'Classes',
  paragonPath: 'Paragon Paths',
  epicDestiny: 'Epic Destinies',
  background: 'Backgrounds',
  theme: 'Themes',
  ritual: 'Rituals',
  trap: 'Traps',
  hazard: 'Hazards',
  skillChallenge: 'Skill Challenges',
  disease: 'Diseases',
  companion: 'Companions',
};

// The add buttons want the singular. Chopping the last letter off the plural
// produced "+Classe" — English doesn't singularize by
// truncation, so spell them out.
const CATEGORY_SINGULAR: Partial<Record<HomebrewCategory, string>> = {
  power: 'Power',
  feat: 'Feat',
  item: 'Item',
  monster: 'Monster',
  race: 'Race',
  class: 'Class',
  paragonPath: 'Paragon Path',
  epicDestiny: 'Epic Destiny',
  background: 'Background',
  theme: 'Theme',
  ritual: 'Ritual',
  trap: 'Trap',
  hazard: 'Hazard',
  skillChallenge: 'Skill Challenge',
  disease: 'Disease',
  companion: 'Companion',
};

// Entries can carry categories beyond the six creatable here (paragonPath,
// ritual, … arrive via XML import) — fall back to the shared labels and a
// neutral color so they never render as a blank pill / invisible dot.
function catLabel(cat: HomebrewCategory): string {
  return CATEGORY_LABELS[cat] ?? HOMEBREW_CATEGORY_LABELS[cat] ?? String(cat);
}
function catColor(cat: HomebrewCategory): string {
  return CATEGORY_COLORS[cat] ?? '#8a8f98';
}

// Partial: catColor falls back to a neutral color for uncovered categories.
const CATEGORY_COLORS: Partial<Record<HomebrewCategory, string>> = {
  power: '#e05252',
  feat: '#5b8dd9',
  item: '#d4a017',
  monster: '#5bbd72',
  race: '#9b6dd9',
  class: '#e08040',
  component: '#8a8f98',
  paragonPath: '#c98ad9',
  epicDestiny: '#8a7bd9',
  background: '#7ba8d9',
  theme: '#d9a87b',
  ritual: '#7bd9c9',
  trap: '#d97b7b',
  hazard: '#d9997b',
  skillChallenge: '#a8d97b',
  disease: '#96b06a',
  companion: '#6ab0a4',
};

/** 0.8.349 (NdH8swQOtLS0NNu8FLss): a reader who is not the pack's owner sees the items the owner keeps to
 *  DMs only when a campaign they belong to lets them (utils/homebrewVisibility.ts); the owner sees everything. */
const visibleEntries = computed(() => {
  const pack = homebrew.currentPack.value;
  if (isOwner.value || !pack) return homebrew.currentEntries.value;
  const ctx = homebrewVisibilityContext.value;
  return homebrew.currentEntries.value.filter(e => canViewHomebrewEntry({
    packId: packId.value, entryId: e.id, ownerUid: pack.ownerUid, dmOnly: entryIsDmOnly(e, pack),
  }, ctx));
});
const dmOnlyIds = computed(() => {
  const pack = homebrew.currentPack.value;
  return new Set(homebrew.currentEntries.value.filter(e => entryIsDmOnly(e, pack)).map(e => e.id));
});

/** 0.8.351 (H-GIFT2): the owner's hide toggle on each entry (any kind), and "hide / show all" for the entries the
 *  category filter shows. The choice is enforced by the rules; the campaigns' reader documents follow. */
const visibilityBusy = ref(false);
async function setEntriesVisibility(entries: ReadonlyArray<FirestoreHomebrewEntry>, choice: 'players' | 'dm'): Promise<void> {
  if (!isOwner.value || !entries.length || visibilityBusy.value) return;
  visibilityBusy.value = true;
  try {
    await setHomebrewEntriesVisibility(packId.value, entries.map(e => ({ id: e.id, category: e.category })), choice);
    const uid = auth.currentUser?.uid;
    if (uid && choice === 'dm') void import('../utils/homebrewReaderSync.js').then(m => m.syncHiddenReaders(uid)).catch(() => {});
    toast.success(choice === 'dm'
      ? `${entries.length === 1 ? entries[0].name : `${entries.length} entries`} hidden from players.`
      : `${entries.length === 1 ? entries[0].name : `${entries.length} entries`} shown to players.`);
  } catch (e) {
    console.warn('[homebrew] visibility change failed', e);
    toast.error("Couldn't change who sees it — check your connection.");
  } finally {
    visibilityBusy.value = false;
  }
}
function toggleEntryVisibility(entry: FirestoreHomebrewEntry): void {
  void setEntriesVisibility([entry], dmOnlyIds.value.has(entry.id) ? 'players' : 'dm');
}

const filteredEntries = computed(() => {
  if (activeCategory.value === 'all') return visibleEntries.value;
  return visibleEntries.value.filter(e => e.category === activeCategory.value);
});

const categoriesInPack = computed(() => {
  const cats = new Set(visibleEntries.value.map(e => e.category));
  return [...cats] as HomebrewCategory[];
});

onMounted(async () => {
  await homebrew.loadPack(packId.value);
  if (!homebrew.currentPack.value) return;

  homebrew.watchPackEntries(packId.value);

  if (auth.currentUser?.uid && !isOwner.value) {
    subscribed.value = await homebrew.isSubscribed(packId.value);
  }

  if (isEditMode.value && isOwner.value) {
    loadEditForm();
  }
});

onUnmounted(() => {
  homebrew.stopWatchingEntries();
});

watch(isOwner, (v) => {
  if (v && isEditMode.value) loadEditForm();
  // 0.8.351 (H-GIFT2): the owner's listing stamps any entry whose enforced `visibility` is missing or out of step
  // (a 0.8.349 entry, one an older client wrote) — once per visit.
  if (v) void import('../firebaseHomebrew.js').then(m => m.listHomebrewEntries(packId.value)).catch(() => {});
});
// What the entries watch may return depends on who asks (the owner and the readers a campaign let in get DM-only
// entries too), so a sign-in that lands after mount watches again.
watch(() => auth.currentUser?.uid, (uid, old) => {
  if (uid !== old && homebrew.currentPack.value) homebrew.watchPackEntries(packId.value);
});

// Entries stream in via watchPackEntries; scan once they settle (and once
// more if the count changes — e.g. after an add/delete).
watch(() => [isOwner.value, homebrew.currentEntries.value.length] as const, () => {
  void scanEntryUsage();
});

function loadEditForm() {
  const pack = homebrew.currentPack.value;
  if (!pack) return;
  editForm.value = {
    name: pack.name,
    description: pack.description,
    visibility: pack.visibility,
    tagsInput: pack.tags.join(', '),
    hiddenFromPlayers: pack.hiddenFromPlayers === true,
  };
}

async function savePackEdit() {
  if (!editForm.value.name.trim()) {
    editError.value = 'Pack name is required.';
    return;
  }
  editError.value = '';
  const tags = editForm.value.tagsInput
    .split(',')
    .map(t => t.trim().toLowerCase())
    .filter(Boolean);
  await homebrew.editPack(packId.value, {
    name: editForm.value.name.trim(),
    description: editForm.value.description.trim(),
    visibility: editForm.value.visibility,
    tags,
    hiddenFromPlayers: editForm.value.hiddenFromPlayers,
  });
  if (!homebrew.error.value) {
    isEditMode.value = false;
    router.replace({ query: {} });
  } else {
    editError.value = homebrew.error.value;
  }
}

async function deletePack() {
  if (!confirmDeletePack.value) {
    confirmDeletePack.value = true;
    return;
  }
  await homebrew.removePack(packId.value);
  router.push('/homebrew');
}

async function deleteEntry(entryId: string) {
  if (confirmDeleteEntryId.value !== entryId) {
    confirmDeleteEntryId.value = entryId;
    return;
  }
  confirmDeleteEntryId.value = null;
  await homebrew.removeEntry(packId.value, entryId);
}

// ── Move / copy an entry to another owned pack ───────────────
// A user saved a companion statblock into the wrong pack — the only
// path out was rebuilding it by hand. Move = copy + delete; Copy keeps
// both (statblocks shared across adventure packs).
const moveEntryId = ref<string | null>(null);
const myOtherPacks = ref<Array<{ id: string; name: string }>>([]);
async function openMove(entryId: string) {
  if (!auth.currentUser) return;
  const packs = await listMyPacks(auth.currentUser.uid);
  myOtherPacks.value = packs.filter(p => p.id !== packId.value).map(p => ({ id: p.id, name: p.name }));
  if (myOtherPacks.value.length === 0) {
    toast.warn('You have no other packs — create one first.');
    return;
  }
  moveEntryId.value = entryId;
}
async function onMoveSelect(entryId: string, ev: Event) {
  const raw = (ev.target as HTMLSelectElement).value;
  moveEntryId.value = null;
  if (!raw) return;
  const isCopy = raw.startsWith('copy:');
  const toPackId = isCopy ? raw.slice(5) : raw;
  const toName = myOtherPacks.value.find(p => p.id === toPackId)?.name ?? 'the other pack';
  try {
    if (isCopy) {
      await copyHomebrewEntry(packId.value, entryId, toPackId);
      toast.success(`Copied to ${toName}.`);
    } else {
      await moveHomebrewEntry(packId.value, entryId, toPackId);
      homebrew.currentEntries.value = homebrew.currentEntries.value.filter(e => e.id !== entryId);
      toast.success(`Moved to ${toName}.`);
    }
  } catch (err) {
    toast.error(`Move failed: ${(err as Error).message}`);
  }
}

async function toggleSubscribe() {
  if (!auth.isSignedIn) { auth.openAuthModal(); return; }
  subLoading.value = true;
  if (subscribed.value) {
    await homebrew.unsubscribe(packId.value);
    subscribed.value = false;
  } else {
    await homebrew.subscribe(packId.value);
    subscribed.value = true;
  }
  subLoading.value = false;
}

function addEntry(category: HomebrewCategory) {
  router.push(`/homebrew/${packId.value}/new/${category}`);
}

function editEntry(entry: FirestoreHomebrewEntry) {
  // Builder-made monsters edit in the Monster Builder — the generic form
  // can't represent a stat block (it rendered them like a PC power).
  if ((entry.category === 'monster' || entry.category === 'companion') && entry.fields?.monsterData) {
    router.push({ path: '/monster-builder', query: { pack: packId.value, entry: entry.id } });
    return;
  }
  router.push(`/homebrew/${packId.value}/edit/${entry.id}`);
}

/** Every builder stat block in the pack (monsters and companions) on one print page. */
const printableBlocks = computed(() => homebrew.currentEntries.value.filter(e => (e.category === 'monster' || e.category === 'companion') && !!e.fields?.monsterData));
function printPackBlocks(): void {
  const rows = printableBlocks.value.map(e => {
    let level = e.level ?? 1; let name = e.name;
    try { const m = JSON.parse(e.fields!.monsterData!); level = m.level ?? level; name = m.name ?? name; } catch { /* keep the entry's own */ }
    return { name, level, qty: 1, monsterData: e.fields!.monsterData };
  });
  try { sessionStorage.setItem('h4e-print-homebrew', JSON.stringify({ name: homebrew.currentPack.value?.name ?? 'Homebrew', rows })); } catch { /* full */ }
  router.push({ path: '/print/statblocks', query: { src: 'homebrew' } });
}

function viewEntry(entry: FirestoreHomebrewEntry) {
  router.push(`/homebrew/${packId.value}/entry/${entry.id}`);
}

function entryDisplayText(entry: FirestoreHomebrewEntry): string {
  const parts: string[] = [];
  if (entry.displayText) return entry.displayText;
  if (entry.className) parts.push(entry.className);
  if (entry.level) parts.push(`Level ${entry.level}`);
  if (entry.powerUsage) parts.push(entry.powerUsage);
  if (entry.tier) parts.push(entry.tier.charAt(0).toUpperCase() + entry.tier.slice(1));
  return parts.join(' · ');
}
</script>

<template>
  <div class="pack-page">
    <div v-if="homebrew.loading.value && !homebrew.currentPack.value" class="pack-loading">
      Loading pack…
    </div>

    <div v-else-if="!homebrew.currentPack.value" class="pack-not-found">
      Pack not found.
      <router-link to="/homebrew" class="pack-back-link">Back to Homebrew</router-link>
    </div>

    <template v-else>
      <!-- Pack Header -->
      <div class="pack-header-bar">
        <router-link to="/homebrew" class="pack-back">← Homebrew</router-link>

        <template v-if="!isEditMode">
          <div class="pack-title-row">
            <h1 class="pack-title">{{ homebrew.currentPack.value.name }}</h1>
            <span class="pack-vis" :class="`pack-vis--${homebrew.currentPack.value.visibility}`">
              {{ homebrew.currentPack.value.visibility }}
            </span>
          </div>
          <p v-if="homebrew.currentPack.value.description" class="pack-desc">
            {{ homebrew.currentPack.value.description }}
          </p>
          <div class="pack-meta">
            <span>by <strong>{{ homebrew.currentPack.value.ownerUsername }}</strong></span>
            <span>{{ isOwner ? homebrew.currentPack.value.entryCount : visibleEntries.length }} entries<template v-if="isOwner && dmOnlyIds.size"> ({{ dmOnlyIds.size }} DM only)</template></span>
            <span v-if="homebrew.currentPack.value.visibility === 'public'">
              {{ homebrew.currentPack.value.subscriberCount }} subscribers
            </span>
          </div>
          <div class="pack-header-actions">
            <button
              v-if="printableBlocks.length"
              class="pack-btn"
              :title="`Print the ${printableBlocks.length} monster and companion stat block${printableBlocks.length === 1 ? '' : 's'} in this pack`"
              @click="printPackBlocks"
            ><UiGlyph name="printer" /> Print stat blocks</button>
            <button
              v-if="['public', 'unlisted'].includes(homebrew.currentPack.value.visibility)"
              class="pack-btn"
              @click="copyShareLink"
            >
              <UiGlyph v-if="!(linkCopied)" name="link" /> {{ linkCopied ? '✓ Copied!' : 'Copy Share Link' }}
            </button>
            <button class="pack-btn" :disabled="exporting" @click="exportPack">
              {{ exporting ? 'Exporting…' : '⤓ Export JSON' }}
            </button>
            <button
              class="pack-btn"
              :disabled="exporting"
              title="CBLoader custom-content file — homebrew made here loads in the old offline Character Builder"
              @click="exportPart"
            >
              ⤓ Export .part
            </button>
            <template v-if="isOwner">
              <button class="pack-btn pack-btn--edit" @click="isEditMode = true; loadEditForm()">
                Edit Pack
              </button>
              <button
                class="pack-btn pack-btn--delete"
                :class="{ 'pack-btn--confirm': confirmDeletePack }"
                @click="deletePack"
                @blur="confirmDeletePack = false"
              >
                {{ confirmDeletePack ? 'Confirm Delete?' : 'Delete Pack' }}
              </button>
            </template>
            <template v-else>
              <button
                class="pack-btn"
                :class="subscribed ? 'pack-btn--subscribed' : 'pack-btn--subscribe'"
                :disabled="subLoading"
                @click="toggleSubscribe"
              >
                {{ subscribed ? 'Unsubscribe' : 'Subscribe' }}
              </button>
            </template>
          </div>
          <p v-if="isOwner || subscribed" class="pack-usage-hint">
            <UiGlyph name="lightbulb" /> To use this pack's content in the character builder and compendium, turn on the
            <strong>Homebrew</strong> toggle in the top bar — the pack then appears under
            <strong>Sources</strong> (the filter icon) where you can switch it on or off like any book.
          </p>
        </template>

        <!-- Pack Edit Form -->
        <template v-else>
          <h2 class="pack-edit-title">Edit Pack</h2>
          <div class="pack-edit-form">
            <div class="form-field">
              <label class="form-label">Pack Name *</label>
              <input v-model="editForm.name" class="form-input" maxlength="80" />
            </div>
            <div class="form-field">
              <label class="form-label">Description</label>
              <textarea v-model="editForm.description" class="form-textarea" rows="3" maxlength="500" />
            </div>
            <div class="form-field">
              <label class="form-label">Visibility</label>
              <select v-model="editForm.visibility" class="form-select">
                <option value="private">Private — only you</option>
                <option value="unlisted">Unlisted — anyone with the link</option>
                <option value="public">Public — listed in the community browser</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label form-label--check">
                <input v-model="editForm.hiddenFromPlayers" type="checkbox" data-testid="pack-hide-items" />
                Hide this pack's items from players
                <span class="form-hint">— its items can be read only by you and the co-DMs of your campaigns, unless an item says otherwise, a campaign reveals them, or you give one to a character. The site's security rules hold this, not only the lists. Other kinds of entry (monsters, powers, races…) are hidden one by one with the <UiGlyph name="lock" /> toggle on the pack page.</span>
              </label>
            </div>
            <div class="form-field">
              <label class="form-label">Tags <span class="form-hint">(comma-separated)</span></label>
              <input v-model="editForm.tagsInput" class="form-input" />
            </div>
            <p v-if="editError" class="form-error">{{ editError }}</p>
            <div class="form-actions">
              <button class="pack-btn pack-btn--cancel" @click="isEditMode = false; router.replace({ query: {} })">
                Cancel
              </button>
              <button class="pack-btn pack-btn--save" :disabled="homebrew.saving.value" @click="savePackEdit">
                {{ homebrew.saving.value ? 'Saving…' : 'Save Changes' }}
              </button>
            </div>
          </div>
        </template>
      </div>

      <!-- Entry Management (owner) -->
      <div v-if="isOwner" class="entry-add-bar">
        <span class="entry-add-label">Add entry:</span>
        <div class="entry-add-btns">
          <button
            v-for="cat in (['power', 'feat', 'item', 'monster', 'race', 'class',
              'paragonPath', 'epicDestiny', 'background', 'theme', 'ritual',
              'trap', 'hazard', 'skillChallenge', 'disease', 'companion'] as const)"
            :key="cat"
            class="entry-add-btn"
            :style="{ borderColor: CATEGORY_COLORS[cat] + '55', color: CATEGORY_COLORS[cat] }"
            @click="addEntry(cat)"
          >
            + {{ CATEGORY_SINGULAR[cat] ?? CATEGORY_LABELS[cat] ?? cat }}
          </button>
          <!-- A tweak modifies an entry that already exists instead of adding
               a new one (what CBLoader .part files call AppendNodes). It used
               to be import-only, so changing an official feat meant writing
               XML by hand. -->
          <button
            class="entry-add-btn"
            :style="{ borderColor: '#8a8f9855', color: '#8a8f98' }"
            title="Add rules to an entry that already exists — a feat, a power, a class feature"
            @click="addEntry('overlay')"
          >
            + Tweak an official entry
          </button>
        </div>
      </div>

      <!-- Category filter -->
      <div v-if="categoriesInPack.length > 1" class="cat-filter">
        <button
          class="cat-btn"
          :class="{ 'cat-btn--active': activeCategory === 'all' }"
          @click="activeCategory = 'all'"
        >All</button>
        <button
          v-for="cat in categoriesInPack"
          :key="cat"
          class="cat-btn"
          :class="{ 'cat-btn--active': activeCategory === cat }"
          @click="activeCategory = cat"
        >{{ catLabel(cat) }}</button>
      </div>

      <div v-if="isOwner && filteredEntries.length" class="vis-bulk">
        <span class="vis-bulk-label">{{ activeCategory === 'all' ? 'Every entry' : `Every ${catLabel(activeCategory).toLowerCase()} entry` }} shown here:</span>
        <button class="entry-btn" :disabled="visibilityBusy" data-testid="entries-hide-all" @click="setEntriesVisibility(filteredEntries, 'dm')"><UiGlyph name="lock" /> Hide from players</button>
        <button class="entry-btn" :disabled="visibilityBusy" data-testid="entries-show-all" @click="setEntriesVisibility(filteredEntries, 'players')"><UiGlyph name="eye" /> Show to players</button>
      </div>

      <!-- Entries List -->
      <div class="entries-section">
        <div v-if="filteredEntries.length === 0" class="entries-empty">
          <template v-if="isOwner">
            No entries yet. Use the buttons above to add your first entry.
          </template>
          <template v-else>
            This pack has no entries.
          </template>
        </div>

        <div class="entries-list" v-else>
          <!-- Whole row opens the entry view (owners had NO way to view
               their own entries — only Edit — so monsters' stat blocks
               were unreachable). Action buttons stop the row click. -->
          <div
            v-for="entry in filteredEntries"
            :key="entry.id"
            class="entry-row entry-row--clickable"
            role="link"
            tabindex="0"
            :style="{ borderLeftColor: catColor(entry.category) }"
            @click="viewEntry(entry)"
            @keydown.enter="viewEntry(entry)"
          >
            <div class="entry-info">
              <span class="entry-name">{{ entry.name }}</span>
              <span class="entry-cat" :style="{ color: catColor(entry.category) }">{{ CATEGORY_SINGULAR[entry.category] ?? catLabel(entry.category) }}</span>
              <!-- Overlays are named "Replaces ID_FMP_CLASS_362" on import;
                   say what they do and to WHAT, in words. -->
              <span v-if="describeOverlay(entry)" class="entry-overlay">{{ describeOverlay(entry) }}<span v-if="isDestructiveOverlay(entry)" class="entry-overlay-gate" title="Changes official content. Needs the &quot;Homebrew overrides&quot; toggle on in Sources to take effect.">needs overrides on</span></span>
              <span v-if="dmOnlyIds.has(entry.id)" class="entry-dm-only" title="DM only: players can't read this entry (builder, sheet, compendium, pack page) unless a campaign of yours reveals it or you give it to them">DM only</span>
              <span v-if="entryDisplayText(entry)" class="entry-display">{{ entryDisplayText(entry) }}</span>
              <div v-if="entry.keywords?.length" class="entry-keywords">
                <span v-for="kw in entry.keywords" :key="kw" class="chip chip--blue">{{ kw }}</span>
              </div>
            </div>
            <div v-if="isOwner" class="entry-actions">
              <span
                v-if="entryUsage.get(entry.id)?.length"
                class="entry-used-chip"
                :title="`Used by: ${entryUsage.get(entry.id)!.join(', ')} — deleting will break those characters`"
              >⚑ {{ entryUsage.get(entry.id)!.length }}</span>
              <button
                class="entry-btn"
                :class="{ 'entry-btn--hidden': dmOnlyIds.has(entry.id) }"
                :disabled="visibilityBusy"
                :aria-pressed="dmOnlyIds.has(entry.id)"
                :title="dmOnlyIds.has(entry.id) ? 'DM only — click to show it to players' : 'Players see this — click to keep it to you (DM only)'"
                data-testid="entry-hide-toggle"
                @click.stop="toggleEntryVisibility(entry)"
              ><UiGlyph :name="dmOnlyIds.has(entry.id) ? 'lock' : 'eye'" /> {{ dmOnlyIds.has(entry.id) ? 'DM' : 'All' }}</button>
              <button class="entry-btn entry-btn--edit" @click.stop="editEntry(entry)">Edit</button>
              <button
                v-if="moveEntryId !== entry.id"
                class="entry-btn"
                title="Move or copy this entry to another of your packs"
                @click.stop="openMove(entry.id)"
              >Move</button>
              <select
                v-else
                class="entry-move-select"
                @click.stop
                @change="onMoveSelect(entry.id, $event)"
                @blur="moveEntryId = null"
              >
                <option value="">Move to…</option>
                <option v-for="p in myOtherPacks" :key="p.id" :value="p.id">{{ p.name }}</option>
                <option v-for="p in myOtherPacks" :key="'c-' + p.id" :value="'copy:' + p.id">Copy → {{ p.name }}</option>
              </select>
              <button
                class="entry-btn"
                :class="{ 'entry-btn--confirm': confirmDeleteEntryId === entry.id }"
                @click.stop="deleteEntry(entry.id)"
                @blur="confirmDeleteEntryId = null"
              >
                {{ confirmDeleteEntryId === entry.id ? 'Confirm?' : 'Del' }}
              </button>
            </div>
            <div v-else class="entry-actions">
              <router-link :to="`/homebrew/${packId}/entry/${entry.id}`" class="entry-btn entry-btn--view" @click.stop>
                View
              </router-link>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.pack-page {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.pack-loading, .pack-not-found {
  text-align: center;
  color: var(--text-muted);
  padding: 48px 0;
  font-size: var(--text-sm);
}

.pack-back-link { color: var(--accent-blue); text-decoration: none; margin-left: 8px; }
.pack-back {
  font-size: var(--text-sm);
  color: var(--text-muted);
  text-decoration: none;
  display: inline-block;
  margin-bottom: var(--space-2);
}
.pack-back:hover { color: var(--text-primary); }

.pack-header-bar {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.pack-title-row { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.pack-title { font-size: var(--text-xl); font-weight: 700; margin: 0; }
.pack-vis {
  font-size: var(--text-3xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  padding: 1px 6px;
  border-radius: var(--border-radius-sm);
  border: 1px solid;
}
.pack-vis--private { color: var(--text-muted); border-color: var(--border-primary); }
.pack-vis--friends { color: var(--accent-blue); border-color: rgba(91,141,217,0.35); }
.pack-vis--public { color: var(--power-at-will); border-color: rgba(91,189,114,0.35); }

.pack-desc { font-size: var(--text-sm); color: var(--text-secondary); margin: 0; }
.pack-meta { display: flex; gap: var(--space-3); font-size: var(--text-2xs); color: var(--text-muted); flex-wrap: wrap; }
.pack-usage-hint {
  margin-top: 10px;
  padding: 8px 12px;
  font-size: var(--text-sm);
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--accent-gold, #c9a227) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent-gold, #c9a227) 30%, transparent);
  border-radius: var(--border-radius);
  line-height: 1.5;
}
.pack-header-actions { display: flex; gap: var(--space-2); flex-wrap: wrap; }

.pack-btn {
  padding: 5px 14px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--border-primary);
  background: var(--bg-active);
  color: var(--text-secondary);
}
.pack-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.pack-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.pack-btn--edit { color: var(--accent-blue); border-color: rgba(91,141,217,0.3); background: rgba(91,141,217,0.08); }
.pack-btn--delete { color: var(--accent-red); border-color: rgba(200,50,50,0.3); background: rgba(200,50,50,0.06); }
.pack-btn--confirm { background: rgba(200,50,50,0.15); border-color: rgba(200,50,50,0.5); color: var(--accent-red); }
.pack-btn--save { color: var(--accent-purple); border-color: rgba(155,109,217,0.4); background: rgba(155,109,217,0.1); }
.pack-btn--save:hover:not(:disabled) { background: rgba(155,109,217,0.2); }
.pack-btn--cancel { color: var(--text-muted); }
.pack-btn--subscribe { color: var(--accent-purple); border-color: rgba(155,109,217,0.35); background: rgba(155,109,217,0.08); }
.pack-btn--subscribe:hover:not(:disabled) { background: rgba(155,109,217,0.18); }
.pack-btn--subscribed { color: var(--power-at-will); border-color: rgba(91,189,114,0.35); }
.pack-btn--subscribed:hover:not(:disabled) { color: var(--accent-red); border-color: rgba(200,50,50,0.3); background: rgba(200,50,50,0.06); }

.pack-edit-title { font-size: var(--text-base); font-weight: 600; margin: 0; }
.pack-edit-form { display: flex; flex-direction: column; gap: var(--space-3); }
.form-actions { display: flex; gap: var(--space-2); justify-content: flex-end; }

/* Entry add bar */
.entry-add-bar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}
.entry-add-label { font-size: var(--text-xs); color: var(--text-muted); font-weight: 600; text-transform: uppercase; }
.entry-add-btns { display: flex; gap: 6px; flex-wrap: wrap; }
.entry-add-btn {
  padding: 4px 12px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  border: 1px solid;
  background: transparent;
  transition: opacity 0.15s;
}
.entry-add-btn:hover { opacity: 0.8; background: rgba(0,0,0,0.06); }

/* Category filter */
.cat-filter {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.cat-btn {
  padding: 4px 12px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--border-primary);
  background: transparent;
  color: var(--text-secondary);
}
.cat-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.cat-btn--active { background: var(--bg-active); color: var(--text-primary); font-weight: 600; }

/* Entries list */
.entries-section { display: flex; flex-direction: column; gap: 0; }
.vis-bulk { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 8px; font-size: var(--text-xs); color: var(--text-muted); }
.entry-btn--hidden { border-color: var(--accent-gold, #c4a35a); color: var(--accent-gold, #c4a35a); }
.entry-dm-only { font-size: var(--text-xs); padding: 1px 6px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-primary); color: var(--text-muted); }
.entries-empty { text-align: center; color: var(--text-muted); font-size: var(--text-sm); padding: 32px 0; }

.entries-list {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  overflow: hidden;
}
/* Builder row language (v0.6.071): 54px rows, 3px left accent — here the
   accent carries the entry's category color (replaces the old dot). */
.entry-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 54px;
  padding: var(--space-2) var(--space-4);
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
  border-left: 3px solid transparent;
  transition: background 0.15s ease;
}
.entry-row:last-child { border-bottom: none; }
.entry-row:hover { background: var(--bg-hover); }
.entry-row--clickable { cursor: pointer; }
.entry-used-chip {
  font-size: var(--text-3xs);
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent-gold, #c9a227) 45%, transparent);
  color: var(--accent-gold, #c9a227);
  cursor: help;
  align-self: center;
  white-space: nowrap;
}
.entry-row--clickable:focus-visible { outline: 2px solid var(--accent-gold, #c4a35a); outline-offset: -2px; }

.entry-info { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: var(--space-2); flex-wrap: wrap; }
.entry-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.entry-cat {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  opacity: 0.85;
}
.entry-display { font-size: var(--text-2xs); color: var(--text-muted); }
.entry-overlay { font-size: var(--text-2xs); color: var(--accent-gold, #c4a35a); }
.entry-overlay-gate { margin-left: 6px; font-size: var(--text-3xs); color: var(--text-muted); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); padding: 0 4px; }
.entry-keywords { display: flex; gap: 4px; flex-wrap: wrap; }

.entry-actions { display: flex; gap: 4px; flex-shrink: 0; }
.entry-move-select {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); font-size: var(--text-2xs);
  padding: 2px 4px; max-width: 150px;
}
.entry-btn {
  padding: 3px 10px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--border-primary);
  background: var(--bg-active);
  color: var(--text-secondary);
  text-decoration: none;
  display: inline-block;
}
.entry-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.entry-btn--edit { color: var(--accent-blue); border-color: rgba(91,141,217,0.3); background: rgba(91,141,217,0.06); }
.entry-btn--view { color: var(--accent-purple); border-color: rgba(155,109,217,0.3); background: rgba(155,109,217,0.06); }
.entry-btn--confirm { color: var(--accent-red); border-color: rgba(200,50,50,0.4); background: rgba(200,50,50,0.1); }

/* Shared form styles */
.form-field { display: flex; flex-direction: column; gap: 4px; }
.form-label { font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; }
.form-hint { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text-muted); }
.form-input, .form-textarea, .form-select {
  padding: 7px 10px;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  width: 100%;
  box-sizing: border-box;
}
.form-input:focus, .form-textarea:focus, .form-select:focus {
 
  border-color: var(--accent-purple);
}
.form-textarea { resize: vertical; }
.form-error { font-size: var(--text-xs); color: var(--accent-red); margin: 0; }

@media (max-width: 767px) {
  .entry-add-bar { flex-direction: column; align-items: flex-start; }

  .entry-row {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }

  .entry-actions {
    width: 100%;
    display: flex;
    justify-content: flex-end;
    gap: var(--space-1);
  }

  .cat-filter {
    gap: var(--space-1);
  }

  .cat-btn {
    min-height: 36px;
    font-size: var(--text-xs);
  }
}
</style>
