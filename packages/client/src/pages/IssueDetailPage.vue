<script setup lang="ts">
/**
 * /bugs/:id — Issue detail page with comments, voting, and admin controls.
 */
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import {
  getIssue, toggleVote, updateIssueStatus, addIssueComment, listIssueComments, getDb, uploadScreenshot,
  type IssueDoc, type IssueComment, type IssueStatus,
} from '../firebase.js';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { useSiteIdentity } from '../composables/useSiteIdentity.js';
import BadgeChips from '../components/common/BadgeChips.vue';
import { safePictureLinks } from '../utils/safeUrl.js';
import { usePrimaryBadgeColor } from '../composables/useBadges.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
// 0.8.302 (mmQzT2yxFpTIJ1CZfCFU): the id was read once at setup, so following a notification from one
// issue to another reused this component with the old id — the URL changed, the page did not. Re-read per route.
let issueId = route.params.id as string;

const issue = ref<IssueDoc | null>(null);
const reporterBadgeColor = usePrimaryBadgeColor(computed(() => issue.value?.reporterUid ?? null));
const comments = ref<IssueComment[]>([]);
const loading = ref(true);
watch(() => route.params.id, (id) => {
  if (typeof id !== 'string' || !id || id === issueId) return;
  issueId = id;
  issue.value = null;
  comments.value = [];
  void load();
});
const commentText = ref('');
const commentScreenshotFiles = ref<File[]>([]);
const commentScreenshotPreviews = ref<string[]>([]);
const submittingComment = ref(false);
const votingInProgress = ref(false);

// The site owner's controls and badge: meta/site's ownerUid (useSiteIdentity). Display only — firestore.rules let
// only the site owner change an issue's status or write a comment with isAdmin: true.
const { isSiteOwner: isAdmin } = useSiteIdentity();

const hasVoted = computed(() =>
  auth.currentUser?.uid ? issue.value?.voters?.includes(auth.currentUser.uid) ?? false : false
);

// Admin status controls
const statusOptions: IssueStatus[] = ['reported', 'acknowledged', 'needs-info', 'in-progress', 'resolved', 'closed'];
const newStatus = ref<IssueStatus>('reported');
const resolutionNote = ref('');
const resolvedVersion = ref('');
const showAdminPanel = ref(false);

const STATUS_COLORS: Record<string, string> = {
  'reported': 'var(--accent-gold)',
  'acknowledged': 'var(--accent-blue)',
  'needs-info': '#e0975c',
  'in-progress': 'var(--accent-purple)',
  'resolved': 'var(--accent-green)',
  'closed': 'var(--text-muted)',
};

/** Badge text: needs-info reads as what it means. */
const statusText = (s: string) => (s === 'needs-info' ? 'waiting on reporter' : s.replace('-', ' '));
/** The reporter is who a needs-info report waits on. */
const isReporter = computed(() => !!auth.currentUser?.uid && auth.currentUser.uid === issue.value?.reporterUid);

const TYPE_LABELS: Record<string, string> = {
  bug: 'Bug',
  feature: 'Feature Request',
  layout: 'Layout / UI',
};

async function load() {
  loading.value = true;
  try {
    issue.value = await getIssue(issueId);
    if (issue.value) {
      newStatus.value = issue.value.status;
      resolutionNote.value = issue.value.resolution || '';
      resolvedVersion.value = issue.value.resolvedInVersion || '';
    }
    comments.value = await listIssueComments(issueId);
  } catch (e) {
    console.error('Failed to load issue:', e);
  } finally {
    loading.value = false;
  }
}

async function vote() {
  if (!auth.isSignedIn || !auth.currentUser || votingInProgress.value) return;
  votingInProgress.value = true;
  try {
    const voted = await toggleVote(issueId, auth.currentUser.uid);
    // Optimistic update
    if (issue.value) {
      if (voted) {
        issue.value.votes++;
        issue.value.voters.push(auth.currentUser.uid);
      } else {
        issue.value.votes = Math.max(0, issue.value.votes - 1);
        issue.value.voters = issue.value.voters.filter(v => v !== auth.currentUser!.uid);
      }
    }
  } catch (e) {
    console.error('Vote failed:', e);
  } finally {
    votingInProgress.value = false;
  }
}

function addCommentScreenshots(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  const newFiles = Array.from(input.files).slice(0, 5 - commentScreenshotFiles.value.length);
  for (const file of newFiles) {
    commentScreenshotFiles.value.push(file);
    const reader = new FileReader();
    reader.onload = () => commentScreenshotPreviews.value.push(reader.result as string);
    reader.readAsDataURL(file);
  }
  input.value = '';
}

function removeCommentScreenshot(index: number) {
  commentScreenshotFiles.value.splice(index, 1);
  commentScreenshotPreviews.value.splice(index, 1);
}

// "Reopen with this comment" — offered when the report is resolved/closed so
// the status flip and the commenter's explanation travel together (one
// Discord notice, no detached comment message).
const reopenWithComment = ref(false);

async function submitComment() {
  if (!commentText.value.trim() || !auth.isSignedIn || !auth.currentUser) return;
  submittingComment.value = true;
  const reopening = reopenWithComment.value && !!issue.value && ['resolved', 'closed'].includes(issue.value.status);
  try {
    // Upload screenshots if any
    let screenshotUrls: string[] = [];
    if (commentScreenshotFiles.value.length > 0) {
      const commentId = `comment_${Date.now()}`;
      for (let i = 0; i < commentScreenshotFiles.value.length; i++) {
        const url = await uploadScreenshot(commentScreenshotFiles.value[i], `${issueId}/${commentId}`, i);
        screenshotUrls.push(url);
      }
    }

    const id = await addIssueComment(issueId, {
      authorUid: auth.currentUser.uid,
      authorName: auth.userProfile?.displayName || auth.userProfile?.username || 'Anonymous',
      isAdmin: isAdmin.value,
      text: commentText.value.trim(),
      screenshots: screenshotUrls,
      ...(reopening ? { action: 'reopen' as const } : {}),
    });
    // Flip the status AFTER the comment so the Discord mirror sees the
    // reopen action on the comment and posts one combined notice.
    if (reopening && issue.value) {
      const { doc, updateDoc, serverTimestamp } = await import('firebase/firestore');
      await updateDoc(doc(getDb(), 'issues', issueId), {
        status: 'reported',
        updatedAt: serverTimestamp(),
      });
      issue.value.status = 'reported';
      reopenWithComment.value = false;
    }
    // The reporter's answer on a needs-info report puts it back on the board
    // (the comment trigger writes the status; mirror it here so the badge
    // and the note update without a reload).
    if (issue.value?.status === 'needs-info' && isReporter.value && !isAdmin.value) {
      issue.value.status = 'reported';
    }
    comments.value.push({
      id,
      authorUid: auth.currentUser.uid,
      authorName: auth.userProfile?.displayName || auth.userProfile?.username || 'Anonymous',
      isAdmin: isAdmin.value,
      text: commentText.value.trim(),
      screenshots: screenshotUrls,
      createdAt: { toDate: () => new Date() },
    });
    commentText.value = '';
    commentScreenshotFiles.value = [];
    commentScreenshotPreviews.value = [];
  } catch (e) {
    console.error('Comment failed:', e);
  } finally {
    submittingComment.value = false;
  }
}

async function changeStatus() {
  try {
    await updateIssueStatus(issueId, newStatus.value, resolutionNote.value, resolvedVersion.value);
    if (issue.value) {
      issue.value.status = newStatus.value;
      issue.value.resolution = resolutionNote.value || null;
      issue.value.resolvedInVersion = resolvedVersion.value || null;
    }
    showAdminPanel.value = false;
  } catch (e) {
    console.error('Status update failed:', e);
  }
}

/** Any signed-in user can reopen a resolved/closed issue that is not
 *  actually fixed — status flips back to reported and a comment records it. */
const reopening = ref(false);

async function reopenIssue() {
  if (!auth.currentUser || !issue.value) return;
  reopening.value = true;
  try {
    // Comment FIRST (with the reopen action) so the Discord mirror posts one
    // combined "reopened" notice, then flip the status.
    await addIssueComment(issueId, {
      authorUid: auth.currentUser.uid,
      authorName: auth.userProfile?.displayName || auth.userProfile?.username || 'A user',
      isAdmin: false,
      text: '[Reopened] This is still happening after the fix.',
      action: 'reopen',
    });
    const { doc, updateDoc, serverTimestamp } = await import('firebase/firestore');
    await updateDoc(doc(getDb(), 'issues', issueId), {
      status: 'reported',
      updatedAt: serverTimestamp(),
    });
    issue.value.status = 'reported';
    comments.value.push({
      id: 'local-' + Date.now(),
      authorUid: auth.currentUser.uid,
      authorName: auth.userProfile?.displayName || auth.userProfile?.username || 'A user',
      isAdmin: false,
      text: '[Reopened] This is still happening after the fix.',
      screenshots: [],
      createdAt: { toDate: () => new Date() },
    });
  } catch (e) {
    console.error('Reopen failed:', e);
  } finally {
    reopening.value = false;
  }
}

async function deleteIssue() {
  if (!(await confirmDialog({ title: 'Delete issue?', message: 'This cannot be undone.', confirmLabel: 'Delete' }))) return;
  try {
    const { deleteDoc, doc } = await import('firebase/firestore');
    await deleteDoc(doc(getDb(), 'issues', issueId));
    router.push({ name: 'issues' });
  } catch (e) {
    console.error('Delete failed:', e);
  }
}

function formatDate(ts: any): string {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts.seconds * 1000);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatDiagValue(val: unknown): string {
  if (val == null) return 'n/a';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

onMounted(load);
</script>

<template>
  <div class="detail-page">
    <button class="back-btn" @click="router.push({ name: 'issues' })">
      &larr; All Issues
    </button>

    <div v-if="loading" class="loading-state">
      <div class="loading-spinner"></div>
    </div>

    <div v-else-if="!issue" class="empty-state">Issue not found.</div>

    <template v-else>
      <!-- Issue header -->
      <div class="issue-header">
        <div class="issue-title-row">
          <span class="type-badge" :class="'type-' + issue.type">{{ TYPE_LABELS[issue.type] || issue.type }}</span>
          <h1>{{ issue.title }}</h1>
        </div>
        <div class="issue-meta">
          <span class="status-badge" :style="{ color: STATUS_COLORS[issue.status], borderColor: STATUS_COLORS[issue.status] }">
            {{ statusText(issue.status) }}
          </span>
          <span class="meta-sep">&middot;</span>
          <span>{{ issue.category }}</span>
          <span class="meta-sep">&middot;</span>
          <span :style="reporterBadgeColor ? { color: reporterBadgeColor } : undefined">{{ issue.reporterName }}</span>
          <BadgeChips :uid="issue.reporterUid" compact />
          <span class="meta-sep">&middot;</span>
          <span>{{ formatDate(issue.createdAt) }}</span>
        </div>
        <div v-if="issue.resolution" class="resolution-note">
          <strong>Resolution:</strong> {{ issue.resolution }}
          <span v-if="issue.resolvedInVersion"> ({{ issue.resolvedInVersion }})</span>
        </div>
        <div v-if="issue.status === 'needs-info'" class="waiting-note">
          <template v-if="isReporter">We asked you a question in the comments below. Your reply puts this report back on the board.</template>
          <template v-else>Waiting on an answer from the reporter.</template>
        </div>
        <div v-if="['resolved', 'closed'].includes(issue.status) && auth.isSignedIn" class="reopen-row">
          <button class="reopen-btn" :disabled="reopening" @click="reopenIssue"
            title="Flips the status back to reported and adds a comment so we take another look">
            {{ reopening ? 'Reopening…' : 'Still broken? Reopen this report' }}
          </button>
        </div>
      </div>

      <!-- Vote + body row -->
      <div class="issue-body-row">
        <div class="vote-col">
          <button
            class="vote-btn"
            :class="{ voted: hasVoted, disabled: !auth.isSignedIn }"
            :disabled="!auth.isSignedIn || votingInProgress"
            @click="vote"
            :title="auth.isSignedIn ? (hasVoted ? 'Remove vote' : 'Upvote') : 'Sign in to vote'"
          >
            <span class="vote-arrow">&#9650;</span>
            <span class="vote-count">{{ issue.votes }}</span>
          </button>
        </div>

        <div class="issue-body">
          <div class="description">{{ issue.description }}</div>

          <!-- Screenshots -->
          <div v-if="issue.screenshots?.length > 0" class="screenshots">
            <template v-for="(shot, i) in safePictureLinks(issue.screenshots)" :key="i">
              <a v-if="shot.href" :href="shot.href" target="_blank" rel="noopener noreferrer" class="screenshot-link">
                <img :src="shot.src" :alt="'Screenshot ' + (i + 1)" loading="lazy" />
              </a>
              <img v-else :src="shot.src" :alt="'Screenshot ' + (i + 1)" loading="lazy" class="screenshot-link" />
            </template>
          </div>

          <!-- Location -->
          <div v-if="issue.location && issue.location !== 'Not specified'" class="issue-location">
            Location: {{ issue.location }}
          </div>
        </div>
      </div>

      <!-- Admin panel -->
      <div v-if="isAdmin" class="admin-panel">
        <button class="admin-toggle" @click="showAdminPanel = !showAdminPanel">
          {{ showAdminPanel ? 'Hide Admin' : 'Admin Controls' }}
        </button>
        <div v-if="showAdminPanel" class="admin-controls">
          <select v-model="newStatus" class="form-select">
            <option v-for="s in statusOptions" :key="s" :value="s">{{ s }}</option>
          </select>
          <input v-model="resolutionNote" type="text" class="form-input" placeholder="Resolution note..." />
          <input v-model="resolvedVersion" type="text" class="form-input" placeholder="Version (e.g., 0.3.009)" />
          <button class="submit-btn" @click="changeStatus">Update Status</button>
          <button class="delete-btn" @click="deleteIssue">Delete Issue</button>
        </div>
      </div>

      <!-- Diagnostics (collapsed, admin-viewable by anyone for transparency) -->
      <details v-if="issue.diagnostics" class="diagnostics-section">
        <summary>Diagnostic Data</summary>
        <div class="diag-grid">
          <div class="diag-item"><span class="diag-label">App Version</span><span class="diag-value">{{ issue.diagnostics.appVersion }}</span></div>
          <div class="diag-item"><span class="diag-label">Build</span><span class="diag-value">{{ issue.diagnostics.buildTimestamp }}</span></div>
          <div class="diag-item"><span class="diag-label">Viewport</span><span class="diag-value">{{ issue.diagnostics.viewport }}</span></div>
          <div class="diag-item"><span class="diag-label">Route</span><span class="diag-value">{{ issue.diagnostics.currentRoute }}</span></div>
          <div class="diag-item"><span class="diag-label">Browser</span><span class="diag-value">{{ issue.diagnostics.userAgent?.slice(0, 80) }}</span></div>
          <div v-if="issue.diagnostics.appliedEntriesCount" class="diag-item"><span class="diag-label">Entries Evaluated</span><span class="diag-value">{{ issue.diagnostics.appliedEntriesCount }}</span></div>
          <div v-if="issue.diagnostics.recentErrors?.length" class="diag-item diag-full"><span class="diag-label">Recent Errors</span><pre class="diag-pre">{{ issue.diagnostics.recentErrors.join('\n') }}</pre></div>
          <div v-if="issue.diagnostics.failedRequests?.length" class="diag-item diag-full"><span class="diag-label">Failed Requests</span><pre class="diag-pre">{{ issue.diagnostics.failedRequests.join('\n') }}</pre></div>
          <div v-if="issue.diagnostics.computedDefenses" class="diag-item diag-full"><span class="diag-label">Defenses</span><span class="diag-value">{{ formatDiagValue(issue.diagnostics.computedDefenses) }}</span></div>
          <div v-if="issue.diagnostics.characterPayload" class="diag-item diag-full">
            <span class="diag-label">Character Payload</span>
            <pre class="diag-pre">{{ JSON.stringify(issue.diagnostics.characterPayload, null, 2).slice(0, 2000) }}</pre>
          </div>
        </div>
      </details>

      <!-- Comments -->
      <div class="comments-section">
        <h3>Comments ({{ comments.length }})</h3>

        <div v-if="comments.length === 0" class="no-comments">No comments yet.</div>

        <div v-for="comment in comments" :key="comment.id" class="comment" :class="{ 'admin-comment': comment.isAdmin }">
          <div class="comment-header">
            <span class="comment-author">{{ comment.authorName }}</span>
            <BadgeChips :uid="comment.authorUid" compact />
            <span v-if="comment.isAdmin" class="admin-badge">DEV</span>
            <span class="comment-date">{{ formatDate(comment.createdAt) }}</span>
          </div>
          <div class="comment-body">{{ comment.text }}</div>
          <div v-if="comment.screenshots?.length" class="comment-screenshots">
            <template v-for="(shot, i) in safePictureLinks(comment.screenshots)" :key="i">
              <a v-if="shot.href" :href="shot.href" target="_blank" rel="noopener noreferrer" class="comment-screenshot-link">
                <img :src="shot.src" :alt="'Screenshot ' + (i + 1)" loading="lazy" />
              </a>
              <img v-else :src="shot.src" :alt="'Screenshot ' + (i + 1)" loading="lazy" class="comment-screenshot-link" />
            </template>
          </div>
        </div>

        <!-- Add comment -->
        <div v-if="auth.isSignedIn" class="comment-form">
          <textarea
            v-model="commentText"
            class="form-textarea"
            placeholder="Add a comment..."
            rows="3"
            maxlength="10000"
          ></textarea>
          <label
            v-if="issue && ['resolved', 'closed'].includes(issue.status)"
            class="reopen-toggle"
            title="Posts your comment and flips the report back to Reported in one step"
          >
            <input type="checkbox" v-model="reopenWithComment" />
            Still broken — reopen this report with my comment
          </label>
          <div class="comment-form-actions">
            <div class="comment-screenshots-area">
              <div v-for="(preview, i) in commentScreenshotPreviews" :key="i" class="comment-thumb">
                <img :src="preview" alt="Screenshot" />
                <button type="button" class="comment-thumb-remove" aria-label="Remove screenshot" @click="removeCommentScreenshot(i)">&times;</button>
              </div>
              <label v-if="commentScreenshotFiles.length < 5" class="comment-add-screenshot">
                <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple @change="addCommentScreenshots" />
                <span>+ Image</span>
              </label>
            </div>
            <button
              class="submit-btn"
              :disabled="!commentText.trim() || submittingComment"
              @click="submitComment"
            >{{ submittingComment ? 'Posting...' : 'Post Comment' }}</button>
          </div>
        </div>
        <p v-else class="sign-in-prompt">Sign in to comment.</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.detail-page {
  max-width: 800px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}

.back-btn {
  background: none;
  border: none;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  cursor: pointer;
  padding: 0;
  margin-bottom: var(--space-3);
}
.back-btn:hover { color: var(--accent-gold); }

/* Header */
.issue-header { margin-bottom: var(--space-4); }
.issue-title-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.issue-title-row h1 {
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
  line-height: 1.3;
}

.type-badge {
  font-size: var(--text-3xs);
  padding: 2px 8px;
  border-radius: var(--border-radius-md);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  flex-shrink: 0;
  margin-top: 4px;
}
.type-bug { background: rgba(217, 91, 91, 0.15); color: var(--accent-red); }
.type-feature { background: rgba(91, 141, 217, 0.15); color: var(--accent-blue); }
.type-layout { background: rgba(155, 109, 217, 0.15); color: var(--accent-purple); }

.issue-meta {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  flex-wrap: wrap;
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-top: var(--space-2);
}
.meta-sep { color: var(--border-primary); }

.status-badge {
  font-size: var(--text-3xs);
  padding: 2px 8px;
  border-radius: var(--border-radius-md);
  border: 1px solid;
  font-weight: 600;
  text-transform: capitalize;
}

.reopen-row { margin-top: 8px; }
.waiting-note {
  margin-top: 8px;
  padding: 6px 10px;
  border-left: 3px solid #e0975c;
  color: var(--text-secondary);
  font-size: var(--text-base);
}
.reopen-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 4px 0 6px;
  font-size: var(--text-sm);
  color: var(--accent-gold, #c9a227);
  cursor: pointer;
}
.reopen-toggle input { cursor: pointer; accent-color: var(--accent-gold, #c9a227); }
.reopen-btn {
  padding: 5px 14px;
  background: none;
  border: 1px solid var(--accent-gold, #c9a227);
  border-radius: var(--border-radius);
  color: var(--accent-gold, #c9a227);
  font-size: var(--text-sm);
  cursor: pointer;
}
.reopen-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--accent-gold, #c9a227) 12%, transparent); }
.reopen-btn:disabled { opacity: 0.6; cursor: default; }

.resolution-note {
  margin-top: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: rgba(91, 189, 114, 0.1);
  border-radius: var(--border-radius);
  font-size: var(--text-sm);
  color: var(--accent-green);
}

/* Body + vote */
.issue-body-row {
  display: flex;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}

.vote-col { flex-shrink: 0; }
.vote-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  cursor: pointer;
  min-width: 48px;
  transition: all 0.12s;
}
.vote-btn:hover:not(.disabled) { border-color: var(--accent-gold); }
.vote-btn.voted { border-color: var(--accent-gold); background: rgba(196, 163, 90, 0.1); }
.vote-btn.disabled { cursor: default; opacity: 0.5; }
.vote-arrow { font-size: var(--text-base); color: var(--text-muted); line-height: 1; }
.vote-btn.voted .vote-arrow { color: var(--accent-gold); }
.vote-count { font-size: var(--text-lg); font-weight: 700; color: var(--text-primary); }
.vote-btn.voted .vote-count { color: var(--accent-gold); }

.issue-body { flex: 1; min-width: 0; }

.description {
  font-size: var(--text-sm);
  color: var(--text-primary);
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.screenshots {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin-top: var(--space-3);
}
.screenshot-link {
  display: block;
  max-width: 300px;
  border-radius: var(--border-radius);
  overflow: hidden;
  border: 1px solid var(--border-primary);
}
.screenshot-link img {
  width: 100%;
  height: auto;
  display: block;
}

.issue-location {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-top: var(--space-2);
}

/* Admin */
.admin-panel {
  margin-bottom: var(--space-4);
  padding: var(--space-3);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}
.admin-toggle {
  background: none;
  border: 1px solid var(--accent-purple);
  color: var(--accent-purple);
  padding: var(--space-1) var(--space-3);
  border-radius: var(--border-radius);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
}
.admin-controls {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-2);
  flex-wrap: wrap;
  align-items: center;
}
.form-select, .form-input {
  padding: var(--space-1) var(--space-2);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-xs);
}

/* Diagnostics */
.diagnostics-section {
  margin-bottom: var(--space-4);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius);
  overflow: hidden;
}
.diagnostics-section summary {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-secondary);
  cursor: pointer;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.diag-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  background: var(--border-subtle);
}
.diag-item {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.diag-item.diag-full { grid-column: 1 / -1; }
.diag-label { font-size: var(--text-3xs); color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
.diag-value { font-size: var(--text-xs); color: var(--text-primary); word-break: break-all; }
.diag-pre {
  font-size: var(--text-3xs);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 200px;
  overflow-y: auto;
  margin: 0;
}

/* Comments */
.comments-section { margin-top: var(--space-4); }
.comments-section h3 {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
  margin: 0 0 var(--space-3);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.no-comments {
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-style: italic;
  margin-bottom: var(--space-3);
}

.comment {
  padding: var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius);
  margin-bottom: var(--space-2);
}
.comment.admin-comment { border-left: 3px solid var(--accent-purple); }

.comment-header {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  margin-bottom: var(--space-1);
}
.comment-author {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-primary);
}
.admin-badge {
  font-size: var(--text-3xs);
  padding: 1px 5px;
  border-radius: var(--border-radius);
  background: var(--accent-purple);
  color: white;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.comment-date {
  font-size: var(--text-xs);
  color: var(--text-muted);
}
.comment-body {
  font-size: var(--text-sm);
  color: var(--text-primary);
  line-height: 1.6;
  white-space: pre-wrap;
}

.comment-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-top: var(--space-3);
}
.form-textarea {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  resize: vertical;
}
.form-textarea:focus { border-color: var(--accent-gold); }

.submit-btn {
  align-self: flex-end;
  padding: var(--space-2) var(--space-4);
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius);
  font-weight: 600;
  font-size: var(--text-sm);
  cursor: pointer;
}
.submit-btn:disabled { opacity: 0.5; cursor: default; }
.submit-btn:hover:not(:disabled) { filter: brightness(1.1); }

.delete-btn {
  padding: var(--space-1) var(--space-3);
  background: rgba(217, 91, 91, 0.15);
  border: 1px solid var(--accent-red);
  color: var(--accent-red);
  border-radius: var(--border-radius);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  margin-left: auto;
}
.delete-btn:hover { background: rgba(217, 91, 91, 0.3); }

/* Comment screenshots */
.comment-screenshots {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
  margin-top: var(--space-2);
}
.comment-screenshot-link {
  display: block;
  max-width: 200px;
  border-radius: var(--border-radius-sm);
  overflow: hidden;
  border: 1px solid var(--border-subtle);
}
.comment-screenshot-link img {
  width: 100%;
  height: auto;
  display: block;
}

.comment-form-actions {
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
  justify-content: space-between;
}

.comment-screenshots-area {
  display: flex;
  gap: var(--space-1);
  flex-wrap: wrap;
  align-items: center;
}

.comment-thumb {
  position: relative;
  width: 60px;
  height: 45px;
  border-radius: var(--border-radius-sm);
  overflow: hidden;
  border: 1px solid var(--border-subtle);
}
.comment-thumb img { width: 100%; height: 100%; object-fit: cover; }
.comment-thumb-remove {
  position: absolute;
  top: 1px; right: 1px;
  width: 16px; height: 16px;
  background: rgba(0,0,0,0.7);
  color: white;
  border: none;
  border-radius: 50%;
  font-size: var(--text-2xs);
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.comment-add-screenshot {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 60px;
  height: 45px;
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  color: var(--text-muted);
  font-size: var(--text-xs);
  transition: all 0.12s;
}
.comment-add-screenshot:hover { border-color: var(--accent-gold); color: var(--accent-gold); }
.comment-add-screenshot input { display: none; }

.sign-in-prompt {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-style: italic;
}

/* States */
.loading-state { display: flex; justify-content: center; padding: var(--space-8); }
.loading-spinner {
  width: 28px; height: 28px;
  border: 3px solid var(--border-primary);
  border-top-color: var(--accent-gold);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.empty-state { text-align: center; padding: var(--space-8); color: var(--text-muted); }

@media (max-width: 767px) {
  .detail-page { padding: var(--space-4) var(--space-2); }
  .diag-grid { grid-template-columns: 1fr; }
  .issue-body-row { flex-direction: column; }
  .vote-col { order: -1; }
  .vote-btn { flex-direction: row; gap: var(--space-2); }
  .admin-controls { flex-direction: column; }
  .admin-controls .form-select,
  .admin-controls .form-input { width: 100%; }
  .delete-btn { margin-left: 0; }
  .comment-form-actions { flex-direction: column; align-items: stretch; }
  .comment-form-actions .submit-btn { align-self: stretch; min-height: 44px; }
  .screenshot-link { max-width: 100%; }
}
</style>
