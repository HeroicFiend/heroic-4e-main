<script setup lang="ts">
/**
 * LfgBoard — players looking for a group (roadmap C1).
 * The other half of the Find a Game tab: DMs browse here, players post.
 * One post per user (doc id = uid); posts idle 45+ days drop out of the
 * list and renewing is just re-saving. Contact is whatever the poster
 * chooses to share (usually a Discord handle) — no in-app messaging.
 */
import { ref, computed, onMounted } from 'vue';
import type { LfgPost, LfgFormat, LfgExperience } from '@heroic4e/shared';
import { saveLfgPost, getMyLfgPost, deleteLfgPost, listLfgPosts } from '../../firebaseCampaigns.js';
import { useFirebaseAuth } from '../../firebase.js';
import { useAuthStore } from '../../stores/auth.js';
import { useToast } from '../../composables/useToast.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import ReportModal from './ReportModal.vue';

const auth = useAuthStore();
const toast = useToast();
const me = useFirebaseAuth().currentUser;

const posts = ref<LfgPost[]>([]);
const myPost = ref<LfgPost | null>(null);
const loading = ref(true);
const editing = ref(false);
const saving = ref(false);
const reportTarget = ref<LfgPost | null>(null);

const formatFilter = ref<LfgFormat | 'all'>('all');

const note = ref('');
const contact = ref('');
const timezone = ref('');
const format = ref<LfgFormat>('any');
const experience = ref<LfgExperience>('returning');

const FORMAT_LABELS: Record<LfgFormat, string> = {
  'vtt': 'VTT (here)', 'in-person': 'In person', 'play-by-post': 'Play by post', 'any': 'Any format',
};
const EXPERIENCE_LABELS: Record<LfgExperience, string> = {
  'new': 'New to 4e', 'returning': 'Returning player', 'veteran': '4e veteran',
};

const visiblePosts = computed(() =>
  formatFilter.value === 'all'
    ? posts.value
    : posts.value.filter(p => p.format === formatFilter.value || p.format === 'any'));

onMounted(refresh);
async function refresh(): Promise<void> {
  loading.value = true;
  try {
    posts.value = await listLfgPosts(60);
    if (me.value) {
      myPost.value = await getMyLfgPost(me.value.uid);
      if (myPost.value) {
        note.value = myPost.value.note;
        contact.value = myPost.value.contact;
        timezone.value = myPost.value.timezone;
        format.value = myPost.value.format;
        experience.value = myPost.value.experience;
      }
    }
  } catch { /* renders empty state */ }
  loading.value = false;
}

async function save(): Promise<void> {
  if (saving.value) return;
  const uid = me.value?.uid;
  if (!uid) { auth.openAuthModal(); return; }
  if (!note.value.trim()) { toast.warn('Say a little about yourself as a player — that IS the post.'); return; }
  saving.value = true;
  try {
    await saveLfgPost(uid, {
      username: auth.userProfile?.username ?? auth.currentUser?.displayName ?? 'A player',
      note: note.value.trim(),
      contact: contact.value.trim(),
      timezone: timezone.value.trim(),
      format: format.value,
      experience: experience.value,
    });
    editing.value = false;
    await refresh();
    toast.success(myPost.value ? 'Post updated.' : 'You are on the board.');
  } catch (err) {
    toast.error(`Save failed: ${(err as Error).message}`);
  } finally {
    saving.value = false;
  }
}

async function remove(): Promise<void> {
  const uid = me.value?.uid;
  if (!uid) return;
  if (!(await confirmDialog({ title: 'Take your post down?', message: 'You can post again anytime.', confirmLabel: 'Remove post' }))) return;
  await deleteLfgPost(uid);
  myPost.value = null;
  editing.value = false;
  await refresh();
}

function isStale(p: LfgPost): boolean {
  const t = p.updatedAt as { toMillis?: () => number } | null;
  return !!t?.toMillis && Date.now() - t.toMillis() > 30 * 24 * 60 * 60 * 1000;
}
</script>

<template>
  <div class="lfg-board">
    <div class="lfg-head">
      <h3 class="lfg-title">Players looking for a group</h3>
      <div class="lfg-head-actions">
        <select v-model="formatFilter" class="lfg-select" aria-label="Filter by format">
          <option value="all">All formats</option>
          <option value="vtt">VTT (here)</option>
          <option value="in-person">In person</option>
          <option value="play-by-post">Play by post</option>
        </select>
        <button class="lfg-btn lfg-btn--primary" @click="editing = !editing">
          {{ editing ? 'Cancel' : (myPost ? 'Edit my post' : 'Post yourself') }}
        </button>
      </div>
    </div>

    <div v-if="editing" class="lfg-editor">
      <textarea v-model="note" rows="3" maxlength="500" class="lfg-input"
        placeholder="About you as a player — what you like to play, what kind of table you're after, availability details…"></textarea>
      <div class="lfg-editor-row">
        <input v-model="timezone" maxlength="60" class="lfg-input" placeholder="Timezone / availability — e.g. US East, weekday evenings" />
        <input v-model="contact" maxlength="60" class="lfg-input" placeholder="Contact — e.g. Discord handle (optional)" />
      </div>
      <div class="lfg-editor-row">
        <label class="lfg-label">Format
          <select v-model="format" class="lfg-select">
            <option v-for="(label, val) in FORMAT_LABELS" :key="val" :value="val">{{ label }}</option>
          </select>
        </label>
        <label class="lfg-label">Experience
          <select v-model="experience" class="lfg-select">
            <option v-for="(label, val) in EXPERIENCE_LABELS" :key="val" :value="val">{{ label }}</option>
          </select>
        </label>
        <span class="lfg-spacer"></span>
        <button v-if="myPost" class="lfg-btn lfg-btn--danger" @click="remove">Remove post</button>
        <button class="lfg-btn lfg-btn--primary" :disabled="saving" @click="save">
          {{ saving ? 'Saving…' : (myPost ? 'Save changes' : 'Post to the board') }}
        </button>
      </div>
      <p class="lfg-note">Public post under your username. Posts quietly drop off after 45 days of no edits — saving again renews. One post per person.</p>
    </div>

    <p v-if="myPost && !editing && isStale(myPost)" class="lfg-renew">
      Your post is getting old — <button class="lfg-linkbtn" @click="save">renew it</button> to bump it back up before it drops off.
    </p>

    <p v-if="loading" class="lfg-state"><UiLoading :rows="3" /></p>
    <p v-else-if="visiblePosts.length === 0" class="lfg-state">
      Nobody on the board right now{{ formatFilter !== 'all' ? ' for that format' : '' }} —
      this feature is young and the first posts set the tone. Be the first.
    </p>

    <div v-else class="lfg-grid">
      <div v-for="p in visiblePosts" :key="p.uid" class="lfg-card" :class="{ 'lfg-card--mine': p.uid === me?.uid }">
        <div class="lfg-card-head">
          <router-link :to="`/user/${p.username}`" class="lfg-user">@{{ p.username }}</router-link>
          <span class="lfg-chip">{{ FORMAT_LABELS[p.format] }}</span>
          <span class="lfg-chip lfg-chip--exp">{{ EXPERIENCE_LABELS[p.experience] }}</span>
        </div>
        <p class="lfg-text">{{ p.note }}</p>
        <div class="lfg-meta">
          <span v-if="p.timezone">{{ p.timezone }}</span>
          <span v-if="p.contact" class="lfg-contact">{{ p.contact }}</span>
          <button v-if="p.uid !== me?.uid" class="lfg-report" title="Report this post" @click="reportTarget = p">⚑</button>
        </div>
      </div>
    </div>

    <ReportModal
      v-if="reportTarget"
      target-type="lfg"
      :target-id="reportTarget.uid"
      :target-name="`LFG post by @${reportTarget.username}`"
      @close="reportTarget = null"
    />
  </div>
</template>

<style scoped>
.lfg-board { margin-top: var(--space-5); }

.lfg-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
.lfg-title { margin: 0; font-size: var(--text-lg); }
.lfg-head-actions { display: flex; gap: var(--space-2); align-items: center; }

.lfg-btn {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); padding: 4px 12px;
  font-size: var(--text-sm); cursor: pointer;
}
/* 0.8.365: the theme's primary (the kit's .btn--primary). --accent-primary is not a theme token, so this drew its
   #3d6df2 fallback, a blue nothing else on the site uses. */
.lfg-btn--primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.lfg-btn--danger { color: var(--accent-red); }
.lfg-btn:disabled { opacity: 0.6; }

.lfg-select {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); padding: 4px 8px; font-size: var(--text-sm);
}

.lfg-editor {
  display: flex; flex-direction: column; gap: var(--space-2);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
  padding: var(--space-3); margin-top: var(--space-2);
  background: var(--bg-secondary);
}
.lfg-editor-row { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
.lfg-editor-row .lfg-input { flex: 1; min-width: 200px; }
.lfg-input {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); padding: var(--space-2); font-size: var(--text-base); width: 100%;
}
.lfg-label { display: flex; align-items: center; gap: 6px; font-size: var(--text-xs); color: var(--text-secondary); }
.lfg-spacer { flex: 1; }
.lfg-note { margin: 0; font-size: var(--text-2xs); color: var(--text-muted, #888); }

.lfg-renew { font-size: var(--text-sm); color: var(--accent-gold, #c9a227); margin: var(--space-2) 0 0; }
.lfg-linkbtn { background: none; border: none; color: inherit; text-decoration: underline; cursor: pointer; padding: 0; font-size: inherit; }

.lfg-state { color: var(--text-muted, #888); padding: var(--space-3) 0; }

.lfg-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: var(--space-3); margin-top: var(--space-3);
}

.lfg-card {
  display: flex; flex-direction: column; gap: var(--space-1);
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md); padding: var(--space-3);
}
.lfg-card--mine { border-color: var(--accent); }

.lfg-card-head { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.lfg-user { font-weight: 700; color: var(--text-primary); text-decoration: none; }
.lfg-user:hover { text-decoration: underline; }
.lfg-chip {
  font-size: var(--text-2xs); padding: 1px 8px; border-radius: 999px;
  border: 1px solid var(--border-primary); color: var(--text-secondary);
}
.lfg-chip--exp { color: var(--accent-gold, #c9a227); border-color: var(--accent-gold, #c9a227); }

.lfg-text { margin: 0; font-size: var(--text-base); color: var(--text-secondary); line-height: 1.45; white-space: pre-wrap; }

.lfg-meta {
  display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap;
  font-size: var(--text-xs); color: var(--text-muted, #888); margin-top: auto; padding-top: var(--space-1);
}
.lfg-contact { color: var(--accent); }
.lfg-report {
  margin-left: auto; background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-sm); padding: 0 2px;
}
.lfg-report:hover { color: var(--accent-red, #d95b5b); }
</style>
