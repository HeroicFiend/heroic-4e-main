<script setup lang="ts">
/**
 * /bugs — Public issue tracker.
 * Anyone can browse and search issues. Logged-in users can submit and vote.
 */
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import {
  listIssues,
  type IssueDoc,
  type IssueStatus,
  type IssueCategory,
} from '../firebase.js';

const router = useRouter();
const auth = useAuthStore();

const issues = ref<IssueDoc[]>([]);
const loading = ref(true);
const statusFilter = ref<IssueStatus | '' | 'open'>('open');
const categoryFilter = ref<IssueCategory | ''>('');
const sortBy = ref<'votes' | 'newest' | 'updated'>('newest');
const searchQuery = ref('');

const STATUSES: { value: IssueStatus | '' | 'open'; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: '', label: 'All' },
  { value: 'reported', label: 'Reported' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'needs-info', label: 'Waiting on reporter' },
  { value: 'in-progress', label: 'In Progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];

const CATEGORIES: { value: IssueCategory | ''; label: string }[] = [
  { value: '', label: 'All Categories' },
  { value: 'class', label: 'Class' },
  { value: 'race', label: 'Race' },
  { value: 'powers', label: 'Powers' },
  { value: 'feats', label: 'Feats' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'skills', label: 'Skills' },
  { value: 'abilities', label: 'Abilities' },
  { value: 'defenses', label: 'Defenses' },
  { value: 'layout', label: 'Layout / UI' },
  { value: 'sheet', label: 'Character Sheet' },
  { value: 'compendium', label: 'Compendium' },
  { value: 'homebrew', label: 'Homebrew' },
  { value: 'monsters', label: 'Monster Builder' },
  { value: 'maps', label: 'Maps & VTT' },
  { value: 'account', label: 'Account' },
  { value: 'other', label: 'Other' },
];

const STATUS_COLORS: Record<string, string> = {
  'reported': 'var(--accent-gold)',
  'acknowledged': 'var(--accent-blue)',
  // Waiting on the reporter — we tried, couldn't reproduce, asked for
  // details in the comments. Listed under Open but kept out of the open
  // count (and the Discord bot's) until the reporter replies, which moves
  // it back to reported.
  'needs-info': '#e0975c',
  'in-progress': 'var(--accent-purple)',
  'resolved': 'var(--accent-green)',
  'closed': 'var(--text-muted)',
};

const TYPE_LABELS: Record<string, string> = {
  bug: 'Bug',
  feature: 'Feature',
  layout: 'Layout',
};

// Stats — resolved work shouldn't blur what's actually open, and "open"
// means different things for bugs vs feature requests.
const isOpen = (i: IssueDoc) => !['resolved', 'closed'].includes(i.status);
const isWaiting = (i: IssueDoc) => i.status === 'needs-info';
const openBugCount = computed(() => issues.value.filter(i => isOpen(i) && !isWaiting(i) && i.type !== 'feature').length);
const waitingCount = computed(() => issues.value.filter(isWaiting).length);
/** Badge text: needs-info reads as what it means. */
const statusText = (s: string) => (s === 'needs-info' ? 'waiting on reporter' : s.replace('-', ' '));
const openFeatureCount = computed(() => issues.value.filter(i => isOpen(i) && i.type === 'feature').length);
const resolvedCount = computed(() => issues.value.filter(i => ['resolved', 'closed'].includes(i.status)).length);

// Filtered — status filtering is client-side so the stat counts above the
// list always reflect the whole tracker. 'open' (the default) archives
// resolved/closed tickets out of view.
const filteredIssues = computed(() => {
  let list = issues.value;
  if (statusFilter.value === 'open') list = list.filter(isOpen);
  else if (statusFilter.value) list = list.filter(i => i.status === statusFilter.value);
  if (searchQuery.value.trim()) {
    const q = searchQuery.value.toLowerCase();
    list = list.filter(i =>
      i.title.toLowerCase().includes(q) || i.description.toLowerCase().includes(q)
    );
  }
  return list;
});

async function loadIssues() {
  loading.value = true;
  try {
    issues.value = await listIssues({
      category: categoryFilter.value || undefined,
      sortBy: sortBy.value,
      limitCount: 200,
    });
  } catch (e) {
    console.error('Failed to load issues:', e);
  } finally {
    loading.value = false;
  }
}

function goToIssue(id: string) {
  router.push({ name: 'issue-detail', params: { id } });
}

function goToNew() {
  if (!auth.isSignedIn) {
    auth.openAuthModal();
    return;
  }
  router.push({ name: 'issue-new' });
}

function formatDate(ts: any): string {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts.seconds * 1000);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

onMounted(loadIssues);
watch([categoryFilter, sortBy], loadIssues);
</script>

<template>
  <div class="issues-page">
    <!-- Header -->
    <div class="issues-header">
      <div class="issues-title-row">
        <h1>Issue Tracker</h1>
        <button class="submit-btn" @click="goToNew">+ Report Issue</button>
      </div>
      <p class="issues-subtitle">
        Report bugs, request features, and track what's being worked on.
        {{ auth.isSignedIn ? '' : 'Sign in to submit and vote.' }}
      </p>

      <!-- Stats bar -->
      <div class="stats-bar">
        <span class="stat open">{{ openBugCount }} bug{{ openBugCount === 1 ? '' : 's' }} open</span>
        <button v-if="waitingCount > 0" class="stat waiting stat-btn"
          @click="statusFilter = statusFilter === 'needs-info' ? 'open' : 'needs-info'"
          :title="statusFilter === 'needs-info' ? 'Back to open tickets' : 'Reports waiting on an answer from the reporter'">
          {{ waitingCount }} waiting on reporter
        </button>
        <span class="stat feature">{{ openFeatureCount }} feature request{{ openFeatureCount === 1 ? '' : 's' }} open</span>
        <button class="stat resolved stat-btn" @click="statusFilter = statusFilter === 'resolved' ? 'open' : 'resolved'"
          :title="statusFilter === 'resolved' ? 'Back to open tickets' : 'Show resolved tickets'">
          {{ resolvedCount }} resolved
        </button>
        <span class="stat total">{{ issues.length }} total</span>
      </div>
    </div>

    <!-- Filters -->
    <div class="filter-bar">
      <input
        v-model="searchQuery"
        type="text"
        placeholder="Search issues..."
        class="search-input"
      />
      <select v-model="statusFilter" class="filter-select">
        <option v-for="s in STATUSES" :key="s.value" :value="s.value">{{ s.label }}</option>
      </select>
      <select v-model="categoryFilter" class="filter-select">
        <option v-for="c in CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</option>
      </select>
      <select v-model="sortBy" class="filter-select">
        <option value="votes">Most Voted</option>
        <option value="newest">Newest</option>
        <option value="updated">Recently Updated</option>
      </select>
    </div>

    <!-- Issue list -->
    <div v-if="loading" class="loading-state">
      <div class="loading-spinner"></div>
    </div>

    <div v-else-if="filteredIssues.length === 0" class="empty-state">
      <p v-if="issues.length === 0">No issues yet. Be the first to report one!</p>
      <p v-else>No issues match your search.</p>
    </div>

    <div v-else class="issue-list">
      <div
        v-for="issue in filteredIssues"
        :key="issue.id"
        class="issue-row"
        @click="goToIssue(issue.id)"
      >
        <div class="issue-votes">
          <span class="vote-count">{{ issue.votes }}</span>
          <span class="vote-label">vote{{ issue.votes === 1 ? '' : 's' }}</span>
        </div>
        <div class="issue-content">
          <div class="issue-title-row">
            <span class="issue-type-badge" :class="'type-' + issue.type">{{ TYPE_LABELS[issue.type] || issue.type }}</span>
            <span class="issue-title">{{ issue.title }}</span>
          </div>
          <div class="issue-meta">
            <span class="issue-category">{{ issue.category }}</span>
            <span class="issue-sep">&middot;</span>
            <span class="issue-reporter">{{ issue.reporterName }}</span>
            <span class="issue-sep">&middot;</span>
            <span class="issue-date">{{ formatDate(issue.createdAt) }}</span>
            <span v-if="issue.updatedAt && issue.updatedAt !== issue.createdAt" class="issue-sep">&middot;</span>
            <span v-if="issue.updatedAt && issue.updatedAt !== issue.createdAt" class="issue-activity">Updated {{ formatDate(issue.updatedAt) }}</span>
            <span v-if="issue.screenshots?.length" class="issue-attachments">
              {{ issue.screenshots.length }} img
            </span>
          </div>
        </div>
        <div class="issue-status-col">
          <span class="status-badge" :style="{ color: STATUS_COLORS[issue.status], borderColor: STATUS_COLORS[issue.status] }">
            {{ statusText(issue.status) }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.issues-page {
  max-width: 900px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}

.issues-header { margin-bottom: var(--space-4); }

.issues-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.issues-title-row h1 {
  font-size: var(--text-2xl);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}

.submit-btn {
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  padding: var(--space-2) var(--space-4);
  border-radius: var(--border-radius);
  font-weight: 600;
  font-size: var(--text-sm);
  cursor: pointer;
  white-space: nowrap;
}
.submit-btn:hover { filter: brightness(1.1); }

.issues-subtitle {
  color: var(--text-secondary);
  font-size: var(--text-sm);
  margin: var(--space-2) 0 0;
}

.stats-bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  margin-top: var(--space-3);
}
/* Update 2 (D5): each count stays on one line; a narrow screen wraps the row, not the words. */
.stats-bar .stat { white-space: nowrap; }

.stat {
  font-size: var(--text-sm);
  font-weight: 600;
}
.stat.open { color: var(--accent-gold); }
.stat.waiting { color: #e0975c; }
.stat.feature { color: var(--accent-blue, #2e86de); }
.stat.resolved { color: var(--accent-green); }
.stat-btn {
  background: none; border: none; padding: 0; font: inherit; cursor: pointer;
  text-decoration: underline dotted;
}
.stat.total { color: var(--text-muted); }

/* Filters */
.filter-bar {
  display: flex;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
  flex-wrap: wrap;
}

.search-input {
  flex: 1;
  min-width: 180px;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
}
.search-input:focus { border-color: var(--accent-gold); }
.search-input::placeholder { color: var(--text-muted); }

.filter-select {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-xs);
}

/* Issue list */
.issue-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.issue-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
  cursor: pointer;
  transition: background 0.1s;
}
.issue-row:last-child { border-bottom: none; }
.issue-row:hover { background: var(--bg-hover); }

.issue-votes {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 44px;
  flex-shrink: 0;
}
.vote-count {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--accent-gold);
}
.vote-label {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.issue-content {
  flex: 1;
  min-width: 0;
}

.issue-title-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: 2px;
}

.issue-type-badge {
  font-size: var(--text-3xs);
  padding: 1px 6px;
  border-radius: var(--border-radius-md);
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  flex-shrink: 0;
}
.type-bug { background: rgba(217, 91, 91, 0.15); color: var(--accent-red); }
.type-feature { background: rgba(91, 141, 217, 0.15); color: var(--accent-blue); }
.type-layout { background: rgba(155, 109, 217, 0.15); color: var(--accent-purple); }

.issue-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.issue-meta {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  flex-wrap: wrap;
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.issue-category {
  text-transform: capitalize;
}

.issue-sep { color: var(--border-primary); }

.issue-attachments {
  color: var(--text-secondary);
}

.issue-activity {
  color: var(--accent-blue);
  font-style: italic;
}

.issue-status-col {
  flex-shrink: 0;
}

.status-badge {
  font-size: var(--text-3xs);
  padding: 2px 8px;
  border-radius: var(--border-radius-md);
  border: 1px solid;
  font-weight: 600;
  text-transform: capitalize;
  white-space: nowrap;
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

.empty-state {
  text-align: center;
  padding: var(--space-8);
  color: var(--text-muted);
  font-size: var(--text-sm);
}

@media (max-width: 767px) {
  .filter-bar { flex-direction: column; }
  .search-input { min-width: 100%; }
  .issue-row { gap: var(--space-2); padding: var(--space-2) var(--space-3); }
  .issue-votes { min-width: 36px; }
  .issue-status-col { display: none; }
}
</style>
