<script setup lang="ts">
/**
 * ProfilePage — identity-first account page (0.8.172 account-pages pass).
 *
 * Was: a narrow stack of label/value rows with campaigns and quick links
 * duplicated across three cards. Now: identity header (avatar, badge-
 * colored username, bio, visibility), then Account + Preferences side by
 * side — Preferences is NEW: the builder/site toggles that previously
 * only existed buried inside builder search bars.
 */
import { ref, computed, watch, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { updateUserProfile, getIdToken, getDb } from '../firebase.js';
import { doc, getDoc } from 'firebase/firestore';
import { CONTENT_POLICY_VERSION } from '../data/contentPolicy.js';
import { listMyCampaigns } from '../firebaseCampaigns.js';
import type { FirestoreCampaign } from '@heroic4e/shared';
import UsernameModal from '../components/UsernameModal.vue';
import BadgeChips from '../components/common/BadgeChips.vue';
import { usePrimaryBadgeColor, fetchUserBadges, setPrimaryBadge, invalidateBadgeCache } from '../composables/useBadges.js';
import { BADGE_MAP } from '../data/badges.js';
import { httpUrlOrNull } from '../utils/safeUrl.js';

const router = useRouter();
const authStore = useAuthStore();
const prefs = usePreferencesStore();

// Redirect if not signed in — but only once Firebase auth has actually
// resolved (hard loads are briefly "signed out").
watch(
  () => [authStore.isAuthReady, authStore.isSignedIn] as const,
  ([ready, signedIn]) => {
    if (ready && !signedIn) router.replace('/compendium');
  },
  { immediate: true },
);

const showUsernameModal = ref(false);

// ── Identity ─────────────────────────────────────────────────

const username = computed(() => authStore.userProfile?.username || null);
const email = computed(() => authStore.currentUser?.email || '');
const primaryBadgeColor = usePrimaryBadgeColor(computed(() => authStore.currentUser?.uid ?? null));

function avatarHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}
const avatarStyle = computed(() => {
  const uid = authStore.currentUser?.uid ?? 'x';
  const hue = avatarHue(uid);
  return {
    background: `hsl(${hue} 32% 26%)`,
    color: `hsl(${hue} 55% 78%)`,
    borderColor: primaryBadgeColor.value ?? `hsl(${hue} 40% 40%)`,
  };
});
const avatarInitial = computed(() =>
  (username.value ?? email.value ?? '?').charAt(0).toUpperCase() || '?');

// Badges + "show off first" primary picker
const ownBadgeIds = ref<string[]>([]);
const ownPrimary = ref<string>('');
const badgeRefresh = ref(0);
async function loadOwnBadges() {
  const uid = authStore.currentUser?.uid;
  if (!uid) return;
  const state = await fetchUserBadges(uid);
  ownBadgeIds.value = state.ids;
  ownPrimary.value = state.primary ?? '';
}
async function saveOwnPrimary() {
  const uid = authStore.currentUser?.uid;
  if (!uid) return;
  try {
    await setPrimaryBadge(uid, ownPrimary.value || null);
    invalidateBadgeCache(uid);
    badgeRefresh.value++;
    await loadOwnBadges();
  } catch { /* rules reject invalid picks; UI simply won't change */ }
}
watch(
  () => [authStore.isAuthReady, authStore.isSignedIn] as const,
  ([ready, signedIn]) => { if (ready && signedIn) void loadOwnBadges(); },
  { immediate: true },
);
function badgeLabel(id: string): string {
  const b = BADGE_MAP.get(id);
  return b ? `${b.emoji} ${b.label}` : id;
}

// Bio editing
const editingBio = ref(false);
const bioInput = ref('');
const savingBio = ref(false);
function startEditBio() {
  bioInput.value = authStore.userProfile?.bio ?? '';
  editingBio.value = true;
}
async function saveBio() {
  const uid = authStore.currentUser?.uid;
  if (!uid) return;
  savingBio.value = true;
  try {
    await updateUserProfile(uid, { bio: bioInput.value.trim() });
    await authStore.refreshProfile();
    editingBio.value = false;
  } finally {
    savingBio.value = false;
  }
}

// Public profile toggle
const togglingPublic = ref(false);
const isPublic = computed(() => authStore.userProfile?.publicProfile ?? false);
async function togglePublicProfile() {
  const uid = authStore.currentUser?.uid;
  if (!uid) return;
  togglingPublic.value = true;
  try {
    await updateUserProfile(uid, { publicProfile: !authStore.userProfile?.publicProfile });
    await authStore.refreshProfile();
  } finally {
    togglingPublic.value = false;
  }
}

// ── Discord link (OAuth via the API; doc is owner-readable) ──

const discordLink = ref<{ username: string; globalName?: string | null } | null>(null);
const discordBusy = ref(false);
const discordNotice = ref('');

async function loadDiscordLink() {
  const uid = authStore.currentUser?.uid;
  if (!uid) return;
  try {
    const snap = await getDoc(doc(getDb(), 'discordLinks', uid));
    discordLink.value = snap.exists() ? (snap.data() as { username: string; globalName?: string | null }) : null;
  } catch {
    discordLink.value = null;
  }
}
watch(
  () => [authStore.isAuthReady, authStore.isSignedIn] as const,
  ([ready, signedIn]) => { if (ready && signedIn) void loadDiscordLink(); },
  { immediate: true },
);

async function linkDiscord() {
  discordBusy.value = true;
  discordNotice.value = '';
  try {
    const token = await getIdToken();
    const res = await fetch('/api/discord/link/start', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 503) { discordNotice.value = 'Discord linking is not set up yet — check back soon.'; return; }
    if (!res.ok) { discordNotice.value = 'Could not start Discord linking. Try again in a moment.'; return; }
    const { url } = await res.json() as { url: string };
    // Only ever leave for an ordinary web address (Discord's sign-in page).
    const href = httpUrlOrNull(url);
    if (!href) { discordNotice.value = 'Could not start Discord linking. Try again in a moment.'; return; }
    window.location.href = href;
  } catch {
    discordNotice.value = 'Could not start Discord linking. Try again in a moment.';
  } finally {
    discordBusy.value = false;
  }
}

async function unlinkDiscord() {
  discordBusy.value = true;
  discordNotice.value = '';
  try {
    const token = await getIdToken();
    const res = await fetch('/api/discord/link', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) { discordLink.value = null; discordNotice.value = 'Discord unlinked.'; }
    else discordNotice.value = 'Could not unlink. Try again in a moment.';
  } catch {
    discordNotice.value = 'Could not unlink. Try again in a moment.';
  } finally {
    discordBusy.value = false;
  }
}

// ── Campaigns ────────────────────────────────────────────────

const myCampaigns = ref<FirestoreCampaign[]>([]);
const loadingCampaigns = ref(false);

onMounted(async () => {
  // Landing back from the Discord OAuth callback (?discord=linked|cancelled|error)
  const discordResult = new URLSearchParams(window.location.search).get('discord');
  if (discordResult) {
    discordNotice.value =
      discordResult === 'linked' ? 'Discord linked!'
      : discordResult === 'cancelled' ? 'Discord linking cancelled.'
      : 'Discord linking failed. Try again in a moment.';
    void router.replace({ query: {} });
  }
  if (authStore.currentUser) {
    loadingCampaigns.value = true;
    try {
      myCampaigns.value = await listMyCampaigns(authStore.currentUser.uid);
    } catch { /* ignore */ }
    finally { loadingCampaigns.value = false; }
  }
});

// ── Content Policy ───────────────────────────────────────────

const hasAcceptedPolicy = computed(() =>
  authStore.userProfile?.acceptedPolicyVersion === CONTENT_POLICY_VERSION,
);

// ── My stuff links ───────────────────────────────────────────

const stuffLinks = [
  { label: 'My Content', to: '/my-content', note: 'dashboard' },
  { label: 'Characters', to: '/characters', note: '' },
  { label: 'Homebrew', to: '/homebrew', note: '' },
  { label: 'Collections', to: '/collections', note: '' },
  { label: 'Campaigns', to: '/campaigns', note: '' },
];
</script>

<template>
  <div class="profile-page">
    <!-- Username banner for Google/existing users without a username -->
    <div v-if="!username" class="username-banner">
      <div class="username-banner-icon">@</div>
      <div class="username-banner-body">
        <strong>Set a username</strong> to share homebrew packs and join campaigns.
      </div>
      <button class="username-banner-btn" @click="showUsernameModal = true">Choose username</button>
    </div>

    <!-- Identity header -->
    <div class="identity-card">
      <div class="identity-avatar" :style="avatarStyle">{{ avatarInitial }}</div>
      <div class="identity-main">
        <div class="identity-name-row">
          <h1 class="identity-name" :style="primaryBadgeColor ? { color: primaryBadgeColor } : undefined">
            {{ username ? '@' + username : 'My Account' }}
          </h1>
          <button v-if="!username" class="link-btn" @click="showUsernameModal = true">Set username</button>
        </div>
        <BadgeChips :key="badgeRefresh" :uid="authStore.currentUser?.uid ?? null" class="identity-badges" />
        <div v-if="ownBadgeIds.length >= 2" class="badge-primary-picker">
          <label for="primary-badge-select">Show off first:</label>
          <select id="primary-badge-select" v-model="ownPrimary" @change="saveOwnPrimary">
            <option value="">Default (most prestigious)</option>
            <option v-for="id in ownBadgeIds" :key="id" :value="id">{{ badgeLabel(id) }}</option>
          </select>
        </div>

        <template v-if="editingBio">
          <textarea
            v-model="bioInput"
            class="identity-bio-input"
            rows="2"
            maxlength="200"
            placeholder="Tell the community about yourself…"
          />
          <div class="identity-bio-actions">
            <button class="btn-primary btn-sm" :disabled="savingBio" @click="saveBio">{{ savingBio ? 'Saving…' : 'Save' }}</button>
            <button class="btn-ghost btn-sm" @click="editingBio = false">Cancel</button>
          </div>
        </template>
        <p v-else class="identity-bio" :class="{ 'identity-bio--empty': !authStore.userProfile?.bio }">
          {{ authStore.userProfile?.bio || 'No bio yet.' }}
          <button class="link-btn" @click="startEditBio">{{ authStore.userProfile?.bio ? 'Edit' : 'Add bio' }}</button>
        </p>

        <div class="identity-visibility">
          <label class="toggle-row">
            <input
              type="checkbox"
              :checked="isPublic"
              :disabled="togglingPublic || !username"
              class="toggle-checkbox"
              @change="togglePublicProfile"
            />
            <span class="toggle-label">{{ isPublic ? 'Public profile — visible to the community' : 'Private profile — only you' }}</span>
          </label>
          <a v-if="isPublic && username" :href="'/user/' + username" class="link-btn" target="_blank">View public profile →</a>
          <span v-if="!username" class="identity-hint">Set a username to enable a public profile.</span>
        </div>
      </div>
    </div>

    <!-- My stuff -->
    <div class="stuff-row">
      <router-link v-for="s in stuffLinks" :key="s.to" :to="s.to" class="stuff-link">{{ s.label }}</router-link>
    </div>

    <div class="profile-grid">
      <!-- Account -->
      <section class="profile-card">
        <h2 class="card-title">Account</h2>
        <div class="profile-row">
          <div class="profile-label">Email</div>
          <div class="profile-value"><span class="profile-value-text profile-value--muted">{{ email }}</span></div>
        </div>
        <div class="profile-row">
          <div class="profile-label">Discord</div>
          <div class="profile-value">
            <template v-if="discordLink">
              <span class="profile-value-text">@{{ discordLink.username }}</span>
              <button class="link-btn" :disabled="discordBusy" @click="unlinkDiscord">Unlink</button>
            </template>
            <template v-else>
              <span class="profile-value-text profile-value--muted">Not linked</span>
              <button class="link-btn" :disabled="discordBusy" @click="linkDiscord">
                {{ discordBusy ? 'Opening…' : 'Link Discord' }}
              </button>
            </template>
            <div v-if="discordNotice" class="discord-notice">{{ discordNotice }}</div>
          </div>
        </div>
        <div class="profile-row">
          <div class="profile-label">Content policy</div>
          <div class="profile-value">
            <span v-if="hasAcceptedPolicy" class="profile-value-text profile-value--muted">Accepted (current version)</span>
            <template v-else>
              <span class="profile-value-text">Not yet accepted</span>
              <router-link to="/content-policy" class="link-btn">Review and accept →</router-link>
            </template>
          </div>
        </div>
        <div class="profile-row">
          <div class="profile-label"></div>
          <div class="profile-value">
            <button class="btn-danger btn-sm" @click="authStore.logout().then(() => router.replace('/compendium'))">
              Sign Out
            </button>
          </div>
        </div>
      </section>

      <!-- Preferences (new home for toggles that hid inside builder search bars) -->
      <section class="profile-card">
        <h2 class="card-title">Preferences</h2>

        <label class="pref-row">
          <input v-model="prefs.hoistPinned" type="checkbox" class="toggle-checkbox" />
          <span class="pref-text">
            <span class="pref-name">Float pinned entries to the top</span>
            <span class="pref-desc">Compendium ★ pins sort first in builder lists. Turn off for plain alphabetical order.</span>
          </span>
        </label>
        <label class="pref-row">
          <input v-model="prefs.hideEssentialsClasses" type="checkbox" class="toggle-checkbox" />
          <span class="pref-text">
            <span class="pref-name">Hide Essentials classes</span>
            <span class="pref-desc">Some tables exclude Essentials-design classes from the builder.</span>
          </span>
        </label>
        <label class="pref-row">
          <input v-model="prefs.hideEssentialsFeats" type="checkbox" class="toggle-checkbox" />
          <span class="pref-text">
            <span class="pref-name">Hide Essentials feats</span>
            <span class="pref-desc">Same idea, for the feats list.</span>
          </span>
        </label>
        <label class="pref-row">
          <input v-model="prefs.hideIneligibleFeats" type="checkbox" class="toggle-checkbox" />
          <span class="pref-text">
            <span class="pref-name">Hide ineligible feats</span>
            <span class="pref-desc">Feats whose prerequisites you don't meet stay out of the list.</span>
          </span>
        </label>
        <label class="pref-row">
          <input v-model="prefs.hideRedundantFeats" type="checkbox" class="toggle-checkbox" />
          <span class="pref-text">
            <span class="pref-name">Hide redundant feats</span>
            <span class="pref-desc">Skill Training and proficiencies you already have.</span>
          </span>
        </label>
        <div class="pref-row">
          <span class="pref-text">
            <span class="pref-name">Ambient effects</span>
            <span class="pref-desc">Weather and mood layers on VTT maps.</span>
          </span>
          <select v-model="prefs.ambientEffects" class="pref-select">
            <option value="on">On</option>
            <option value="reduced">Reduced</option>
            <option value="off">Off</option>
          </select>
        </div>
        <div class="pref-row">
          <span class="pref-text">
            <span class="pref-name">Delve pacing</span>
            <span class="pref-desc">How long a delve holds each attack and result before moving on. Skip always jumps ahead. Wait for me holds every beat until you continue it, and the dungeon does not act while one is up.</span>
          </span>
          <select v-model="prefs.delvePace" class="pref-select">
            <option value="relaxed">Relaxed</option>
            <option value="normal">Normal</option>
            <option value="brisk">Brisk</option>
            <option value="wait">Wait for me</option>
          </select>
        </div>
        <div class="pref-row">
          <span class="pref-text">
            <span class="pref-name">Reaction windows</span>
            <span class="pref-desc">How long a delve waits for your interrupt or opportunity attack. The pace sets the base (Relaxed 13 s, Normal 8 s, Brisk 5 s); this adds time on top. Hold on the banner always stops the clock.</span>
          </span>
          <select v-model.number="prefs.delveReactionExtra" class="pref-select">
            <option :value="0">Match my pace</option>
            <option :value="5">+5 seconds</option>
            <option :value="10">+10 seconds</option>
          </select>
        </div>
        <p class="pref-note">
          Source books and homebrew visibility live in the header — the
          <b>Sources</b> and <b>Homebrew</b> buttons — and the theme toggle is up there too.
        </p>
      </section>
    </div>

    <!-- My Campaigns -->
    <section class="profile-card">
      <h2 class="card-title">My Campaigns</h2>
      <div v-if="loadingCampaigns" class="section-loading"><UiLoading /></div>
      <div v-else-if="myCampaigns.length === 0" class="section-empty">
        You haven't joined or created any campaigns yet.
        <router-link to="/campaigns" class="section-link">Create or join one →</router-link>
      </div>
      <!-- 0.8.363 (Discord D-3): each campaign has its table one press away, beside the link to its page. -->
      <div v-else class="campaign-list">
        <div v-for="c in myCampaigns" :key="c.id" class="campaign-row">
          <router-link :to="`/campaign/${c.id}`" class="campaign-item">
            <span class="campaign-name">{{ c.name }}</span>
            <span class="campaign-role">{{ c.dmUid === authStore.currentUser?.uid ? 'DM' : 'Player' }}</span>
            <span class="campaign-members">{{ c.memberUids.length }} members</span>
          </router-link>
          <router-link :to="`/campaign/${c.id}/vtt`" class="campaign-table" :aria-label="`Open the table for ${c.name}`">
            <UiGlyph name="map" /> Open the table
          </router-link>
        </div>
      </div>
    </section>
  </div>

  <UsernameModal v-if="showUsernameModal" @close="showUsernameModal = false" />
</template>

<style scoped>
.profile-page {
  max-width: 920px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.username-banner {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 12px 16px;
  background: rgba(196,163,90,0.08);
  border: 1px solid rgba(196,163,90,0.3);
  border-radius: var(--border-radius-sm);
}
.username-banner-icon {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--accent-gold);
  flex-shrink: 0;
  width: 28px;
  text-align: center;
}
.username-banner-body { flex: 1; font-size: var(--text-sm); color: var(--text-secondary); }
.username-banner-body strong { color: var(--accent-gold); font-weight: 600; }
.username-banner-btn {
  padding: 5px 14px;
  background: rgba(196,163,90,0.15);
  border: 1px solid rgba(196,163,90,0.35);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.username-banner-btn:hover { background: rgba(196,163,90,0.25); }

/* Identity header */
.identity-card {
  display: flex;
  gap: var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
}
.identity-avatar {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  border: 3px solid;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--text-3xl);
  font-weight: 700;
  flex-shrink: 0;
  user-select: none;
}
.identity-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.identity-name-row { display: flex; align-items: baseline; gap: var(--space-3); flex-wrap: wrap; }
.identity-name { margin: 0; font-size: var(--text-xl); font-family: var(--font-mono); letter-spacing: 0.02em; color: var(--accent-gold); }
.identity-badges { display: flex; }
.badge-primary-picker { display: flex; align-items: center; gap: 8px; font-size: var(--text-xs); color: var(--text-secondary); }
.badge-primary-picker select {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  padding: 3px 8px; font-size: var(--text-xs);
}
.identity-bio { margin: 0; font-size: var(--text-sm); color: var(--text-secondary); }
.identity-bio--empty { color: var(--text-muted); font-style: italic; }
.identity-bio-input {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 6px 10px;
  width: 100%;
  box-sizing: border-box;
  font-family: inherit;
  resize: vertical;
}
.identity-bio-actions { display: flex; gap: 6px; }
.identity-visibility { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.identity-hint { font-size: var(--text-xs); color: var(--text-muted); }

.toggle-row { display: flex; align-items: center; gap: var(--space-2); cursor: pointer; }
.toggle-checkbox { accent-color: var(--accent-gold); width: 16px; height: 16px; cursor: pointer; flex-shrink: 0; }
.toggle-label { font-size: var(--text-sm); color: var(--text-primary); }

/* Stuff links */
.stuff-row { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.stuff-link {
  padding: 6px 14px;
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  text-decoration: none;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
}
.stuff-link:hover { background: var(--bg-hover); color: var(--text-primary); border-color: var(--accent-gold); }

/* Cards */
.profile-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-4);
  align-items: start;
}
.profile-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.card-title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}

.profile-row { display: flex; align-items: flex-start; gap: var(--space-3); }
.profile-label {
  width: 110px;
  flex-shrink: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
  padding-top: 1px;
}
.profile-value { flex: 1; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.profile-value-text { font-size: var(--text-sm); color: var(--text-primary); }
.profile-value--muted { color: var(--text-muted); }
.discord-notice { font-size: var(--text-xs); color: var(--text-secondary); }

/* Preferences */
.pref-row { display: flex; align-items: flex-start; gap: var(--space-2); cursor: pointer; }
.pref-row .toggle-checkbox { margin-top: 3px; }
.pref-text { flex: 1; display: flex; flex-direction: column; }
.pref-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.pref-desc { font-size: var(--text-xs); color: var(--text-muted); }
.pref-select {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-xs);
  padding: 4px 8px;
  align-self: center;
}
.pref-note {
  margin: 4px 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
  border-top: 1px solid var(--border-subtle);
  padding-top: 10px;
}

/* Buttons */
.link-btn {
  background: none;
  border: none;
  color: var(--accent-blue);
  font-size: var(--text-xs);
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}
.link-btn:hover { color: var(--text-primary); }
.link-btn:disabled { opacity: 0.5; cursor: default; }

.btn-primary {
  background: var(--accent-gold);
  border: 1px solid var(--accent-gold);
  color: var(--bg-primary);
  border-radius: var(--border-radius-sm);
  font-weight: 600;
  cursor: pointer;
}
.btn-ghost {
  background: none;
  border: 1px solid var(--border-primary);
  color: var(--text-primary);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
}
.btn-ghost:hover { border-color: var(--accent-gold); }
.btn-danger {
  background: rgba(200,50,50,0.1);
  border: 1px solid rgba(200,50,50,0.3);
  color: var(--accent-red);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
}
.btn-danger:hover { background: rgba(200,50,50,0.2); }
.btn-sm { padding: 5px 12px; font-size: var(--text-xs); }

/* Campaigns */
.section-loading, .section-empty { font-size: var(--text-sm); color: var(--text-muted); }
.section-link { color: var(--accent-blue); text-decoration: none; margin-left: 4px; }
.section-link:hover { text-decoration: underline; }
.campaign-list { display: flex; flex-direction: column; gap: 4px; }
.campaign-item {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; border-radius: var(--border-radius);
  text-decoration: none; color: var(--text-primary);
  transition: background 0.1s;
}
.campaign-item:hover { background: var(--bg-hover); }
.campaign-row { display: flex; align-items: center; gap: 8px; }
.campaign-row > .campaign-item { flex: 1; min-width: 0; }
.campaign-table {
  flex: none; display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px;
  border-radius: var(--border-radius); background: var(--accent-gold); color: var(--accent-ink);
  font-size: var(--text-sm); font-weight: 700; text-decoration: none; white-space: nowrap;
}
.campaign-table:hover { filter: brightness(1.08); }
.campaign-table:focus-visible, .campaign-item:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.campaign-name { font-weight: 600; font-size: var(--text-base); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.campaign-role {
  padding: 1px 8px; border-radius: 999px; font-size: var(--text-2xs); font-weight: 700;
  border: 1px solid var(--border-primary); color: var(--text-muted); text-transform: uppercase;
}
.campaign-members { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }

/* ── Mobile ── */
@media (max-width: 767px) {
  .profile-page { padding: var(--space-3) var(--space-2); }
  .profile-grid { grid-template-columns: 1fr; }
  .identity-card { flex-direction: column; align-items: center; text-align: center; }
  .identity-main { align-items: center; }
  .identity-visibility { justify-content: center; }
  .profile-row { flex-direction: column; gap: 2px; }
  .profile-label { width: auto; }
}
</style>
