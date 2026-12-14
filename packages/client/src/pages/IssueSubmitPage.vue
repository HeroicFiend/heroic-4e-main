<script setup lang="ts">
/**
 * /bugs/new — Submit a new issue.
 * Requires authentication. Auto-captures diagnostic context.
 */
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useIssueDiagnostics } from '../composables/useIssueDiagnostics.js';
import {
  createIssue, uploadScreenshot, newIssueId, findMyIssueByTitle,
  type IssueType, type IssueCategory,
} from '../firebase.js';

const router = useRouter();
const auth = useAuthStore();
const { capture } = useIssueDiagnostics();

// Redirect if not signed in
if (!auth.isSignedIn) {
  router.replace({ name: 'issues' });
}

const title = ref('');
const description = ref('');
const type = ref<IssueType>('bug');
const category = ref<IssueCategory>('other');
const location = ref('');
const screenshotFiles = ref<File[]>([]);
const screenshotPreviews = ref<string[]>([]);
const submitting = ref(false);
const error = ref<string | null>(null);
const includeDiagnostics = ref(true);

const TYPES: { value: IssueType; label: string; desc: string }[] = [
  { value: 'bug', label: 'Bug', desc: 'Something is broken or wrong' },
  { value: 'feature', label: 'Feature Request', desc: 'Something new or better' },
  { value: 'layout', label: 'Layout / UI', desc: 'Visual or display issue' },
];

const CATEGORIES: { value: IssueCategory; label: string }[] = [
  { value: 'class', label: 'Class' },
  { value: 'race', label: 'Race' },
  { value: 'powers', label: 'Powers' },
  { value: 'feats', label: 'Feats' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'skills', label: 'Skills' },
  { value: 'abilities', label: 'Ability Scores' },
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

const LOCATIONS = [
  'Character Builder - Race',
  'Character Builder - Class',
  'Character Builder - Abilities',
  'Character Builder - Skills',
  'Character Builder - Feats',
  'Character Builder - Powers',
  'Character Builder - Equipment',
  'Character Builder - Summary',
  'Character Sheet',
  'Compendium',
  'Homebrew Editor',
  'Monster Builder',
  'Map Editor',
  'VTT / Play Session',
  'Power Card Studio',
  'Campaign',
  'Other',
];

const isValid = computed(() =>
  title.value.trim().length >= 5 &&
  description.value.trim().length >= 10
);

function addScreenshots(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  const newFiles = Array.from(input.files).slice(0, 5 - screenshotFiles.value.length);
  for (const file of newFiles) {
    screenshotFiles.value.push(file);
    const reader = new FileReader();
    reader.onload = () => screenshotPreviews.value.push(reader.result as string);
    reader.readAsDataURL(file);
  }
  input.value = '';
}

function removeScreenshot(index: number) {
  screenshotFiles.value.splice(index, 1);
  screenshotPreviews.value.splice(index, 1);
}

// ── Rate limiting: 20-second cooldown between submissions ──
const RATE_LIMIT_KEY = 'heroic4e_issue_last_submit';
const RECENT_TITLES_KEY = 'heroic4e_issue_recent_titles';
const COOLDOWN_MS = 20 * 1000;

function checkRateLimit(): string | null {
  try {
    // Cooldown check
    const lastSubmit = parseInt(localStorage.getItem(RATE_LIMIT_KEY) || '0', 10);
    const elapsed = Date.now() - lastSubmit;
    if (elapsed < COOLDOWN_MS) {
      const wait = Math.ceil((COOLDOWN_MS - elapsed) / 1000);
      return `Please wait ${wait} seconds before submitting another issue.`;
    }

    // Duplicate title check — compare against recent submissions
    const raw = localStorage.getItem(RECENT_TITLES_KEY);
    const recentTitles: string[] = raw ? JSON.parse(raw) : [];
    const normalizedTitle = title.value.trim().toLowerCase();
    if (normalizedTitle && recentTitles.some(t => t === normalizedTitle)) {
      return 'You already submitted an issue with this title. Please update the title or add details to the existing issue instead.';
    }

    return null; // No issues
  } catch { return null; }
}

function recordSubmission() {
  try {
    localStorage.setItem(RATE_LIMIT_KEY, String(Date.now()));
    // Track last 20 titles for duplicate detection
    const raw = localStorage.getItem(RECENT_TITLES_KEY);
    const recentTitles: string[] = raw ? JSON.parse(raw) : [];
    recentTitles.push(title.value.trim().toLowerCase());
    if (recentTitles.length > 20) recentTitles.shift();
    localStorage.setItem(RECENT_TITLES_KEY, JSON.stringify(recentTitles));
  } catch { /* localStorage unavailable */ }
}

async function submit() {
  if (!isValid.value || !auth.isSignedIn || !auth.currentUser) return;

  const rateLimitError = checkRateLimit();
  if (rateLimitError) {
    error.value = rateLimitError;
    return;
  }

  submitting.value = true;
  error.value = null;

  try {
    // Server-side duplicate guard. The localStorage checks above silently
    // disable when storage is unavailable, and a submit that failed halfway
    // used to file a fresh copy on every retry (6x duplicates in the wild).
    // If this exact title already exists from this user, take them to it.
    const existingId = await findMyIssueByTitle(auth.currentUser.uid, title.value.trim());
    if (existingId) {
      recordSubmission();
      router.push({ name: 'issue-detail', params: { id: existingId } });
      return;
    }

    // Capture diagnostics at submit time (most accurate)
    const diagnostics = includeDiagnostics.value ? capture() : null;

    // Upload screenshots BEFORE creating the issue. The old order (create,
    // then upload) left a live issue in the tracker whenever an upload
    // failed, while the form showed an error — so users retried and the
    // tracker collected duplicates the rate limiter never saw.
    const issueId = newIssueId();
    const urls: string[] = [];
    for (let i = 0; i < screenshotFiles.value.length; i++) {
      try {
        urls.push(await uploadScreenshot(screenshotFiles.value[i], issueId, i));
      } catch {
        throw new Error(
          `Screenshot ${i + 1} failed to upload — it must be a picture (PNG, JPEG, GIF or WebP) under 5 MB. ` +
          'Remove it (or use a smaller image) and submit again. Nothing was posted yet.',
        );
      }
    }

    await createIssue({
      id: issueId,
      title: title.value.trim(),
      description: description.value.trim(),
      type: type.value,
      category: category.value,
      location: location.value || 'Not specified',
      reporterUid: auth.currentUser.uid,
      // Never fall back to the email — issues are world-readable and the
      // reporter name renders on the public tracker.
      reporterName: auth.userProfile?.displayName || auth.userProfile?.username || 'Anonymous',
      screenshots: urls,
      diagnostics,
    });

    recordSubmission();
    router.push({ name: 'issues' });
  } catch (e: any) {
    error.value = e.message || 'Failed to submit issue';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="submit-page">
    <h1>Report an Issue</h1>

    <form class="issue-form" @submit.prevent="submit">
      <!-- Type -->
      <div class="form-group">
        <label class="form-label">Type</label>
        <div class="type-options">
          <label
            v-for="t in TYPES" :key="t.value"
            class="type-option" :class="{ active: type === t.value }"
          >
            <input type="radio" :value="t.value" v-model="type" />
            <span class="type-option-label">{{ t.label }}</span>
            <span class="type-option-desc">{{ t.desc }}</span>
          </label>
        </div>
      </div>

      <!-- Title -->
      <div class="form-group">
        <label class="form-label" for="issue-title">Title <span class="required">*</span></label>
        <input
          id="issue-title"
          v-model="title"
          type="text"
          class="form-input"
          placeholder="Short summary of the issue"
          maxlength="120"
          required
        />
        <span class="char-count">{{ title.length }}/120</span>
      </div>

      <!-- Description -->
      <div class="form-group">
        <label class="form-label" for="issue-desc">Description <span class="required">*</span></label>
        <textarea
          id="issue-desc"
          v-model="description"
          class="form-textarea"
          placeholder="What happened? What did you expect? Steps to reproduce..."
          rows="6"
          maxlength="20000"
          required
        ></textarea>
      </div>

      <!-- Category + Location -->
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Category</label>
          <select v-model="category" class="form-select">
            <option v-for="c in CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Location</label>
          <select v-model="location" class="form-select">
            <option value="">Select...</option>
            <option v-for="l in LOCATIONS" :key="l" :value="l">{{ l }}</option>
          </select>
        </div>
      </div>

      <!-- Screenshots -->
      <div class="form-group">
        <label class="form-label">Screenshots ({{ screenshotFiles.length }}/5)</label>
        <div class="screenshot-area">
          <div v-for="(preview, i) in screenshotPreviews" :key="i" class="screenshot-thumb">
            <img :src="preview" alt="Screenshot" />
            <button type="button" class="screenshot-remove" aria-label="Remove screenshot" @click="removeScreenshot(i)">&times;</button>
          </div>
          <label v-if="screenshotFiles.length < 5" class="screenshot-add">
            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple @change="addScreenshots" />
            <span>+ Add</span>
          </label>
        </div>
      </div>

      <!-- Diagnostics opt-in -->
      <div class="form-group diagnostics-toggle">
        <label class="checkbox-label">
          <input type="checkbox" v-model="includeDiagnostics" />
          <span>Include diagnostic data</span>
        </label>
        <p class="diagnostics-help">
          Attaches your app version, browser info, and character state (if in the builder) so we can reproduce the issue faster.
          No personal information is included beyond what's already in your character build.
        </p>
      </div>

      <!-- Error -->
      <div v-if="error" class="form-error">{{ error }}</div>

      <!-- Submit -->
      <div class="form-actions">
        <button type="button" class="cancel-btn" @click="router.back()">Cancel</button>
        <button type="submit" class="submit-btn" :disabled="!isValid || submitting">
          {{ submitting ? 'Submitting...' : 'Submit Issue' }}
        </button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.submit-page {
  max-width: 700px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}

h1 {
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 var(--space-4);
}

.issue-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.form-label {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
}
.required { color: var(--accent-red); }

.form-input, .form-textarea, .form-select {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
}
.form-input:focus, .form-textarea:focus, .form-select:focus {
  border-color: var(--accent-gold);
 
}
.form-textarea { resize: vertical; min-height: 120px; }

.char-count {
  font-size: var(--text-xs);
  color: var(--text-muted);
  align-self: flex-end;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-3);
}

/* Type options */
.type-options {
  display: flex;
  gap: var(--space-2);
}
.type-option {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  cursor: pointer;
  transition: all 0.12s;
  text-align: center;
}
.type-option input { display: none; }
.type-option:hover { border-color: var(--text-muted); }
.type-option.active { border-color: var(--accent-gold); background: rgba(196, 163, 90, 0.08); }
.type-option-label { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.type-option-desc { font-size: var(--text-xs); color: var(--text-muted); }

/* Screenshots */
.screenshot-area {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.screenshot-thumb {
  position: relative;
  width: 100px;
  height: 75px;
  border-radius: var(--border-radius-sm);
  overflow: hidden;
  border: 1px solid var(--border-primary);
}
.screenshot-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.screenshot-remove {
  position: absolute;
  top: 2px; right: 2px;
  width: 20px; height: 20px;
  background: rgba(0,0,0,0.7);
  color: white;
  border: none;
  border-radius: 50%;
  font-size: var(--text-base);
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.screenshot-add {
  width: 100px;
  height: 75px;
  border: 2px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--text-muted);
  font-size: var(--text-sm);
  transition: border-color 0.12s;
}
.screenshot-add:hover { border-color: var(--accent-gold); color: var(--accent-gold); }
.screenshot-add input { display: none; }

/* Diagnostics */
.diagnostics-toggle { }
.checkbox-label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--text-primary);
  cursor: pointer;
}
.checkbox-label input { cursor: pointer; }
.diagnostics-help {
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin: var(--space-1) 0 0;
  line-height: 1.5;
}

/* Actions */
.form-actions {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
}

.cancel-btn {
  padding: var(--space-2) var(--space-4);
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  cursor: pointer;
}

.submit-btn {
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

.form-error {
  color: var(--accent-red);
  font-size: var(--text-sm);
  padding: var(--space-2) var(--space-3);
  background: rgba(217, 91, 91, 0.1);
  border-radius: var(--border-radius);
}

@media (max-width: 767px) {
  .form-row { grid-template-columns: 1fr; }
  .type-options { flex-direction: column; }
}
</style>
