<script setup lang="ts">
import { confirmDialog, promptDialog } from '../composables/useConfirmDialog.js';
import ReportModal from '../components/community/ReportModal.vue';
import { ref, computed, onMounted, watch } from 'vue';
import { useToast } from '../composables/useToast.js';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useHomebrew } from '../composables/useHomebrew.js';
import { getHomebrewPack, listHomebrewEntries } from '../firebaseHomebrew.js';
import { canViewHomebrewEntry, entryIsDmOnly } from '../utils/homebrewVisibility.js';
import { homebrewVisibilityContext } from '../composables/homebrewVisibilityState.js';
import { submitContentReport } from '../firebase.js';
import type { FirestoreHomebrewPack, FirestoreHomebrewEntry, HomebrewCategory } from '@heroic4e/shared';
import { HOMEBREW_CATEGORY_LABELS } from '@heroic4e/shared';
import { ratePack, getUserRating, endorsePack, unendorsePack, getUserEndorsement, setPackFeatured } from '../firebaseRatings.js';
import RatingStars from '../components/community/RatingStars.vue';
import ReviewList from '../components/community/ReviewList.vue';
import BadgeChips from '../components/common/BadgeChips.vue';
import { usePrimaryBadgeColor } from '../composables/useBadges.js';
import { useSiteIdentity } from '../composables/useSiteIdentity.js';
import { estimateRatingAfter } from '../utils/packRatingEstimate.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const homebrew = useHomebrew();
const toast = useToast();
const { subscribe, unsubscribe, subscribedPacks, loadSubscribedPacks } = homebrew;

/** Sync subscribed check against loaded subscription state (same pattern as HomebrewPage). */
function isSubbed(packId: string): boolean {
  return subscribedPacks.value.some(p => p.id === packId);
}

const packId = computed(() => route.params.packId as string);
const pack = ref<FirestoreHomebrewPack | null>(null);
const showReport = ref(false);
const entries = ref<FirestoreHomebrewEntry[]>([]);
const loading = ref(true);
const filterCategory = ref<HomebrewCategory | ''>('');
const searchQuery = ref('');

onMounted(async () => {
  loading.value = true;
  void loadSubscribedPacks();
  try {
    pack.value = await getHomebrewPack(packId.value);
    if (pack.value) {
      entries.value = await listHomebrewEntries(packId.value);
      void loadUserRating();
      void loadEndorsement();
    }
  } catch (e) {
    // A private pack (or a deleted one — the pack rule reads the document)
    // answers permission-denied to anyone but its owner and sharedWith list.
    // The page already says "doesn't exist or is private"; say it instead of
    // throwing out of the mounted hook.
    if ((e as { code?: string })?.code !== 'permission-denied') throw e;
    pack.value = null;
  } finally {
    loading.value = false;
  }
});
// A hard load restores sign-in AFTER mount, so the mount-time load above
// found nobody and the Subscribe button read "Subscribe" on a pack you are
// subscribed to (same class as HomebrewPage's watcher).
watch(() => auth.currentUser?.uid, (uid, old) => { if (uid && uid !== old) void loadSubscribedPacks(); });
// 0.8.351 (H-GIFT2): what the entries list returns depends on who asks (the owner and readers a campaign let in get
// the DM-only entries too), so a sign-in that lands after mount reads them again.
watch(() => auth.currentUser?.uid, (uid, old) => {
  if (uid !== old && pack.value) void listHomebrewEntries(packId.value).then(e => { entries.value = e; }).catch(() => {});
});

const isPackOwner = computed(() => !!pack.value && pack.value.ownerUid === auth.currentUser?.uid);
/** 0.8.349: the owner's DM-only entries stay off this page for readers a campaign has not let see them
 *  (0.8.351: the rules no longer even serve them; this filter covers a cached or pre-backfill read). */
const visibleEntries = computed(() => {
  const p = pack.value;
  const ctx = homebrewVisibilityContext.value;
  return (!p || isPackOwner.value) ? entries.value
    : entries.value.filter(e => canViewHomebrewEntry({ packId: packId.value, entryId: e.id, ownerUid: p.ownerUid, dmOnly: entryIsDmOnly(e, p) }, ctx));
});
/** 0.8.351 (H-GIFT2): the header's count leaves out what this reader cannot see. */
const shownEntryCount = computed(() => {
  const p = pack.value;
  if (!p) return 0;
  if (isPackOwner.value) return p.entryCount;
  if (!loading.value) return visibleEntries.value.length;
  return Math.max(0, (p.entryCount ?? 0) - (p.hiddenEntryCount ?? 0));
});
const ownerHiddenCount = computed(() => isPackOwner.value ? entries.value.filter(e => entryIsDmOnly(e, pack.value)).length : 0);
const shownCategories = computed(() => {
  const p = pack.value;
  if (!p) return [] as HomebrewCategory[];
  if (isPackOwner.value) return p.categories;
  return [...new Set(visibleEntries.value.map(e => e.category))].filter(c => p.categories.includes(c));
});

const filteredEntries = computed(() => {
  let list = visibleEntries.value;
  if (filterCategory.value) {
    list = list.filter(e => e.category === filterCategory.value);
  }
  if (searchQuery.value.trim()) {
    const q = searchQuery.value.toLowerCase();
    list = list.filter(e => e.name.toLowerCase().includes(q));
  }
  return list;
});

const isOwner = computed(() => pack.value?.ownerUid === auth.currentUser?.uid);
const authorBadgeColor = usePrimaryBadgeColor(computed(() => pack.value?.ownerUid ?? null));

// Expand an entry card to read its full content — a visitor deciding
// whether to subscribe needs to see more than the flavor line.
const expandedId = ref<string | null>(null);
function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id;
}
function entryFieldRows(entry: FirestoreHomebrewEntry): Array<[string, string]> {
  return Object.entries(entry.fields ?? {}).filter(([, v]) => !!v);
}

// Ratings
const userRating = ref<number | null>(null);

async function loadUserRating(): Promise<void> {
  if (!auth.currentUser || !pack.value) return;
  const rating = await getUserRating(packId.value, auth.currentUser.uid);
  userRating.value = rating?.stars ?? null;
}

async function onRate(stars: number): Promise<void> {
  if (!auth.currentUser || isOwner.value) return;
  const review = userRating.value ? '' : ((await promptDialog({ title: 'Your rating', message: 'A few words for the author (optional).', input: {}, confirmLabel: 'Rate' })) ?? '');
  await ratePack(packId.value, auth.currentUser.uid, auth.userProfile?.username ?? '', stars, review);
  const previous = userRating.value;
  userRating.value = stars;
  // The pack's count and average are recounted by the server a moment after the rating lands
  // (functions/packRatings.js). Show the reader's rating counted now, then the server's numbers.
  if (pack.value) pack.value = { ...pack.value, ...estimateRatingAfter(pack.value, previous, stars) };
  const ratedId = packId.value;
  setTimeout(() => {
    if (packId.value !== ratedId) return;
    void getHomebrewPack(ratedId).then((fresh) => { if (fresh && packId.value === ratedId) pack.value = fresh; }).catch(() => {});
  }, 4000);
}

// "Worked at my table" endorsement (roadmap C3) — structured trust
// signal, one per user, no free text.
const endorsed = ref(false);
const endorseBusy = ref(false);
const endorseCount = computed(() => (pack.value as { endorseCount?: number } | null)?.endorseCount ?? 0);

async function loadEndorsement(): Promise<void> {
  if (!auth.currentUser || !pack.value) return;
  endorsed.value = await getUserEndorsement(packId.value, auth.currentUser.uid);
}

async function toggleEndorse(): Promise<void> {
  if (!auth.currentUser || isOwner.value || endorseBusy.value) return;
  endorseBusy.value = true;
  try {
    if (endorsed.value) {
      await unendorsePack(packId.value, auth.currentUser.uid);
    } else {
      await endorsePack(packId.value, auth.currentUser.uid, auth.userProfile?.username ?? '');
    }
    endorsed.value = !endorsed.value;
    pack.value = await getHomebrewPack(packId.value);
  } finally {
    endorseBusy.value = false;
  }
}

// Site-owner curation: the 'featured' flag surfaces the pack on the
// Community page. Deliberately the only curation lever.
// The site owner is meta/site's ownerUid (useSiteIdentity); the rules let only them change 'featured'.
const { isSiteOwner } = useSiteIdentity();
async function toggleFeatured(): Promise<void> {
  if (!isSiteOwner.value || !pack.value) return;
  const next = !(pack.value as { featured?: boolean }).featured;
  await setPackFeatured(packId.value, next);
  pack.value = await getHomebrewPack(packId.value);
}

async function toggleSubscribe(): Promise<void> {
  if (!auth.currentUser || !pack.value) return;
  try {
    if (isSubbed(packId.value)) {
      await unsubscribe(packId.value);
    } else {
      await subscribe(packId.value);
    }
  } catch (e) {
    console.warn('[homebrew] subscription change failed', e);
    toast.error("Couldn't change your subscription to this pack — check your connection and try again.");
    return;
  }
  // The count on the page is the pack document's; show the one that moved.
  pack.value = await getHomebrewPack(packId.value).catch(() => pack.value);
}

async function reportPack(): Promise<void> {
  if (!auth.currentUser || !pack.value) return;
  const reason = await promptDialog({ title: 'Report this pack', message: 'What is wrong with it: hate speech, stolen content, spam, something else.', input: {}, confirmLabel: 'Send report' });
  if (!reason?.trim()) return;
  await submitContentReport({
    reporterUid: auth.currentUser.uid,
    reporterUsername: auth.userProfile?.username ?? '',
    targetType: 'pack',
    targetId: packId.value,
    reason: reason.trim(),
    description: `Reported pack: ${pack.value.name}`,
  });
  await confirmDialog({ title: 'Report sent', message: 'Thank you. It goes to the moderation queue.', confirmLabel: 'Close', cancelLabel: '' });
}

function categoryLabel(cat: string): string {
  return HOMEBREW_CATEGORY_LABELS[cat as HomebrewCategory] ?? cat;
}
</script>

<template>
  <div class="pack-detail-page">
    <div v-if="loading" class="loading">Loading pack...</div>

    <div v-else-if="!pack" class="not-found">
      <h2>Pack Not Found</h2>
      <p>This homebrew pack doesn't exist or is private.</p>
      <router-link to="/community" class="back-link">← Back to Community</router-link>
    </div>

    <template v-else>
      <!-- Header -->
      <div class="pack-header">
        <router-link to="/community" class="back-link">← Community</router-link>
        <h1>{{ pack.name }}</h1>
        <div class="pack-meta">
          <span v-if="(pack as any).featured" class="featured-badge" title="Featured by the site">★ Featured</span>
          <span>by <router-link :to="`/user/${pack.ownerUsername}`" class="author-link" :style="authorBadgeColor ? { color: authorBadgeColor } : undefined">@{{ pack.ownerUsername }}</router-link> <BadgeChips :uid="pack.ownerUid" /></span>
          <span data-testid="pack-entry-count">{{ shownEntryCount }} {{ shownEntryCount === 1 ? 'entry' : 'entries' }}<template v-if="ownerHiddenCount"> ({{ ownerHiddenCount }} DM only)</template></span>
          <span>{{ pack.subscriberCount }} subscribers</span>
          <span v-if="endorseCount > 0" title="Players who ran this at a real table"><UiGlyph name="swords" /> {{ endorseCount }} table-tested</span>
        </div>
        <p v-if="pack.description" class="pack-desc">{{ pack.description }}</p>
        <button class="pack-report" title="Report this pack to the site owner" @click="showReport = true">⚑ Report</button>

        <!-- Rating -->
        <RatingStars
          :average="pack.ratingAverage"
          :count="pack.ratingCount"
          :user-rating="userRating"
          :interactive="auth.isSignedIn"
          :is-owner="isOwner"
          @rate="onRate"
        />

        <div v-if="pack.tags?.length" class="pack-tags">
          <span v-for="tag in pack.tags" :key="tag" class="tag">{{ tag }}</span>
        </div>

        <div class="pack-actions">
          <button
            v-if="auth.isSignedIn && !isOwner"
            class="action-btn"
            :class="{ 'action-btn--subscribed': isSubbed(packId) }"
            @click="toggleSubscribe"
          >
            {{ isSubbed(packId) ? '✓ Subscribed' : 'Subscribe' }}
          </button>

          <button
            v-if="auth.isSignedIn && !isOwner"
            class="action-btn"
            :class="{ 'action-btn--subscribed': endorsed }"
            :disabled="endorseBusy"
            title="Structured endorsement: you actually ran this content at your table"
            @click="toggleEndorse"
          >
            <UiGlyph v-if="!(endorsed)" name="swords" /> {{ endorsed ? '✓ Worked at my table' : 'Worked at my table' }}
          </button>

          <router-link v-if="isOwner" :to="`/homebrew/${packId}`" class="action-btn action-btn--edit">
            Edit Pack
          </router-link>

          <button v-if="isSiteOwner" class="action-btn" @click="toggleFeatured">
            {{ (pack as any).featured ? '★ Unfeature' : '☆ Feature' }}
          </button>

          <button v-if="auth.isSignedIn && !isOwner" class="action-btn action-btn--report" @click="reportPack">
            Report
          </button>
        </div>
      </div>

      <!-- Entry filters -->
      <div class="entry-controls">
        <input v-model="searchQuery" class="search-input" placeholder="Search entries..." />
        <select v-model="filterCategory" class="filter-select">
          <option value="">All Types</option>
          <option v-for="cat in shownCategories" :key="cat" :value="cat">{{ categoryLabel(cat) }}</option>
        </select>
        <span class="entry-count">{{ filteredEntries.length }} entries</span>
      </div>

      <!-- Entry list -->
      <div v-if="filteredEntries.length === 0" class="empty">
        No entries match your filters.
      </div>

      <div v-else class="entry-list">
        <div
          v-for="entry in filteredEntries"
          :key="entry.id"
          class="entry-card"
          :class="{ 'entry-card--open': expandedId === entry.id }"
          role="button"
          tabindex="0"
          @click="toggleExpand(entry.id)"
          @keydown.enter="toggleExpand(entry.id)"
        >
          <div class="entry-top">
            <span class="entry-name">{{ entry.name }}</span>
            <span class="entry-cat-badge">{{ categoryLabel(entry.category) }}</span>
            <span v-if="isPackOwner && entryIsDmOnly(entry, pack)" class="entry-cat-badge" title="Only you (and the readers your campaigns let in) can see this entry">DM only</span>
            <span class="entry-chevron">{{ expandedId === entry.id ? '▾' : '▸' }}</span>
          </div>
          <div class="entry-meta">
            <span v-if="entry.level">Level {{ entry.level }}</span>
            <span v-if="entry.powerUsage">{{ entry.powerUsage }}</span>
            <span v-if="entry.className">{{ entry.className }}</span>
            <span v-if="entry.rarity">{{ entry.rarity }}</span>
          </div>
          <p v-if="entry.shortDescription" class="entry-desc">{{ entry.shortDescription }}</p>
          <p v-if="entry.flavor" class="entry-flavor">{{ entry.flavor }}</p>

          <!-- Full content (expanded) -->
          <div v-if="expandedId === entry.id" class="entry-full" @click.stop>
            <div v-for="[key, val] in entryFieldRows(entry)" :key="key" class="entry-field">
              <span class="entry-field-key">{{ key }}:</span>
              <span class="entry-field-val">{{ val }}</span>
            </div>
            <p v-if="entry.description" class="entry-field-desc">{{ entry.description }}</p>
            <p v-if="entryFieldRows(entry).length === 0 && !entry.description" class="entry-field-desc entry-field-desc--empty">
              No additional details on this entry.
            </p>
          </div>
        </div>
      </div>
      <!-- Reviews -->
      <ReviewList :pack-id="packId" />
    </template>
  </div>
  <ReportModal
    v-if="showReport && pack"
    target-type="pack"
    :target-id="packId"
    :target-name="pack.name"
    @close="showReport = false"
  />
</template>

<style scoped>
.pack-detail-page {
  max-width: 800px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}
.loading, .not-found { text-align: center; padding: 60px 0; color: var(--text-muted); }
.back-link { color: var(--text-muted); text-decoration: none; font-size: var(--text-sm); display: block; margin-bottom: 8px; }
.back-link:hover { color: var(--accent-light); }

.pack-header { margin-bottom: 24px; }
.pack-report {
  margin-top: 6px;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-muted, #888);
  padding: 2px 10px;
  font-size: var(--text-xs);
  cursor: pointer;
}
.pack-report:hover { color: var(--text-primary); }
.pack-header h1 { margin: 0 0 6px; font-size: var(--text-2xl); font-weight: 800; }
.pack-meta { display: flex; gap: 16px; font-size: var(--text-sm); color: var(--text-muted); margin-bottom: 8px; flex-wrap: wrap; }
.featured-badge { color: var(--accent-gold, #c9a227); font-weight: 700; }
.author-link { color: var(--accent-blue); text-decoration: none; }
.author-link:hover { text-decoration: underline; }
.pack-desc { color: var(--text-secondary); margin: 0 0 10px; line-height: 1.6; }
.pack-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px; }
.tag {
  padding: 2px 8px; background: var(--bg-active); border-radius: var(--border-radius-sm);
  font-size: var(--text-2xs); color: var(--text-muted);
}
.pack-actions { display: flex; gap: 8px; }

.action-btn {
  padding: 6px 18px; border: 1px solid var(--accent-blue); border-radius: var(--border-radius);
  background: rgba(91,141,217,0.08); color: var(--accent-blue);
  font-size: var(--text-base); font-weight: 600; cursor: pointer;
}
.action-btn:hover { background: rgba(91,141,217,0.16); }
.action-btn--subscribed { background: var(--accent-blue); color: #fff; }
.action-btn--edit { background: var(--accent); border-color: var(--accent); color: #fff; text-decoration: none; }
.action-btn--report { border-color: var(--border-primary); color: var(--text-muted); background: none; }
.action-btn--report:hover { color: var(--accent-red); border-color: var(--accent-red); }

.entry-controls {
  display: flex; align-items: center; gap: 8px; margin-bottom: 14px;
}
.search-input {
  flex: 1; padding: 6px 10px;
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); font-size: var(--text-sm);
}
.filter-select {
  padding: 6px 10px; background: var(--bg-secondary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); font-size: var(--text-sm);
}
.entry-count { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }

.empty { text-align: center; padding: 30px; color: var(--text-muted); }

.entry-list { display: flex; flex-direction: column; gap: 8px; }
.entry-card {
  padding: 12px 14px;
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  cursor: pointer;
}
.entry-card:hover { border-color: color-mix(in srgb, var(--accent-gold, #c9a227) 45%, var(--border-primary)); }
.entry-card--open { border-color: var(--accent-gold, #c9a227); }
.entry-chevron { color: var(--text-muted); font-size: var(--text-sm); margin-left: auto; }
.entry-top .entry-cat-badge { margin-left: auto; }
.entry-top .entry-chevron { margin-left: 8px; }
.entry-full {
  margin-top: 10px; padding-top: 10px;
  border-top: 1px solid var(--border-primary);
  display: flex; flex-direction: column; gap: 6px;
  cursor: default;
}
.entry-field { font-size: var(--text-sm); line-height: 1.5; }
.entry-field-key { font-weight: 700; color: var(--text-primary); margin-right: 6px; }
.entry-field-val { color: var(--text-secondary); white-space: pre-wrap; }
.entry-field-desc { margin: 4px 0 0; font-size: var(--text-sm); color: var(--text-secondary); white-space: pre-wrap; }
.entry-field-desc--empty { color: var(--text-muted); font-style: italic; }
.entry-name { font-weight: 600; font-size: var(--text-lg); }
.entry-cat-badge {
  padding: 1px 8px; background: var(--bg-active); border-radius: var(--border-radius-sm);
  font-size: var(--text-3xs); font-weight: 600; color: var(--text-muted); text-transform: uppercase;
}
.entry-meta { display: flex; gap: 10px; font-size: var(--text-xs); color: var(--text-muted); margin-top: 2px; }
.entry-desc { margin: 6px 0 0; font-size: var(--text-sm); color: var(--text-secondary); }
.entry-flavor { margin: 4px 0 0; font-size: var(--text-sm); color: var(--text-muted); font-style: italic; }

@media (max-width: 767px) {
  .pack-detail-page { padding: var(--space-4) var(--space-2); }
  .pack-meta { flex-direction: column; gap: 4px; }
  .pack-actions { flex-wrap: wrap; }
  .action-btn { flex: 1; min-width: 0; text-align: center; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; }
  .entry-controls { flex-direction: column; }
  .search-input { width: 100%; }
  .entry-top { flex-direction: column; align-items: flex-start; gap: 4px; }
}
</style>
