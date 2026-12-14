<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { UserProfile, FirestoreCharacter } from '../firebase.js';
import { getUserByUsername, listPublicCharactersByUser } from '../firebase.js';
import type { FirestoreHomebrewPack } from '@heroic4e/shared';
import { listPublicPacksByUser } from '../firebaseHomebrew.js';
import { useHomebrew } from '../composables/useHomebrew.js';
import { useAuthStore } from '../stores/auth.js';
import ReportModal from '../components/community/ReportModal.vue';
import BadgeChips from '../components/common/BadgeChips.vue';
import { usePrimaryBadgeColor } from '../composables/useBadges.js';
import { useToast } from '../composables/useToast.js';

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

const username = computed(() => route.params.username as string);

const uid = ref<string | null>(null);
const primaryBadgeColor = usePrimaryBadgeColor(uid);
const profile = ref<UserProfile | null>(null);
const packs = ref<FirestoreHomebrewPack[]>([]);
const characters = ref<FirestoreCharacter[]>([]);
const loading = ref(true);
const notFound = ref(false);
const activeTab = ref<'packs' | 'characters'>('packs');
const showReport = ref(false);

// Computed stats
const totalSubscribers = computed(() => packs.value.reduce((sum, p) => sum + (p.subscriberCount ?? 0), 0));
const totalEntries = computed(() => packs.value.reduce((sum, p) => sum + Math.max(0, (p.entryCount ?? 0) - (p.hiddenEntryCount ?? 0)), 0));

// User badges
const badges = computed(() => {
  const b: Array<{ label: string; color: string }> = [];
  if (packs.value.length > 0) b.push({ label: 'Creator', color: '#7b5ea7' });
  if (totalSubscribers.value >= 10) b.push({ label: 'Popular', color: '#e6a817' });
  if (characters.value.length >= 5) b.push({ label: 'Character Collector', color: '#4a8' });
  if (packs.value.some(p => p.categories.includes('monster'))) b.push({ label: 'Monster Maker', color: '#e05252' });
  return b;
});

/** The profile lookup. getUserByUsername only tries the owner-only users/{uid} for the profile's own owner, so
 *  this waits for sign-in to resolve (a hard load restores it after mount — the owner of a public profile whose
 *  public mirror was not written yet saw "private") and runs again when the signed-in account changes. A later
 *  run supersedes an earlier one still in flight. */
let lookup = 0;
async function loadProfile(): Promise<void> {
  const mine = ++lookup;
  loading.value = true;
  notFound.value = false;
  try {
    const result = await getUserByUsername(username.value);
    if (mine !== lookup) return;
    if (!result || !result.profile.publicProfile) {
      uid.value = null;
      profile.value = null;
      packs.value = [];
      characters.value = [];
      notFound.value = true;
      return;
    }
    uid.value = result.uid;
    profile.value = result.profile;

    const [p, c] = await Promise.all([
      listPublicPacksByUser(result.uid),
      listPublicCharactersByUser(result.uid),
    ]);
    if (mine !== lookup) return;
    packs.value = p;
    characters.value = c;
  } catch (e) {
    // A refused read means this viewer may not see it — the "private or
    // doesn't exist" state, not an endless "Loading profile…".
    if ((e as { code?: string })?.code !== 'permission-denied') throw e;
    if (mine === lookup && !profile.value) notFound.value = true;
  } finally {
    if (mine === lookup) loading.value = false;
  }
}

onMounted(async () => {
  void loadSubscribedPacks();
  if (auth.isAuthReady) await loadProfile();
});
// Sign-in resolves after mount on a hard load: the lookup's first run waits for it, and a change of account
// runs it again. The Subscribe buttons need the account too.
watch(() => [auth.isAuthReady, auth.currentUser?.uid ?? null] as const, ([ready, next], [wasReady, prev]) => {
  if (!ready || (wasReady && next === prev)) return;
  void loadProfile();
  if (next) void loadSubscribedPacks();
});

async function toggleSubscribe(pack: FirestoreHomebrewPack) {
  if (!auth.currentUser) return;
  try {
    if (isSubbed(pack.id)) {
      await unsubscribe(pack.id);
    } else {
      await subscribe(pack.id);
    }
  } catch (e) {
    console.warn('[homebrew] subscription change failed', e);
    toast.error("Couldn't change your subscription to that pack — check your connection and try again.");
  }
}

function joinYear(profile: UserProfile): string {
  const d = (profile.createdAt as { toDate(): Date })?.toDate?.();
  if (!d) return '';
  return d.getFullYear().toString();
}
</script>

<template>
  <div class="user-profile-page">
    <div v-if="loading" class="page-loading">Loading profile…</div>

    <div v-else-if="notFound" class="page-not-found">
      <p>This user's profile is private or doesn't exist.</p>
      <button class="btn btn--secondary" @click="router.push({ name: 'community' })">Back to Community</button>
    </div>

    <template v-else-if="profile">
      <!-- Profile header -->
      <div class="profile-header">
        <div class="profile-avatar">
          {{ profile.username.charAt(0).toUpperCase() }}
        </div>
        <div class="profile-info">
          <h1 class="profile-name" :style="primaryBadgeColor ? { color: primaryBadgeColor } : undefined">@{{ profile.username }}</h1>
          <BadgeChips :uid="uid" class="profile-contributor-badges" />
          <p v-if="profile.bio" class="profile-bio">{{ profile.bio }}</p>
          <div v-if="badges.length > 0" class="profile-badges">
            <span v-for="badge in badges" :key="badge.label" class="profile-badge" :style="{ background: badge.color }">
              {{ badge.label }}
            </span>
          </div>
          <div class="profile-meta">
            <span v-if="joinYear(profile)" class="profile-meta-item">Joined {{ joinYear(profile) }}</span>
            <span class="profile-meta-item">{{ packs.length }} pack{{ packs.length !== 1 ? 's' : '' }}</span>
            <span class="profile-meta-item">{{ totalEntries }} entries</span>
            <span class="profile-meta-item">{{ totalSubscribers }} subscriber{{ totalSubscribers !== 1 ? 's' : '' }}</span>
            <span class="profile-meta-item">{{ characters.length }} character{{ characters.length !== 1 ? 's' : '' }}</span>
          </div>
        </div>
        <div class="profile-actions">
          <button
            v-if="auth.isSignedIn && auth.currentUser?.uid !== uid"
            class="btn btn--ghost btn--sm"
            @click="showReport = true"
          >
            Report
          </button>
        </div>
      </div>

      <!-- Tabs -->
      <div class="tab-bar">
        <button
          class="tab-btn"
          :class="{ 'tab-btn--active': activeTab === 'packs' }"
          @click="activeTab = 'packs'"
        >Packs ({{ packs.length }})</button>
        <button
          class="tab-btn"
          :class="{ 'tab-btn--active': activeTab === 'characters' }"
          @click="activeTab = 'characters'"
        >Characters ({{ characters.length }})</button>
      </div>

      <!-- Packs tab -->
      <div v-if="activeTab === 'packs'" class="tab-content">
        <div v-if="packs.length === 0" class="tab-empty">No public packs yet.</div>
        <div v-else class="pack-list">
          <div v-for="pack in packs" :key="pack.id" class="pack-card">
            <div class="pack-card-left">
              <router-link :to="{ name: 'pack-detail', params: { packId: pack.id } }" class="pack-name">
                {{ pack.name }}
              </router-link>
              <p v-if="pack.description" class="pack-desc">{{ pack.description }}</p>
              <div class="pack-stats">
                <span class="pack-stat">{{ Math.max(0, (pack.entryCount ?? 0) - (pack.hiddenEntryCount ?? 0)) }} entries</span>
                <span class="pack-stat">{{ pack.subscriberCount }} subscribers</span>
              </div>
            </div>
            <div class="pack-card-right">
              <button
                v-if="auth.isSignedIn"
                class="subscribe-btn"
                :class="{ 'subscribe-btn--active': isSubbed(pack.id) }"
                @click="toggleSubscribe(pack)"
              >
                {{ isSubbed(pack.id) ? 'Subscribed' : 'Subscribe' }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Characters tab -->
      <div v-if="activeTab === 'characters'" class="tab-content">
        <div v-if="characters.length === 0" class="tab-empty">No public characters yet.</div>
        <div v-else class="char-grid">
          <router-link
            v-for="char in characters"
            :key="char.id"
            :to="{ name: 'character-public', params: { charId: char.id } }"
            class="char-card"
          >
            <div class="char-name">{{ char.name }}</div>
            <div class="char-meta">
              <span v-if="char.level">Lv{{ char.level }}</span>
              <span v-if="char.raceName">{{ char.raceName }}</span>
              <span v-if="char.className">{{ char.className }}</span>
            </div>
          </router-link>
        </div>
      </div>
    </template>
  </div>

  <ReportModal
    v-if="showReport && profile"
    target-type="user"
    :target-id="uid!"
    :target-name="profile.username"
    @close="showReport = false"
  />
</template>

<style scoped>
.user-profile-page {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.page-loading, .page-not-found {
  text-align: center;
  color: var(--text-muted);
  padding: var(--space-8);
  font-size: var(--text-sm);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-4);
}

.profile-header {
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
  padding: var(--space-5);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
}
.profile-avatar {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: rgba(91,141,217,0.15);
  border: 2px solid rgba(91,141,217,0.3);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--text-xl);
  font-weight: 800;
  color: var(--accent-blue);
  flex-shrink: 0;
}
.profile-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.profile-name { font-size: var(--text-xl); font-weight: 800; color: var(--text-primary); margin: 0; font-family: monospace; }
.profile-bio { font-size: var(--text-sm); color: var(--text-secondary); margin: 0; }
.profile-meta { display: flex; gap: var(--space-4); flex-wrap: wrap; }
.profile-contributor-badges { display: flex; margin: 2px 0 8px; }
.profile-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.profile-badge {
  padding: 2px 10px; border-radius: var(--border-radius-lg);
  font-size: var(--text-2xs); font-weight: 700; color: #fff;
  text-transform: uppercase; letter-spacing: 0.04em;
}
.profile-meta-item { font-size: var(--text-2xs); color: var(--text-muted); }
.profile-actions { flex-shrink: 0; }

/* Tabs */
.tab-bar {
  display: flex;
  gap: 0;
  border-bottom: 1px solid var(--border-primary);
}
.tab-btn {
  background: none; border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  padding: var(--space-2) var(--space-4);
  color: var(--text-muted);
  font-size: var(--text-sm); font-weight: 500;
  cursor: pointer;
}
.tab-btn:hover { color: var(--text-primary); }
.tab-btn--active { color: var(--text-primary); border-bottom-color: var(--accent-blue); font-weight: 600; }

.tab-content { display: flex; flex-direction: column; gap: var(--space-3); }
.tab-empty { color: var(--text-muted); font-size: var(--text-sm); text-align: center; padding: var(--space-8); }

.pack-list { display: flex; flex-direction: column; gap: var(--space-3); }
.pack-card {
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
}
.pack-card-left { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.pack-name { font-size: var(--text-base); font-weight: 700; color: var(--text-primary); text-decoration: none; }
.pack-name:hover { color: var(--accent-blue); }
.pack-desc { font-size: var(--text-sm); color: var(--text-secondary); margin: 0; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; }
.pack-stats { display: flex; gap: var(--space-3); }
.pack-stat { font-size: var(--text-2xs); color: var(--text-muted); }
.pack-card-right { flex-shrink: 0; }

.subscribe-btn {
  padding: 5px 12px; border-radius: var(--border-radius);
  font-size: var(--text-sm); font-weight: 600;
  cursor: pointer;
  border: 1px solid rgba(91,141,217,0.4);
  background: rgba(91,141,217,0.08); color: var(--accent-blue);
  transition: all 0.1s;
}
.subscribe-btn--active { background: var(--accent-blue); color: #fff; border-color: transparent; }

.char-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: var(--space-3);
}
.char-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-3);
  display: flex; flex-direction: column; gap: 4px;
  text-decoration: none;
  transition: background 0.1s, border-color 0.1s;
}
.char-card:hover { background: var(--bg-hover); border-color: rgba(91,141,217,0.3); }
.char-name { font-size: var(--text-sm); font-weight: 700; color: var(--text-primary); }
.char-meta { display: flex; gap: 4px; flex-wrap: wrap; font-size: var(--text-2xs); color: var(--text-muted); }

/* Buttons */
/* .btn chrome comes from main.css (global family). */

@media (max-width: 767px) {
  .user-profile-page { padding: var(--space-4) var(--space-2); }
  .profile-header { flex-direction: column; align-items: center; text-align: center; padding: var(--space-4); }
  .profile-info { align-items: center; }
  .profile-meta { justify-content: center; }
  .profile-badges { justify-content: center; }
  .profile-actions { width: 100%; }
  .profile-actions .btn { width: 100%; min-height: 44px; }
  .pack-card { flex-direction: column; gap: var(--space-2); }
  .pack-card-right { width: 100%; }
  .subscribe-btn { width: 100%; min-height: 44px; }
  .char-grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
}
</style>
